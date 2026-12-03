import { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from 'expo-router';
import { getAuth } from '@react-native-firebase/auth';
import { isSessionCurrent, sessionRevision } from '@bg/app-core/session';
import {
  buildBc3ImportPreview,
  hasSelectedBc3Items,
  type Bc3ImportPreview,
} from '@bg/domain/bc3/importPreview';
import type { ConstructionDocumentKind } from '@bg/domain/construction-document';
import { toUserMessage } from '@bg/domain/lib/errors';
import { formatEuros } from '@bg/domain/lib/format';
import { spacing } from '@bg/ui-tokens';
import { pickBc3Preview } from '../../platform/bc3Files';
import { Button, Card, Checkbox, Notice, Text } from '../../ui';

export interface Bc3ImportDestination {
  isCurrent(): boolean;
  confirm(preview: Bc3ImportPreview, selected: ReadonlySet<string>): Promise<string>;
}

export interface Bc3ImportRecovery {
  matches(error: unknown): boolean;
  message: string;
  label: string;
  reload(uid: string, assertActive: () => void): Promise<void>;
}

interface Attempt {
  ownsUi(): boolean;
  destination: Bc3ImportDestination;
}

type State =
  | { kind: 'idle' | 'picking' }
  | {
      kind: 'review' | 'saving';
      attempt: Attempt;
      preview: Bc3ImportPreview;
      selected: Set<string>;
      issue?: { message: string; blocked: boolean };
    }
  | { kind: 'error' | 'success' | 'recovery' | 'reloading'; message: string };

interface Props {
  uid: string;
  target: ConstructionDocumentKind;
  confirmLabel: string;
  captureDestination(uid: string): Bc3ImportDestination | null;
  disabled?: boolean;
  confirmDisabled?: boolean;
  preservePreviewOn?(error: unknown): 'blocked' | 'retry' | undefined;
  recovery?: Bc3ImportRecovery;
}

const stale = 'El destino ha cambiado. Vuelve a seleccionar el archivo.';

/** Local picker/review lifecycle; only the destination adapter can persist an explicit choice. */
export function Bc3Import({
  uid,
  target,
  confirmLabel,
  captureDestination,
  disabled,
  confirmDisabled,
  preservePreviewOn,
  recovery,
}: Props) {
  const navigation = useNavigation();
  const current = useRef<{ attempt: Attempt; confirming: boolean } | null>(null);
  const reloading = useRef<symbol | null>(null);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const close = useCallback(() => {
    current.current = null;
    reloading.current = null;
    setState({ kind: 'idle' });
  }, []);

  useFocusEffect(
    useCallback(() => {
      close();
      return () => {
        current.current = null;
        reloading.current = null;
      };
    }, [close]),
  );

  const fail = (message: string) => {
    current.current = null;
    setState({ kind: 'error', message });
  };

  const choose = async () => {
    if (disabled || current.current?.confirming || !navigation.isFocused()) return;
    // Drop A and all its data before starting any I/O for B, even if B is cancelled.
    current.current = null;
    const revision = sessionRevision();
    const sameSession = () => isSessionCurrent(uid, revision) && getAuth().currentUser?.uid === uid;
    if (!sameSession()) return close();
    const destination = captureDestination(uid);
    if (!destination) return fail(stale);

    const attempt: Attempt = {
      destination,
      ownsUi: () => current.current?.attempt === attempt && navigation.isFocused() && sameSession(),
    };
    current.current = { attempt, confirming: false };
    setState({ kind: 'picking' });
    const isCurrent = () => attempt.ownsUi() && destination.isCurrent();
    try {
      const result = await pickBc3Preview(uid, { target }, isCurrent);
      if (!attempt.ownsUi()) return;
      if (!destination.isCurrent()) return fail(stale);
      if (!result) return close();
      const preview = buildBc3ImportPreview(result);
      setState({
        kind: 'review',
        attempt,
        preview,
        selected: new Set(preview.groups.map(({ id }) => id)),
      });
    } catch (error) {
      if (!attempt.ownsUi()) return;
      fail(destination.isCurrent() ? toUserMessage(error, 'No se ha podido leer el BC3.') : stale);
    }
  };

  const review = state.kind === 'review' || state.kind === 'saving' ? state : null;
  const preview = review?.preview;
  const canConfirm =
    !disabled &&
    !confirmDisabled &&
    state.kind === 'review' &&
    !state.issue?.blocked &&
    state.preview.document &&
    !state.preview.errors.length &&
    hasSelectedBc3Items(state.preview, state.selected);

  const confirm = async () => {
    if (!canConfirm || state.kind !== 'review') return;
    const { attempt, preview, selected } = state;
    if (current.current?.attempt !== attempt || current.current.confirming) return;
    if (!attempt.ownsUi()) return close();
    if (!attempt.destination.isCurrent()) return fail(stale);

    current.current = { attempt, confirming: true };
    setState({ ...state, kind: 'saving' });
    try {
      const message = await attempt.destination.confirm(preview, selected);
      if (attempt.ownsUi()) {
        current.current = null;
        setState({ kind: 'success', message });
      }
    } catch (error) {
      if (!attempt.ownsUi()) return;
      const keep = preservePreviewOn?.(error);
      if (keep && current.current?.attempt === attempt) {
        current.current = { attempt, confirming: false };
        setState({
          kind: 'review',
          attempt,
          preview,
          selected,
          issue: {
            message: toUserMessage(error, 'No se ha podido preparar el BC3.'),
            blocked: keep === 'blocked',
          },
        });
      } else if (recovery?.matches(error)) {
        current.current = null;
        setState({ kind: 'recovery', message: recovery.message });
      } else fail(toUserMessage(error, 'No se ha podido importar el BC3.'));
    }
  };

  const reload = async () => {
    if (!recovery || state.kind !== 'recovery' || reloading.current || !navigation.isFocused())
      return;
    const revision = sessionRevision();
    const sameSession = () => isSessionCurrent(uid, revision) && getAuth().currentUser?.uid === uid;
    if (!sameSession()) return close();
    const token = Symbol();
    reloading.current = token;
    const isCurrent = () => reloading.current === token && navigation.isFocused() && sameSession();
    setState({ kind: 'reloading', message: state.message });
    try {
      await recovery.reload(uid, () => {
        if (!isCurrent()) throw new Error('La recarga del catálogo ya no está activa.');
      });
      if (isCurrent()) close();
    } catch (error) {
      if (isCurrent())
        setState({
          kind: 'recovery',
          message: toUserMessage(error, 'No se ha podido recargar el catálogo.'),
        });
    } finally {
      if (reloading.current === token) reloading.current = null;
    }
  };
  const recovering = state.kind === 'recovery' || state.kind === 'reloading';

  if (state.kind === 'idle') {
    return (
      <Button
        label="Importar BC3"
        variant="secondary"
        disabled={disabled}
        onPress={() => void choose()}
      />
    );
  }

  return (
    <Card style={styles.panel}>
      <Text weight="semibold">Importar BC3</Text>
      {state.kind === 'picking' ? (
        <Notice title="Esperando el archivo BC3">
          El archivo se lee solo en este dispositivo.
        </Notice>
      ) : null}
      {state.kind === 'error' || recovering ? <Notice tone="danger">{state.message}</Notice> : null}
      {state.kind === 'success' ? (
        <Notice tone="success" title="Importación BC3 completada">
          {state.message}
        </Notice>
      ) : null}
      {preview ? <PreviewSummary preview={preview} target={target} /> : null}
      {review?.issue ? (
        <Notice accessible tone="danger">
          {review.issue.message}
        </Notice>
      ) : null}
      {review && !review.preview.errors.length && target === 'catalog'
        ? review.preview.groups.map(({ id, name, items }) => (
            <Checkbox
              key={id}
              accessibilityLabel={name}
              checked={review.selected.has(id)}
              disabled={state.kind === 'saving'}
              onChange={(checked) =>
                setState((previous) => {
                  if (previous.kind !== 'review' || previous.attempt !== review.attempt)
                    return previous;
                  const selected = new Set(previous.selected);
                  if (checked) selected.add(id);
                  else selected.delete(id);
                  return { ...previous, selected };
                })
              }
            >
              <Text>{name}</Text>
              <Text
                variant="caption"
                tone="muted"
              >{`${items} ${items === 1 ? 'partida' : 'partidas'}`}</Text>
            </Checkbox>
          ))
        : null}
      <View style={styles.actions}>
        <Button label="Cerrar importación BC3" variant="ghost" onPress={close} />
        {recovering && recovery ? (
          <Button
            label={recovery.label}
            variant="secondary"
            loading={state.kind === 'reloading'}
            onPress={() => void reload()}
          />
        ) : null}
        {state.kind !== 'saving' && !recovering ? (
          <Button
            label="Elegir otro archivo"
            variant="secondary"
            disabled={disabled}
            onPress={() => void choose()}
          />
        ) : null}
        {state.kind === 'picking' || review ? (
          <Button
            label={confirmLabel}
            disabled={!canConfirm}
            loading={state.kind === 'saving'}
            onPress={() => void confirm()}
          />
        ) : null}
      </View>
    </Card>
  );
}

function PreviewSummary({
  preview,
  target,
}: {
  preview: Bc3ImportPreview;
  target: ConstructionDocumentKind;
}) {
  const { summary, errors, warnings, executionTotal, groups, document } = preview;
  const type =
    summary.informationType === 1
      ? 'Base de precios'
      : summary.informationType === 2
        ? 'Presupuesto u obra'
        : 'Tipo no indicado';
  return (
    <>
      <Text>{`${type} · ${summary.version || '—'} · ${summary.charset || '—'}`}</Text>
      <Text
        variant="label"
        tone="muted"
      >{`${summary.chapters} capítulos · ${summary.items} partidas`}</Text>
      <Text
        variant="label"
        tone="muted"
      >{`${summary.measuredItems} con medición · ${summary.composedConcepts} descompuestos`}</Text>
      {target !== 'catalog' && executionTotal !== null ? (
        <Text>{`Total de ejecución (sin IVA): ${formatEuros(executionTotal)}`}</Text>
      ) : null}
      {target !== 'catalog' && summary.declaredTotal !== null ? (
        <Text
          variant="caption"
          tone="muted"
        >{`Declarado en el archivo: ${formatEuros(summary.declaredTotal)}`}</Text>
      ) : null}
      {errors.length ? (
        <Notice tone="danger" title="No se puede importar este archivo">
          {errors.slice(0, 12).map(({ message }, index) => (
            <Text key={index}>{message}</Text>
          ))}
          {errors.length > 12 ? <Text>{`Y ${errors.length - 12} errores más.`}</Text> : null}
        </Notice>
      ) : !document || !groups.some(({ items }) => items > 0) ? (
        <Notice accessible tone="danger" title="No hay partidas que importar">
          Elige otro archivo BC3.
        </Notice>
      ) : null}
      {warnings.length ? (
        <Notice tone="warning" title="Avisos del archivo">
          {warnings.slice(0, 12).map(({ message }, index) => (
            <Text key={index}>{message}</Text>
          ))}
          {warnings.length > 12 ? <Text>{`Y ${warnings.length - 12} avisos más.`}</Text> : null}
        </Notice>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[1] },
});
