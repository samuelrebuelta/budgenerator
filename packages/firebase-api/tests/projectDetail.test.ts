import { expect, it, vi } from 'vitest';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { createBudgetRepository } from '../src/budget';
import { createProjectRepository } from '../src/project';
import { legacyProject, linkedLegacyBudget } from './legacyProjectFixture';
import { memoryFirestore } from './memoryFirestore';

const rootPath = 'users/ana/projects/old';
const sourcePath = 'users/ana/budgets/old';

function setup() {
  const memory = memoryFirestore();
  memory.data.set(rootPath, legacyProject);
  memory.data.set(sourcePath, linkedLegacyBudget);
  const sdk = {
    ...memory.sdk,
    getDoc: vi.fn(memory.sdk.getDoc),
    getDocs: vi.fn(memory.sdk.getDocs),
    runTransaction: vi.fn(memory.sdk.runTransaction),
    setDoc: vi.fn(memory.sdk.setDoc),
    updateDoc: vi.fn(memory.sdk.updateDoc),
    deleteDoc: vi.fn(memory.sdk.deleteDoc),
    writeBatch: vi.fn(memory.sdk.writeBatch),
  };
  return { ...memory, sdk, api: createProjectRepository({ ...memory, sdk }) };
}

it('lista el proyecto histórico y expone solo su snapshot al reconocer el enlace pre-BC3', async () => {
  const { api, data, sdk } = setup();
  await expect(api.fetchProjects('ana')).resolves.toEqual([legacyProject]);
  sdk.getDocs.mockClear();
  await expect(api.fetchProject('ana', 'old')).rejects.toMatchObject({
    stage: 'source.root',
    code: 'pre-bc3',
    summary: legacyProject,
  });
  expect(sdk.getDoc.mock.calls.map(([ref]) => ref.path)).toEqual([rootPath, sourcePath]);
  expect(sdk.getDocs).not.toHaveBeenCalled();
  for (const write of ['runTransaction', 'setDoc', 'updateDoc', 'deleteDoc', 'writeBatch'] as const)
    expect(sdk[write]).not.toHaveBeenCalled();
  expect([...data]).toEqual([
    [rootPath, legacyProject],
    [sourcePath, linkedLegacyBudget],
  ]);
});

it('distingue raíz ausente, origen ausente y vínculo distinto', async () => {
  const { api, data } = setup();
  await expect(api.fetchProject('ana', 'deleted')).resolves.toBeNull();
  data.delete(sourcePath);
  await expect(api.fetchProject('ana', 'old')).rejects.toMatchObject({
    stage: 'source.root',
    code: 'missing',
  });
  data.set(sourcePath, { ...linkedLegacyBudget, projectId: 'different' });
  await expect(api.fetchProject('ana', 'old')).rejects.toMatchObject({
    stage: 'source.link',
    code: 'mismatch',
  });
});

it('diferencia la denegación del origen y la indisponibilidad de la raíz, sin texto del SDK', async () => {
  const { api, sdk } = setup();
  sdk.getDoc.mockImplementationOnce(sdk.getDoc.getMockImplementation()!);
  sdk.getDoc.mockRejectedValueOnce({ code: 'firestore/permission-denied', message: 'uid privado' });
  await expect(api.fetchProject('ana', 'old')).rejects.toMatchObject({
    stage: 'source.root',
    code: 'permission-denied',
    message: 'No tienes acceso a este proyecto.',
  });
  sdk.getDoc.mockRejectedValueOnce({ code: 'unavailable', message: 'uid privado' });
  await expect(api.fetchProject('ana', 'old')).rejects.toMatchObject({
    stage: 'root',
    code: 'unavailable',
    message: 'No hay conexión con el servicio.',
  });
});

it('reconstruye el canónico y distingue raíz inválida, fragmentos incoherentes y contenido corrupto', async () => {
  const store = setup();
  const { api, data, sdk } = store;
  data.set('users/ana', user('ana'));
  await createBudgetRepository({ ...store, currentUid: () => 'ana' }).createBudget(
    'ana',
    budgetRecord('current'),
  );
  const currentPath = 'users/ana/budgets/current';
  data.get(currentPath)!.acceptedAt = legacyProject.acceptedAt;
  await api.convertBudgetToProject('ana', 'current');
  const root = data.get(currentPath)!;
  const chunkPath = `${currentPath}/content/0`;
  const chunk = data.get(chunkPath)!;
  await expect(api.fetchProject('ana', 'current')).resolves.toMatchObject({
    id: 'current',
    workItems: [{ tasks: [expect.objectContaining({ id: expect.any(String) })] }],
  });

  data.set(currentPath, { ...linkedLegacyBudget, ...root, chunkCount: undefined });
  await expect(api.fetchProject('ana', 'current')).rejects.toMatchObject({
    stage: 'source.root.shape',
    code: 'invalid',
  });
  data.set(currentPath, root);
  data.set(chunkPath, { ...chunk, revision: chunk.revision + 1 });
  sdk.getDoc.mockClear();
  await expect(api.fetchProject('ana', 'current')).rejects.toMatchObject({
    stage: 'source.chunk',
    code: 'inconsistent',
  });
  expect(sdk.getDoc.mock.calls.filter(([ref]) => ref.path === chunkPath)).toHaveLength(3);
  data.set(chunkPath, { ...chunk, data: '{' });
  await expect(api.fetchProject('ana', 'current')).rejects.toMatchObject({
    stage: 'source.content',
    code: 'invalid',
  });
});
