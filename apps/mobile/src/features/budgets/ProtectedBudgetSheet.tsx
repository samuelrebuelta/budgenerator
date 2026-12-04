import { use, useCallback, useState, useSyncExternalStore, type ContextType } from 'react';
import { Alert } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRoute, useRouter } from 'expo-router';
import { useStore } from 'zustand';
import { hasBc3Items } from '@bg/domain/bc3/importPreview';
import { budgetView } from '@bg/domain/budget/record';
import { catalogView } from '@bg/domain/catalog/record';
import {
  addChapter,
  addItem,
  appendChapters,
  applyCatalogConcept,
  removeNode,
  renameChapter,
  updateItem,
} from '@bg/domain/construction-document';
import { toUserMessage, UserFacingError } from '@bg/domain/lib/errors';
import { useCatalogStore } from '../../state/stores';
import { LoadingScreen } from '../../ui';
import { ChapterSheet } from './ChapterSheet';
import { useBudgetFocus } from './editing';
import { ItemSheet } from './ItemSheet';
import { ProtectedBudgetSheetUnavailable } from './ProtectedBudgetSheetUnavailable';
import {
  matchesSheet,
  ProtectedSheetScope,
  type ProtectedDocumentEdit,
  type ProtectedSheetGrant,
  type SheetLocation,
} from './protectedSheetScope';
import { StructureSheet } from './StructureSheet';

type Scope = NonNullable<ContextType<typeof ProtectedSheetScope>>;
type Kind = SheetLocation['kind'];

export function ProtectedBudgetSheet({ kind }: { kind: Kind }) {
  const scope = use(ProtectedSheetScope);
  if (!scope) return <ProtectedBudgetSheetUnavailable />;
  return <ScopedSheet scope={scope} kind={kind} />;
}

function ScopedSheet({ scope, kind }: { scope: Scope; kind: Kind }) {
  const params = useLocalSearchParams();
  const grant = useStore(scope);
  if (grant?.location.kind !== kind || !matchesSheet(grant, params))
    return <ProtectedBudgetSheetUnavailable />;
  return <AuthorizedSheet grant={grant} />;
}

function AuthorizedSheet({ grant }: { grant: ProtectedSheetGrant }) {
  const { key } = useRoute();
  const [authorized, setAuthorized] = useState<boolean>();
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let claimed = false;
      void Promise.resolve().then(() => {
        if (!active) return;
        claimed = grant.isCurrent(key);
        setAuthorized(claimed);
      });
      return () => {
        active = false;
        setAuthorized(undefined);
        if (claimed) grant.leave();
      };
    }, [grant, key]),
  );
  if (authorized === undefined) return <LoadingScreen message="Abriendo la hoja del borrador…" />;
  return authorized ? <GrantedSheet grant={grant} /> : <ProtectedBudgetSheetUnavailable />;
}

function GrantedSheet({ grant }: { grant: ProtectedSheetGrant }) {
  const router = useRouter();
  const { key } = useRoute();
  const captureFocus = useBudgetFocus(key);
  const record = useStore(grant.record);
  const write = useSyncExternalStore(grant.subscribeAccess, grant.canWrite);
  const catalogRecord = useCatalogStore((state) => state.record);
  const [snapshot] = useState(() => ({
    budget: budgetView(record),
    parts: catalogRecord ? catalogView(catalogRecord).parts : [],
    catalogRecord,
  }));

  const budget = budgetView(record);
  const { location } = grant;
  const captureConfirmation = () => {
    const focused = captureFocus();
    return {
      isCurrent: () =>
        focused() && grant.isCurrent(key) && grant.canWrite() && grant.record.getState() === record,
    };
  };
  const close = () => {
    if (captureFocus()() && grant.isCurrent(key)) router.back();
  };
  const mutate = (operation: ProtectedDocumentEdit) => {
    const confirmation = captureConfirmation();
    if (!confirmation.isCurrent()) return false;
    try {
      if (
        grant.mutate((document) => {
          const next = operation(document);
          if (!hasBc3Items(next))
            throw new UserFacingError('El borrador debe tener al menos una partida.');
          return next;
        })
      )
        return true;
      if (confirmation.isCurrent())
        Alert.alert(
          'Cambio sin guardar',
          'No se ha podido guardar el cambio en el borrador de este dispositivo.',
        );
    } catch (error) {
      if (confirmation.isCurrent())
        Alert.alert(
          'Cambio sin guardar',
          toUserMessage(error, 'Revisa el cambio y vuelve a intentarlo.'),
        );
    }
    return false;
  };

  if (!write) return <ProtectedBudgetSheetUnavailable />;
  switch (location.kind) {
    case 'chapter':
      return (
        <ChapterSheet
          chapterId={location.chapterId}
          budget={budget}
          catalogRecord={catalogRecord}
          close={close}
          captureConfirmation={captureConfirmation}
          addWorkItem={(name, partId) => {
            if (partId && useCatalogStore.getState().record !== catalogRecord) return false;
            return mutate((document) => {
              const added = addChapter(document, name, partId ? { catalogChapterId: partId } : {});
              return addItem(added.document, added.chapterId).document;
            });
          }}
          renameWorkItem={(id, name) => mutate((document) => renameChapter(document, id, name))}
          removeWorkItem={(id) => mutate((document) => removeNode(document, id))}
        />
      );
    case 'item':
      return (
        <ItemSheet
          chapterId={location.chapterId}
          itemId={location.itemId}
          budget={budget}
          readOnly={false}
          catalogRecord={catalogRecord}
          close={close}
          captureConfirmation={captureConfirmation}
          updateTask={(_chapter, id, patch) =>
            mutate((document) => updateItem(document, id, patch))
          }
          removeTask={(_chapter, id) => mutate((document) => removeNode(document, id))}
          applyCatalogConcept={(id, conceptId, partId) => {
            if (catalogRecord && useCatalogStore.getState().record === catalogRecord)
              mutate((document) =>
                applyCatalogConcept(document, id, catalogRecord.document, conceptId, partId),
              );
          }}
        />
      );
    case 'structure':
      return (
        <StructureSheet
          snapshot={snapshot}
          stale={snapshot.budget !== budget || snapshot.catalogRecord !== catalogRecord}
          close={close}
          captureConfirmation={captureConfirmation}
          appendStructure={(chapters) => {
            if (useCatalogStore.getState().record !== snapshot.catalogRecord) return false;
            return mutate((document) =>
              appendChapters(document, chapters, snapshot.catalogRecord?.document),
            );
          }}
        />
      );
  }
}
