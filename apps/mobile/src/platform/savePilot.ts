/**
 * BG-018 ordinary save pilot descriptor (Release QA only). It limits the UI to one synthetic
 * account; it grants nothing: the Firestore Rules enforce the immutable receipt and the quota.
 */
export type SavePilot = Readonly<{
  version: 1;
  uid: string;
  firebaseProjectId: 'budgenerator';
  sourceSha: string;
  rulesSha: string;
}>;

/** Firebase Auth UIDs of email/password accounts; no tenant-qualified or custom formats. */
const UID = /^[A-Za-z0-9]{20,128}$/;
const KEYS = ['version', 'uid', 'firebaseProjectId', 'sourceSha', 'rulesSha'] as const;

/**
 * `undefined`: no pilot configured (the build keeps the previous behaviour).
 * `'invalid'`: a pilot was configured but cannot be trusted; Guardar must stay blocked.
 */
export function parseSavePilot(value: unknown): SavePilot | 'invalid' | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'invalid';
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== KEYS.length || !KEYS.every((key) => Object.hasOwn(record, key)))
    return 'invalid';
  const { version, uid, firebaseProjectId, sourceSha, rulesSha } = record;
  if (
    version !== 1 ||
    typeof uid !== 'string' ||
    !UID.test(uid) ||
    firebaseProjectId !== 'budgenerator' ||
    typeof sourceSha !== 'string' ||
    !/^[0-9a-f]{40}$/.test(sourceSha) ||
    typeof rulesSha !== 'string' ||
    !/^[0-9a-f]{64}$/.test(rulesSha)
  )
    return 'invalid';
  return Object.freeze({ version, uid, firebaseProjectId, sourceSha, rulesSha });
}
