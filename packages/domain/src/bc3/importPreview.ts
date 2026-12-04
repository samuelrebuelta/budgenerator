import { isChapterNode } from '../construction-document/invariants.js';
import { documentTotals } from '../construction-document/projection.js';
import type { ConstructionDocument, FiebdcNode } from '../construction-document/types.js';
import type { Bc3ParseResult } from './parse.js';

/** Projects the local parse result without reading files or consulting platform state. */
export function buildBc3ImportPreview({ document, diagnostics, summary }: Bc3ParseResult) {
  const errors = diagnostics.filter(({ severity }) => severity === 'error');
  const warnings = diagnostics.filter(({ severity }) => severity === 'warning');
  if (!document) return { document, summary, errors, warnings, groups: [], executionTotal: null };

  const totals = documentTotals(document);
  const countItems = (node: FiebdcNode): number =>
    isChapterNode(node, document.concepts[node.conceptId])
      ? node.children.reduce((sum, child) => sum + countItems(child), 0)
      : 1;

  const groups = document.tree.map((node) => {
    const concept = document.concepts[node.conceptId];
    const chapter = isChapterNode(node, concept);
    return {
      id: node.id,
      name: (chapter ? concept?.summary || concept?.code : concept?.summary) ?? '',
      chapter,
      items: countItems(node),
      amount: totals.nodes.get(node.id)?.rawAmount ?? 0,
    };
  });
  return {
    document,
    summary,
    errors,
    warnings,
    groups,
    executionTotal: totals.valid ? totals.raw : null,
  };
}

export type Bc3ImportPreview = ReturnType<typeof buildBc3ImportPreview>;

export function hasBc3Items(document: ConstructionDocument): boolean {
  const hasItems = (nodes: readonly FiebdcNode[]): boolean =>
    nodes.some((node) =>
      isChapterNode(node, document.concepts[node.conceptId]) ? hasItems(node.children) : true,
    );
  return hasItems(document.tree);
}

export function hasSelectedBc3Items(
  preview: Bc3ImportPreview,
  selectedRootIds: ReadonlySet<string>,
): boolean {
  return preview.groups.some(({ id, items }) => items > 0 && selectedRootIds.has(id));
}

export interface Bc3CatalogSnapshot {
  uid: string;
  sessionRevision: number;
  recordId: string;
  revision: number;
}

type Bc3CatalogSelection =
  | { kind: 'ready'; document: ConstructionDocument; request: { expectedRevision: number } }
  | { kind: 'invalid-preview' | 'stale-catalog' | 'invalid-selection' };

/** Checks a review snapshot and prunes root occurrences without discarding dependencies. */
export function prepareBc3CatalogImport(
  preview: Bc3ImportPreview,
  selectedRootIds: ReadonlySet<string>,
  captured: Bc3CatalogSnapshot,
  current: Bc3CatalogSnapshot | null,
): Bc3CatalogSelection {
  const source = preview.document;
  if (source?.kind !== 'catalog' || preview.errors.length) return { kind: 'invalid-preview' };
  if (
    !current ||
    current.uid !== captured.uid ||
    current.sessionRevision !== captured.sessionRevision ||
    current.recordId !== captured.recordId ||
    current.revision !== captured.revision
  )
    return { kind: 'stale-catalog' };

  const tree = source.tree.filter(({ id }) => selectedRootIds.has(id));
  if (tree.length !== selectedRootIds.size || !hasSelectedBc3Items(preview, selectedRootIds))
    return { kind: 'invalid-selection' };
  return {
    kind: 'ready',
    document: tree.length === source.tree.length ? source : { ...source, tree },
    request: { expectedRevision: captured.revision },
  };
}
