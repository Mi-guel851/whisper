/**
 * Tailwind config for NativeWind — Whisper Native 2.0 Premium
 * Near-black #050508, cyan→purple gradient, muted #A1A1B5.
 * content must include app/ (expo-router) or classes are stripped.
 */
module.exports = {
  content: [
    "./app/**/*.{js,jsx,ts,tsx}",
    "./components/**/*.{js,jsx,ts,tsx}",
    "./lib/**/*.{js,jsx,ts,tsx}",
    "./App.tsx",
    "./index.ts",
  ],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        whisper: {
          bg: "#050508",
          surface: "#0F0F14",
          card: "#17171C",
          border: "#242429",
        },
        brand: {
          cyan: "#22D3EE",
          purple: "#A855F7",
          violet: "#8B5CF6",
          pink: "#EC4899",
        },
        muted: "#A1A1B5",
      },
      borderRadius: {
        "4xl": "28px",
        "5xl": "36px",
      },
    },
  },
  plugins: [],
};
