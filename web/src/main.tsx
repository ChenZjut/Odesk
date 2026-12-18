import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

const saved = localStorage.getItem("odesk.theme");
if (saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
  document.documentElement.classList.add("dark");
}

// 旧版本曾在 localStorage 中明文缓存连接密码；升级后清理遗留键。
localStorage.removeItem("odesk.credentials");
localStorage.removeItem("odesk.remember");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
