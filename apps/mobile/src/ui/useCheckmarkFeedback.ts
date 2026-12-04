import { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Easing, useAnimatedValue } from 'react-native';
import { useReduceMotion } from './useReduceMotion';

/** A local request can animate only the next committed, checked value. */
export function useCheckmarkFeedback(checked: boolean) {
  const reduceMotion = useReduceMotion();
  const scale = useAnimatedValue(1);
  const [request, setRequest] = useState(0);
  const consumed = useRef(request);

  useLayoutEffect(() => {
    if (consumed.current === request) return;
    consumed.current = request;
    if (!checked || reduceMotion) return;

    scale.setValue(0.85);
    const animation = Animated.timing(scale, {
      toValue: 1,
      duration: 120,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => {
      animation.stop();
      scale.setValue(1);
    };
  }, [checked, reduceMotion, request, scale]);

  return {
    scale,
    confirmCheck: (next: boolean | undefined) => {
      if (next === true && !checked && !reduceMotion) setRequest((old) => old + 1);
    },
  };
}
