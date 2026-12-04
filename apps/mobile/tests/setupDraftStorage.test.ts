import { setupDraftStorage } from '../src/platform/draftStorage';
import { deleteUserStorage, existingUserStorage } from '../src/platform/userStorage';

it('isolates setup drafts by UID and never creates files on a late read or removal after D3', async () => {
  const a = 'bg-setup-draft:setup-test-A';
  const b = 'bg-setup-draft:setup-test-B';
  setupDraftStorage.setItem(a, 'A');
  setupDraftStorage.setItem(b, 'B');
  expect(setupDraftStorage.getItem(a)).toBe('A');
  expect(existingUserStorage('setup-test-A')?.getString(b)).toBeUndefined();
  await expect(deleteUserStorage('setup-test-A')).resolves.toBe(true);
  expect(setupDraftStorage.getItem(a)).toBeNull();
  setupDraftStorage.removeItem(a);
  expect(existingUserStorage('setup-test-A')).toBeNull();
  expect(setupDraftStorage.getItem(b)).toBe('B');
});
