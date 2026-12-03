import { render } from '@testing-library/react-native';
import { setSessionUid } from '@bg/app-core/session';
import TabsLayout from '../app/(app)/(tabs)/_layout';
import { readLastTab } from '../src/navigation/lastTab';
import { deleteUserStorage, existingUserStorage } from '../src/platform/userStorage';
import { SessionContext } from '../src/session/context';
import { setMockUser } from './helpers';

let mockFocus: () => void;

jest.mock('expo-router/native-tabs', () => ({
  NativeTabs: Object.assign(
    ({
      screenListeners,
    }: {
      screenListeners: (event: { route: { name: string } }) => { focus: () => void };
    }) => {
      mockFocus = screenListeners({ route: { name: 'team' } }).focus;
      return null;
    },
    { Trigger: Object.assign(() => null, { Label: () => null, Icon: () => null }) },
  ),
}));

it('un foco capturado no guarda la tab tras cambiar de usuario ni tras reabrir el mismo UID', async () => {
  setMockUser({ uid: 'tab-alice' });
  setSessionUid('tab-alice');
  await render(
    <SessionContext
      value={{
        status: 'signedIn',
        uid: 'tab-alice',
        admitted: null,
        deviceReady: true,
        resetError: null,
        retryReset: () => undefined,
      }}
    >
      <TabsLayout />
    </SessionContext>,
  );
  mockFocus();
  expect(readLastTab('tab-alice')).toBe('team');
  // Auth can switch before its reconciliation invalidates the shared revision.
  setMockUser({ uid: 'tab-bob' });
  await deleteUserStorage('tab-alice');
  mockFocus();
  expect(existingUserStorage('tab-alice')).toBeNull();

  setSessionUid('tab-bob');
  setMockUser({ uid: 'tab-alice' });
  setSessionUid('tab-alice');
  mockFocus();
  expect(existingUserStorage('tab-alice')).toBeNull();
});
