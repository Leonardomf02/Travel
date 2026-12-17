/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['Fraunces', 'Georgia', 'serif'],
      },
      colors: {
        // Roxo profundo — único acento da app
        brand: {
          50: '#f6f2fb',
          100: '#ebe3f7',
          200: '#d6c7ef',
          300: '#b89ee2',
          400: '#9873d1',
          500: '#7e51c0',
          600: '#6b3fab',
          700: '#58328d',
          800: '#482a72',
          900: '#3c245d',
        },
        ink: {
          DEFAULT: '#23252d',
          soft: '#4a4c58',
        },
        paper: {
          DEFAULT: '#f7f4ee',
          card: '#fffefa',
          dark: '#15171d',
          'dark-card': '#1e212a',
        },
      },
      boxShadow: {
        soft: '0 1px 2px rgba(35, 37, 45, 0.04), 0 10px 30px -14px rgba(35, 37, 45, 0.16)',
        'soft-lg': '0 2px 4px rgba(35, 37, 45, 0.05), 0 18px 44px -16px rgba(35, 37, 45, 0.22)',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(14px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.5s cubic-bezier(0.16, 1, 0.3, 1) both',
      },
    },
  },
  plugins: [],
};
