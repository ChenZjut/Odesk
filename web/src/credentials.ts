// 本机浏览器保存的连接凭据：仅鉴权成功后写入，取消“记住密码”时删除。
export const CREDENTIALS_KEY = "odesk.credentials";
export const REMEMBER_KEY = "odesk.remember";

export function readCredentials(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(CREDENTIALS_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? saved
      : {};
  } catch {
    return {};
  }
}

export function saveCredential(id: string, password: string) {
  const credentials = readCredentials();
  credentials[id] = password;
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(credentials));
}

export function forgetCredential(id: string) {
  const credentials = readCredentials();
  delete credentials[id];
  localStorage.setItem(CREDENTIALS_KEY, JSON.stringify(credentials));
}

export function rememberPreferred(): boolean {
  return localStorage.getItem(REMEMBER_KEY) !== "0";
}

export function setRememberPreferred(remember: boolean) {
  localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
}
