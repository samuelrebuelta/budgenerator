// Vite exposes either the demo binding or an empty implementation, never both.
import { readStarterDataset } from 'virtual:starter-dataset';

export { readStarterDataset };

// The build hint removes the path from off bundles. The effective binding still decides access.
export const setupRoutePath =
  import.meta.env.VITE_STARTER_RELEASE_MODE === 'demo' && readStarterDataset() ? '/setup' : null;

export function starterCatalogEntry(from: 'catalog' | 'help') {
  return setupRoutePath ? `${setupRoutePath}?mode=manual&from=${from}` : null;
}
