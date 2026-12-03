import { useState } from 'react';
import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { parseBc3 } from '@bg/domain/bc3';
import type { ConstructionDocumentKind } from '@bg/domain/construction-document';
import { Bc3CopyAction } from '../src/features/bc3-export/Bc3CopyAction';
import type {
  Bc3CopyBinding,
  Bc3CopyRecord,
  Bc3CopySession,
} from '../src/features/bc3-export/binding';
import { loadAndroidBc3CopyBinding } from '../src/platform/bc3CopyAndroid.internal';
import { createBc3CopyRegistry } from '../src/platform/bc3CopyRegistry.internal';
import { Button, Notice, Screen } from '../src/ui';

const labels = { catalog: 'Catálogo', budget: 'Presupuesto', template: 'Plantilla' } as const;
const kinds = Object.keys(labels) as ConstructionDocumentKind[];
const registry = createBc3CopyRegistry();
const noop = () => {};

function fixture(kind: ConstructionDocumentKind): Bc3CopyRecord {
  const catalog = kind === 'catalog';
  const source = [
    `~V|QA|FIEBDC-3/2020|Prueba|BG018 QA|ANSI||${catalog ? 1 : 2}|`,
    '~C|QA##||BG018 QA|||0|',
    ...(catalog ? ['~C|CAP#||Capitulo QA|||0|', '~D|QA##|CAP#\\1\\1\\|'] : []),
    '~C|P|ud|Partida sintetica|12.50||0|',
    '~C|C|ud|Otra partida sintetica|21.50||0|',
    `~D|${catalog ? 'CAP#' : 'QA##'}|P\\1\\1\\C\\1\\1\\|`,
  ].join('\r\n');
  const { document } = parseBc3(
    Uint8Array.from(source, (char) => char.charCodeAt(0)),
    {
      target: kind,
    },
  );
  const concept = Object.values(document?.concepts ?? {}).find(({ code }) => code === 'P');
  const costed = Object.values(document?.concepts ?? {}).find(({ code }) => code === 'C');
  if (!document || !concept || !costed) throw new Error('Fixture BC3 QA no válido');
  delete concept.priceEvidence; // Force the PVP review on the unambiguous single price.
  costed.cost = '764321.89';
  return { id: `qa-${kind}`, revision: 1, document };
}

function sandbox(kind: ConstructionDocumentKind) {
  const record = fixture(kind);
  let session: Bc3CopySession = {
    uid: 'bg018-qa',
    revision: 1,
    incarnation: Symbol(),
    ready: true,
  };
  const listeners = new Set<() => void>();
  const binding: Bc3CopyBinding = {
    readSession: () => session,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isSaved: (candidate, authority) => candidate === record && authority === session,
    androidDownloads(source, selection) {
      if (registry.retryRetirement() !== 'drained') return null;
      return registry.open(source, () => loadAndroidBc3CopyBinding(selection, true));
    },
  };
  return {
    record,
    binding,
    rotate() {
      session = { ...session, revision: session.revision + 1, incarnation: Symbol() };
      listeners.forEach((listener) => listener());
    },
  };
}

function Fixture({ kind }: { kind: ConstructionDocumentKind }) {
  const [scope] = useState(() => sandbox(kind));
  return (
    <>
      <Bc3CopyAction
        binding={scope.binding}
        source={{ kind, readRecord: () => scope.record, subscribe: () => noop }}
      />
      <Button label="Invalidar ámbito QA" variant="ghost" onPress={scope.rotate} />
    </>
  );
}

/** Referenced only by the temporary overlay's router. Never mount in the product app. */
export default function Bc3DownloadsQa() {
  const [kind, setKind] = useState<ConstructionDocumentKind>('catalog');
  return (
    <Screen title={`BC3 · ${labels[kind]}`} edges={['bottom']}>
      <Stack.Screen options={{ title: 'Descargas QA' }} />
      {__DEV__ && Platform.OS === 'android' ? (
        <>
          <Notice title="QA local">
            Documentos sintéticos. No usa cuentas ni servicios de la app.
          </Notice>
          {kinds.map((value) => (
            <Button
              key={value}
              label={labels[value]}
              variant="secondary"
              accessibilityState={{ selected: value === kind }}
              onPress={() => setKind(value)}
            />
          ))}
          <Fixture key={kind} kind={kind} />
        </>
      ) : (
        <Notice accessible tone="danger">
          Solo disponible en Android debug local.
        </Notice>
      )}
    </Screen>
  );
}
