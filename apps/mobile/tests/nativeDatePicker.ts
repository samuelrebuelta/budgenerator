import {
  DateTimePickerAndroid,
  type AndroidNativeProps,
} from '@react-native-community/datetimepicker';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

export const openNativeDateDialog = jest.mocked(DateTimePickerAndroid.open);

export async function openAndroidDateDialog(testID: string) {
  const calls = openNativeDateDialog.mock.calls.length;
  await fireEvent.press(await screen.findByTestId(testID));
  expect(openNativeDateDialog).toHaveBeenCalledTimes(calls + 1);
  const [dialog] = openNativeDateDialog.mock.calls[calls]!;
  expect(dialog).toMatchObject({
    value: expect.any(Date),
    mode: 'date',
    design: 'material',
    onValueChange: expect.any(Function),
  });
  expect(screen.queryByTestId(`${testID}-picker`)).toBeNull();
  return dialog;
}

function nativeEvent(date: Date) {
  return { timestamp: date.getTime(), utcOffset: -date.getTimezoneOffset() };
}

export async function confirmAndroidDate(dialog: AndroidNativeProps, date: Date) {
  await act(async () => dialog.onValueChange!({ nativeEvent: nativeEvent(date) }, date));
}

export async function cancelAndroidDate(dialog: AndroidNativeProps) {
  await act(async () => {
    // The Android API calls onDismiss (or the legacy onChange), never onValueChange on cancel.
    if (dialog.onDismiss) dialog.onDismiss();
    else
      dialog.onChange?.(
        { type: 'dismissed', nativeEvent: nativeEvent(dialog.value) },
        dialog.value,
      );
  });
}

export async function selectNativeDate(
  testID: string,
  date: Date,
  iosDisplay: 'inline' | 'compact',
) {
  if (Platform.OS === 'android') {
    await confirmAndroidDate(await openAndroidDateDialog(testID), date);
  } else {
    if (iosDisplay === 'inline') await fireEvent.press(await screen.findByTestId(testID));
    const picker = await screen.findByTestId(`${testID}-picker`);
    expect(picker).toHaveProp('display', iosDisplay);
    await fireEvent(picker, 'valueChange', { nativeEvent: nativeEvent(date) }, date);
  }
}
