/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // 与桌面端 BrandStyle 对齐：accent #10B981 / hover #22C993 / pressed #0D9F6E。
        brand: {
          50: "#ECFDF5",
          100: "#D1FAE5",
          200: "#A7F3D0",
          300: "#6EE7B7",
          400: "#34D399",
          500: "#10B981",
          600: "#0D9F6E",
          700: "#0A7F5A",
          800: "#086549",
          900: "#064E3B",
        },
      },
      fontFamily: {
        sans: [
          "Segoe UI",
          "PingFang SC",
          "Microsoft YaHei",
          "Noto Sans SC",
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
