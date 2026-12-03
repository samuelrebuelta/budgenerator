import { Linking } from 'react-native';
import Constants from 'expo-constants';

/**
 * Public web of BudGenerator (same origin as `PUBLIC_APP_ORIGIN` in Functions). The legal texts
 * stay on the web (BG-014, «Se queda sólo en web») and open in the system browser.
 */
export const PUBLIC_WEB_ORIGIN = 'https://budgenerator.web.app';

export type LegalDocumentId = 'condiciones' | 'privacidad' | 'aviso-legal' | 'cookies';

export const DEMO_LEGAL_NOTICE =
  'Los textos legales no se abren en esta demo local. Usa solo datos ficticios.';

export function canOpenLegalDocuments() {
  // Use build intent, not the wizard's admission result: a failed demo check must not open PRO.
  return Constants.expoConfig?.extra?.starterSetup?.mode !== 'demo';
}

export function legalDocumentUrl(id: LegalDocumentId): string {
  return `${PUBLIC_WEB_ORIGIN}/legal/${id}`;
}

/** Opens a legal text of the web in the system browser. */
export function openLegalDocument(id: LegalDocumentId): Promise<void> {
  if (!canOpenLegalDocuments()) return Promise.resolve();
  return Linking.openURL(legalDocumentUrl(id));
}
