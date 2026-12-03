import { useCallback } from 'react';
import { sessionRevision } from '@bg/app-core/session';
import { syncStore } from '@bg/app-core/sync';
import type { BudgetRecord } from '@bg/domain/budget/record';
import type { TemplateRecord } from '@bg/firebase-api/template';
import { useBudgetStore, useCatalogStore, useTemplateStore } from '../../state/stores';
import { getBc3CopyBinding } from './binding';
import type { Bc3CopySource } from './Bc3CopyAction';

function Bc3CopyEntry({ source }: { source: Bc3CopySource }) {
  const binding = getBc3CopyBinding();
  if (!binding) return null;
  // Metro keeps this literal require lazy: OFF must not evaluate the export UI.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Bc3CopyAction } = require('./Bc3CopyAction') as typeof import('./Bc3CopyAction');
  return <Bc3CopyAction binding={binding} source={source} />;
}

function hasPendingOrFailedWrite(key: string) {
  const job = syncStore.getState().jobs[key];
  return job?.pending || Boolean(job?.error);
}

function withSync(subscribe: (listener: () => void) => () => void) {
  return (listener: () => void) => {
    const unsubscribeRecord = subscribe(listener);
    const unsubscribeSync = syncStore.subscribe(listener);
    return () => {
      unsubscribeRecord();
      unsubscribeSync();
    };
  };
}

const subscribeCatalog = withSync(useCatalogStore.subscribe);
const subscribeBudget = withSync(useBudgetStore.subscribe);

const readCatalog: Bc3CopySource['readRecord'] = ({ uid }) => {
  const { record, conflict, bc3ExportBlock } = useCatalogStore.getState();
  if (!record || conflict) return null;
  const revision = sessionRevision();
  const key = `${uid}/${record.id}`;
  if (
    (bc3ExportBlock?.uid === uid &&
      bc3ExportBlock.sessionRevision === revision &&
      bc3ExportBlock.catalogId === record.id) ||
    hasPendingOrFailedWrite(`catalog:${key}`) ||
    hasPendingOrFailedWrite(`catalog-bc3:${revision}:${key}`)
  )
    return null;
  return record;
};

export function CatalogBc3CopyAction({ resolving }: { resolving: boolean }) {
  if (resolving) return null;
  return (
    <Bc3CopyEntry
      source={{ kind: 'catalog', readRecord: readCatalog, subscribe: subscribeCatalog }}
    />
  );
}

export function BudgetBc3CopyAction({ record }: { record: BudgetRecord }) {
  const readRecord = useCallback<Bc3CopySource['readRecord']>(
    ({ uid }) => {
      const { records, activeBudgetId, draft, conflicts } = useBudgetStore.getState();
      if (
        record.id === 'new' ||
        draft ||
        activeBudgetId !== record.id ||
        conflicts.includes(record.id) ||
        hasPendingOrFailedWrite(`budget:${uid}/${record.id}`)
      )
        return null;
      const live = records.find(({ id }) => id === record.id);
      return live === record ? live : null;
    },
    [record],
  );
  return <Bc3CopyEntry source={{ kind: 'budget', readRecord, subscribe: subscribeBudget }} />;
}

export function TemplateBc3CopyAction({ record }: { record: TemplateRecord }) {
  const readRecord = useCallback<Bc3CopySource['readRecord']>(() => {
    const live = useTemplateStore.getState().templates.find(({ id }) => id === record.id);
    return live === record ? live : null;
  }, [record]);
  return (
    <Bc3CopyEntry
      source={{ kind: 'template', readRecord, subscribe: useTemplateStore.subscribe }}
    />
  );
}
