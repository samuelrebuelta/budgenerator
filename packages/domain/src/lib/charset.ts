/**
 * Legacy DOS code pages used by FIEBDC (850, 437) are not part of the WHATWG Encoding
 * standard, so `TextDecoder` cannot decode them. These tables map bytes 0x80–0xFF.
 */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
const CP850_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ';

const DOS_TABLES: Record<'850' | '437', string> = { '850': CP850_HIGH, '437': CP437_HIGH };

export type FiebdcCharset = 'ANSI' | '850' | '437' | 'UTF-8';

const WINDOWS_1252_EXTRA = new Map<number, number>([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

const ansiHigh = Array.from({ length: 128 }, (_, index) => String.fromCharCode(index + 0x80));
for (const [codePoint, byte] of WINDOWS_1252_EXTRA)
  ansiHigh[byte - 0x80] = String.fromCharCode(codePoint);
const WINDOWS_1252_HIGH = ansiHigh.join('');

function decodeUtf8(bytes: Uint8Array): string {
  const invalid = () => new TypeError('Secuencia UTF-8 no válida.');
  let index = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  let text = '';
  let chunk = '';
  while (index < bytes.length) {
    const first = bytes[index++]!;
    let codePoint = first;
    if (first >= 0x80) {
      let remaining: number;
      let minimum: number;
      if (first >= 0xc2 && first <= 0xdf) {
        remaining = 1;
        minimum = 0x80;
        codePoint = first & 0x1f;
      } else if (first >= 0xe0 && first <= 0xef) {
        remaining = 2;
        minimum = 0x800;
        codePoint = first & 0x0f;
      } else if (first >= 0xf0 && first <= 0xf4) {
        remaining = 3;
        minimum = 0x10000;
        codePoint = first & 0x07;
      } else throw invalid();
      if (index + remaining > bytes.length) throw invalid();
      while (remaining--) {
        const next = bytes[index++]!;
        if ((next & 0xc0) !== 0x80) throw invalid();
        codePoint = (codePoint << 6) | (next & 0x3f);
      }
      if (
        codePoint < minimum ||
        codePoint > 0x10ffff ||
        (codePoint >= 0xd800 && codePoint <= 0xdfff)
      )
        throw invalid();
    }
    chunk += String.fromCodePoint(codePoint);
    if (chunk.length >= 8192) {
      text += chunk;
      chunk = '';
    }
  }
  return text + chunk;
}

/** Decodes FIEBDC bytes without platform encoders. Throws on invalid UTF-8. */
export function decodeBytes(bytes: Uint8Array, charset: FiebdcCharset): string {
  if (charset === 'UTF-8') return decodeUtf8(bytes);
  const table = charset === 'ANSI' ? WINDOWS_1252_HIGH : DOS_TABLES[charset];
  let text = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    const slice = bytes.subarray(index, index + 8192);
    text += Array.from(slice, (byte) =>
      byte < 0x80 ? String.fromCharCode(byte) : table[byte - 0x80]!,
    ).join('');
  }
  return text;
}

/** Reports unencodable characters, optionally emitting their Windows-1252 replacements. */
export function inspectWindows1252(text: string, emit?: (byte: number) => void): string[] {
  const replaced = new Set<string>();
  for (const character of text) {
    const codePoint = character.codePointAt(0)!;
    const byte =
      WINDOWS_1252_EXTRA.get(codePoint) ??
      (codePoint < 0x80 || (codePoint >= 0xa0 && codePoint <= 0xff) ? codePoint : undefined);
    if (byte === undefined) {
      replaced.add(character);
      emit?.(0x3f);
    } else emit?.(byte);
  }
  return [...replaced];
}

/** Characters outside Windows-1252 become `?` and are reported for the export warning. */
export function encodeWindows1252(text: string): { bytes: Uint8Array; replaced: string[] } {
  const bytes: number[] = [];
  const replaced = inspectWindows1252(text, (byte) => bytes.push(byte));
  return { bytes: new Uint8Array(bytes), replaced };
}
