// 桌面客户端（WebView2）注入的启动参数与宿主消息桥。
// 浏览器直接打开时不生效，保持原有连接页流程。

export interface DesktopBootstrap {
  server: string;
  target: string;
  password: string;
}

declare global {
  interface Window {
    __ODESK_DESKTOP__?: DesktopBootstrap;
    chrome?: { webview?: { postMessage(message: unknown): void } };
  }
}

export function readDesktopBootstrap(): DesktopBootstrap | null {
  const value = window.__ODESK_DESKTOP__;
  if (!value || typeof value !== "object") return null;
  const { server, target, password } = value;
  if (typeof server !== "string" || !/^wss?:\/\//.test(server)) return null;
  if (typeof target !== "string" || !/^\d{9}$/.test(target)) return null;
  if (typeof password !== "string") return null;
  return { server, target, password };
}

export function notifyDesktopHost(message: Record<string, unknown>): void {
  window.chrome?.webview?.postMessage(message);
}
