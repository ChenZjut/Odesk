import { useCallback, useEffect, useRef, useState } from "react";
import ConnectView from "./ConnectView";
import {
  forgetCredential,
  rememberPreferred,
  saveCredential,
} from "./credentials";
import {
  notifyDesktopHost,
  readDesktopBootstrap,
} from "./desktopBridge";
import { Spinner } from "./icons";
import SessionView from "./SessionView";
import {
  RemoteSession,
  type FileTransferView,
  type RemoteCursorState,
  type RemoteDisplay,
  type SessionState,
} from "./remoteSession";

const RECENT_KEY = "odesk.recent";
// sessionStorage：只在本标签页内有效，刷新后仍在、关标签页即清空。
const RESUME_KEY = "odesk.resume";

interface ResumeInfo {
  server: string;
  target: string;
  sessionId: string;
  token: string;
}

interface ActiveSession {
  session: RemoteSession;
  target: string;
  pairMode: boolean;
}

interface LastConnection {
  mode: "code" | "id";
  value: string;
  server: string;
  // 握手失败回到连接页时沿用本次输入的密码；不写入 localStorage。
  password?: string;
}

// 配对接口由 Odesk 业务服务提供，Web 页面与该服务同源（开发环境走 Vite 代理）。
async function resolvePairCode(code: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch("/api/pair/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
  } catch {
    throw new Error("无法访问配对接口，请确认服务端地址与证书");
  }
  let payload: { device_id?: string; error?: string; retry_after?: number } = {};
  try {
    payload = await response.json();
  } catch {
    payload = {};
  }
  if (response.ok && /^\d{9}$/.test(payload.device_id ?? "")) {
    return payload.device_id as string;
  }
  if (response.status === 404) throw new Error("配对码无效或已过期");
  if (response.status === 409) throw new Error("被控设备不在线");
  if (response.status === 429) {
    throw new Error(`尝试过于频繁，请 ${payload.retry_after ?? 60} 秒后再试`);
  }
  throw new Error("无法访问配对接口，请确认服务端地址与证书");
}

export default function App() {
  // 桌面客户端打开时由宿主注入固定目标，跳过连接页直接进入会话。
  const [desktop] = useState(() => readDesktopBootstrap());
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light",
  );
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [state, setState] = useState<SessionState>("signaling");
  const [error, setError] = useState("");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [audioStream, setAudioStream] = useState<MediaStream | null>(null);
  const [displays, setDisplays] = useState<RemoteDisplay[]>([]);
  const [busy, setBusy] = useState(false);
  // 服务端要求密码（PASSWORD_REQUIRED）或密码错误时，连接页展开密码输入框。
  const [passwordRequired, setPasswordRequired] = useState(false);
  // 握手失败回到连接页时保留上次提交的目标（组件会重新挂载）。
  const [lastConnection, setLastConnection] = useState<LastConnection | null>(null);
  // 鉴权成功后按“记住密码”偏好写入或清除本机凭据。
  const pendingPassword = useRef("");
  const [notice, setNotice] = useState("");
  const [privacyEnabled, setPrivacyEnabled] = useState(false);
  const [privacySupported, setPrivacySupported] = useState(false);
  const [clipboardEvent, setClipboardEvent] = useState<{
    text: string;
    at: number;
  } | null>(null);
  const [cursor, setCursor] = useState<RemoteCursorState>({
    visible: true,
    shape: "arrow",
    // 未收到 cursor_state 前不画本地光标，避免与被控端视频里的光标重影。
    renderMode: "unknown",
  });
  const [fileTransfers, setFileTransfers] = useState<FileTransferView[]>([]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    localStorage.setItem("odesk.theme", theme);
  }, [theme]);

  const remember = useCallback((id: string) => {
    let items: { id: string; last: number }[] = [];
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
      if (Array.isArray(saved)) items = saved;
    } catch {
      items = [];
    }
    items = items.filter((item) => item?.id !== id);
    items.unshift({ id, last: Date.now() });
    localStorage.setItem(RECENT_KEY, JSON.stringify(items.slice(0, 5)));
  }, []);

  const createSession = useCallback(
    (server: string, id: string, pairMode: boolean) => {
      let everConnected = false;
      const session = new RemoteSession(server, {
        onState: (next) => {
          setState(next);
          if (next === "connected") {
            everConnected = true;
            setBusy(false);
            remember(id);
            if (!pairMode) {
              if (rememberPreferred()) {
                saveCredential(id, pendingPassword.current);
              } else {
                forgetCredential(id);
              }
            }
          }
        },
        onError: (message, code) => {
          const passwordIssue =
            code === "PASSWORD_REQUIRED" || code === "PASSWORD_WRONG";
          if (passwordIssue && pairMode) {
            // 配对授权只能使用一次且 60 秒内有效，过期后让用户重新取码。
            setError("配对授权已失效，请在设备端重新获取配对码");
          } else {
            if (passwordIssue) setPasswordRequired(true);
            setError(code === "PASSWORD_REQUIRED" ? "" : message);
          }
          setState("closed");
          setStream(null);
          setAudioStream(null);
          setBusy(false);
          window.sessionStorage.removeItem(RESUME_KEY);
          // 握手阶段（从未连上）失败时回到连接页，让用户补密码或换设备。
          if (!everConnected) setActive(null);
        },
        onStream: (media) => setStream(media),
        onAudioStream: (media) => setAudioStream(media),
        onDisplays: (list) => setDisplays(list),
        onNotice: (message) => setNotice(message),
        onPrivacy: (enabled) => setPrivacyEnabled(enabled),
        onPrivacySupport: (supported) => setPrivacySupported(supported),
        onClipboard: (text) => setClipboardEvent({ text, at: Date.now() }),
        onCursor: (state) => setCursor(state),
        onFileTransfers: (items) => setFileTransfers(items),
        onResume: (sessionId, token) => {
          const info: ResumeInfo = { server, target: id, sessionId, token };
          window.sessionStorage.setItem(RESUME_KEY, JSON.stringify(info));
        },
        onEnded: (message) => {
          session.hangup();
          window.sessionStorage.removeItem(RESUME_KEY);
          setStream(null);
          setAudioStream(null);
          setError(message);
          setState("closed");
          setBusy(false);
        },
      });
      return session;
    },
    [remember],
  );

  const connect = useCallback(
    (id: string, password: string, server: string) => {
      setBusy(true);
      setError("");
      setPasswordRequired(false);
      pendingPassword.current = password;
      setLastConnection({ mode: "id", value: id, server, password });
      setState("signaling");
      setDisplays([]);
      setNotice("");
      setPrivacyEnabled(false);
      setPrivacySupported(false);
      setFileTransfers([]);

      const session = createSession(server, id, false);
      setActive({ session, target: id, pairMode: false });
      session
        .connect()
        .then(() => session.request(id, password))
        .catch((failure: Error) => {
          setError(failure.message);
          setBusy(false);
          setActive(null);
          session.hangup();
        });
    },
    [createSession],
  );

  // 桌面客户端：挂载后按宿主注入的参数自动连接一次。
  const desktopStarted = useRef(false);
  useEffect(() => {
    if (!desktop || desktopStarted.current) return;
    desktopStarted.current = true;
    connect(desktop.target, desktop.password, desktop.server);
  }, [desktop, connect]);

  // 把会话状态与错误回传桌面宿主（浏览器中为空操作）。
  useEffect(() => {
    if (!desktop) return;
    notifyDesktopHost({ type: "session", state, error });
  }, [desktop, state, error]);

  // 配对码连接：先用 HTTP 换设备 ID（一次性码由服务端原子消费），
  // 再用短时授权发起 session_request，全程不输入设备 ID 与密码。
  const connectWithCode = useCallback(
    (code: string, server: string) => {
      setBusy(true);
      setError("");
      setPasswordRequired(false);
      setLastConnection({ mode: "code", value: code, server });
      setDisplays([]);
      setNotice("");
      setPrivacyEnabled(false);
      setPrivacySupported(false);
      setFileTransfers([]);

      resolvePairCode(code)
        .then((deviceId) => {
          setState("signaling");
          const session = createSession(server, deviceId, true);
          setActive({ session, target: deviceId, pairMode: true });
          return session.connect().then(() => session.request(deviceId, ""));
        })
        .catch((failure: Error) => {
          setError(failure.message);
          setBusy(false);
          setActive(null);
        });
    },
    [createSession],
  );

  // 刷新页面后自动接回原会话：sessionStorage 里的 token 只在同一标签页有效。
  // 桌面客户端每次都由宿主给出目标，不使用恢复凭据。
  const resumeStarted = useRef(false);
  useEffect(() => {
    if (desktop || resumeStarted.current) return;
    resumeStarted.current = true;
    let info: ResumeInfo | null = null;
    try {
      info = JSON.parse(window.sessionStorage.getItem(RESUME_KEY) ?? "null");
    } catch {
      info = null;
    }
    if (!info?.server || !info?.target || !info?.sessionId || !info?.token) {
      return;
    }
    setBusy(true);
    setError("");
    setState("signaling");
    const session = createSession(info.server, info.target, false);
    setActive({ session, target: info.target, pairMode: false });
    const saved = info;
    session
      .connect()
      .then(() => session.resume(saved.sessionId, saved.token))
      .catch((failure: Error) => {
        window.sessionStorage.removeItem(RESUME_KEY);
        setError(failure.message);
        setActive(null);
        setBusy(false);
        session.hangup();
      });
  }, [createSession]);

  const exit = useCallback(() => {
    active?.session.hangup();
    window.sessionStorage.removeItem(RESUME_KEY);
    if (desktop) {
      // 会话窗口关闭由宿主负责，这里只请求关闭。
      notifyDesktopHost({ type: "exit" });
      return;
    }
    setActive(null);
    setStream(null);
    setAudioStream(null);
    setDisplays([]);
    setState("closed");
    setNotice("");
    setPrivacyEnabled(false);
    setPrivacySupported(false);
    setFileTransfers([]);
  }, [active, desktop]);

  return (
    <div className="h-full">
      {active ? (
        <SessionView
          session={active.session}
          target={active.target}
          state={state}
          error={error}
          stream={stream}
          audioStream={audioStream}
          displays={displays}
          notice={notice}
          privacyEnabled={privacyEnabled}
          privacySupported={privacySupported}
          clipboardEvent={clipboardEvent}
          cursor={cursor}
          fileTransfers={fileTransfers}
          onNotice={setNotice}
          onExit={exit}
        />
      ) : desktop ? (
        <div className="flex h-full items-center justify-center bg-slate-950 px-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center">
            {state === "closed" ? (
              <>
                <div className="type-h2 text-slate-100">连接失败</div>
                <p className="type-body mt-2 text-slate-400">
                  {error || "连接已结束"}
                </p>
                <button
                  type="button"
                  onClick={exit}
                  className="btn-primary mt-6"
                >
                  关闭窗口
                </button>
              </>
            ) : (
              <>
                <Spinner className="mx-auto h-8 w-8 animate-spin text-brand-400" />
                <div className="type-h2 mt-4 text-slate-100">正在连接…</div>
                <p className="type-caption mt-2 text-slate-400">
                  {desktop.target}
                </p>
              </>
            )}
          </div>
        </div>
      ) : (
        <ConnectView
          error={error}
          busy={busy}
          passwordRequired={passwordRequired}
          initialMode={lastConnection?.mode ?? "id"}
          initialCode={lastConnection?.mode === "code" ? lastConnection.value : ""}
          initialId={lastConnection?.mode === "id" ? lastConnection.value : ""}
          initialPassword={
            lastConnection?.mode === "id" ? (lastConnection.password ?? "") : ""
          }
          initialServer={lastConnection?.server ?? ""}
          theme={theme}
          onToggleTheme={() =>
            setTheme((current) => (current === "dark" ? "light" : "dark"))
          }
          onConnect={connect}
          onConnectWithCode={connectWithCode}
        />
      )}
    </div>
  );
}
