import { Alert, Linking, Platform } from 'react-native';

export type MapsPlatform = 'ios' | 'android' | 'web';

function currentPlatform(): MapsPlatform {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return 'web';
}

function sanitizeForUri(value: string): string {
  const withToWellFormed = value as string & { toWellFormed?: () => string };
  if (typeof withToWellFormed.toWellFormed === 'function') {
    return withToWellFormed.toWellFormed();
  }
  // Replace lone high or low UTF-16 surrogates with U+FFFD so encodeURIComponent never throws.
  return value.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '\uFFFD',
  );
}

function googleMapsWebUrl(sanitized: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sanitized)}`;
}

/**
 * Native maps URL for a postal address: Apple Maps on iOS, `geo:` intent on Android and Google Maps
 * web URL as fallback. Returns `null` when the address is empty.
 */
export function mapsUrlForAddress(address: string, platform: MapsPlatform = currentPlatform()) {
  const trimmed = sanitizeForUri(address.trim());
  if (!trimmed) return null;
  if (platform === 'ios') return `https://maps.apple.com/?q=${encodeURIComponent(trimmed)}`;
  if (platform === 'android') return `geo:0,0?q=${encodeURIComponent(trimmed)}`;
  return googleMapsWebUrl(trimmed);
}

/**
 * Opens an address in the device's maps app (Apple Maps on iOS, `geo:` with Google Maps web
 * fallback on Android). Shows a Spanish alert if no app can handle the URL.
 */
export async function openAddressInMaps(address: string) {
  const trimmed = address.trim();
  if (!trimmed) return;
  const platform = currentPlatform();

  try {
    const sanitized = sanitizeForUri(trimmed);
    const primary = mapsUrlForAddress(sanitized, platform);
    if (!primary) return;

    if (platform === 'android') {
      try {
        await Linking.openURL(primary);
        return;
      } catch {
        await Linking.openURL(googleMapsWebUrl(sanitized));
        return;
      }
    }
    await Linking.openURL(primary);
  } catch {
    Alert.alert('No se ha podido abrir Mapas', 'Comprueba que tienes una aplicación instalada.');
  }
}
