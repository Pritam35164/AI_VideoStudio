/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F7F6F2',
        surface: '#FFFFFF',
        ink: {
          950: '#111318',
          800: '#262930',
          600: '#4E535E',
          400: '#7B818F',
        },
        line: {
          subtle: '#E5E3DC',
          strong: '#CFCBC0',
        },
        cobalt: {
          50: '#EFF4FF',
          100: '#DBE6FE',
          600: '#1D4ED8',
          700: '#1E40AF',
        },
        signal: {
          50: '#FFF4ED',
          100: '#FFE6D5',
          500: '#F97316',
          600: '#EA580C',
        },
        mint: {
          50: '#ECFDF5',
          100: '#D1FAE5',
          600: '#059669',
          700: '#047857',
        },
        amber: {
          50: '#FFFBEB',
          100: '#FEF3C7',
          600: '#D97706',
          700: '#B45309',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"SFMono-Regular"',
          'Consolas',
          '"Liberation Mono"',
          'Menlo',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
