/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
    "./node_modules/nativewind/dist/**/*.d.ts",
  ],
  theme: {
    extend: {
      colors: {
        // Design-specific colors from the Figma theme
        primary: {
          DEFAULT: '#007aff',
          foreground: '#ffffff',
        },
        background: {
          DEFAULT: '#f2f2f7',
          dark: '#000000',
        },
        foreground: {
          DEFAULT: '#000000',
          dark: '#ffffff',
        },
        card: {
          DEFAULT: 'rgba(255, 255, 255, 0.72)',
          foreground: '#000000',
        },
        muted: {
          DEFAULT: '#e5e5ea',
          foreground: '#6c6c70',
        },
        accent: {
          DEFAULT: '#d9ecff',
          foreground: '#005ecb',
        },
        destructive: {
          DEFAULT: '#ff3b30',
          foreground: '#ffffff',
        },
        border: 'rgba(60, 60, 67, 0.18)',
        input: 'rgba(118, 118, 128, 0.12)',
      },
      borderRadius: {
        'xl': '1.25rem',
        '2xl': '1.5rem',
        '3xl': '2rem',
      },
      fontFamily: {
        'jetbrains': ['JetBrains Mono', 'monospace'],
      },
      boxShadow: {
        'glass': '0 12px 28px rgba(0,0,0,0.08)',
        'glass-strong': '0 16px 32px rgba(0,0,0,0.10)',
        'gradient': '0 18px 38px rgba(72,89,185,0.30)',
        'button': '0 12px 24px rgba(72,89,185,0.28)',
      },
    },
  },
  plugins: [],
};