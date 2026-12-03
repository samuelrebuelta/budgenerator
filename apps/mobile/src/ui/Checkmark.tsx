import Feather from '@expo/vector-icons/Feather';
import { Animated } from 'react-native';
import { colors } from '@bg/ui-tokens';
import { Icon } from './Icon';
import { isAndroid } from './platform';

/** Decorative check; the containing control owns the checked state and hit area. */
export function Checkmark({ scale }: { scale: Animated.Value }) {
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      {isAndroid ? (
        <Feather
          name="check"
          size={14}
          color={colors['on-primary']}
          allowFontScaling={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : (
        <Icon name="check" size={14} color={colors['on-primary']} />
      )}
    </Animated.View>
  );
}
