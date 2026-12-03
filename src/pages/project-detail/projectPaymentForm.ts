export function isPaymentDemoEnabled({
  flag,
  emulators,
  projectId,
  hostname,
}: {
  flag?: string;
  emulators?: string;
  projectId?: string;
  hostname: string;
}) {
  return (
    flag === 'true' &&
    emulators === 'true' &&
    projectId === 'demo-bg019-payments' &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
  );
}

const euro = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });

export function formatPaymentCents(cents: number): string {
  const absolute = BigInt(Math.abs(cents));
  const fraction = String(absolute % 100n).padStart(2, '0');
  const formatted = euro
    .formatToParts(absolute / 100n)
    .map((part) => (part.type === 'fraction' ? fraction : part.value))
    .join('');
  return cents < 0 ? `-${formatted}` : formatted;
}
