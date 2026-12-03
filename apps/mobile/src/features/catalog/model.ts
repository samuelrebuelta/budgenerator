export function parseNonNegative(value: string) {
  const text = value.trim();
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text)) return null;
  const number = Number(text.replace(',', '.'));
  return Number.isFinite(number) ? number : null;
}

export function countLabel(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`;
}

const percentage = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });

export function marginLabel(pvp: number, cost: number) {
  const margin = pvp > 0 ? ((pvp - cost) / pvp) * 100 : NaN;
  return Number.isFinite(margin) ? `${percentage.format(margin)} %` : '—';
}
