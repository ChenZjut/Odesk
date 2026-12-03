import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";

const saved = localStorage.getItem("odesk.theme");
if (saved === "dark" || (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
  document.documentElement.classList.add("dark");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
