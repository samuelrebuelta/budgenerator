import { useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Text } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Checkbox } from '../src/ui/Checkbox';
import { LoadingScreen } from '../src/ui/LoadingScreen';
import * as nativePlatform from '../src/ui/platform';

const checkbox = { name: 'Pintura' };

function ControlledCheckbox() {
  const [checked, setChecked] = useState(false);
  return (
    <Checkbox checked={checked} onChange={setChecked} accessibilityLabel={checkbox.name}>
      <Text>Pintura</Text>
    </Checkbox>
  );
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('marca de inmediato con el área táctil de la plataforma y anima solo el glifo local', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  await render(<ControlledCheckbox />);

  const target = Platform.OS === 'android' ? 48 : 44;
  expect(screen.getByRole('checkbox', checkbox)).toHaveStyle({ width: target, minHeight: target });
  expect(timing).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('checkbox', checkbox));

  expect(screen.getByRole('checkbox', checkbox)).toBeChecked();
  expect(timing).toHaveBeenCalledTimes(1);
  expect(timing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ duration: 120, toValue: 1, useNativeDriver: true }),
  );
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  expect(screen.getByRole('checkbox', checkbox)).not.toBeChecked();
  expect(timing).toHaveBeenCalledTimes(1);
});

it.each(['android', 'ios'] as const)(
  'mantiene el check decorativo y sincronizado con su control en %s',
  async (platform) => {
    jest.replaceProperty(nativePlatform, 'isAndroid', platform === 'android');
    const symbols = jest.requireMock<typeof import('expo-symbols')>('expo-symbols');
    const symbol = jest.spyOn(symbols, 'SymbolView');
    const timing = jest.spyOn(Animated, 'timing');
    await render(<ControlledCheckbox />);

    await fireEvent.press(screen.getByRole('checkbox', checkbox));
    expect(screen.getByRole('checkbox', checkbox)).toBeChecked();
    expect(timing).toHaveBeenCalledTimes(1);
    if (platform === 'ios') {
      expect(symbol.mock.calls[0]?.[0]).toMatchObject({ name: { ios: 'checkmark' }, size: 14 });
    } else {
      expect(symbol).not.toHaveBeenCalled();
      const [glyph] = screen.container.queryAll(
        ({ props }) =>
          props.allowFontScaling === false &&
          props.accessibilityElementsHidden === true &&
          props.importantForAccessibility === 'no-hide-descendants',
      );
      expect(glyph).toHaveStyle({ fontSize: 14 });
    }
    expect(screen.queryByRole('image')).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', checkbox));
    expect(screen.getByRole('checkbox', checkbox)).not.toBeChecked();
    expect(timing).toHaveBeenCalledTimes(1);
  },
);

it('no anima un valor previo, una solicitud ignorada ni una actualización externa posterior', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const view = (checked: boolean) => (
    <Checkbox checked={checked} onChange={() => {}} accessibilityLabel={checkbox.name}>
      <Text>Pintura</Text>
    </Checkbox>
  );
  const { rerender } = await render(view(true));
  expect(screen.getByRole('checkbox', checkbox)).toBeChecked();
  await rerender(view(false));
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  expect(screen.getByRole('checkbox', checkbox)).not.toBeChecked();
  await rerender(view(true));

  expect(screen.getByRole('checkbox', checkbox)).toBeChecked();
  expect(timing).not.toHaveBeenCalled();
});

it('aplica Reducir movimiento en vivo, sin repetir el glifo al volver a habilitarlo', async () => {
  const accessibility = jest.spyOn(AccessibilityInfo, 'addEventListener');
  const timing = jest.spyOn(Animated, 'timing');
  await render(<ControlledCheckbox />);
  const listener = accessibility.mock.calls.findLast(
    ([event]) => event === 'reduceMotionChanged',
  )?.[1];
  expect(listener).toBeDefined();

  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  const animation = timing.mock.results[0]?.value;
  expect(animation).toBeDefined();
  const stop = jest.spyOn(animation!, 'stop');
  await act(() => listener!(true));
  expect(stop).toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  expect(screen.getByRole('checkbox', checkbox)).toBeChecked();
  expect(timing).toHaveBeenCalledTimes(1);

  await act(() => listener!(false));
  expect(timing).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  await fireEvent.press(screen.getByRole('checkbox', checkbox));
  expect(timing).toHaveBeenCalledTimes(2);
});

it('comunica la carga de inmediato pero solo muestra el spinner tras 160 ms sostenidos', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const { rerender } = await render(<LoadingScreen />);

  expect(screen.getByText('Cargando…')).toBeOnTheScreen();
  await act(() => jest.advanceTimersByTime(159));
  expect(screen.queryByTestId('loading-indicator', { includeHiddenElements: true })).toBeNull();
  await act(() => jest.advanceTimersByTime(1));
  expect(
    screen.getByTestId('loading-indicator', { includeHiddenElements: true }),
  ).toBeOnTheScreen();
  expect(timing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ duration: 100, toValue: 1, useNativeDriver: true }),
  );

  const onRetry = jest.fn();
  await rerender(<LoadingScreen error="Error de carga" onRetry={onRetry} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Error de carga');
  expect(screen.queryByTestId('loading-indicator', { includeHiddenElements: true })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Reintentar' }));
  expect(onRetry).toHaveBeenCalledTimes(1);
});

it('cancela el indicador en una carga rápida y reinicia el umbral tras mostrar la copia guardada', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const { rerender } = await render(<LoadingScreen />);
  await act(() => jest.advanceTimersByTime(100));
  await rerender(<LoadingScreen message="Abriendo la última copia guardada…" />);
  expect(screen.getByText('Abriendo la última copia guardada…')).toBeOnTheScreen();
  await rerender(<LoadingScreen />);
  await act(() => jest.advanceTimersByTime(80));
  expect(screen.queryByTestId('loading-indicator', { includeHiddenElements: true })).toBeNull();
  await rerender(<Text>Contenido</Text>);
  expect(screen.getByText('Contenido')).toBeOnTheScreen();
  await act(() => jest.advanceTimersByTime(200));
  expect(timing).not.toHaveBeenCalled();
});

it('si no se puede consultar Reducir movimiento, mantiene el texto sin montar un spinner', async () => {
  jest
    .mocked(AccessibilityInfo.isReduceMotionEnabled)
    .mockRejectedValue(new Error('No disponible'));
  const timing = jest.spyOn(Animated, 'timing');
  await render(<LoadingScreen />);
  await act(() => jest.advanceTimersByTime(160));

  expect(screen.getByText('Cargando…')).toBeOnTheScreen();
  expect(screen.queryByTestId('loading-indicator', { includeHiddenElements: true })).toBeNull();
  expect(timing).not.toHaveBeenCalled();
});

it('retira el spinner al activar Reducir movimiento y no repite la entrada al desactivarlo', async () => {
  const accessibility = jest.spyOn(AccessibilityInfo, 'addEventListener');
  const timing = jest.spyOn(Animated, 'timing');
  await render(<LoadingScreen />);
  await act(() => jest.advanceTimersByTime(160));
  const indicator = () =>
    screen.queryByTestId('loading-indicator', { includeHiddenElements: true });
  expect(indicator()).not.toBeNull();
  const stop = jest.spyOn(timing.mock.results[0]!.value!, 'stop');
  const listener = accessibility.mock.calls.findLast(
    ([event]) => event === 'reduceMotionChanged',
  )![1];

  await act(() => listener(true));
  expect(indicator()).toBeNull();
  expect(stop).toHaveBeenCalled();
  expect(screen.getByText('Cargando…')).toBeOnTheScreen();
  await act(() => listener(false));
  expect(indicator()).not.toBeNull();
  expect(timing).toHaveBeenCalledTimes(1);
});

it('no muestra el spinner con preferencia pendiente ni deja que una consulta tardía sustituya el evento', async () => {
  let resolve!: (value: boolean) => void;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const accessibility = jest.spyOn(AccessibilityInfo, 'addEventListener');
  await render(<LoadingScreen />);
  await act(() => jest.advanceTimersByTime(160));
  const indicator = () =>
    screen.queryByTestId('loading-indicator', { includeHiddenElements: true });
  expect(indicator()).toBeNull();
  const listener = accessibility.mock.calls.findLast(
    ([event]) => event === 'reduceMotionChanged',
  )![1];

  await act(() => listener(true));
  await act(() => resolve(false));
  expect(indicator()).toBeNull();
  await act(() => listener(false));
  expect(indicator()).not.toBeNull();
});

it('ignora una consulta de un suscriptor desmontado aunque ya haya otro suscriptor', async () => {
  let resolve!: (value: boolean) => void;
  jest
    .mocked(AccessibilityInfo.isReduceMotionEnabled)
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValueOnce(true);
  const { unmount } = await render(<LoadingScreen />);
  await unmount();
  await render(<LoadingScreen />);
  await act(() => resolve(false));
  await act(() => jest.advanceTimersByTime(160));

  expect(screen.getByText('Cargando…')).toBeOnTheScreen();
  expect(screen.queryByTestId('loading-indicator', { includeHiddenElements: true })).toBeNull();
});
