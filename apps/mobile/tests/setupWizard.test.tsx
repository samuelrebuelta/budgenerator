import { useState } from 'react';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CatalogChapterDetails, CatalogReview } from '../src/features/setup/CatalogReview';
import { SetupFrame } from '../src/features/setup/SetupFrame';
import { TradePicker } from '../src/features/setup/TradePicker';
import { Text, TextField } from '../src/ui';

// The Jest View mock has no native Android ripple commands; keep Pressable's event handling.
jest.mock('react-native/Libraries/Components/Pressable/useAndroidRippleForView', () => () => null);

jest.mock(
  'react-native/Libraries/Components/Switch/AndroidSwitchNativeComponent',
  () => require('./androidSwitchMock').default,
);

// Neither host can reset its native value in Jest after a controlled change event.
jest.mock('react-native/Libraries/Components/Switch/SwitchNativeComponent', () => ({
  __esModule: true,
  default: 'RCTSwitch',
  Commands: { setValue: jest.fn() },
}));

const trades = [
  { id: 'electricidad', label: 'Electricidad', description: 'Puntos de luz y cuadro' },
  { id: 'carpinteria-madera', label: 'Carpintería de madera', description: 'Puertas y tarima' },
];

const chapters = [
  { id: 'lighting', label: 'Iluminación', included: true, itemCount: 2, priceRange: '20–35 €' },
];

const safeArea = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

it('marca varios oficios como casillas y actualiza el contador controlado', async () => {
  function Selection() {
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    return (
      <TradePicker
        trades={trades}
        selectedIds={selectedIds}
        itemCount={selectedIds.length === 2 ? 3 : selectedIds.length}
        onToggle={(id) =>
          setSelectedIds((ids) => (ids.includes(id) ? ids.filter((it) => it !== id) : [...ids, id]))
        }
        reduceMotion
      />
    );
  }

  await render(<Selection />);

  const first = screen.getByRole('checkbox', { name: /^Electricidad/ });
  const second = screen.getByRole('checkbox', { name: /^Carpintería de madera/ });
  expect(first).not.toBeChecked();
  await userEvent.press(first);
  expect(first).toBeChecked();
  expect(screen.getByText('1 oficio · 1 partida')).toBeOnTheScreen();
  await userEvent.press(second);
  expect(first).toBeChecked();
  expect(second).toBeChecked();
  expect(screen.getByText('2 oficios · 3 partidas')).toBeOnTheScreen();
  await userEvent.press(first);
  expect(first).not.toBeChecked();
  expect(second).toBeChecked();
});

it('acepta texto y acciones del teclado sin exigir un primer toque para cerrar el teclado', async () => {
  function Form() {
    const [name, setName] = useState('');
    const [submitted, setSubmitted] = useState('');
    const submit = () => setSubmitted(name);
    return (
      <SafeAreaProvider initialMetrics={safeArea}>
        <SetupFrame
          title="Prepara tu catálogo"
          stepLabel="Paso 1 de 3"
          primaryAction={{ label: 'Empezar', onPress: submit, disabled: !name }}
        >
          <TextField
            label="Nombre comercial"
            value={name}
            onChangeText={setName}
            returnKeyType="go"
            onSubmitEditing={submit}
          />
          {submitted ? <Text>{`Nombre: ${submitted}`}</Text> : null}
        </SetupFrame>
      </SafeAreaProvider>
    );
  }

  await render(<Form />);
  const field = screen.getByLabelText('Nombre comercial');
  expect(screen.getByRole('header', { name: 'Prepara tu catálogo' })).toBeOnTheScreen();
  expect(screen.getByTestId('setup-scroll').props.keyboardShouldPersistTaps).toBe('handled');
  expect(screen.getByRole('button', { name: 'Empezar' })).toBeDisabled();
  await userEvent.type(field, 'Taller Norte', { submitEditing: true });
  expect(screen.getByText('Nombre: Taller Norte')).toBeOnTheScreen();
  await userEvent.clear(field);
  await userEvent.type(field, 'Taller Sur', { skipBlur: true });
  await userEvent.press(screen.getByRole('button', { name: 'Empezar' }));
  expect(screen.getByText('Nombre: Taller Sur')).toBeOnTheScreen();
});

it('conserva la revisión y sustituye Añadir por una acción distinta hasta que se refresca el catálogo', async () => {
  const confirm = jest.fn();
  const refresh = jest.fn();
  const review = (offline: boolean, conflict = false, loading = false, refreshing = false) => (
    <SafeAreaProvider initialMetrics={safeArea}>
      <SetupFrame
        title="Tu catálogo base"
        stepLabel="Paso 3 de 3"
        scroll={false}
        offline={offline}
        conflict={conflict ? { onReview: refresh, loading: refreshing } : undefined}
        primaryAction={{
          label: 'Añadir a mi catálogo',
          onPress: confirm,
          loading,
          requiresConnection: true,
        }}
      >
        <CatalogReview chapters={chapters} referenceDate="noviembre de 2026" demo />
      </SetupFrame>
    </SafeAreaProvider>
  );

  const view = await render(review(true));
  expect(screen.getByText(/sin conexión/i)).toBeOnTheScreen();
  expect(screen.getByText('Iluminación')).toBeOnTheScreen();
  expect(screen.getByText(/precios orientativos sin IVA/i)).toBeOnTheScreen();
  expect(screen.getByText(/precios sintéticos/i)).toBeOnTheScreen();
  const add = screen.getByRole('button', { name: 'Añadir a mi catálogo' });
  expect(add).toBeDisabled();
  await fireEvent.press(add);
  expect(confirm).not.toHaveBeenCalled();

  await view.rerender(review(false, undefined, true));
  expect(add).toBeBusy();
  expect(add).toBeDisabled();
  await view.rerender(review(false, true));
  expect(screen.getByRole('alert')).toHaveTextContent(/el catálogo ha cambiado/i);
  expect(screen.queryByRole('button', { name: 'Añadir a mi catálogo' })).toBeNull();
  const reviewButton = screen.getByRole('button', { name: 'Revisar catálogo actualizado' });
  await userEvent.press(reviewButton);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();

  await view.rerender(review(false, true, false, true));
  expect(reviewButton).toBeBusy();
  expect(reviewButton).toBeDisabled();
  await view.rerender(review(true, true));
  expect(reviewButton).toBeDisabled();

  await view.rerender(review(false));
  expect(screen.queryByRole('button', { name: 'Revisar catálogo actualizado' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Añadir a mi catálogo' })).toBeEnabled();
  expect(screen.getByText('Iluminación')).toBeOnTheScreen();
  expect(screen.getByText('2 partidas incluidas')).toBeOnTheScreen();
  expect(confirm).not.toHaveBeenCalled();
});

it('expone la caída de red aunque el conflicto no cambie: anuncio iOS o región viva Android', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  const conflict = { onReview: jest.fn() };
  const review = (offline: boolean) => (
    <SafeAreaProvider initialMetrics={safeArea}>
      <SetupFrame
        title="Tu catálogo base"
        offline={offline}
        conflict={conflict}
        error="El catálogo ha cambiado. Revisa el catálogo actualizado."
      >
        <Text>Iluminación</Text>
      </SetupFrame>
    </SafeAreaProvider>
  );

  try {
    const view = await render(review(false));
    if (Platform.OS === 'ios') {
      expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/el catálogo ha cambiado/i));
      announce.mockClear();
      await view.rerender(review(true));
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(/^sin conexión/i));
    } else {
      expect(screen.queryByText(/^sin conexión/i)).toBeNull();
      await view.rerender(review(true));
      expect(screen.getByRole('alert')).toHaveProp('accessibilityLiveRegion', 'assertive');
      const [networkNotice] = screen.container.queryAll(
        ({ props }) =>
          props.accessibilityRole === 'summary' && props.accessibilityLiveRegion === 'polite',
      );
      expect(networkNotice).toHaveTextContent(/^sin conexión/i);
      expect(announce).not.toHaveBeenCalled();
    }
  } finally {
    announce.mockRestore();
  }
});

it('los controles optativos solicitan ajustes y exclusiones sin mutar los valores de entrada', async () => {
  const adjust = jest.fn();
  const selectChapter = jest.fn();
  const openChapter = jest.fn();
  const selectItem = jest.fn();
  await render(
    <>
      <CatalogReview
        chapters={chapters}
        referenceDate="noviembre de 2026"
        adjustmentPercent={0}
        adjustmentExample="Una partida de 100 € queda en 100 €."
        onAdjustmentChange={adjust}
        onOpenChapter={openChapter}
        onChapterIncludedChange={selectChapter}
      />
      <CatalogChapterDetails
        items={[
          { id: 'outlet', label: 'Toma de corriente', unit: 'ud', price: '20 €', included: false },
        ]}
        onItemIncludedChange={selectItem}
      />
    </>,
  );

  expect(screen.getByText('Una partida de 100 € queda en 100 €.')).toBeOnTheScreen();
  const higher = screen.getByRole('radio', { name: '+5 %' });
  await userEvent.press(higher);
  expect(adjust).toHaveBeenCalledWith(5);
  expect(higher).not.toBeChecked();
  expect(screen.getByRole('radio', { name: '0 %' })).toBeChecked();

  await userEvent.press(screen.getByRole('button', { name: /ver partidas de iluminación/i }));
  expect(openChapter).toHaveBeenCalledWith('lighting');
  const chapterSwitch = screen.getByRole('switch', { name: 'Incluir Iluminación' });
  expect(chapterSwitch).toBeChecked();
  await fireEvent(chapterSwitch, 'change', { nativeEvent: { value: false } });
  expect(selectChapter).toHaveBeenCalledWith('lighting', false);
  const itemSwitch = screen.getByRole('switch', { name: 'Incluir Toma de corriente' });
  expect(itemSwitch).not.toBeChecked();
  await fireEvent(itemSwitch, 'change', { nativeEvent: { value: true } });
  expect(selectItem).toHaveBeenCalledWith('outlet', true);
});

it('expone el recuento, rango y exclusión en el nombre accesible de la acción de detalle', async () => {
  await render(
    <CatalogReview
      chapters={[
        ...chapters,
        { id: 'excluded', label: 'Canalizaciones', included: false, itemCount: 0 },
      ]}
      referenceDate="noviembre de 2026"
      onOpenChapter={jest.fn()}
    />,
  );
  expect(
    screen.getByRole('button', { name: /iluminación.*2 partidas.*20–35 €/i }),
  ).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: /canalizaciones.*excluido/i })).toBeOnTheScreen();
});

it('bloquea ajuste, exclusiones y detalle durante una operación sin perder la edición offline', async () => {
  const adjust = jest.fn();
  const selectChapter = jest.fn();
  const openChapter = jest.fn();
  const selectItem = jest.fn();
  const items = [
    { id: 'outlet', label: 'Toma de corriente', unit: 'ud', price: '20 €', included: false },
  ];
  const review = (pending: boolean, offline: boolean) => (
    <SafeAreaProvider initialMetrics={safeArea}>
      <SetupFrame title="Tu catálogo base" scroll={false} offline={offline}>
        <CatalogReview
          chapters={chapters}
          referenceDate="noviembre de 2026"
          adjustmentPercent={5}
          pending={pending}
          onAdjustmentChange={adjust}
          onOpenChapter={openChapter}
          onChapterIncludedChange={selectChapter}
        />
        <CatalogChapterDetails items={items} pending={pending} onItemIncludedChange={selectItem} />
      </SetupFrame>
    </SafeAreaProvider>
  );

  const view = await render(review(true, false));
  const radio = screen.getByRole('radio', { name: '+10 %' });
  const selected = screen.getByRole('radio', { name: '+5 %' });
  const chapterSwitch = screen.getByRole('switch', { name: 'Incluir Iluminación' });
  const itemSwitch = screen.getByRole('switch', { name: 'Incluir Toma de corriente' });
  const detail = screen.getByRole('button', { name: /ver partidas de iluminación/i });
  for (const control of [radio, selected, chapterSwitch, itemSwitch, detail]) {
    expect(control).toBeDisabled();
  }
  await fireEvent.press(radio);
  await fireEvent.press(detail);
  await fireEvent(chapterSwitch, 'change', { nativeEvent: { value: false } });
  await fireEvent(itemSwitch, 'change', { nativeEvent: { value: true } });
  for (const callback of [adjust, openChapter, selectChapter, selectItem]) {
    expect(callback).not.toHaveBeenCalled();
  }

  await view.rerender(review(false, true));
  expect(selected).toBeChecked();
  expect(chapterSwitch).toBeChecked();
  expect(itemSwitch).not.toBeChecked();
  for (const control of [radio, chapterSwitch, itemSwitch, detail]) {
    expect(control).toBeEnabled();
  }
  await userEvent.press(radio);
  expect(adjust).toHaveBeenCalledWith(10);
});

it('explica una revisión con cero partidas y admite una vista sin controles optativos', async () => {
  await render(
    <CatalogReview
      chapters={[{ id: 'lighting', label: 'Iluminación', included: false, itemCount: 0 }]}
      referenceDate="noviembre de 2026"
    />,
  );

  expect(screen.getByText(/incluye al menos una partida/i)).toBeOnTheScreen();
  expect(screen.getByText('Excluido')).toBeOnTheScreen();
  expect(screen.queryByRole('switch')).not.toBeOnTheScreen();
  expect(screen.queryByRole('radio')).not.toBeOnTheScreen();
  expect(screen.queryByText(/precios sintéticos/i)).not.toBeOnTheScreen();
});
