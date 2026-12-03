import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// QA snapshot of the three BG-015 pilot illustrations, not the full trade taxonomy.
const trades = ['electricidad', 'carpinteria-madera', 'reformas-integrales'];
const source = new URL('../src/shared/assets/trades/', import.meta.url);
const output = new URL('../apps/mobile/assets/trades/', import.meta.url);
const check = process.argv.includes('--check');

if (!check) await mkdir(output, { recursive: true });
for (const trade of trades) {
  const svg = await readFile(new URL(`${trade}.svg`, source));
  for (const scale of [1, 2, 3]) {
    const name = `${trade}${scale === 1 ? '' : `@${scale}x`}.png`;
    const target = new URL(name, output);
    const png = await sharp(svg, { density: 72 * scale })
      .png()
      .toBuffer();
    if (check) {
      const current = await readFile(target).catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!current?.equals(png)) {
        console.error(
          `${fileURLToPath(target)}: falta o está desactualizado. Ejecuta node scripts/build-trade-images.mjs.`,
        );
        process.exitCode = 1;
      }
    } else {
      await writeFile(target, png);
    }
  }
}
