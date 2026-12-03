import { expect, it } from 'vitest';
import { setupCohort, needsSetup } from '../src/setupEligibility';
import {
  addCatalogConcept,
  addChapter,
  createEmptyDocument,
} from '../../domain/src/construction-document';
import type { CatalogRecord } from '../../domain/src/catalog/record';

const cutoff = '2026-11-29T10:00:00.000Z';

it.each([
  ['Sun, 29 Nov 2026 10:00:00 GMT', cutoff, 'new'],
  ['2026-11-29T10:00:01.000Z', cutoff, 'new'],
  ['Sun, 29 Nov 2026 09:59:59 GMT', cutoff, 'legacy'],
  ['2026-11-29T09:59:59.999Z', cutoff, 'legacy'],
  [undefined, cutoff, 'unknown'],
  ['', cutoff, 'unknown'],
  ['nonsense', cutoff, 'unknown'],
  ['2026-11-29T10:00:00', cutoff, 'unknown'],
  ['2026-11-29T10:00:00Z', null, 'unknown'],
  ['2026-11-29T10:00:00Z', '2026-11-29', 'unknown'],
  ['2026-11-29T10:00:00Z', '2026-11-28T10:00:00', 'unknown'],
  ['2026-11-29T10:00:00Z', '2026-02-30T10:00:00Z', 'unknown'],
  ['2026-11-29T10:00:00.001Z', '2026-11-29T10:00:00.001Z', 'unknown'],
  ['Sun, 29 Nov 2026 10:00:00 GMT', '2026-11-29T10:00:00.001Z', 'unknown'],
] as const)(
  'uses the Auth sign-up instant %s and explicit UTC cutoff %s',
  (created, start, expected) => {
    expect(setupCohort(created, start)).toBe(expected);
  },
);

it.each([
  ['Sun, 29 Nov 2026 09:59:59 GMT', '2026-11-29T09:59:59.999Z', 'legacy'],
  ['Sun, 29 Nov 2026 10:00:00 GMT', '2026-11-29T10:00:00.001Z', 'new'],
] as const)(
  'uses the same whole-second cutoff for Auth web %s and native %s',
  (web, native, expected) => {
    expect(setupCohort(web, cutoff)).toBe(expected);
    expect(setupCohort(native, cutoff)).toBe(expected);
  },
);

const profile = { name: '', cif: '', address: '', phone: '', email: '' };
const emptyCatalog: CatalogRecord = {
  id: 'main',
  revision: 1,
  createdAt: '',
  updatedAt: '',
  document: createEmptyDocument('catalog'),
};
const { document, chapterId } = addChapter(emptyCatalog.document, 'Capítulo existente');
const emptyChapter = { ...emptyCatalog, document };
const zeroCatalog = {
  ...emptyCatalog,
  document: addCatalogConcept(document, chapterId, { description: 'Partida a cero', price: 0 })
    .document,
};
const server = { cohort: 'new', source: 'server', profile, catalog: emptyCatalog } as const;

it('allows a new account with a server-confirmed empty catalog even on its first device without a profile', () => {
  expect(needsSetup(server)).toBe(true);
  expect(needsSetup({ ...server, profile: null })).toBe(true);
  expect(needsSetup({ ...server, catalog: emptyChapter })).toBe(true);
});

it.each([
  { catalog: zeroCatalog },
  { profile: { ...profile, setup: { status: 'completed' } } },
  { profile: { ...profile, setup: { status: 'skipped' } } },
  { source: 'unknown' },
  { catalog: null },
  { cohort: 'legacy' },
  { cohort: 'legacy', profile: null },
  { cohort: 'unknown' },
] as const)(
  'does not open setup without server evidence of a new, empty, unsettled account: %j',
  (patch) => {
    expect(needsSetup({ ...server, ...patch })).toBe(false);
  },
);
