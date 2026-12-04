import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    port: 5174,
    host: true,
    // 开发环境把配对接口代理到 Odesk 业务服务，生产由业务服务直接托管静态资源。
    proxy: { "/api": "http://127.0.0.1:8081" },
  },
});
