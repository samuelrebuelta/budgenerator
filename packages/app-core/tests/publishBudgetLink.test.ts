import { expect, it, vi } from 'vitest';
import { createBudgetRepository, trackAuthRevision } from '@bg/firebase-api/budget';
import { memoryFirestore } from '../../firebase-api/tests/memoryFirestore';
import { budgetRecord } from '../../domain/tests/fixtures';
import { publishBudgetLink } from '../src/publishBudgetLink';

const company = { name: 'Mi empresa', cif: '', address: '', phone: '', email: '' };

function editor() {
  const store = memoryFirestore();
  const setDoc = vi.fn(store.sdk.setDoc);
  let authUid = 'alice';
  let observe!: (uid: string | null | undefined) => void;
  let record = budgetRecord('b1');
  const repo = createBudgetRepository({
    ...store,
    sdk: { ...store.sdk, setDoc },
    currentUid: () => authUid,
    isShareSessionCurrent: (uid, revision) => uid === 'alice' && revision === 1,
    readAuthRevision: trackAuthRevision(authUid, (listener) => (observe = listener)),
  });
  const scope = repo.beginBudgetShare({
    uid: 'alice',
    sessionRevision: 1,
    documentId: record.id,
    documentRevision: record.revision,
  });
  return {
    repo,
    setDoc,
    target: { scope, document: record.document, currentRecord: () => record },
    switchAuth(uid: string) {
      authUid = uid;
      observe(uid);
    },
    switchRecord() {
      record = budgetRecord('b2');
    },
  };
}

it.each(['account', 'auth-bounce', 'document'])(
  'el callable compartido por los botones relee el editor tras verificar: %s',
  async (change) => {
    const { repo, target, switchAuth, switchRecord, setDoc } = editor();
    const shareBudget = vi.fn(repo.shareBudget);
    await expect(
      publishBudgetLink(target, company, {
        ...repo,
        shareBudget,
        refreshVerification: async () => {
          if (change === 'document') switchRecord();
          else {
            switchAuth('bob');
            if (change === 'auth-bounce') switchAuth('alice');
          }
          return true;
        },
      }),
    ).rejects.toThrow(/ha cambiado/);
    expect(shareBudget).not.toHaveBeenCalled();
    expect(setDoc).not.toHaveBeenCalled();
  },
);

it('no entrega al botón el enlace si Auth cambia con la escritura ya despachada', async () => {
  const { repo, target, switchAuth, setDoc } = editor();
  let finish!: () => void;
  setDoc.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  // Verification itself succeeds; the only await left will be the dispatched write.
  const result = publishBudgetLink(target, company, {
    ...repo,
    refreshVerification: async () => true,
  });
  await vi.waitFor(() => expect(setDoc).toHaveBeenCalledTimes(1));
  switchAuth('bob');
  finish();
  await expect(result).rejects.toThrow(/sesión/i);
  expect(setDoc).toHaveBeenCalledTimes(1);
});
