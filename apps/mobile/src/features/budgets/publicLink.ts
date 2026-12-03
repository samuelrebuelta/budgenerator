import { Platform, Share } from 'react-native';
import { publishBudgetLink, type PublishBudgetLinkDeps } from '@bg/app-core/publishBudgetLink';
import type { BudgetShareTarget } from '@bg/firebase-api/budget';
import type { CompanyProfile } from '@bg/domain/types';
import { PUBLIC_WEB_ORIGIN } from '../../platform/webLinks';

/** Public viewer of the web (`/shared/:token`); it stays web-only (BG-014, «Se queda sólo en web»). */
export function publicBudgetUrl(token: string) {
  return `${PUBLIC_WEB_ORIGIN}/shared/${token}`;
}

export type PublicLinkResult =
  { status: 'unverified' } | { status: 'shared'; token: string; url: string };

/**
 * «Crear enlace público» of the web's `ShareButton`: requires a verified email, creates the
 * 30-day snapshot and opens the native share sheet with the link (instead of `navigator.share`).
 */
export async function createPublicLink(
  target: BudgetShareTarget,
  company: CompanyProfile,
  deps: PublishBudgetLinkDeps,
): Promise<PublicLinkResult> {
  const result = await publishBudgetLink(target, company, deps);
  deps.readBudgetForShare(target);
  if (result.status === 'unverified') return result;
  const { token } = result;
  const url = publicBudgetUrl(token);
  const title = company.name || 'Presupuesto · budgenerator';
  // iOS shares `url` as a link item; Android only shares text, so the link goes in `message`.
  await Share.share(Platform.OS === 'ios' ? { title, url } : { title, message: url }, {
    dialogTitle: 'Compartir enlace del presupuesto',
    subject: 'Presupuesto',
  });
  deps.readBudgetForShare(target);
  return { status: 'shared', token, url };
}
