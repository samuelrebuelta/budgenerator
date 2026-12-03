import { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { router, Stack } from 'expo-router';
import { renderRouter } from 'expo-router/testing-library';
import { Platform, View } from 'react-native';
import { DateField } from '../src/ui/DateField';
import {
  cancelAndroidDate,
  confirmAndroidDate,
  openAndroidDateDialog,
  openNativeDateDialog,
} from './nativeDatePicker';

describe('DateField', () => {
  beforeEach(() => openNativeDateDialog.mockClear());

  it('permite cancelar y confirmar en Android o cierra el calendario inline al deshabilitarse en iOS', async () => {
    const onChange = jest.fn();
    const { rerender } = await render(
      <DateField
        label="Fecha"
        value={Platform.OS === 'android' ? '2026-11-14' : ''}
        maximumDate="2026-11-25"
        onChange={onChange}
        testID="test-date"
      />,
    );

    if (Platform.OS === 'android') {
      const dialog = await openAndroidDateDialog('test-date');
      expect(dialog.value.toDateString()).toBe(new Date(2026, 10, 14).toDateString());
      expect(dialog.maximumDate?.toDateString()).toBe(new Date(2026, 10, 25).toDateString());
      await cancelAndroidDate(dialog);
      await confirmAndroidDate(dialog, new Date(2026, 10, 19, 12));
      expect(onChange).not.toHaveBeenCalled();
      await confirmAndroidDate(
        await openAndroidDateDialog('test-date'),
        new Date(2026, 10, 20, 12),
      );
      expect(onChange.mock.calls).toEqual([['2026-11-20']]);
      return;
    }

    await fireEvent.press(screen.getByTestId('test-date'));
    expect(screen.getByTestId('test-date-picker')).toBeOnTheScreen();

    await rerender(
      <DateField label="Fecha" value="" disabled onChange={onChange} testID="test-date" />,
    );
    expect(screen.queryByTestId('test-date-picker')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    // Even when re-enabled, the inline calendar stays closed until pressed again.
    await rerender(<DateField label="Fecha" value="" onChange={onChange} testID="test-date" />);
    expect(screen.queryByTestId('test-date-picker')).toBeNull();
  });

  it('impide abrir el diálogo Android o ignora el evento del selector compacto iOS cuando disabled es true', async () => {
    const onChange = jest.fn();
    await render(
      <DateField
        label="Fecha"
        value="2026-11-14"
        disabled
        onChange={onChange}
        testID="test-date"
      />,
    );

    if (Platform.OS === 'android') {
      const chip = screen.getByTestId('test-date');
      expect(chip).toBeDisabled();
      await fireEvent.press(chip);
      expect(openNativeDateDialog).not.toHaveBeenCalled();
    } else {
      const picker = screen.getByTestId('test-date-picker');
      expect(picker).toHaveProp('disabled', true);
      await fireEvent(picker, 'valueChange', { nativeEvent: {} }, new Date(2026, 11, 20, 12));
    }
    expect(onChange).not.toHaveBeenCalled();
  });

  it('con clearable muestra «Quitar fecha» cuando hay valor y está habilitado', async () => {
    const onChange = jest.fn();
    const { rerender } = await render(
      <DateField
        label="Fecha"
        value="2026-11-14"
        clearable
        onChange={onChange}
        testID="test-date"
      />,
    );

    const clear = screen.getByRole('button', { name: 'Quitar fecha' });
    await fireEvent.press(clear);
    expect(onChange).toHaveBeenCalledWith('');

    await rerender(
      <DateField
        label="Fecha"
        value="2026-11-14"
        clearable
        disabled
        onChange={onChange}
        testID="test-date"
      />,
    );
    expect(screen.queryByRole('button', { name: 'Quitar fecha' })).toBeNull();
  });
});

if (Platform.OS === 'android') {
  describe('vigencia del diálogo Android de DateField', () => {
    const dismiss = jest.mocked(DateTimePickerAndroid.dismiss);
    const chosen = new Date(2026, 10, 20, 12);

    beforeEach(() => {
      openNativeDateDialog.mockClear();
      dismiss.mockClear();
    });

    it.each(['disabled', 'loading'] as const)(
      'invalida un diálogo abierto al activar %s',
      async (state) => {
        const onChange = jest.fn();
        const field = (
          <DateField label="Fecha" value="2026-11-14" onChange={onChange} testID="test-date" />
        );
        const { rerender } = await render(field);
        const previous = await openAndroidDateDialog('test-date');
        dismiss.mockImplementationOnce(async () => {
          previous.onValueChange!(
            { nativeEvent: { timestamp: chosen.getTime(), utcOffset: 0 } },
            chosen,
          );
          if (state === 'loading') throw new Error('Diálogo ya cerrado');
          return true;
        });

        await rerender(<DateField {...field.props} {...{ [state]: true }} />);
        expect(screen.getByTestId('test-date')).toBeDisabled();
        await confirmAndroidDate(previous, chosen);
        expect(onChange).not.toHaveBeenCalled();
        expect(dismiss.mock.calls).toEqual([['date', 'material']]);

        await rerender(field);
        const current = await openAndroidDateDialog('test-date');
        await cancelAndroidDate(previous);
        await confirmAndroidDate(previous, chosen);
        expect(onChange).not.toHaveBeenCalled();
        await confirmAndroidDate(current, chosen);
        expect(onChange.mock.calls).toEqual([['2026-11-20']]);
      },
    );

    it('invalida el diálogo si cambia la fecha mientras está abierto', async () => {
      const onChange = jest.fn();
      const field = (
        <DateField label="Fecha" value="2026-11-14" onChange={onChange} testID="test-date" />
      );
      const { rerender } = await render(field);
      const dialog = await openAndroidDateDialog('test-date');

      await rerender(<DateField {...field.props} value="2026-11-18" />);
      await confirmAndroidDate(dialog, chosen);
      expect(onChange).not.toHaveBeenCalled();
      expect(dismiss.mock.calls).toEqual([['date', 'material']]);
    });

    it('confirma con el handler actual una sola vez si el campo sigue vigente', async () => {
      const before = jest.fn();
      const after = jest.fn();
      const { rerender } = await render(
        <DateField label="Fecha" onChange={before} testID="test-date" />,
      );
      const dialog = await openAndroidDateDialog('test-date');
      await rerender(<DateField label="Fecha" onChange={after} testID="test-date" />);

      await confirmAndroidDate(dialog, chosen);
      await confirmAndroidDate(dialog, chosen);

      expect(before).not.toHaveBeenCalled();
      expect(after.mock.calls).toEqual([['2026-11-20']]);
    });

    it('invalida el diálogo al desmontar el campo', async () => {
      const onChange = jest.fn();
      const { unmount } = await render(
        <DateField label="Fecha" onChange={onChange} testID="test-date" />,
      );
      const dialog = await openAndroidDateDialog('test-date');

      await unmount();
      await confirmAndroidDate(dialog, chosen);
      expect(onChange).not.toHaveBeenCalled();
      expect(dismiss.mock.calls).toEqual([['date', 'material']]);
    });

    it('invalida el diálogo al salir de la ruta aunque se conserve el campo montado', async () => {
      const onChange = jest.fn();
      const unmounted = jest.fn();
      function Form() {
        useEffect(() => () => unmounted(), []);
        return <DateField label="Fecha" onChange={onChange} testID="test-date" />;
      }
      const view = await renderRouter({
        _layout: () => <Stack />,
        index: Form,
        other: () => <View testID="other-route" />,
      });
      const dialog = await openAndroidDateDialog('test-date');

      await act(async () => router.push('/other'));
      expect(view.getPathname()).toBe('/other');
      expect(unmounted).not.toHaveBeenCalled();
      await confirmAndroidDate(dialog, chosen);
      expect(onChange).not.toHaveBeenCalled();
      expect(dismiss.mock.calls).toEqual([['date', 'material']]);

      await act(async () => router.back());
      expect(view.getPathname()).toBe('/');
      await confirmAndroidDate(await openAndroidDateDialog('test-date'), chosen);
      expect(onChange.mock.calls).toEqual([['2026-11-20']]);
    });

    it('invalida el diálogo cuando cambian los parámetros de la ruta activa', async () => {
      const onChange = jest.fn();
      const view = await renderRouter(
        {
          _layout: () => <Stack />,
          index: () => <DateField label="Fecha" onChange={onChange} testID="test-date" />,
        },
        { initialUrl: '/?record=first' },
      );
      const dialog = await openAndroidDateDialog('test-date');

      await act(async () => router.setParams({ record: 'second' }));
      expect(view.getPathnameWithParams()).toBe('/?record=second');
      await confirmAndroidDate(dialog, chosen);
      expect(onChange).not.toHaveBeenCalled();
      expect(dismiss.mock.calls).toEqual([['date', 'material']]);
    });
  });
}
