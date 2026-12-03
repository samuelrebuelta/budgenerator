import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import {
  addChapter,
  addItem,
  createEmptyDocument,
  MAX_CONTENT_CHUNKS,
} from '@bg/domain/construction-document';
import { createCatalogRepository } from '@bg/firebase-api/catalog';
import { createProfileRepository } from '@bg/firebase-api/profile';
import { webFirestoreSdk as sdk } from '../src/shared/firebase/firestoreSdk';
import { sampleDocument } from './fixtures';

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
const request = {
  mode: 'onboarding' as const,
  expectedRevision: 1,
  tradeIds: ['pintura'],
  version: 1,
};

describe('reglas del perfil de empresa', () => {
  it('admite clientes antiguos sin marcadores, pero preserva ambos campos al editar tras el alta', async () => {
    const database = alice();
    const ref = doc(database, path);
    const profiles = createProfileRepository({ database, sdk });
    const oldProfile = { name: 'Cliente antiguo', cif: '', address: '', phone: '', email: '' };
    await assertSucceeds(profiles.saveProfile('alice', oldProfile));
    await assertSucceeds(profiles.saveProfile('alice', { ...oldProfile, name: 'Edición antigua' }));
    expect((await getDoc(ref)).data()).toEqual({ ...oldProfile, name: 'Edición antigua' });
    await assertSucceeds(deleteDoc(ref));
    await assertSucceeds(setDoc(ref, { name: 'Alta', trades: ids, setup: completed() }));
    const before = (await getDoc(ref)).data();
    expect(before?.setup.completedAt).toBeInstanceOf(Timestamp);
    await assertSucceeds(setDoc(ref, { name: 'Nombre nuevo' }, { merge: true }));
    await assertFails(setDoc(ref, { name: 'Reemplazo antiguo' }));
    await assertFails(deleteDoc(ref));
    await assertFails(setDoc(ref, { setup: { status: 'skipped' }, trades: ids }));
    await assertFails(setDoc(ref, { setup: completed() }, { merge: true }));
    await assertFails(setDoc(ref, { trades: ids.slice(1) }, { merge: true }));
    expect((await getDoc(ref)).data()).toEqual({ ...before, name: 'Nombre nuevo' });
    await assertSucceeds(profiles.saveProfile('alice', oldProfile));
    expect((await getDoc(ref)).data()).toEqual({ ...before, ...oldProfile });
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

describe('transacción de catálogo y perfil con el SDK real', () => {
  it('rechaza un perfil inválido sin cambiar raíz ni chunks; confirma el mismo catálogo con perfil válido', async () => {
    const database = alice();
    const catalog = createCatalogRepository({ sdk, database });
    const root = catalog.catalogRef('alice');
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const chunk = (index: number) => doc(database, root.path, 'content', String(index));
    const rootDoc = doc(database, root.path);
    const beforeRoot = (await getDoc(rootDoc)).data();
    const beforeChunk = (await getDoc(chunk(0))).data();
    const chapter = addChapter(createEmptyDocument('catalog'), 'Grande');
    let source = chapter.document;
    for (let i = 0; i < 139; i++) {
      source = addItem(source, chapter.chapterId, {
        description: `${i}`,
        text: 'Descripción de partida. '.repeat(1900),
        price: 10,
        cost: 5,
      }).document;
    }
    await assertFails(
      catalog.commitSetupImport('alice', source, { ...request, companyName: 'a'.repeat(201) }),
    );
    expect((await getDoc(rootDoc)).data()).toEqual(beforeRoot);
    expect((await getDoc(chunk(0))).data()).toEqual(beforeChunk);
    expect((await getDoc(chunk(1))).exists()).toBe(false);
    expect((await getDoc(doc(database, path))).exists()).toBe(false);

    // Drop the reply after the commit; the retry sees the terminal profile before checking the old revision.
    const lostAck = new Error('ACK perdido');
    const losingReply = createCatalogRepository({
      sdk: {
        ...sdk,
        async runTransaction(db, attempt) {
          await sdk.runTransaction(db, attempt);
          throw lostAck;
        },
      },
      database,
    });
    await expect(
      losingReply.commitSetupImport('alice', source, { ...request, companyName: 'Válido' }),
    ).rejects.toBe(lostAck);
    const afterRoot = (await getDoc(rootDoc)).data();
    expect(afterRoot).toMatchObject({ revision: 2, chunkCount: MAX_CONTENT_CHUNKS });
    const chunks = () =>
      Promise.all(
        Array.from({ length: afterRoot!.chunkCount }, async (_, i) =>
          (await getDoc(chunk(i))).data(),
        ),
      );
    const afterChunks = await chunks();
    const savedProfile = (await getDoc(doc(database, path))).data();
    expect(savedProfile).toMatchObject({
      name: 'Válido',
      setup: { status: 'completed', version: 1 },
    });
    const retried = await catalog.commitSetupImport('alice', source, request);
    expect(retried.result).toEqual({ kind: 'already-settled' });
    expect(retried.profile?.setup?.completedAt).toEqual(savedProfile?.setup.completedAt);
    expect((await getDoc(rootDoc)).data()).toEqual(afterRoot);
    expect(await chunks()).toEqual(afterChunks);
  });

  it('da un solo ganador entre imports de onboarding y omitir en dos clientes', async () => {
    const catalog = createCatalogRepository({ sdk, database: alice() });
    const profiles = createProfileRepository({ sdk, database: alice() });
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const anotherCatalog = createCatalogRepository({ sdk, database: alice() });
    const source = sampleDocument('catalog');
    const [a, b, skip] = await Promise.all([
      catalog.commitSetupImport('alice', source, request),
      anotherCatalog.commitSetupImport('alice', source, { ...request, tradeIds: ['fontaneria'] }),
      profiles.skipSetup('alice'),
    ]);
    expect(
      [a.result.kind, b.result.kind, skip].filter((kind) => kind !== 'already-settled'),
    ).toHaveLength(1);
    const stable = await profiles.fetchProfile('alice', 'server');
    const record = await catalog.fetchCatalog('alice', 'server');
    expect(record?.revision).toBe(skip === 'skipped' ? 1 : 2);
    expect(stable?.setup?.status).toBe(skip === 'skipped' ? 'skipped' : 'completed');
    expect(stable?.trades).toEqual(
      skip === 'skipped' ? undefined : a.result.kind === 'imported' ? ['pintura'] : ['fontaneria'],
    );
    await expect(profiles.skipSetup('alice')).resolves.toBe('already-settled');
    expect(await profiles.fetchProfile('alice', 'server')).toEqual(stable);
  });

  it('reconcilia sin reescribir si falla solo la lectura estricta del perfil posterior al commit', async () => {
    const database = alice();
    const transportError = new Error('No llegó la lectura de servidor del perfil');
    let strictProfileReads = 0;
    const catalog = createCatalogRepository({
      database,
      sdk: {
        ...sdk,
        async getDocFromServer(ref) {
          if (ref.path === path && ++strictProfileReads === 1) throw transportError;
          return sdk.getDocFromServer(ref);
        },
      },
    });
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    const source = sampleDocument('catalog');
    await expect(catalog.commitSetupImport('alice', source, request)).rejects.toBe(transportError);

    const rootRef = doc(database, catalog.catalogRef('alice').path);
    const root = (await getDoc(rootRef)).data()!;
    expect(root.revision).toBe(2);
    const readChunks = () =>
      Promise.all(
        Array.from({ length: root.chunkCount }, async (_, i) =>
          (await getDoc(doc(rootRef, 'content', String(i)))).data(),
        ),
      );
    const chunks = await readChunks();
    const profileRef = doc(database, path);
    const profile = (await getDoc(profileRef)).data();
    expect(profile).toMatchObject({
      trades: ['pintura'],
      setup: {
        status: 'completed',
        version: 1,
        completedAt: expect.any(Timestamp),
      },
    });

    const retry = await catalog.commitSetupImport('alice', source, request);
    expect(retry).toMatchObject({
      result: { kind: 'already-settled' },
      catalog: { revision: 2 },
      profile,
    });
    expect(strictProfileReads).toBe(1);
    expect((await getDoc(rootRef)).data()).toEqual(root);
    expect(await readChunks()).toEqual(chunks);
    expect((await getDoc(profileRef)).data()).toEqual(profile);
  });

  it('omitir conserva el perfil legacy y solo una importación manual puede completarlo', async () => {
    const database = alice();
    const profiles = createProfileRepository({ sdk, database });
    const catalog = createCatalogRepository({ sdk, database });
    const original = {
      name: 'Mi empresa',
      phone: '123',
      logo: 'data:image/png;base64,abc',
      privacyPolicyUrl: 'https://example.test',
    };
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'users/alice/settings/profile'), original),
    );
    await catalog.ensureCatalog('alice', createEmptyDocument('catalog'));
    expect(await profiles.skipSetup('alice')).toBe('skipped');
    expect(await profiles.fetchProfile('alice', 'server')).toEqual({
      ...original,
      setup: { status: 'skipped' },
    });
    const source = sampleDocument('catalog');
    expect((await catalog.commitSetupImport('alice', source, request)).result).toEqual({
      kind: 'already-settled',
    });
    expect(
      (await catalog.commitSetupImport('alice', source, { ...request, mode: 'manual' })).result,
    ).toEqual({ kind: 'imported', addedParts: 1, addedConcepts: 1 });

    const confirmed = await profiles.fetchProfile('alice', 'server');
    await setDoc(doc(database, path), { phone: '321' }, { merge: true });
    await profiles.saveProfile('alice', { name: 'Otra' });
    expect(await profiles.fetchProfile('alice', 'server')).toEqual({
      ...confirmed,
      ...original,
      name: 'Otra',
      phone: '321',
      trades: ['pintura'],
    });
    expect(confirmed?.setup).toMatchObject({ status: 'completed', version: 1 });
  });
});
