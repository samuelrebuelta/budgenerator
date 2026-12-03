import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDocFromServer, setDoc } from 'firebase/firestore';
import { createProjectRepository } from '@bg/firebase-api/project';
import {
  legacyProject,
  linkedLegacyBudget,
} from '../packages/firebase-api/tests/legacyProjectFixture';
import { webFirestoreSdk } from '../src/shared/firebase/firestoreSdk';

let env: RulesTestEnvironment;
const emulator = new URL(`http://${process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8280'}`);
const projectPath = 'users/alice/projects/old';
const budgetPath = 'users/alice/budgets/old';

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-bg014-project-detail',
    firestore: {
      host: emulator.hostname,
      port: Number(emulator.port || 8280),
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const database = ctx.firestore();
    await setDoc(doc(database, projectPath), legacyProject);
    await setDoc(doc(database, budgetPath), linkedLegacyBudget);
    await setDoc(doc(database, `${projectPath}/workItems/legacy-chapter`), {
      id: 'legacy-chapter',
      name: 'Pintura',
      position: 0,
      tasks: [{ id: 'legacy-task', description: 'Pared', quantity: 2, unit: 'm2', price: 5 }],
    });
  });
});

afterAll(async () => env?.cleanup());

it('el propietario ve el resumen histórico sin leer las partidas cerradas ni escribir', async () => {
  const database = env.authenticatedContext('alice').firestore();
  const sdk = {
    ...webFirestoreSdk,
    getDoc: vi.fn(webFirestoreSdk.getDocFromServer),
    getDocs: vi.fn(webFirestoreSdk.getDocsFromServer),
    setDoc: vi.fn(webFirestoreSdk.setDoc),
    updateDoc: vi.fn(webFirestoreSdk.updateDoc),
    deleteDoc: vi.fn(webFirestoreSdk.deleteDoc),
    runTransaction: vi.fn(webFirestoreSdk.runTransaction),
    writeBatch: vi.fn(webFirestoreSdk.writeBatch),
  };
  const projects = createProjectRepository({ database, sdk });
  await expect(projects.fetchProjects('alice')).resolves.toEqual([legacyProject]);
  sdk.getDocs.mockClear();
  await expect(projects.fetchProject('alice', 'old')).rejects.toMatchObject({
    stage: 'source.root',
    code: 'pre-bc3',
    summary: legacyProject,
  });
  expect(sdk.getDoc.mock.calls.map(([ref]) => ref.path)).toEqual([projectPath, budgetPath]);
  expect(sdk.getDocs).not.toHaveBeenCalled();
  for (const write of ['runTransaction', 'setDoc', 'updateDoc', 'deleteDoc', 'writeBatch'] as const)
    expect(sdk[write]).not.toHaveBeenCalled();
  expect((await getDocFromServer(doc(database, projectPath))).data()).toEqual(legacyProject);
  expect((await getDocFromServer(doc(database, budgetPath))).data()).toEqual(linkedLegacyBudget);
});

it('una denegación real al leer el origen no clasifica el proyecto como histórico', async () => {
  const database = env.authenticatedContext('alice').firestore();
  const other = env.authenticatedContext('bob').firestore();
  const sdk = {
    ...webFirestoreSdk,
    getDoc: (ref: { path: string }) =>
      getDocFromServer(doc(ref.path === budgetPath ? other : database, ref.path)),
  };
  await expect(
    createProjectRepository({ database, sdk }).fetchProject('alice', 'old'),
  ).rejects.toMatchObject({
    stage: 'source.root',
    code: 'permission-denied',
  });
});
