/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#0B0B0C',
        wash: '#161618',
        surface: '#141416',
        panel: '#1A1A1D',
        ink: {
          950: '#F5F5F5',
          800: '#D4D4D8',
          600: '#A1A1AA',
          400: '#71717A',
        },
        line: {
          subtle: '#2A2A2E',
          strong: '#3A3A40',
        },
        pin: {
          50: '#3A2418',
          100: '#4A2C1C',
          500: '#F97316',
          600: '#EA580C',
        },
        cobalt: {
          50: '#1E2433',
          100: '#243044',
          600: '#93C5FD',
          700: '#60A5FA',
        },
        signal: {
          50: '#3A2418',
          100: '#4A2C1C',
          500: '#FB923C',
          600: '#F97316',
        },
        mint: {
          50: '#13261C',
          100: '#1A3326',
          600: '#4ADE80',
          700: '#22C55E',
        },
        amber: {
          50: '#2A2114',
          100: '#3A2C16',
          600: '#FBBF24',
          700: '#F59E0B',
        },
      },
      fontFamily: {
        sans: [
          '"Segoe UI"',
          '-apple-system',
          'BlinkMacSystemFont',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        mono: [
          '"SFMono-Regular"',
          'Consolas',
          '"Liberation Mono"',
          'Menlo',
          'monospace',
        ],
      },
      boxShadow: {
        pin: '0 10px 40px rgba(0,0,0,0.35)',
      },
    },
  },
  plugins: [],
};
