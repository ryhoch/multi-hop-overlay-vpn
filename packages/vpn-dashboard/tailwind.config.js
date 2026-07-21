/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ctp: {
          base: '#1E1E2E',
          mantle: '#181825',
          crust: '#11111B',
          surface0: '#313244',
          surface1: '#45475A',
          surface2: '#585B70',
          overlay0: '#6C7086',
          overlay1: '#7F849C',
          subtext0: '#A6ADC8',
          subtext1: '#BAC2DE',
          text: '#CDD6F4',
          lavender: '#B4BEFE',
          blue: '#89B4FA',
          sapphire: '#74C7EC',
          sky: '#89DCEB',
          teal: '#94E2D5',
          green: '#A6E3A1',
          yellow: '#F9E2AF',
          peach: '#FAB387',
          maroon: '#EBA0AC',
          red: '#F38BA8',
          mauve: '#CBA6F7',
          pink: '#F5C2E7',
          flamingo: '#F2CDCD',
          rosewater: '#F5E0DC',
        },
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [],
};
