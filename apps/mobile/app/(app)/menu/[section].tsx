import { Redirect, useLocalSearchParams } from 'expo-router';
import { MENU_SECTIONS } from '../../../src/navigation/menu';

/** Compatibility for callers using the original dynamic route (e.g. Solicitudes). */
export default function MenuSectionRedirect() {
  const { section } = useLocalSearchParams<{ section: string }>();
  return <Redirect href={MENU_SECTIONS.find((entry) => entry.id === section)?.href ?? '/menu'} />;
}
