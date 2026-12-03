import { createContext } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { BudgetRecord } from '@bg/domain/budget/record';
import type { ConstructionDocument } from '@bg/domain/construction-document';

export type SheetLocation =
  | { kind: 'chapter'; chapterId?: string }
  | { kind: 'item'; chapterId: string; itemId: string }
  | { kind: 'structure' };

export type ProtectedDocumentEdit = (document: ConstructionDocument) => ConstructionDocument;

export interface ProtectedSheetGrant {
  location: SheetLocation;
  params: Record<string, string>;
  record: StoreApi<BudgetRecord>;
  isCurrent(routeKey: string): boolean;
  canWrite(): boolean;
  subscribeAccess(listener: () => void): () => void;
  mutate(edit: ProtectedDocumentEdit): boolean;
  leave(): void;
}

export function createProtectedSheetScope() {
  return createStore<ProtectedSheetGrant | null>()(() => null);
}

export const ProtectedSheetScope = createContext<ReturnType<
  typeof createProtectedSheetScope
> | null>(null);

export function matchesSheet(grant: ProtectedSheetGrant, params: object) {
  return (
    Object.keys(params).length === Object.keys(grant.params).length &&
    Object.entries(grant.params).every(
      ([key, value]) => (params as Record<string, unknown>)[key] === value,
    )
  );
}
