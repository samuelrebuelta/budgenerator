import { isBrowserDisconnected, networkStore } from '@bg/app-core/network';
import { sessionRevision } from '@bg/app-core/session';
import { prepareBc3CatalogImport } from '@bg/domain/bc3/importPreview';
import { UserFacingError } from '@bg/domain/lib/errors';
import { RevisionConflictError } from '@bg/firebase-api/storedDocument';
import { useCatalogStore } from '../../state/stores';
import {
  Bc3Import,
  type Bc3ImportDestination,
  type Bc3ImportRecovery,
} from '../bc3-import/Bc3Import';
import { countLabel } from './model';

const stale = 'El catálogo ha cambiado. Recárgalo y vuelve a seleccionar el archivo.';

function captureCatalog(uid: string): Bc3ImportDestination | null {
  const { record, conflict } = useCatalogStore.getState();
  if (!record || conflict) return null;
  const { document } = record;
  const snapshot = {
    uid,
    sessionRevision: sessionRevision(),
    recordId: record.id,
    revision: record.revision,
  };
  const isCurrent = () => {
    const live = useCatalogStore.getState();
    return (
      live.record === record &&
      live.record.document === document &&
      live.record.id === snapshot.recordId &&
      live.record.revision === snapshot.revision &&
      !live.conflict
    );
  };

  return {
    isCurrent,
    async confirm(preview, selected) {
      const prepared = prepareBc3CatalogImport(
        preview,
        selected,
        snapshot,
        isCurrent() ? snapshot : null,
      );
      if (prepared.kind !== 'ready') throw new UserFacingError(stale);
      if (isBrowserDisconnected() || !networkStore.getState().online)
        throw new UserFacingError(
          'Conéctate para importar. Después vuelve a seleccionar el archivo.',
        );

      const { addedConcepts, addedParts } = await useCatalogStore
        .getState()
        .importDocument(prepared.document, prepared.request);
      if (!addedConcepts && !addedParts) return 'El archivo no añade cambios al catálogo.';
      return `Se añadieron ${countLabel(addedConcepts, 'partida', 'partidas')} y ${countLabel(addedParts, 'capítulo', 'capítulos')}.`;
    },
  };
}

const recovery: Bc3ImportRecovery = {
  matches: (error) => error instanceof RevisionConflictError,
  message: stale,
  label: 'Recargar catálogo',
  async reload(uid, assertActive) {
    if (isBrowserDisconnected() || !networkStore.getState().online)
      throw new UserFacingError('Conéctate para recargar el catálogo.');
    await useCatalogStore.getState().reloadBc3Catalog(uid, assertActive);
  },
};

export function CatalogBc3Import({ uid, disabled }: { uid: string; disabled: boolean }) {
  return (
    <Bc3Import
      uid={uid}
      target="catalog"
      disabled={disabled}
      confirmLabel="Añadir al catálogo"
      captureDestination={captureCatalog}
      recovery={recovery}
    />
  );
}
