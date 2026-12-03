import { expect, it, vi } from 'vitest';
import { budgetRecord, user } from '../../domain/tests/fixtures';
import { createBudgetRepository } from '../src/budget';
import { legacyBudget } from './legacyBudgetFixture';
import { memoryFirestore } from './memoryFirestore';

async function fixture() {
  const store = memoryFirestore();
  const read = vi.fn(store.sdk.getDocFromServer);
  const sdk = { ...store.sdk, getDocFromServer: read };
  let actor = 'alice';
  let revision = 0;
  const repo = createBudgetRepository({
    ...store,
    sdk,
    currentUid: () => actor,
    readAuthRevision: () => revision,
  });
  const root = 'users/alice/budgets';
  store.data.set('users/alice', user('alice'));
  await repo.createBudget('alice', budgetRecord('valid'));
  store.data.set(`${root}/mixed`, { ...legacyBudget('mixed'), document: null });
  store.data.set(`${root}/old`, legacyBudget('old'));
  return {
    root,
    repo,
    read,
    data: store.data,
    switchActor: (uid: string) => {
      actor = uid;
      revision += 1;
    },
  };
}

it('aisla una raíz mixta sin leer sus fragmentos y devuelve canónicos e históricos del mismo listado', async () => {
  const { repo, read, root, data } = await fixture();
  const before = structuredClone(data);
  expect(await repo.fetchBudgetOverlay('alice')).toMatchObject({
    records: [{ id: 'valid' }],
    legacyCount: 1,
    legacyEntries: [{ id: 'old', status: 'legacy-readable' }],
    issues: [{ stage: 'root.shape', code: 'invalid' }],
  });
  expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([`${root}/valid/content/0`]);
  expect(data).toEqual(before);
  await expect(repo.fetchBudgetList('alice')).rejects.toMatchObject({ stage: 'root.shape' });
});

it('no trata un fallo de permisos o red como raíz ausente o aislamiento local', async () => {
  const { repo, read } = await fixture();
  read.mockRejectedValueOnce({ code: 'permission-denied' });
  await expect(repo.fetchBudgetConsultation('alice', 'old')).rejects.toMatchObject({
    code: 'permission-denied',
  });
  read.mockRejectedValueOnce({ code: 'unavailable' });
  await expect(repo.fetchBudgetOverlay('alice')).rejects.toMatchObject({
    stage: 'chunk',
    code: 'unavailable',
  });
  await expect(repo.fetchBudgetConsultation('alice', 'missing')).resolves.toEqual({
    status: 'missing',
  });
});

it('no devuelve detalle con Auth en otra cuenta ni tras A→B→A durante la lectura', async () => {
  const { repo, read, switchActor } = await fixture();
  switchActor('bob');
  await expect(repo.fetchBudgetConsultation('alice', 'old')).rejects.toMatchObject({
    code: 'unauthenticated',
  });
  expect(read).not.toHaveBeenCalled();
  switchActor('alice');
  const load = read.getMockImplementation()!;
  read.mockImplementationOnce(async (ref) => {
    const snapshot = await load(ref);
    switchActor('bob');
    switchActor('alice');
    return snapshot;
  });
  await expect(repo.fetchBudgetConsultation('alice', 'old')).rejects.toMatchObject({
    code: 'unauthenticated',
  });
});

it('no publica una copia local con escrituras pendientes como consulta de servidor', async () => {
  const { repo, read } = await fixture();
  const load = read.getMockImplementation()!;
  read.mockImplementationOnce(async (ref) => ({
    ...(await load(ref)),
    metadata: { fromCache: false, hasPendingWrites: true },
  }));
  await expect(repo.fetchBudgetConsultation('alice', 'old')).rejects.toMatchObject({
    code: 'unavailable',
  });
});

it('no inicia una segunda lectura de fragmentos si cambia la sesión durante el reintento de la raíz', async () => {
  const { repo, read, root, data, switchActor } = await fixture();
  const chunkPath = `${root}/valid/content/0`;
  data.delete(chunkPath);
  const load = read.getMockImplementation()!;
  read.mockImplementation(async (ref) => {
    const snapshot = await load(ref);
    if (ref.path === `${root}/valid`) {
      switchActor('bob');
      switchActor('alice');
    }
    return snapshot;
  });
  await expect(repo.fetchBudgetOverlay('alice')).rejects.toMatchObject({
    code: 'unauthenticated',
  });
  expect(read.mock.calls.map(([ref]) => ref.path)).toEqual([chunkPath, `${root}/valid`]);
});
