import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeBytes, encodeWindows1252 } from '../src/lib/charset';

afterEach(() => vi.unstubAllGlobals());

describe('portable FIEBDC encodings', () => {
  it.each([
    ['ANSI', '€›Ÿ'],
    ['850', 'Çøƒ'],
    ['437', 'Ç¢ƒ'],
  ] as const)('maps discriminating bytes in %s without TextDecoder', (charset, text) => {
    vi.stubGlobal('TextDecoder', undefined);
    expect(decodeBytes(Uint8Array.of(0x80, 0x9b, 0x9f), charset)).toBe(text);
  });

  it('encodes ANSI punctuation and deduplicates replacement warnings', () => {
    expect(encodeWindows1252('€ “ñ” 🙂🙂')).toEqual({
      bytes: Uint8Array.of(0x80, 0x20, 0x93, 0xf1, 0x94, 0x20, 0x3f, 0x3f),
      replaced: ['🙂'],
    });
  });

  it('decodes UTF-8 boundaries and strips only a complete initial BOM without TextDecoder', () => {
    vi.stubGlobal('TextDecoder', undefined);
    expect(
      decodeBytes(
        Uint8Array.of(
          0xef,
          0xbb,
          0xbf,
          0x41,
          0xc2,
          0x80,
          0xe0,
          0xa0,
          0x80,
          0xed,
          0x9f,
          0xbf,
          0xf4,
          0x8f,
          0xbf,
          0xbf,
        ),
        'UTF-8',
      ),
    ).toBe('A\u0080\u0800\uD7FF\u{10FFFF}');
    expect(decodeBytes(Uint8Array.of(0xef, 0xa0, 0x80, 0x41), 'UTF-8')).toBe('\uF800A');
    expect(decodeBytes(Uint8Array.of(0x41, 0xef, 0xbb, 0xbf), 'UTF-8')).toBe('A\uFEFF');
  });

  it.each(
    [
      [0x80],
      [0xc0, 0xaf],
      [0xe0, 0x80, 0xaf],
      [0xf0, 0x80, 0x80, 0xaf],
      [0xed, 0xa0, 0x80],
      [0xed, 0xbf, 0xbf],
      [0xf4, 0x90, 0x80, 0x80],
      [0xf5, 0x80, 0x80, 0x80],
      [0xc2],
      [0xef, 0xbb],
      [0xf0, 0x9f, 0x99],
      [0xe3, 0x81, 0x41],
      [0xff],
    ].map((bytes) => [bytes]),
  )('rejects invalid UTF-8 bytes %j', (bytes) => {
    vi.stubGlobal('TextDecoder', undefined);
    expect(() => decodeBytes(Uint8Array.from(bytes!), 'UTF-8')).toThrow(/UTF-8/);
  });

  it('matches the WHATWG Windows-1252 table including the five C1 control positions', () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const expected = new TextDecoder('windows-1252').decode(bytes);
    vi.stubGlobal('TextDecoder', undefined);
    expect(decodeBytes(bytes, 'ANSI')).toBe(expected);
  });
});
