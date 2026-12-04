import { useCallback, useRef } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect, useNavigation } from 'expo-router';
import { getAuth } from '@react-native-firebase/auth';
import { isSessionCurrent, sessionRevision, sessionUid } from '@bg/app-core/session';
import {
  activeRecord,
  type BudgetState,
  type OrdinaryDraftReplacement,
} from '@bg/app-core/stores/budget';
import { budgetView, type BudgetRecord } from '@bg/domain/budget/record';
import { toUserMessage } from '@bg/domain/lib/errors';
import type { Budget } from '@bg/domain/types';
import { useBudgetStore } from '../../state/stores';
import { allowSavedMutation } from './offline';

export const DRAFT_ID = 'new';

/** Native callbacks belong to one focus period, even if the screen is mounted behind a sheet. */
export function useBudgetFocus(routeScope?: string) {
  const navigation = useNavigation<{ isFocused(): boolean }>();
  const focus = useRef<symbol | null>(null);
  useFocusEffect(
    useCallback(() => {
      focus.current = Symbol(routeScope);
      return () => {
        focus.current = null;
      };
    }, [routeScope]),
  );
  return useCallback(() => {
    const generation = focus.current;
    return () => generation !== null && focus.current === generation && navigation.isFocused();
  }, [navigation]);
}

export interface BudgetConfirmation {
  isCurrent(): boolean;
  sameSession(): boolean;
}

export function useBudgetConfirmation(routeScope?: string) {
  const captureFocus = useBudgetFocus(routeScope);
  return (id: string, activeOnly: boolean): BudgetConfirmation => {
    const revision = sessionRevision();
    const uid = sessionUid();
    const focused = captureFocus();
    const read = () => {
      const state = useBudgetStore.getState();
      return activeOnly ? activeEditorRecord(state, id) : editorRecord(state, id);
    };
    const target = read();
    const sameSession = () =>
      !!uid && isSessionCurrent(uid, revision) && getAuth().currentUser?.uid === uid && focused();
    return {
      sameSession,
      isCurrent: () => {
        if (!target || !sameSession()) return false;
        const current = read();
        return id === DRAFT_ID
          ? current === target
          : current?.revision === target.revision && current.document === target.document;
      },
    };
  };
}

type EditorState = Pick<BudgetState, 'draft' | 'records' | 'activeBudgetId'>;

function editorRecord(state: EditorState, id: string) {
  return id === DRAFT_ID
    ? (state.draft ?? undefined)
    : state.records.find((record) => record.id === id);
}

export function activeEditorRecord(state: EditorState, id: string) {
  const target = editorRecord(state, id);
  return activeRecord(state) === target ? target : undefined;
}

/** Budget open in the editor: the draft for `new`, otherwise the saved record. */
export function useEditorRecord(budgetId: string): BudgetRecord | undefined {
  return useBudgetStore((state) => editorRecord(state, budgetId));
}

/** Derived view (`budgetView`, memoized per record) of the record the store edits. */
export function useActiveBudget(budgetId: string): Budget | undefined {
  return useBudgetStore((state) => {
    const record = activeEditorRecord(state, budgetId);
    return record ? budgetView(record) : undefined;
  });
}

/** Accepted or converted budgets are a read-only reference of the accepted offer (web). */
export function isReadOnly(record: Pick<BudgetRecord, 'acceptedAt' | 'projectId'> | undefined) {
  return !!record?.acceptedAt || !!record?.projectId;
}

/**
 * Applies an edit through the shared store (`updateTask`, `addWorkItem`…). A saved budget is only
 * edited online (D4: the change would be a `WriteQueue` write); a draft is local until saved. The
 * store rejects edits that break the BC3 invariants with a message, shown as an alert.
 */
export function runEdit<T>(isDraft: boolean, edit: () => T): T | undefined {
  if (!isDraft && !allowSavedMutation()) return undefined;
  try {
    return edit();
  } catch (error) {
    Alert.alert(
      'Revisa el presupuesto',
      toUserMessage(error, 'No se ha podido aplicar el cambio.'),
    );
    return undefined;
  }
}

/** Approval belongs to these exact local bytes and this editor/focus, not just the destination. */
export function confirmDraftReplacement(
  apply: (proof?: OrdinaryDraftReplacement) => void,
  onError: (message: string) => void,
  isCurrent: () => boolean,
  confirmLegacy = false,
) {
  try {
    const proof = useBudgetStore.getState().inspectOrdinaryReplacement();
    const commit = () => {
      if (!isCurrent()) return;
      try {
        apply(proof);
      } catch (error) {
        onError(toUserMessage(error, 'No se ha podido abrir el borrador local.'));
      }
    };
    if (proof?.needsReplacement ?? confirmLegacy) {
      Alert.alert(
        '¿Reemplazar el borrador?',
        'Los cambios del presupuesto sin guardar se perderán.',
        [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Reemplazar borrador', onPress: commit },
        ],
      );
    } else commit();
  } catch (error) {
    onError(toUserMessage(error, 'No se pudo comprobar el borrador de este dispositivo.'));
  }
}
