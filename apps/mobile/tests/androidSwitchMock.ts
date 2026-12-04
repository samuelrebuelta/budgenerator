import { createElement } from 'react';

// Testing Library recognizes RCTSwitch and reads its `value`; Android's native host uses `on`.
function AndroidSwitch({ on, ...props }: { on: boolean; [key: string]: unknown }) {
  return createElement('RCTSwitch', { ...props, value: on });
}

export default {
  __esModule: true,
  default: AndroidSwitch,
  Commands: { setNativeValue: jest.fn() },
};
