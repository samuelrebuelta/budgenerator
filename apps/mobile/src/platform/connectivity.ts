import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import type { ConnectivityPort } from '@bg/app-core/ports';
import { isLocalProjectReceiptsEnabled } from './firebase';
import { canUseSetupDemo } from './setupEnvironment';

/** Online when connected and the internet is not known to be unreachable (captive portals). */
export function isOnlineState(state: Pick<NetInfoState, 'isConnected' | 'isInternetReachable'>) {
  if (state.isConnected === null) return undefined;
  return state.isConnected && state.isInternetReachable !== false;
}

let lastKnown: boolean | undefined;
let linkOnly: boolean | undefined;

/**
 * NetInfo as `@bg/app-core`'s `ConnectivityPort`. NetInfo only reports asynchronously, so the
 * port answers with the last state it saw (`undefined` before the first event) and
 * `watchConnectivity()` forwards each change to the network store, like `online`/`offline` on web.
 */
export const netInfoConnectivity: ConnectivityPort = {
  isOnline: () => lastKnown,
  subscribe(listener) {
    // This is the first NetInfo operation. configure() would drop existing listeners, so the
    // immutable launch policy is set once, before addEventListener creates the singleton.
    if (linkOnly === undefined) {
      // The root bootstrap has already bound the Firebase emulators. Receipts does not opt
      // into the setup demo; both local modes only share the link policy.
      linkOnly = isLocalProjectReceiptsEnabled() || canUseSetupDemo();
      if (linkOnly) NetInfo.configure({ reachabilityShouldRun: () => false });
    }
    return NetInfo.addEventListener((state) => {
      // Disabling the HTTP fallback can report Internet=false even with a usable local link.
      // Only a Firebase response, not NetInfo, can restore service availability in app-core.
      const online = linkOnly ? (state.isConnected ?? undefined) : isOnlineState(state);
      if (online === undefined || online === lastKnown) return;
      lastKnown = online;
      listener(online);
    });
  },
};
