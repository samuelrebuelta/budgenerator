import type { ImageSourcePropType } from 'react-native';

// Metro resolves density variants from literal requires (scripts/build-trade-images.mjs).
/* eslint-disable @typescript-eslint/no-require-imports */
const images: ReadonlyMap<string, ImageSourcePropType> = new Map([
  ['electricidad', require('../../../assets/trades/electricidad.png')],
  ['carpinteria-madera', require('../../../assets/trades/carpinteria-madera.png')],
  ['reformas-integrales', require('../../../assets/trades/reformas-integrales.png')],
]);
/* eslint-enable @typescript-eslint/no-require-imports */

export function tradeImage(id: string): ImageSourcePropType | undefined {
  return images.get(id);
}
