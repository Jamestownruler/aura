import { useCallback } from 'react';
import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { Motion } from '../../constants/theme';

/**
 * Press wrapper: every tappable surface uses this so the whole app shares
 * one physical press personality. Highlight lands on pointer-down within
 * Motion.pressMs via timing (no bounce on the way down); release settles
 * with a critically damped spring. Haptic fires on commit (onPress),
 * never on press-in.
 *
 * A WARNING ABOUT `flex: 1` INSIDE A TACTILE
 *   The `style` prop lands on the Pressable, but the children are wrapped in
 *   a SEPARATE Animated.View - and a View is a COLUMN. So a `flex: 1` child
 *   inside a Tactile means grow in the HEIGHT, with a flexBasis of 0%: it
 *   collapses to nothing and renders as an empty box.
 *
 *   The QrEnrollScreen roster rows were exactly that. The name and the LRN
 *   were `flex: 1` inside a Tactile, so every row rendered TALL AND EMPTY,
 *   the names were invisible, and the row was untappable.
 *
 *   There are two ways out, and the codebase uses both. Either the copy is a
 *   direct child of a ROW - a View with flexDirection 'row' - where `flex: 1`
 *   means width, which is what the home screen's roster rows do. Or the
 *   children carry no flex at all, take their height from their own content
 *   and their width from the Pressable.
 *
 *   If a Tactile's content is invisible, this is why.
 */
interface TactileProps extends PressableProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  scale?: number;
}

export function Tactile({ children, style, scale = Motion.pressScale, ...rest }: TactileProps) {
  const pressed = useSharedValue(1);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressed.value }],
  }));

  const onPressIn = useCallback((event: any) => {
    // Reanimated's documented pattern: mutate shared values from event
    // handlers; the react-compiler immutability rule doesn't model this API.
    // eslint-disable-next-line react-hooks/immutability
    pressed.value = withTiming(scale, { duration: Motion.pressMs });
    rest.onPressIn?.(event);
  }, [pressed, scale, rest]);

  const onPressOut = useCallback((event: any) => {
    // eslint-disable-next-line react-hooks/immutability
    pressed.value = withSpring(1, Motion.springGentle);
    rest.onPressOut?.(event);
  }, [pressed, rest]);

  return (
    <Pressable {...rest} style={style} onPressIn={onPressIn} onPressOut={onPressOut}>
      <Animated.View style={animatedStyle}>{children}</Animated.View>
    </Pressable>
  );
}
