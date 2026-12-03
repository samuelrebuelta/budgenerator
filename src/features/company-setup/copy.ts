import {
  DEMO_STARTER_CATALOG_NOTICE,
  type StarterDataset,
} from '@bg/domain/catalog/starter/version';

export const setupLabels = {
  welcome: 'Bienvenida',
  trades: 'Tus oficios',
  review: 'Precios propuestos',
  summary: 'Resumen',
};

export function setupCount(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function priceNotice(dataset: StarterDataset) {
  if (dataset.kind === 'demo') {
    const [year, month, day] = dataset.reference.split('-');
    if (dataset.version === 2)
      return `Precios de prueba · no usar para presupuestar. Sin IVA. Edición demo v2 del ${day}/${month}/${year}.`;
    return `${DEMO_STARTER_CATALOG_NOTICE}. Edición demo del ${day}/${month}/${year}.`;
  }
  return `Precios orientativos sin IVA (referencia ${dataset.reference}). Revísalos antes de presupuestar.`;
}
