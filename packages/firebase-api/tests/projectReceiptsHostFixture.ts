import type { FirestoreSdk } from '../src/firestorePort';
import { memoryFirestore } from './memoryFirestore';

export function projectReceiptsHostFixture(uid: string, projectId: string, deniedCode: string) {
  const createdAt = { seconds: 1, nanoseconds: 0 };
  const { sdk: memory, database, data } = memoryFirestore({ serverTime: createdAt });
  const projectPath = `users/${uid}/projects/${projectId}`;
  const receiptsPath = `${projectPath}/receipts`;
  data.set(projectPath, { id: projectId, sourceBudgetId: 'missing', updatedTotal: 121 });
  data.set(`users/${uid}`, { budgetCount: 7 });
  const baseline = structuredClone(data);
  const reads: string[] = [];
  const transactions: string[][] = [];
  const options: unknown[] = [];
  const writes: string[] = [];
  const faults = {
    denyHistory: false,
    cacheHistory: false,
    denyRecordGet: false,
    pauseHistory: undefined as Promise<void> | undefined,
    pauseTransactionRead: undefined as Promise<void> | undefined,
    loseAck: false,
    denyReread: false,
  };
  const verified = { fromCache: false, hasPendingWrites: false };
  const deny = () => Object.assign(new Error('Denied'), { code: deniedCode });
  let lostReread: string | undefined;
  const sdk: FirestoreSdk = {
    ...memory,
    getDoc: async () => {
      throw new Error('Expected server-only get');
    },
    getDocs: async () => {
      throw new Error('Expected server-only list');
    },
    async getDocFromServer(ref) {
      reads.push(ref.path);
      if (ref.path === lostReread) {
        lostReread = undefined;
        if (faults.denyReread) throw deny();
        throw new Error('No reread after lost ACK');
      }
      return { ...(await memory.getDocFromServer(ref)), metadata: verified };
    },
    async getDocsFromServer(ref) {
      if (!('path' in ref) || typeof ref.path !== 'string') throw new Error('Expected collection');
      reads.push(ref.path);
      if (ref.path === receiptsPath) {
        await faults.pauseHistory;
        if (faults.denyHistory) throw deny();
      }
      const { docs } = await memory.getDocsFromServer(ref);
      return {
        docs: docs.map((doc) => ({ ...doc, metadata: verified })),
        metadata:
          ref.path === receiptsPath && faults.cacheHistory
            ? { ...verified, fromCache: true }
            : verified,
      };
    },
    async runTransaction(db, callback, config) {
      options.push(config);
      const paths: string[] = [];
      transactions.push(paths);
      let written: string | undefined;
      const result = await memory.runTransaction(
        db,
        (tx) =>
          callback({
            ...tx,
            async get(ref) {
              paths.push(ref.path);
              if (ref.path === projectPath) await faults.pauseTransactionRead;
              if (faults.denyRecordGet && ref.path.startsWith(`${receiptsPath}/`)) throw deny();
              return { ...(await tx.get(ref)), metadata: verified };
            },
            set(ref, payload) {
              writes.push(ref.path);
              written = ref.path;
              return tx.set(ref, payload);
            },
          }),
        config,
      );
      if (faults.loseAck && written) {
        faults.loseAck = false;
        lostReread = written;
        throw new Error('Lost ACK after commit');
      }
      return result;
    },
  };
  return {
    sdk,
    database,
    faults,
    data,
    baseline,
    createdAt,
    projectPath,
    receiptsPath,
    reads,
    transactions,
    options,
    writes,
  };
}
