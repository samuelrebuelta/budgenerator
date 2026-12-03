import type { CatalogRecord } from '@bg/domain/catalog/record';
import { chapterSlots } from '@bg/domain/construction-document';
import type { CompanyProfile } from '@bg/domain/types';

export type SetupCohort = 'new' | 'legacy' | 'unknown';

function utcTimestamp(value: string) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return NaN;
  const date = new Date(time);
  const iso = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (iso) {
    // Date.parse may normalize an impossible day instead of rejecting it.
    return date.toISOString() === `${iso[1]}.${(iso[2] ?? '').padEnd(3, '0')}Z` ? time : NaN;
  }
  // Firebase Auth web uses an RFC 1123 GMT string; native Auth returns ISO UTC.
  return date.toUTCString() === value ? time : NaN;
}

/** Use a whole-second cutoff because Firebase Auth web omits milliseconds. */
export function setupCohort(
  creationTime: string | undefined,
  autoFromUtc: string | null,
): SetupCohort {
  if (!creationTime || !autoFromUtc) return 'unknown';
  const created = utcTimestamp(creationTime);
  const cutoff = utcTimestamp(autoFromUtc);
  if (!Number.isFinite(created) || cutoff % 1000 !== 0) return 'unknown';
  return created >= cutoff ? 'new' : 'legacy';
}

/** Server origin must cover both reads; null profile can mean a confirmed absence. */
export function needsSetup({
  cohort,
  source,
  profile,
  catalog,
}: {
  cohort: SetupCohort;
  source: 'server' | 'unknown';
  profile: (CompanyProfile & { setup?: unknown }) | null;
  catalog: CatalogRecord | null;
}): boolean {
  return (
    cohort === 'new' &&
    source === 'server' &&
    profile?.setup === undefined &&
    catalog?.document.kind === 'catalog' &&
    chapterSlots(catalog.document).every(({ items }) => items.length === 0)
  );
}
