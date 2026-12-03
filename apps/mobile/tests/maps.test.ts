import { Alert, Linking, Platform } from 'react-native';
import { mapsUrlForAddress, openAddressInMaps } from '../src/platform/maps';

const originalOS = Platform.OS;

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: originalOS, configurable: true });
  jest.clearAllMocks();
  jest.restoreAllMocks();
});

describe('mapsUrlForAddress', () => {
  it('devuelve null para direcciones vacías o solo espacios', () => {
    expect(mapsUrlForAddress('')).toBeNull();
    expect(mapsUrlForAddress('   ')).toBeNull();
  });

  it('genera URL de Apple Maps en iOS, geo: en Android y Google Maps en web', () => {
    const address = '  Calle Mayor 12, Madrid  ';
    const encoded = encodeURIComponent('Calle Mayor 12, Madrid');
    expect(mapsUrlForAddress(address, 'ios')).toBe(`https://maps.apple.com/?q=${encoded}`);
    expect(mapsUrlForAddress(address, 'android')).toBe(`geo:0,0?q=${encoded}`);
    expect(mapsUrlForAddress(address, 'web')).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encoded}`,
    );
  });
});

describe('openAddressInMaps', () => {
  it('no hace nada si la dirección está vacía', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openAddressInMaps('   ');
    expect(openURL).not.toHaveBeenCalled();
  });

  it('abre Apple Maps en iOS', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openAddressInMaps('Calle Mayor 12, Madrid');
    expect(openURL).toHaveBeenCalledWith(
      `https://maps.apple.com/?q=${encodeURIComponent('Calle Mayor 12, Madrid')}`,
    );
  });

  it('abre geo: directamente en Android sin bloquear por canOpenURL', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const canOpenURL = jest.spyOn(Linking, 'canOpenURL');
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openAddressInMaps('Calle Mayor 12, Madrid');
    const expected = `geo:0,0?q=${encodeURIComponent('Calle Mayor 12, Madrid')}`;
    expect(canOpenURL).not.toHaveBeenCalled();
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith(expected);
  });

  it('cae a Google Maps HTTPS en Android si openURL(geo:) rechaza', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    const openURL = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('no geo handler'))
      .mockResolvedValueOnce(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openAddressInMaps('Calle Mayor 12, Madrid');
    expect(openURL).toHaveBeenNthCalledWith(
      1,
      `geo:0,0?q=${encodeURIComponent('Calle Mayor 12, Madrid')}`,
    );
    expect(openURL).toHaveBeenNthCalledWith(
      2,
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('Calle Mayor 12, Madrid')}`,
    );
    expect(alert).not.toHaveBeenCalled();
  });

  it('muestra una alerta en Android si fallan geo: y el fallback HTTPS', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openAddressInMaps('Calle Mayor 12, Madrid');
    expect(alert).toHaveBeenCalledWith(
      'No se ha podido abrir Mapas',
      'Comprueba que tienes una aplicación instalada.',
    );
  });

  it('sanea surrogates UTF-16 aislados sin dejar promesa rechazada', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await expect(openAddressInMaps('Calle Mayor \uD800 12')).resolves.toBeUndefined();
    expect(openURL).toHaveBeenCalledWith(
      `https://maps.apple.com/?q=${encodeURIComponent('Calle Mayor \uFFFD 12')}`,
    );
  });

  it('muestra una alerta en español si falla abrir la URL', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no app'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await openAddressInMaps('Calle Mayor 12, Madrid');
    expect(alert).toHaveBeenCalledWith(
      'No se ha podido abrir Mapas',
      'Comprueba que tienes una aplicación instalada.',
    );
  });
});
