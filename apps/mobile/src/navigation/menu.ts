import type { IconName } from '../ui/Icon';

/**
 * Entries of the account menu with the web's labels and order (`COMPANY_LINKS`,
 * `ACCOUNT_LINKS`). Keep these paths stable for in-app links and the help topics.
 */
export const MENU_SECTIONS = [
  { id: 'profile', title: 'Mi empresa', icon: 'home', href: '/menu/profile' },
  { id: 'catalog', title: 'Catálogo', icon: 'book-open', href: '/menu/catalog' },
  { id: 'templates', title: 'Plantillas de presupuestos', icon: 'layout', href: '/menu/templates' },
  { id: 'estimator', title: 'Estimador público', icon: 'grid', href: '/menu/estimator' },
  { id: 'account', title: 'Mi cuenta', icon: 'user', href: '/menu/account' },
  { id: 'help', title: 'Ayuda', icon: 'help-circle', href: '/menu/help' },
] as const satisfies readonly { id: string; title: string; icon: IconName; href: string }[];
