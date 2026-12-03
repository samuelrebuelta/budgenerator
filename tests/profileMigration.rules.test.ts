import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDocFromServer, setDoc } from 'firebase/firestore';
import { createProfileRepository } from '@bg/firebase-api/profile';
import { webFirestoreSdk } from '../src/shared/firebase/firestoreSdk';
import { user } from './fixtures';

let env: RulesTestEnvironment;
const firestoreEmulator = new URL(
  `http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`,
);
const legacyPath = 'users/alice/settings/profile';
const canonicalPath = 'users/alice/profile/data';
const legacy = { name: 'Empresa anterior', cif: '', address: '', phone: '', email: '' };
const canonical = { ...legacy, name: 'Empresa actual' };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-cimbra-profile',
    firestore: {
      host: firestoreEmulator.hostname,
      port: Number(firestoreEmulator.port || 8280),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
afterAll(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const database = ctx.firestore();
    await setDoc(doc(database, 'users/alice'), user('alice'));
    await setDoc(doc(database, legacyPath), legacy);
  });
});

function ownerProfileRepository() {
  const database = env.authenticatedContext('alice').firestore();
  const sdk = {
    ...webFirestoreSdk,
    getDoc: vi.fn(webFirestoreSdk.getDocFromServer),
    setDoc: vi.fn(webFirestoreSdk.setDoc),
    deleteDoc: vi.fn(webFirestoreSdk.deleteDoc),
  };
  return { database, sdk, profiles: createProfileRepository({ database, sdk }) };
}

describe('carga inicial del perfil de empresa', () => {
  it('carga el legado al primer intento, lo copia al documento canónico y no intenta borrarlo', async () => {
    const { database, sdk, profiles } = ownerProfileRepository();
    expect((await getDocFromServer(doc(database, canonicalPath))).exists()).toBe(false);

    await expect(profiles.fetchProfile('alice')).resolves.toEqual(legacy);

    expect((await getDocFromServer(doc(database, canonicalPath))).data()).toEqual(legacy);
    expect((await getDocFromServer(doc(database, legacyPath))).data()).toEqual(legacy);
    expect(sdk.deleteDoc).not.toHaveBeenCalled();
  });

  it('carga el canónico sin leer ni modificar el legado aunque siga existiendo', async () => {
    const { database, sdk, profiles } = ownerProfileRepository();
    await setDoc(doc(database, canonicalPath), canonical);

    await expect(profiles.fetchProfile('alice')).resolves.toEqual(canonical);

    expect(sdk.getDoc).toHaveBeenCalledExactlyOnceWith(doc(database, canonicalPath));
    expect(sdk.setDoc).not.toHaveBeenCalled();
    expect(sdk.deleteDoc).not.toHaveBeenCalled();
    expect((await getDocFromServer(doc(database, legacyPath))).data()).toEqual(legacy);
  });

  it('propaga la denegación si el legado no satisface las reglas del perfil canónico', async () => {
    const invalid = { ...legacy, privacyPolicyUrl: 'http://example.test/privacidad' };
    await env.withSecurityRulesDisabled(async (ctx) =>
      setDoc(doc(ctx.firestore(), legacyPath), invalid),
    );
    const { database, sdk, profiles } = ownerProfileRepository();

    await expect(profiles.fetchProfile('alice')).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect((await getDocFromServer(doc(database, canonicalPath))).exists()).toBe(false);
    expect((await getDocFromServer(doc(database, legacyPath))).data()).toEqual(invalid);
    expect(sdk.deleteDoc).not.toHaveBeenCalled();
  });
});
