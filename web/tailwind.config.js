/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#EAF4FF",
          100: "#D4E9FF",
          200: "#A9D3FF",
          300: "#94C9FF",
          400: "#7FBEFF",
          500: "#2992FF",
          600: "#2992FF",
          700: "#2175CC",
          800: "#1A5EAA",
          900: "#123E80",
        },
      },
      fontFamily: {
        sans: [
          "Inter Variable",
          "Noto Sans SC",
          "PingFang SC",
          "HarmonyOS Sans SC",
          "Microsoft YaHei",
          "system-ui",
          "sans-serif",
        ],
      },
      boxShadow: {
        soft: "0 1px 2px rgba(0,0,0,0.03), 0 4px 20px rgba(0,0,0,0.06)",
      },
    },
  },
  plugins: [],
};
