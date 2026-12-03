import * as firestore from '@react-native-firebase/firestore';
import { loadMemoryResource, setMemoryResource } from '@bg/app-core/memoryResourceCache';
import { networkStore, reportNetworkUnavailable } from '@bg/app-core/network';
import { nativeFirestoreSdk } from '../src/platform/firestoreSdk';

jest.mock('@react-native-firebase/firestore', () => ({
  getDoc: jest.fn(),
  getDocs: jest.fn(),
  getDocFromServer: jest.fn(),
  getDocsFromServer: jest.fn(),
}));

it.each(['documento', 'consulta'])(
  'la lectura de %s desde caché no confirma la salud de Firebase móvil',
  async (kind) => {
    const cached = { from: 'MMKV' };
    const remote = { from: 'Firebase' };
    const isDocument = kind === 'documento';
    const defaultRead = isDocument ? firestore.getDoc : firestore.getDocs;
    const serverRead = isDocument ? firestore.getDocFromServer : firestore.getDocsFromServer;
    jest.mocked(defaultRead).mockResolvedValue({ from: 'caché RNFirebase' } as never);
    jest
      .mocked(serverRead)
      .mockRejectedValueOnce({ code: 'firestore/unavailable' })
      .mockResolvedValueOnce(remote as never);
    const read: () => Promise<unknown> = isDocument
      ? () => nativeFirestoreSdk.getDoc({ id: 'p', path: 'projects/p' })
      : () => nativeFirestoreSdk.getDocs({ firestore: {} });
    const key = `private:ana:server-source:${kind}`;
    const previous = networkStore.getState();
    try {
      reportNetworkUnavailable({ code: 'unavailable' });
      await setMemoryResource(key, cached);
      expect(await loadMemoryResource(key, read)).toBe(cached);
      expect(networkStore.getState().online).toBe(false);
      expect(await loadMemoryResource(key, read)).toBe(remote);
      expect(networkStore.getState().online).toBe(true);
    } finally {
      networkStore.setState(previous);
    }
  },
);
