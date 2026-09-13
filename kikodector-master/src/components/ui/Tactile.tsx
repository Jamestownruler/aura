import { useCallback } from 'react';
import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { Motion } from '../../constants/theme';

/**
 * Spring-press wrapper: every tappable surface uses this so the whole app
 * shares one physical press personality (scale down on touch, spring back).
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
    pressed.value = withSpring(scale, Motion.springSnappy);
    rest.onPressIn?.(event);
  }, [pressed, scale, rest]);

  const onPressOut = useCallback((event: any) => {
    // eslint-disable-next-line react-hooks/immutability
    pressed.value = withSpring(1, Motion.springSnappy);
    rest.onPressOut?.(event);
  }, [pressed, rest]);

  return (
    <Pressable {...rest} style={style} onPressIn={onPressIn} onPressOut={onPressOut}>
      <Animated.View style={animatedStyle}>{children}</Animated.View>
    </Pressable>
  );
}
