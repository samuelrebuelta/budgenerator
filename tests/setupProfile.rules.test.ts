import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { createProfileRepository } from '@bg/firebase-api/profile';
import { webFirestoreSdk } from '../src/shared/firebase/firestoreSdk';

let env: RulesTestEnvironment;
beforeAll(async () => {
  const host = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
  env = await initializeTestEnvironment({
    projectId: 'demo-bg015-rules',
    firestore: {
      host: host.hostname,
      port: Number(host.port),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
});
beforeEach(async () => env.clearFirestore());
afterAll(async () => env?.cleanup());

const alice = () => env.authenticatedContext('alice', { email_verified: false }).firestore();
const path = 'users/alice/profile/data';
const ids = Array.from({ length: 20 }, (_, i) => `oficio-${i}`);
const completed = () => ({ status: 'completed', version: 1, completedAt: serverTimestamp() });

describe('reglas del perfil de empresa', () => {
  it('admite clientes antiguos sin marcadores, pero preserva ambos campos al editar tras el alta', async () => {
    const database = alice();
    const ref = doc(database, path);
    const profiles = createProfileRepository({ database, sdk: webFirestoreSdk });
    const oldProfile = { name: 'Cliente antiguo', cif: '', address: '', phone: '', email: '' };
    await assertSucceeds(profiles.saveProfile('alice', oldProfile));
    await assertSucceeds(profiles.saveProfile('alice', { ...oldProfile, name: 'Edición antigua' }));
    expect((await getDoc(ref)).data()).toEqual({ ...oldProfile, name: 'Edición antigua' });
    await assertSucceeds(deleteDoc(ref));
    await assertSucceeds(setDoc(ref, { name: 'Alta', trades: ids, setup: completed() }));
    const before = (await getDoc(ref)).data();
    expect(before?.setup.completedAt).toBeInstanceOf(Timestamp);
    await assertSucceeds(setDoc(ref, { name: 'Nombre nuevo' }, { merge: true }));
    await assertFails(profiles.saveProfile('alice', oldProfile));
    await assertFails(deleteDoc(ref));
    await assertFails(setDoc(ref, { setup: { status: 'skipped' }, trades: ids }));
    await assertFails(setDoc(ref, { setup: completed() }, { merge: true }));
    await assertFails(setDoc(ref, { trades: ids.slice(1) }, { merge: true }));
    expect((await getDoc(ref)).data()).toEqual({ ...before, name: 'Nombre nuevo' });
  });

  it.each([
    ['21 oficios', { trades: [...ids, 'extra'] }],
    ['tipo inválido en posición 19', { trades: [...ids.slice(0, 19), 123] }],
    ['ID vacío', { trades: [''] }],
    ['ID de 41 caracteres', { trades: ['a'.repeat(41)] }],
    ['no es una lista', { trades: 'pintura' }],
    ['claves extra', { setup: { status: 'skipped', version: 1 } }],
    [
      'timestamp incorrecto',
      { setup: { status: 'completed', version: 1, completedAt: Timestamp.fromMillis(0) } },
    ],
    ['versión no entera', { setup: { ...completed(), version: 1.5 } }],
    ['versión no positiva', { setup: { ...completed(), version: 0 } }],
  ])('rechaza %s', async (_label, payload) => {
    await assertFails(setDoc(doc(alice(), path), payload));
  });

  it.each(['bob', 'admin', 'anonymous'])('impide leer/escribir el perfil a %s', async (actor) => {
    const ctx =
      actor === 'anonymous'
        ? env.unauthenticatedContext()
        : env.authenticatedContext(actor, { admin: actor === 'admin' });
    const ref = doc(ctx.firestore(), path);
    await assertFails(getDoc(ref));
    await assertFails(setDoc(ref, { setup: { status: 'skipped' } }));
  });
});
