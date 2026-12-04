/**
 * BG-018 ordinary save descriptor of a Release build, written by the preflight. It grants nothing:
 * the Firestore Rules enforce the immutable receipt and the quota.
 * - Version 1 (pilot): only one synthetic account may use Guardar.
 * - Version 2 (release): every account may use it (`audience: 'all'`).
 */
export type SavePilot = Readonly<{
  version: 1;
  uid: string;
  firebaseProjectId: 'budgenerator';
  sourceSha: string;
  rulesSha: string;
}>;

export type SaveRelease = Readonly<{
  version: 2;
  audience: 'all';
  firebaseProjectId: 'budgenerator';
  sourceSha: string;
  rulesSha: string;
}>;

/** Firebase Auth UIDs of email/password accounts; no tenant-qualified or custom formats. */
const UID = /^[A-Za-z0-9]{20,128}$/;
const PILOT_KEYS = ['version', 'uid', 'firebaseProjectId', 'sourceSha', 'rulesSha'] as const;
const RELEASE_KEYS = ['version', 'audience', 'firebaseProjectId', 'sourceSha', 'rulesSha'] as const;

function hasExactKeys(record: Record<string, unknown>, expected: readonly string[]) {
  const keys = Object.keys(record);
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(record, key));
}

/**
 * `undefined`: nothing configured (the build keeps the previous behaviour).
 * `'invalid'`: a descriptor was configured but cannot be trusted; Guardar must stay blocked.
 */
export function parseSavePilot(value: unknown): SavePilot | SaveRelease | 'invalid' | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  const record = value as Record<string, unknown>;
  const { version, uid, audience, firebaseProjectId, sourceSha, rulesSha } = record;
  if (
    firebaseProjectId !== 'budgenerator' ||
    typeof sourceSha !== 'string' ||
    !/^[0-9a-f]{40}$/.test(sourceSha) ||
    typeof rulesSha !== 'string' ||
    !/^[0-9a-f]{64}$/.test(rulesSha)
  )
    return 'invalid';
  if (version === 1 && hasExactKeys(record, PILOT_KEYS) && typeof uid === 'string' && UID.test(uid))
    return Object.freeze({ version, uid, firebaseProjectId, sourceSha, rulesSha });
  if (version === 2 && hasExactKeys(record, RELEASE_KEYS) && audience === 'all')
    return Object.freeze({ version, audience, firebaseProjectId, sourceSha, rulesSha });
  return 'invalid';
}
