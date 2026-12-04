import { it, expect } from 'vitest';
import { buildSharedBudget, sharedBudgetView } from '../src/budget/publicBudget';
import {
  createConcept,
  toPublicContent,
  updateBusiness,
  updateItem,
} from '../src/construction-document/index';
import { budgetRecord } from './fixtures';

const company = { name: 'Estudio', cif: 'B1', address: 'Calle', phone: '600', email: 'a@b.es' };

it('allowlists public fields and strips costs, catalog links and breakdowns', () => {
  const record = budgetRecord('a', { sourceLeadId: 'private-lead-id' });
  const node = record.document.tree[0]!.children[0]!;
  const concept = record.document.concepts[node.conceptId]!;
  concept.source = { catalogConceptId: 'private-concept-id', catalogChapterId: 'private-part-id' };
  const shared = buildSharedBudget(record, company, 'alice', 0);
  const serialized = JSON.stringify(shared);
  expect(serialized).not.toContain('cost');
  expect(serialized).not.toContain('private-lead-id');
  expect(serialized).not.toContain('private-part-id');
  expect(serialized).not.toContain('private-concept-id');
  expect(shared).toMatchObject({ schemaVersion: 3, ownerUid: 'alice', expiresAt: 30 * 86400000 });
  expect(sharedBudgetView(shared).workItems[0]!.tasks[0]).toMatchObject({
    description: 'Pintura de paredes',
    quantity: 2.5,
    unit: 'm2',
    price: 10.75,
  });
});

it('bakes a private surcharge into prices and keeps an explicit customer discount', () => {
  const record = budgetRecord();
  record.document = updateBusiness(record.document, {
    adjustment: { multiplier: 1.2, reason: 'Private overhead' },
  });
  const surcharged = buildSharedBudget(record, company, 'alice');
  expect(JSON.stringify(surcharged)).not.toContain('Private overhead');
  expect(sharedBudgetView(surcharged).workItems[0]!.tasks[0]!.price).toBe(12.9);
  record.document = updateBusiness(record.document, {
    adjustment: { multiplier: 0.9, reason: 'Descuento cliente' },
  });
  expect(sharedBudgetView(buildSharedBudget(record, company, 'alice')).adjustment).toEqual({
    multiplier: 0.9,
    reason: 'Descuento cliente',
  });
});

it('refuses to publish incomplete budgets', () => {
  const record = budgetRecord();
  const node = record.document.tree[0]!.children[0]!;
  record.document = updateItem(record.document, node.id, { quantity: 0 });
  expect(() => buildSharedBudget(record, company, 'alice')).toThrow(/partidas vacías/);
});

it('blocks a labelled legacy vector and derives the adjusted public price after an explicit edit', () => {
  const record = budgetRecord();
  record.document = updateBusiness(record.document, {
    adjustment: { multiplier: 1.2, reason: '' },
  });
  const document = record.document;
  document.header.priceLabels = [' cOsTo ', 'VENTA'];
  const concept = document.concepts[document.tree[0]!.children[0]!.conceptId]!;
  delete concept.priceLabels;
  delete concept.priceEvidence;
  Object.assign(concept, { prices: ['987654.32', '25'], cost: '987654.32' });
  const original = structuredClone(document);
  expect(() => buildSharedBudget(record, company, 'alice')).toThrow(/revisa el precio/i);
  const edited = updateItem(document, document.tree[0]!.children[0]!.id, { price: 25 });
  const shared = buildSharedBudget({ ...record, document: edited }, company, 'alice');
  expect(shared.content).not.toMatch(/987654\.32|costo|priceLabels":\["/i);
  expect(sharedBudgetView(shared).workItems[0]!.tasks[0]!.price).toBe(30);
  expect(document).toEqual(original);

  const equal = updateItem(edited, document.tree[0]!.children[0]!.id, { cost: 25 });
  expect(
    sharedBudgetView(buildSharedBudget({ ...record, document: equal }, company, 'alice'))
      .workItems[0]!.tasks[0]!.price,
  ).toBe(30);
});

it('blocks public snapshots when a component has lost its price provenance', () => {
  const record = budgetRecord();
  const concept = record.document.concepts[record.document.tree[0]!.children[0]!.conceptId]!;
  concept.prices = [];
  delete concept.priceEvidence;
  concept.decomposition = [{ conceptId: 'c99', factor: '1', yield: '2' }];
  record.document.concepts.c99 = createConcept('c99', 'COMP', { prices: ['987654.32', '25'] });
  expect(() => toPublicContent(record.document)).toThrow(/revisa el precio o reimporta/i);
  expect(() => buildSharedBudget(record, company, 'alice')).toThrow(
    /revisa el precio o reimporta/i,
  );
});
