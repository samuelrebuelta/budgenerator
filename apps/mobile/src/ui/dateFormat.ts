import { dateFromKey } from '@bg/domain';
import { getProjectLocalDateKey } from '@bg/domain/project/history';

/** «14 de noviembre de 2026» for an ISO timestamp or a `YYYY-MM-DD` key (web `dateLabel`). */
export function formatLongDate(value: string) {
  try {
    return dateFromKey(getProjectLocalDateKey(value)).toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch {
    return 'Sin fecha';
  }
}

/** «14 nov» for compact date chips (web `compactDateLabel`). */
export function formatCompactDate(dateKey: string) {
  return dateFromKey(dateKey).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' });
}
