import type { StarterTrade } from './trades.js';

export interface StarterItem {
  code: string;
  summary: string;
  unit: string;
  /** Unit price in euros, excluding VAT. */
  price: number;
  /** Unit cost in euros, excluding VAT. */
  cost: number;
  /** Scope of the item, exported as BC3 concept text. */
  longText?: string;
  /** Editorial measurement criterion, not a measured quantity or a BC3 measurement record. */
  measurement?: string;
  sourceIds: readonly string[];
}

export interface StarterChapter {
  id: string;
  code: string;
  name: string;
  items: readonly StarterItem[];
}

export interface StarterDataset {
  kind: 'demo' | 'official';
  version: number;
  /** Market reference for official releases; edition date for demo. */
  reference: string;
  trades: readonly StarterTrade[];
  chapters: readonly StarterChapter[];
}

export const DEMO_STARTER_CATALOG_VERSION = 1;
export const DEMO_STARTER_CATALOG_REFERENCE = '2026-11-29';
/** Fixed test cohort shared by clients. It has no effect outside an authorized demo. */
export const DEMO_SETUP_AUTO_FROM_UTC = '2026-11-29T00:00:00Z';
export const DEMO_STARTER_CATALOG_NOTICE =
  'Precios de ejemplo sin IVA. Solo para pruebas; no usar para presupuestar';
