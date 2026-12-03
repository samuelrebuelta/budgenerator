import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { useIsFocused, useNavigation } from 'expo-router';
import type { ConstructionDocumentKind, PriceReviewPlan } from '@bg/domain/construction-document';
import { UserFacingError } from '@bg/domain/lib/errors';
import { spacing } from '@bg/ui-tokens';
import { openMobileBc3Copy } from '../../platform/bc3CopyRuntime.internal';
import type { AndroidBc3DestinationSelection } from '../../platform/bc3CopyAndroid.internal';
import { Button, Card, Notice, Text, TextField } from '../../ui';
import type { Bc3CopyBinding, Bc3CopyRecord, Bc3CopySession } from './binding';

export interface Bc3CopySource {
  kind: ConstructionDocumentKind;
  readRecord(session: Bc3CopySession): Bc3CopyRecord | null;
  subscribe(listener: () => void): () => void;
}

type Handle = NonNullable<ReturnType<typeof openMobileBc3Copy>>;
type Prepared = ReturnType<Handle['prepare']>;
type Destination = Parameters<AndroidBc3DestinationSelection['confirmDestination']>[0];
type State =
  | { kind: 'idle' | 'proposing' | 'saving' | 'saved' }
  | { kind: 'review'; handle: Handle; plan: PriceReviewPlan }
  | { kind: 'prepared' | 'folder'; handle: Handle; prepared: Prepared }
  | { kind: 'confirm'; handle: Handle; destination: Destination }
  | { kind: 'error'; message: string };

interface Attempt {
  handle: Handle;
  prepared?: Prepared;
  saving?: boolean;
  subfolder?: string;
  confirm?: (accepted: boolean) => void;
}

const idle = { kind: 'idle' } as const;
const label = 'Exportar BC3';

/** The same local review and destination handoff for each saved document kind. */
export function Bc3CopyAction({
  binding,
  source: { kind, readRecord, subscribe: subscribeRecord },
}: {
  binding: Bc3CopyBinding;
  source: Bc3CopySource;
}) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  const androidDownloads = Platform.OS === 'android' ? binding.androidDownloads : undefined;
  const active = useRef<Attempt | null>(null);
  const [state, setState] = useState<State>(idle);

  const release = useCallback(() => {
    const previous = active.current;
    active.current = null;
    previous?.confirm?.(false);
    previous?.handle.retire();
  }, []);

  const close = useCallback(() => {
    release();
    setState(idle);
  }, [release]);

  const candidate = useCallback(
    (session: Bc3CopySession | null) => {
      if (!session?.ready || !session.uid || !Number.isSafeInteger(session.revision)) return null;
      const record = readRecord(session);
      return record?.id &&
        record.document.kind === kind &&
        Number.isSafeInteger(record.revision) &&
        record.revision > 0 &&
        binding.isSaved(record, session)
        ? record
        : null;
    },
    [binding, kind, readRecord],
  );

  const current = useCallback((handle: Handle) => {
    const attempt = active.current;
    if (attempt?.handle !== handle || !handle.isCurrent() || active.current !== attempt)
      return null;
    return attempt;
  }, []);

  const subscribe = useCallback(
    (listener: () => void) => {
      const onChange = () => {
        // Fence the lease in the store notification, not after React's next commit.
        const attempt = active.current;
        if (!attempt || !current(attempt.handle)) close();
        listener();
      };
      const unsubscribeRecord = subscribeRecord(onChange);
      const unsubscribeBinding = binding.subscribe(onChange);
      return () => {
        unsubscribeRecord();
        unsubscribeBinding();
      };
    },
    [binding, close, current, subscribeRecord],
  );

  const getSnapshot = useCallback(() => candidate(binding.readSession()), [binding, candidate]);
  const record = useSyncExternalStore(subscribe, getSnapshot);

  useLayoutEffect(() => {
    const unsubscribe = navigation.addListener('blur', close);
    return () => {
      unsubscribe();
      release();
    };
  }, [close, navigation, release]);

  useLayoutEffect(() => {
    if (!androidDownloads) return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') close();
    });
    return () => subscription.remove();
  }, [androidDownloads, close]);

  useLayoutEffect(() => {
    const attempt = active.current;
    if (!attempt || !focused || !current(attempt.handle)) close();
  }, [close, current, focused, record]);

  const fail = (error: unknown, fallback: string) => {
    setState({
      kind: 'error',
      message: error instanceof UserFacingError ? error.message : fallback,
    });
  };

  const failAttempt = (handle: Handle, error: unknown, fallback: string) => {
    if (current(handle)) {
      fail(error, fallback);
      release();
    } else if (active.current?.handle === handle) close();
  };

  const prepare = (handle: Handle, plan?: PriceReviewPlan) => {
    const attempt = current(handle);
    if (!attempt) {
      if (active.current?.handle === handle) close();
      return;
    }
    if (attempt.prepared || attempt.saving) return;
    try {
      const target = handle.candidate();
      if (!target) {
        if (active.current?.handle === handle) close();
        return;
      }
      const { name, address } = target.document.business;
      const approval = plan ? handle.approvePrices(plan, plan.required) : undefined;
      const prepared = handle.prepare(name || address || 'Copia BC3', approval);
      if (!current(handle)) {
        if (active.current?.handle === handle) close();
        return;
      }
      attempt.prepared = prepared;
      setState({ kind: 'prepared', handle, prepared });
    } catch (error) {
      failAttempt(handle, error, 'No se ha podido preparar la copia BC3.');
    }
  };

  const start = () => {
    if (!navigation.isFocused() || active.current) return;
    if (androidDownloads && AppState.currentState !== 'active') return;
    const live = candidate(binding.readSession());
    if (!live || live !== record) return;
    const focus = Symbol();
    const scope = {
      readSession: () => binding.readSession(),
      readFocus: () =>
        navigation.isFocused() && (!androidDownloads || AppState.currentState === 'active')
          ? focus
          : null,
      readDocument: () => {
        const latest = candidate(binding.readSession());
        return latest === live
          ? { document: latest.document, id: `${kind}/${latest.id}`, revision: latest.revision }
          : null;
      },
    };
    let handle: Handle | null = null;
    const unavailable = 'La copia BC3 en Descargas no está disponible.';
    if (androidDownloads) {
      try {
        handle = androidDownloads(scope, {
          async chooseSubfolder() {
            const attempt = handle && current(handle);
            if (!attempt) return null;
            const subfolder = attempt.subfolder;
            delete attempt.subfolder;
            return subfolder ?? null;
          },
          async confirmDestination(destination) {
            const opened = handle;
            const attempt = opened && current(opened);
            if (!opened || !attempt?.saving || attempt.confirm) return false;
            return new Promise<boolean>((resolve) => {
              attempt.confirm = resolve;
              setState({ kind: 'confirm', handle: opened, destination });
            });
          },
        });
      } catch {
        // A probe error is unavailable, never a fallback to the iOS chooser.
      }
      if (!handle) fail(null, unavailable);
    } else handle = openMobileBc3Copy(scope);
    if (!handle) return;
    active.current = { handle };
    try {
      const plan = handle.inspectPrices();
      if (!current(handle)) {
        if (active.current?.handle === handle) close();
        return;
      }
      if (plan.required.length || plan.blocked.length) setState({ kind: 'review', plan, handle });
      else prepare(handle);
    } catch (error) {
      failAttempt(handle, error, 'No se ha podido revisar el precio de venta.');
    }
  };

  // Keep the awaited path keyed by handle, not by a retained document or plan.
  const finish = async (handle: Handle, outcome: ReturnType<Handle['save']>) => {
    try {
      const status = await outcome;
      if (current(handle) && status === 'saved') {
        setState({ kind: 'saved' });
        release();
      } else if (active.current?.handle === handle) close();
    } catch (error) {
      failAttempt(handle, error, 'No se ha podido confirmar el guardado de la copia BC3.');
    }
  };

  const save = (handle: Handle, prepared: Prepared, subfolder?: string) => {
    const attempt = current(handle);
    if (!attempt) {
      if (active.current?.handle === handle) close();
      return;
    }
    if (attempt.prepared !== prepared || attempt.saving) return;
    attempt.prepared = undefined;
    attempt.saving = true;
    attempt.subfolder = subfolder;
    setState({ kind: subfolder === undefined ? 'saving' : 'proposing' });
    void finish(handle, handle.save(prepared, prepared.warnings));
  };

  const confirm = (handle: Handle) => {
    const attempt = current(handle);
    if (!attempt?.confirm) return;
    const resolve = attempt.confirm;
    delete attempt.confirm;
    setState({ kind: 'saving' });
    resolve(true);
  };

  if (!record || !focused) return null;
  if (state.kind === 'idle')
    return <Button label={label} variant="secondary" fullWidth onPress={start} />;

  return (
    <Card style={styles.panel}>
      {state.kind === 'review' ? (
        <>
          <Text variant="title" accessibilityRole="header">
            Revisar precios de venta
          </Text>
          {state.plan.blocked.length ? (
            <Notice tone="warning" title="Hay partidas que no se pueden confirmar">
              Edita el PVP o reimporta el original. No se mostrarán ni se incluirán los importes de
              estas partidas.
            </Notice>
          ) : (
            <Text tone="muted">
              Comprueba estos precios de venta con el original. La revisión no modifica el
              documento.
            </Text>
          )}
          {(state.plan.blocked.length ? state.plan.blocked : state.plan.required).map((entry) => {
            const concept = record.document.concepts[entry.conceptId];
            return (
              <View key={entry.conceptId} style={styles.price}>
                <Text weight="semibold">{concept?.summary || 'Partida sin descripción'}</Text>
                <Text variant="caption" tone="muted">
                  {concept?.code || entry.conceptId}
                </Text>
                {'price' in entry && 'currency' in entry ? (
                  <Text>{`PVP: ${entry.price} ${entry.currency} / ${concept?.unit || 'sin unidad'}`}</Text>
                ) : null}
              </View>
            );
          })}
          {!state.plan.blocked.length ? (
            <Button label="Confirmar precios" onPress={() => prepare(state.handle, state.plan)} />
          ) : null}
        </>
      ) : null}
      {state.kind === 'prepared' ? (
        <>
          <Text variant="title" accessibilityRole="header">
            Antes de guardar la copia BC3
          </Text>
          <Text>
            {androidDownloads ? 'FIEBDC-3 (ANSI)' : `${state.prepared.fileName} · FIEBDC-3 (ANSI)`}
          </Text>
          <Notice tone="warning" title="Avisos de la copia">
            {state.prepared.warnings.map((warning, index) => (
              <Text key={index}>{warning}</Text>
            ))}
          </Notice>
          {androidDownloads ? (
            <Button
              label="Elegir subcarpeta"
              accessibilityHint="Confirma los avisos y permite indicar una subcarpeta de Descargas"
              onPress={() => {
                if (current(state.handle)?.prepared === state.prepared)
                  setState({ ...state, kind: 'folder' });
              }}
            />
          ) : (
            <Button
              label="Elegir destino y guardar"
              accessibilityHint="Confirma los avisos y abre el selector de destino"
              onPress={() => save(state.handle, state.prepared)}
            />
          )}
        </>
      ) : null}
      {state.kind === 'folder' ? (
        <DownloadsFolder onSubmit={(value) => save(state.handle, state.prepared, value)} />
      ) : null}
      {state.kind === 'proposing' ? <Notice accessible title="Preparando el nombre BC3" /> : null}
      {state.kind === 'confirm' ? (
        <>
          <Text variant="title" accessibilityRole="header">
            Confirmar destino de la copia BC3
          </Text>
          <Text>{`Descargas / ${state.destination.subfolder}`}</Text>
          <Text weight="semibold" selectable>
            {state.destination.name}
          </Text>
          <Button label="Confirmar y guardar" onPress={() => confirm(state.handle)} />
        </>
      ) : null}
      {state.kind === 'saving' ? (
        <Notice accessible title="Guardando copia BC3">
          {androidDownloads
            ? 'Escribiendo en Descargas.'
            : 'Esperando la confirmación del destino.'}
        </Notice>
      ) : null}
      {state.kind === 'saved' ? (
        <Notice accessible tone="success" title="Copia BC3 guardada" />
      ) : null}
      {state.kind === 'error' ? (
        <Notice accessible tone="danger">
          {state.message}
        </Notice>
      ) : null}
      <Button label="Cerrar exportación BC3" variant="ghost" onPress={close} />
    </Card>
  );
}

function DownloadsFolder({ onSubmit }: { onSubmit: (subfolder: string) => void }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const submit = () => {
    // Match Kotlin's portable component restrictions. No trimming, rewriting or fallback.
    if (!value || /[^\p{L}\p{M}\p{N} _.-]/u.test(value) || /^[. ]|[. ]$/.test(value)) {
      setError(
        'Escribe un solo nombre de subcarpeta, sin barras ni espacios o puntos al principio o al final. Usa letras, números, espacios, puntos, guiones o guiones bajos.',
      );
      return;
    }
    if (value !== value.normalize('NFC')) {
      setError(
        'Vuelve a escribir el nombre en lugar de pegarlo: contiene caracteres no admitidos.',
      );
      return;
    }
    let bytes = 0;
    for (const character of value) {
      const codePoint = character.codePointAt(0)!;
      bytes += codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
      if (bytes > 100) break;
    }
    if (bytes > 100) {
      setError('El nombre supera el tamaño permitido. Usa un nombre más corto.');
      return;
    }
    Keyboard.dismiss();
    onSubmit(value);
  };

  return (
    <>
      <Text variant="title" accessibilityRole="header">
        Subcarpeta de Descargas
      </Text>
      <Text tone="muted">
        Escribe el nombre de una subcarpeta existente o de una nueva. Si no existe, se creará al
        guardar.
      </Text>
      <TextField
        label="Nombre de la subcarpeta"
        value={value}
        onChangeText={(text) => {
          setValue(text);
          setError('');
        }}
        returnKeyType="next"
        onSubmitEditing={submit}
      />
      {error ? (
        <Notice accessible tone="danger">
          {error}
        </Notice>
      ) : null}
      <Button label="Continuar" onPress={submit} />
    </>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing[2] },
  price: { gap: spacing[1] },
});
