/**
 * AURA Design System — single source of truth.
 *
 * Identity: "Aurora" — deep indigo-violet brand over cool neutrals,
 * strict semantic colors, one shadow recipe, spring-only motion.
 * Every color a component uses must come from here.
 */

// ------------------------------------------------------------------ brand
export const Aurora = {
  500: '#6E6EE8',
  600: '#5B5BD6',
  700: '#4A4AC2',
  100: '#EDEDFC',
  50: '#F5F5FE',
} as const;

// --------------------------------------------------------------- neutrals
export const Neutral = {
  n0: '#FFFFFF',
  n50: '#F6F6FA',
  n100: '#EEEFF5',
  n200: '#E4E4EF',
  n300: '#C9C9D9',
  n500: '#77778C',
  n700: '#3A3A4A',
  n900: '#16161F',
  stage: '#0B0B12', // camera / immersive dark stage
} as const;

// --------------------------------------------------------------- semantic
export const Semantic = {
  success: '#16A34A',
  successTint: 'rgba(22, 163, 74, 0.10)',
  warning: '#D97706',
  warningTint: 'rgba(217, 119, 6, 0.10)',
  danger: '#DC2626',
  dangerTint: 'rgba(220, 38, 38, 0.10)',
} as const;

/**
 * App-level role assignments — components read THESE, never raw ramps.
 * Lock: tint (primaryTint) means selected/active ONLY, never a resting tile.
 * Resting tiles are surface + hairline. Selected = tint wash + tintRing.
 */
export const AppColors = {  // brand / actions
  primary: Aurora[600],
  primaryPressed: Aurora[700],
  primaryTint: Aurora[100],
  /** Selected-state ring (2px). Light: clay-600; dark: brightened for contrast. */
  tintRing: Aurora[600],

  // surfaces
  background: Neutral.n50,
  surface: Neutral.n0,
  stage: Neutral.stage,
  glass: 'rgba(255, 255, 255, 0.72)',
  glassBorder: 'rgba(255, 255, 255, 0.60)',
  hairline: Neutral.n200,

  // text
  text: Neutral.n900,
  textSecondary: Neutral.n500,
  textOnBrand: Neutral.n0,

  // semantic
  success: Semantic.success,
  successTint: Semantic.successTint,
  late: Semantic.warning,
  lateTint: Semantic.warningTint,
  danger: Semantic.danger,
  dangerTint: Semantic.dangerTint,
} as const;

// ----------------------------------------------------------------- radius
export const BorderRadius = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

// ---------------------------------------------------------------- shadows
// One light source: top-left key light, ~12px up-cast. Every elevation is a
// step on the SAME ray, so all clay surfaces agree on where light comes from.
export const Shadows = {
  card: {
    // resting slab
    shadowColor: 'rgba(22, 22, 31, 0.07)',
    shadowOffset: { width: -2, height: 10 },
    shadowOpacity: 1,
    shadowRadius: 24,
    elevation: 3,
  },
  raised: {
    // pressed/hover slab — same ray, deeper cast
    shadowColor: 'rgba(22, 22, 31, 0.13)',
    shadowOffset: { width: -3, height: 16 },
    shadowOpacity: 1,
    shadowRadius: 30,
    elevation: 6,
  },
  settled: {
    // flattened slab — a checked-in row has lost its puff; sits ON the
    // surface, only a contact shadow remains
    shadowColor: 'rgba(22, 22, 31, 0.05)',
    shadowOffset: { width: -1, height: 3 },
    shadowOpacity: 1,
    shadowRadius: 8,
    elevation: 1,
  },
} as const;

// ------------------------------------------------------------ typography
// Scale: display 34/800/tight (welcome mark only), headline 28-30/800,
// title 20-22/700, body 15-17/1.5/neutral, footnote=caption 13,
// caps label=micro 11, uppercase only inside the eyebrow budget.
// Body never takes negative tracking. System font stack, no serif on kiosk.
export const Type = {
  display: { fontSize: 30, fontWeight: '800' as const, letterSpacing: -1.0 },
  /** Welcome AuRA mark only. */
  welcome: { fontSize: 34, fontWeight: '800' as const, letterSpacing: -0.75 },
  title: { fontSize: 20, fontWeight: '700' as const, letterSpacing: -0.4 },
  headline: { fontSize: 17, fontWeight: '700' as const, letterSpacing: -0.3 },
  body: { fontSize: 15, fontWeight: '400' as const },
  caption: { fontSize: 13, fontWeight: '500' as const },
  micro: { fontSize: 11, fontWeight: '600' as const },
} as const;

export const FontSizes = {
  title: 20,
  headline: 17,
  body: 15,
  caption: 13,
  small: 11,
} as const;

export const FontWeights = {
  regular: '400' as const,
  medium: '500' as const,
  semibold: '600' as const,
  bold: '700' as const,
} as const;

// ------------------------------------------------------------- spacing
export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;
export const AppSpacing = Spacing;

// --------------------------------------------------------- motion tokens
// Press responds on pointer-down within pressMs (apple-design §1).
// Screen switches: instant state + screenFadeMs cross-fade max.
// No staggered entrances. Springs exist only for sheet/slider drags
// (critically damped); press-in is timing, release is gentle spring.
export const Motion = {
  springSnappy: { damping: 18, stiffness: 320, mass: 0.9 },
  springGentle: { damping: 20, stiffness: 180, mass: 1 },
  pressScale: 0.97,
  /** Pointer-down highlight budget in ms. */
  pressMs: 100,
  /** Screen-switch cross-fade ceiling in ms. */
  screenFadeMs: 150,
  staggerMs: 30,
} as const;

/** Legacy animation token names kept alive for older imports. */
export const Animations = {
  spring: Motion.springSnappy,
  fast: 200,
  normal: 300,
  press: Motion.pressScale,
} as const;

// -------------------------------------------------- legacy compatibility
export const Colors = {  light: {
    text: Neutral.n900,
    background: Neutral.n50,
    backgroundElement: Neutral.n0,
    backgroundSelected: Aurora[100],
    textSecondary: Neutral.n500,
  },
  dark: {
    text: Neutral.n0,
    background: Neutral.stage,
    backgroundElement: Neutral.n900,
    backgroundSelected: Neutral.n700,
    textSecondary: Neutral.n300,
  },
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const BottomTabInset = 80;
export const MaxContentWidth = 800;

// Legacy aliases used by a few components
export const glassShadow = 'rgba(22, 22, 31, 0.08)';

// ------------------------------------------------------------------ theming
// Runtime light/dark mode. Components must read colors via useAppColors()
// (src/theme/ThemeContext.tsx), never AppColors directly — AppColors IS the
// light palette, DarkAppColors mirrors every key. Light output is unchanged
// by construction.

/** Palette role map — both themes implement exactly these keys (widened to
 * string: `as const` would freeze each role to its light literal). */
export type AppPalette = { [K in keyof typeof AppColors]: string };

export type ThemeMode = 'light' | 'dark';

export const DarkAppColors: AppPalette = {
  // brand / actions (brightened one step for dark surfaces)
  primary: Aurora[500],
  primaryPressed: Aurora[600],
  primaryTint: 'rgba(110, 110, 232, 0.32)',
  tintRing: '#8F8FF0',

  // surfaces
  background: Neutral.stage,
  surface: Neutral.n900,
  stage: '#000000',
  glass: 'rgba(22, 22, 31, 0.72)',
  glassBorder: 'rgba(255, 255, 255, 0.12)',
  hairline: Neutral.n700,

  // text
  text: Neutral.n0,
  textSecondary: Neutral.n300,
  textOnBrand: Neutral.n0,

  // semantic hues stay identical so buttons/icons read the same
  success: Semantic.success,
  successTint: Semantic.successTint,
  late: Semantic.warning,
  lateTint: Semantic.warningTint,
  danger: Semantic.danger,
  dangerTint: Semantic.dangerTint,
};

/**
 * Floating near-black chips (Home export CTA, demo FAB) — FIXED in both
 * modes. Reads as a designed dark chip on light backgrounds and stays
 * visible on dark ones; white foreground always works on it.
 */
export const Chip = {
  background: '#23232E',
  foreground: '#FFFFFF',
} as const;
