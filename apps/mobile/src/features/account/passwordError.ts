import { t } from '@bg/domain/i18n';

export function passwordError(error: unknown, fallback: string) {
  switch ((error as { code?: string } | null)?.code) {
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return t('settings.wrongPassword');
    case 'auth/too-many-requests':
      return t('settings.tooManyRequests');
    default:
      return fallback;
  }
}
