import { defaultSettings } from './factory.js';
import type { FiebdcSettings } from './types.js';

const SETTINGS_FIELDS = [
  [1, [9]],
  [3, [13, 14, 15]],
] as const;

function readGroups(raw: string, widths: readonly number[]) {
  const values = raw.split('\\');
  if (values.at(-1) === '') values.pop();
  const width = widths.find(
    (size) =>
      values.length % size === 0 &&
      values.every((value, i) =>
        (i + 1) % size === 0
          ? /^(?:[A-Z]{3})?$/i.test(value.trim())
          : /^(?:-?\d+)?$/.test(value.trim()),
      ),
  );
  return width && values.length ? { values, width } : null;
}

/** Detects layouts we can carry forward without guessing the currency or column boundaries. */
export function hasSupportedSettingsColumns(record: string): boolean {
  const fields = record.split('|');
  return (
    SETTINGS_FIELDS.every(([field, widths]) => {
      const raw = fields[field] ?? '';
      if (!raw.replace(/[\\\s]/g, '')) return true;
      const groups = readGroups(raw, widths);
      return (
        !!groups &&
        groups.values.every(
          (value, index) => (index + 1) % groups.width === 0 || Math.abs(Number(value.trim())) <= 8,
        )
      );
    }) &&
    /^\d*$/.test((fields[4] ?? '').trim()) &&
    fields.slice(5).every((field) => !field.trim())
  );
}

/** Reads the effective column using the existing BC3 decimal interpretation. */
export function readSettingsColumnMetadata(
  record: string,
): Pick<FiebdcSettings, 'currency' | 'decimals'> {
  const fields = record.split('|');
  const defaults = defaultSettings();
  const classic = readGroups(fields[1] ?? '', SETTINGS_FIELDS[0][1]);
  const modern = readGroups(fields[3] ?? '', SETTINGS_FIELDS[1][1]);
  // A blank DN is still field 1 of the validated nine-field group, not a prefix.
  const first = classic?.values ?? [];
  const third = modern?.values ?? [];
  // The full 2020/2024 group has two reserved slots. Keep the existing mapping
  // for previously supported compact variants so their imported PEM does not change.
  const official = modern?.width === 15;
  const int = (value: string | undefined, fallback: number) => {
    // A minus sign sets a maximum precision; keep it in the source record.
    const parsed = Math.abs(Number((value ?? '').trim()));
    return value?.trim() && Number.isInteger(parsed) && parsed <= 8 ? parsed : fallback;
  };
  return {
    decimals: {
      quantity: int(third[official ? 11 : 10], int(first[2], defaults.decimals.quantity)),
      yield: int(third[official ? 4 : 0], int(first[3], defaults.decimals.yield)),
      // DEC immediately precedes the currency in both layouts.
      price: int(
        modern ? third[modern.width - 2] : undefined,
        int(first[6], defaults.decimals.price),
      ),
      amount: int(third[official ? 7 : 6], int(first[4], defaults.decimals.amount)),
    },
    currency: (modern && third[modern.width - 1]?.trim()) || first[8]?.trim() || defaults.currency,
  };
}

/** ~K has two independently repeating groups, in the same order as the ~V labels. */
export function selectSettingsColumns(record: string, indexes: number[]): string {
  const fields = record.split('|');
  for (const [field, widths] of SETTINGS_FIELDS) {
    const raw = fields[field];
    if (!raw) continue;
    const selected = readGroups(raw, widths);
    if (!selected || !indexes.length) {
      fields[field] = '';
      continue;
    }
    const { values, width } = selected;
    // Missing decimal groups inherit the last one according to FIEBDC. Do not copy a
    // group more than once when several remaining labels inherit it.
    const groups = new Set(indexes.map((index) => Math.min(index, values.length / width - 1)));
    fields[field] = [...groups]
      .flatMap((index) => values.slice(index * width, (index + 1) * width))
      .concat('')
      .join('\\');
  }
  return fields.join('|');
}
