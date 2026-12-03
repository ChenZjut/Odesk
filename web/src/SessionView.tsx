import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import FilePanel from "./FilePanel";
import type {
  FileTransferView,
  RemoteDisplay,
  RemoteSession,
  SessionState,
  SessionStats,
} from "./remoteSession";
import {
  ClipboardIcon,
  FolderIcon,
  KeyboardIcon,
  MaximizeIcon,
  MenuIcon,
  MinimizeIcon,
  MouseIcon,
  PowerIcon,
  ShieldIcon,
  SignalIcon,
  SpeakerIcon,
  SpeakerMutedIcon,
  Spinner,
} from "./icons";

interface Props {
  session: RemoteSession;
  target: string;
  state: SessionState;
  error: string;
  stream: MediaStream | null;
  audioStream: MediaStream | null;
  displays: RemoteDisplay[];
  notice: string;
  privacyEnabled: boolean;
  clipboardEvent: { text: string; at: number } | null;
  cursor: { visible: boolean; shape: string };
  fileTransfers: FileTransferView[];
  onNotice(message: string): void;
  onExit(): void;
}

// 与 CrossDesk 的 quality 0/1/2 及帧率 30/60/120/144 对齐。
const QUALITY_PRESETS = [
  { label: "流畅", quality: 0, fps: 30 },
  { label: "标准", quality: 1, fps: 60 },
  { label: "高清", quality: 2, fps: 60 },
  { label: "极致", quality: 2, fps: 120 },
];

const RESOLUTION_PRESETS = [
  { width: 3840, height: 2160 },
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1600, height: 900 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
];

// Windows 虚拟键值，与 CrossDesk 键盘协议（remote_action.h）一致。
const VK = {
  Shift: 16,
  Control: 17,
  Alt: 18,
  Escape: 27,
  Tab: 9,
  Meta: 91,
  F4: 115,
  L: 76,
  V: 86,
};

const COMBOS: { label: string; keys?: number[]; sas?: boolean }[] = [
  { label: "Ctrl + Alt + Del", sas: true },
  { label: "Ctrl + Shift + Esc", keys: [VK.Control, VK.Shift, VK.Escape] },
  { label: "Alt + Tab", keys: [VK.Alt, VK.Tab] },
  { label: "Alt + F4", keys: [VK.Alt, VK.F4] },
  { label: "Win", keys: [VK.Meta] },
  { label: "Win + L", keys: [VK.Meta, VK.L] },
  { label: "Ctrl + V", keys: [VK.Control, VK.V] },
];

const CLIPBOARD_AUTO_KEY = "odesk.clipboard.auto";
// 悬浮控制球尺寸：参考 CrossDesk 的独立 orb，不常驻整条顶栏。
const ORB_SIZE = 48;

const STATE_TEXT: Record<SessionState, string> = {
  signaling: "正在连接信令服务…",
  waiting: "等待被控端确认…",
  negotiating: "正在建立媒体连接…",
  connected: "已连接",
  closed: "连接已结束",
};

type HealthLevel = "idle" | "ok" | "static" | "warn" | "error";

interface VideoHealth {
  level: HealthLevel;
  label: string;
  detail: string;
  box: string;
  dot: string;
}

// 控制菜单里的图标磁贴，与 CrossDesk 的 session-tile 类似：图标在上、文字在下。
function MenuTile({
  label,
  active,
  tone,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  tone?: "warn" | "danger";
  disabled?: boolean;
  onClick(): void;
  children: React.ReactNode;
}) {
  const style =
    tone === "danger"
      ? "border-rose-500/50 text-rose-300"
      : tone === "warn"
        ? "border-amber-500/50 text-amber-300"
        : active
          ? "border-brand-500/60 bg-brand-500/15 text-brand-200"
          : "border-slate-700/60 text-slate-300 hover:bg-slate-800/70";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2 transition ${style} disabled:opacity-40`}
    >
      {children}
      <span className="w-full truncate text-center">{label}</span>
    </button>
  );
}

// 统计口径：浏览器解码帧率在静止画面下靠“重发上一帧”仍会计数，
// 所以“静止”必须由被控端上报的新帧率判定；“卡住”则看解码帧数是否停止增长。
function DeriveHealth(stats: SessionStats | null, stalled: boolean): VideoHealth {
  const idle: VideoHealth = {
    level: "idle",
    label: "等待数据",
    detail: "连接建立后开始统计",
    box: "border-slate-700 bg-slate-800/60 text-slate-300",
    dot: "bg-slate-400",
  };
  if (!stats) return idle;
  const video = stats.video;
  const stale = Boolean(video) && performance.now() - video!.at > 6000;
  if (stalled) {
    return {
      level: "error",
      label: "画面卡住",
      detail: "解码帧数已 4 秒没有增长，可能链路中断或被控端停止输出",
      box: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dot: "bg-rose-400",
    };
  }
  if (video && !video.captureOk) {
    return {
      level: "error",
      label: "被控端采集异常",
      detail: video.lastError || "屏幕采集已停止，请检查被控端",
      box: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dot: "bg-rose-400",
    };
  }
  if (video && !video.encoderOk) {
    return {
      level: "error",
      label: "被控端编码异常",
      detail: video.lastError || "编码器连续失败，正在尝试自动重建",
      box: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dot: "bg-rose-400",
    };
  }
  if (stale) {
    return {
      level: "error",
      label: "控制通道异常",
      detail: "超过 6 秒未收到被控端状态上报，输入/画面可能已失效",
      box: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dot: "bg-rose-400",
    };
  }
  if (!video) return idle;
  if (stats.lossPercent >= 5) {
    return {
      level: "warn",
      label: "网络拥塞，已降码率",
      detail: `丢包 ${stats.lossPercent}%，目标码率 ${Math.round(video.targetKbps / 1000)} Mbps`,
      box: "border-amber-500/40 bg-amber-500/10 text-amber-200",
      dot: "bg-amber-400",
    };
  }
  if (video.sentFps > 0 && video.freshFps === 0) {
    return {
      level: "static",
      label: "画面静止（正常）",
      detail: "被控端桌面无变化，按目标帧率重发上一帧以维持流畅",
      box: "border-sky-500/40 bg-sky-500/10 text-sky-200",
      dot: "bg-sky-400",
    };
  }
  return {
    level: "ok",
    label: "正常",
    detail: "画面持续更新，采集与编码均正常",
    box: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
    dot: "bg-emerald-400",
  };
}

// 被控端上报的光标形状 → 本地绘制图标。线框统一加深色描边，
// 保证在浅色和深色桌面上都能看清。
function CursorGlyph({ shape }: { shape: string }) {
  const outline = "#0f172a";
  const fill = "#ffffff";
  const stroke = (d: string, width = 1.6) => (
    <>
      <path
        d={d}
        stroke={outline}
        strokeWidth={width + 1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={d}
        stroke={fill}
        strokeWidth={width}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );

  switch (shape) {
    case "ibeam":
      return (
        <svg width="16" height="22" viewBox="0 0 16 22" aria-hidden="true">
          {stroke("M4.5 3.5h7M4.5 18.5h7M8 3.5v15")}
        </svg>
      );
    case "hand":
      return (
        <svg width="20" height="22" viewBox="0 0 20 22" aria-hidden="true">
          <path
            d="M7 3.6c0-.9.6-1.6 1.4-1.6s1.4.7 1.4 1.6V10l1.2-.4V5.2c0-.9.6-1.5 1.4-1.5s1.4.6 1.4 1.5v4.2l1.2-.3V7c0-.9.6-1.5 1.4-1.5s1.4.6 1.4 1.5v6.2c0 3.4-2.5 5.9-5.9 5.9h-1.3c-1.8 0-3.3-.7-4.4-2L1.9 13.7c-.5-.6-.4-1.5.2-2 .6-.5 1.4-.4 1.9.1l1.3 1.4V5.2c0-.9.6-1.5 1.4-1.5.2 0 .3 0 .3-.1Z"
            fill={fill}
            stroke={outline}
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "wait":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8" fill={fill} stroke={outline} strokeWidth="1.2" />
          {stroke("M10 5.5V10l3.2 2")}
        </svg>
      );
    case "cross":
      return (
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          {stroke("M9 1v16M1 9h16")}
        </svg>
      );
    case "no":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8" fill={fill} stroke={outline} strokeWidth="1.2" />
          {stroke("M5 5l10 10")}
        </svg>
      );
    case "help":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="8" fill={fill} stroke={outline} strokeWidth="1.2" />
          <text x="10" y="14" textAnchor="middle" fontSize="11" fill={outline}>
            ?
          </text>
        </svg>
      );
    case "size_ns":
      return (
        <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
          {stroke("M9 2v16M5 5l4-3 4 3M5 15l4 3 4-3")}
        </svg>
      );
    case "size_we":
      return (
        <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden="true">
          {stroke("M2 9h16M5 5L2 9l3 4M15 5l3 4-3 4")}
        </svg>
      );
    case "size_nwse":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          {stroke("M3.5 3.5l13 13M3.5 9V3.5H9M11 16.5h5.5V11")}
        </svg>
      );
    case "size_nesw":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          {stroke("M16.5 3.5l-13 13M11 3.5h5.5V9M3.5 11v5.5H9")}
        </svg>
      );
    case "move":
      return (
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          {stroke("M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3M15 7l3 3-3 3")}
        </svg>
      );
    case "uparrow":
      return (
        <svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true">
          {stroke("M9 18V2M5 6l4-4 4 4")}
        </svg>
      );
    default:
      return (
        <svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true">
          <path
            d="M0.8 0.8 L0.8 16.9 L5.1 12.8 L8.0 20.4 L10.9 19.1 L8.1 11.8 L14.2 11.8 Z"
            fill={fill}
            stroke={outline}
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      );
  }
}

export default function SessionView({
  session,
  target,
  state,
  error,
  stream,
  audioStream,
  displays,
  notice,
  privacyEnabled,
  clipboardEvent,
  cursor,
  fileTransfers,
  onNotice,
  onExit,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [audioMuted, setAudioMuted] = useState(false);
  // 浏览器自动播放策略可能拒绝有声播放；此时显示“开启声音”，点击后重试。
  const [audioBlocked, setAudioBlocked] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  // 隐藏输入框：承载本机输入法的组合过程，提交后整段发给被控端。
  // 没有可编辑元素时浏览器不会启动输入法组合，中文就永远打不出来。
  const imeRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const lastCommittedRef = useRef("");
  const lastMove = useRef({ x: -1, y: -1, at: 0 });
  // Pointer Lock 下的虚拟光标位置（归一化 0..1）。锁定后没有真实 clientX/Y，
  // 用 movementX/Y 累加，再按原有绝对坐标协议发给被控端。
  const virtualRef = useRef({ x: 0.5, y: 0.5 });
  const [locked, setLocked] = useState(false);
  // 悬浮控制球：默认右下角，可拖动；菜单从球旁边展开，避免压住远端窗口
  // 右上角的最小化/最大化/关闭按钮。
  const [menuOpen, setMenuOpen] = useState(false);
  const [orbPos, setOrbPos] = useState({ x: 16, y: 16 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const orbMoved = useRef(false);
  const orbDrag = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressOrbClick = useRef(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [engaged, setEngaged] = useState(false);
  const [quality, setQuality] = useState(1);
  const [displayId, setDisplayId] = useState<number | null>(null);
  const [panel, setPanel] = useState<
    "network" | "keyboard" | "clipboard" | "files" | null
  >(null);
  const [stats, setStats] = useState<SessionStats | null>(null);
  // 解码帧计数与时间戳：4 秒不增长判定为“真卡住”，区别于静止重发。
  const decodedRef = useRef({ frames: 0, at: 0 });
  const [stalled, setStalled] = useState(false);
  const [clipboardText, setClipboardText] = useState("");
  const [remoteClipboard, setRemoteClipboard] = useState("");
  const [autoClipboard, setAutoClipboard] = useState(
    () => localStorage.getItem(CLIPBOARD_AUTO_KEY) !== "0",
  );
  const [confirmExit, setConfirmExit] = useState(false);
  const [insideVideo, setInsideVideo] = useState(false);

  useEffect(() => {
    if (displays.length === 0) {
      setDisplayId(null);
      return;
    }
    setDisplayId((current) => {
      if (current !== null && displays.some((item) => item.id === current)) {
        return current;
      }
      const primary = displays.find((item) => item.primary);
      return primary ? primary.id : displays[0].id;
    });
  }, [displays]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!stream) {
      video.srcObject = null;
      return;
    }
    video.srcObject = stream;
    video.play().catch(() => undefined);
  }, [stream]);

  // 远端音频单独由 <audio> 播放：视频元素保持 muted，避免音轨挂在视频元素上
  // 被静音策略吞掉。
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audioStream) {
      audio.pause();
      audio.srcObject = null;
      setAudioBlocked(false);
      return;
    }
    audio.srcObject = audioStream;
    audio.play().then(
      () => setAudioBlocked(false),
      () => setAudioBlocked(true),
    );
  }, [audioStream]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.muted = audioMuted;
    if (!audioMuted && audioStream) {
      audio.play().then(
        () => setAudioBlocked(false),
        () => setAudioBlocked(true),
      );
    }
  }, [audioMuted, audioStream]);

  useEffect(() => {
    const onFullscreenChange = () =>
      setFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    if (state !== "connected") return;
    // 单个字符的 key（含空格）走文本注入；其余（Enter/Tab/方向键/组合键）走扫描码。
    const isPrintable = (event: KeyboardEvent) =>
      event.key.length === 1 && !event.ctrlKey && !event.altKey &&
      !event.metaKey;
    // 隐藏输入框聚焦时，字符与死键都由本地输入法/布局合成，再整段提交。
    const imeOwnsInput = () =>
      !!imeRef.current && document.activeElement === imeRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      // 输入法组合过程中的按键不能转发，否则被控端会收到一串原始字母。
      if (event.isComposing || event.keyCode === 229) return;
      // 非 US 布局的死键（如 AZERTY 的 ^）不能转发扫描码：
      // 被控端会留下一个待组合的死键，随后提交的 Unicode 文本会被再次组合。
      if (event.key === "Dead" && imeOwnsInput()) return;
      if (isPrintable(event)) {
        // 输入框聚焦时由 input/组合事件统一发送，避免重复。
        if (imeOwnsInput()) return;
        session.sendText(event.key);
        event.preventDefault();
        // 只有可编辑元素能启动输入法；把焦点交给隐藏输入框，下一次按键就能组词。
        imeRef.current?.focus({ preventScroll: true });
        return;
      }
      if (session.sendKey(event.code, true, event.keyCode)) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      // 文本注入没有对应的 keyup，避免目标端收到孤立的抬键。
      if (isPrintable(event)) return;
      if (event.key === "Dead" && imeOwnsInput()) return;
      if (session.sendKey(event.code, false, event.keyCode)) event.preventDefault();
    };
    const onBlur = () => session.releaseKeys();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      session.releaseKeys();
    };
  }, [session, state]);

  // 会话期间保持隐藏输入框聚焦，输入法候选框才会跟随光标出现。
  useEffect(() => {
    if (state !== "connected") return;
    const focus = () => imeRef.current?.focus({ preventScroll: true });
    focus();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [state]);

  // 刷新/关闭标签页不主动发 session_end：服务端会把会话挂起一小段时间，
  // 刷新后凭 sessionStorage 中的恢复凭据接回；显式“断开连接”才会立即释放。

  const connected = state === "connected";
  const health = DeriveHealth(stats, stalled);
  const panelWidth = Math.min(320, Math.max(200, viewport.width - 24));
  const orbOnLeft = orbPos.x + ORB_SIZE / 2 < viewport.width / 2;
  const panelLeft = orbOnLeft
    ? Math.min(
        orbPos.x + ORB_SIZE + 12,
        Math.max(8, viewport.width - panelWidth - 8),
      )
    : Math.max(8, orbPos.x - panelWidth - 12);
  const panelStyle: React.CSSProperties = {
    left: panelLeft,
    width: panelWidth,
    maxHeight: Math.max(160, viewport.height - 16),
    ...(orbPos.y + ORB_SIZE / 2 > viewport.height / 2
      ? { bottom: Math.max(8, viewport.height - orbPos.y - ORB_SIZE) }
      : { top: Math.max(8, orbPos.y) }),
  };

  useEffect(() => {
    if (!connected && cursorRef.current) cursorRef.current.style.opacity = "0";
  }, [connected]);

  useEffect(() => {
    if (!connected) {
      setStats(null);
      decodedRef.current = { frames: 0, at: 0 };
      setStalled(false);
      return;
    }
    let cancelled = false;
    const tick = async () => {
      const snapshot = await session.getStats();
      if (cancelled || !snapshot) return;
      setStats(snapshot);
      // 帧率瞬时为 0 不代表卡住；只有累计解码帧数持续 4 秒不增长才算。
      const now = performance.now();
      const previous = decodedRef.current;
      if (!previous.at || snapshot.decodedFrames > previous.frames) {
        decodedRef.current = { frames: snapshot.decodedFrames, at: now };
        setStalled(false);
      } else if (now - previous.at >= 4000) {
        setStalled(true);
      }
    };
    void tick();
    const timer = window.setInterval(tick, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session, connected]);

  useEffect(() => {
    if (!clipboardEvent?.text) return;
    setRemoteClipboard(clipboardEvent.text);
    const clipboard = navigator.clipboard;
    if (autoClipboard && window.isSecureContext && clipboard?.writeText) {
      clipboard.writeText(clipboardEvent.text).then(
        () => onNotice("已同步远端剪贴板"),
        () => onNotice("远端剪贴板已更新（浏览器未授权写入）"),
      );
    } else {
      onNotice("远端剪贴板已更新，可在剪贴板面板查看");
    }
  }, [clipboardEvent, autoClipboard, onNotice]);

  const readLocalClipboard = async () => {
    const clipboard = navigator.clipboard;
    if (!window.isSecureContext || !clipboard?.readText) {
      onNotice("当前为非安全上下文，浏览器禁止脚本读取剪贴板");
      return;
    }
    try {
      const text = await clipboard.readText();
      setClipboardText(text);
      if (!text) onNotice("本机剪贴板为空");
    } catch {
      onNotice("读取本机剪贴板被拒绝");
    }
  };

  const toggleAutoClipboard = () => {
    setAutoClipboard((current) => {
      const next = !current;
      localStorage.setItem(CLIPBOARD_AUTO_KEY, next ? "1" : "0");
      return next;
    });
  };

  const normalize = useCallback(
    (clientX: number, clientY: number) => {
      const video = videoRef.current;
      if (!video) return { x: 0.5, y: 0.5 };
      const rect = video.getBoundingClientRect();
      const videoWidth = video.videoWidth || rect.width;
      const videoHeight = video.videoHeight || rect.height;
      const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
      const width = videoWidth * scale;
      const height = videoHeight * scale;
      const left = rect.left + (rect.width - width) / 2;
      const top = rect.top + (rect.height - height) / 2;
      const x = (clientX - left) / width;
      const y = (clientY - top) / height;
      return {
        x: Math.min(1, Math.max(0, x)),
        y: Math.min(1, Math.max(0, y)),
      };
    },
    [],
  );

  // 只有指针落在真实画面内才隐藏本机光标；黑边区域保留本机光标，
  // 否则竖屏/宽屏留白处会看不到任何指针。
  const isInsideContent = useCallback((clientX: number, clientY: number) => {
    const video = videoRef.current;
    if (!video) return true;
    const rect = video.getBoundingClientRect();
    const videoWidth = video.videoWidth || rect.width;
    const videoHeight = video.videoHeight || rect.height;
    const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    const left = rect.left + (rect.width - width) / 2;
    const top = rect.top + (rect.height - height) / 2;
    return (
      clientX >= left - 2 &&
      clientX <= left + width + 2 &&
      clientY >= top - 2 &&
      clientY <= top + height + 2
    );
  }, []);

  const activeDisplay =
    displays.find((item) => item.id === displayId) ?? displays[0];
  const currentResolution = activeDisplay
    ? `${activeDisplay.width}x${activeDisplay.height}`
    : "";
  const resolutionOptions = RESOLUTION_PRESETS.map(
    (item) => `${item.width}x${item.height}`,
  );
  const knownResolution = resolutionOptions.includes(currentResolution);

  const changeResolution = (value: string) => {
    const display = activeDisplay?.id ?? -1;
    if (value === "original") {
      session.setResolution(display, 0, 0);
      return;
    }
    const [width, height] = value.split("x").map(Number);
    if (width > 0 && height > 0) {
      session.setResolution(display, width, height);
    }
  };

  // 计算视频实际显示区域（object-contain 后的内容矩形），用于相对移动换算。
  const contentRect = useCallback(() => {
    const video = videoRef.current;
    if (!video) return null;
    const rect = video.getBoundingClientRect();
    const videoWidth = video.videoWidth || rect.width;
    const videoHeight = video.videoHeight || rect.height;
    const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
    const width = videoWidth * scale;
    const height = videoHeight * scale;
    return {
      left: rect.left + (rect.width - width) / 2,
      top: rect.top + (rect.height - height) / 2,
      width,
      height,
    };
  }, []);

  const moveLocalCursor = useCallback(
    (clientX: number, clientY: number, visible: boolean) => {
      const cursorElement = cursorRef.current;
      const container = containerRef.current;
      if (!cursorElement || !container) return;
      const rect = container.getBoundingClientRect();
      cursorElement.style.transform = `translate(${clientX - rect.left}px, ${
        clientY - rect.top
      }px)`;
      cursorElement.style.opacity = visible ? "1" : "0";
      // 输入法候选框跟随隐藏输入框的位置，所以把它挪到指针处。
      const ime = imeRef.current;
      if (ime) {
        ime.style.left = `${clientX - rect.left}px`;
        ime.style.top = `${clientY - rect.top}px`;
      }
    },
    [],
  );

  // 跟踪 Pointer Lock 状态；Esc 由浏览器自动释放。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onChange = () =>
      setLocked(document.pointerLockElement === element);
    document.addEventListener("pointerlockchange", onChange);
    return () =>
      document.removeEventListener("pointerlockchange", onChange);
  }, []);

  useEffect(() => {
    if (!connected && document.pointerLockElement) {
      document.exitPointerLock();
    }
  }, [connected]);

  // 锁定时按相对位移累加虚拟光标；仍发送绝对归一化坐标，被控端无需改动。
  useEffect(() => {
    if (!locked || !connected) return;
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    const onMove = (event: MouseEvent) => {
      const rect = contentRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const next = virtualRef.current;
      next.x = clamp(next.x + event.movementX / rect.width);
      next.y = clamp(next.y + event.movementY / rect.height);
      moveLocalCursor(
        rect.left + next.x * rect.width,
        rect.top + next.y * rect.height,
        true,
      );
      const now = performance.now();
      if (now - lastMove.current.at < 16) return;
      lastMove.current = { x: next.x, y: next.y, at: now };
      session.sendMouse("move", next.x, next.y);
    };
    document.addEventListener("mousemove", onMove);
    return () => document.removeEventListener("mousemove", onMove);
  }, [locked, connected, contentRect, moveLocalCursor, session]);

  // 记住视口尺寸并同步悬浮球位置：默认右下角，拖动后保持并夹在视口内。
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setViewport({ width: rect.width, height: rect.height });
      setOrbPos((current) => {
        if (!orbMoved.current) {
          const margin = 16;
          return {
            x: Math.max(margin, rect.width - ORB_SIZE - margin),
            y: Math.max(margin, rect.height - ORB_SIZE - margin),
          };
        }
        const margin = 8;
        return {
          x: Math.min(
            Math.max(current.x, margin),
            Math.max(margin, rect.width - ORB_SIZE - margin),
          ),
          y: Math.min(
            Math.max(current.y, margin),
            Math.max(margin, rect.height - ORB_SIZE - margin),
          ),
        };
      });
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const onOrbPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    orbDrag.current = {
      startX: event.clientX,
      startY: event.clientY,
      originX: orbPos.x,
      originY: orbPos.y,
      moved: false,
    };
  };

  const onOrbPointerMove = (event: React.PointerEvent) => {
    const drag = orbDrag.current;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    setMenuOpen(false);
    orbMoved.current = true;
    setOrbPos({
      x: Math.min(
        Math.max(drag.originX + dx, 8),
        Math.max(8, viewport.width - ORB_SIZE - 8),
      ),
      y: Math.min(
        Math.max(drag.originY + dy, 8),
        Math.max(8, viewport.height - ORB_SIZE - 8),
      ),
    });
  };

  const onOrbPointerEnd = () => {
    const drag = orbDrag.current;
    orbDrag.current = null;
    if (drag?.moved) {
      suppressOrbClick.current = true;
      window.setTimeout(() => {
        suppressOrbClick.current = false;
      }, 0);
    }
  };

  const toggleMenu = () => {
    if (suppressOrbClick.current) return;
    setMenuOpen((open) => !open);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!connected) return;
    // 锁定后由 document 的 mousemove 处理相对移动，这里不再重复发送。
    if (locked) return;
    const inside = isInsideContent(event.clientX, event.clientY);
    setInsideVideo((previous) => (previous === inside ? previous : inside));
    // 指针由客户端本地绘制，不等远端视频帧，避免鼠标发飘和切换显示器后消失。
    moveLocalCursor(event.clientX, event.clientY, inside);
    if (!inside) return;
    const now = performance.now();
    if (now - lastMove.current.at < 16) return;
    const point = normalize(event.clientX, event.clientY);
    lastMove.current = { x: point.x, y: point.y, at: now };
    session.sendMouse("move", point.x, point.y);
  };

  const onPointerDown = (event: React.PointerEvent) => {
    if (!connected) return;
    setEngaged(true);
    setInsideVideo(true);
    // 点击画面后重新把焦点交回隐藏输入框，否则输入法组合不会生效。
    imeRef.current?.focus({ preventScroll: true });
    if (!locked) moveLocalCursor(event.clientX, event.clientY, true);
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = locked
      ? virtualRef.current
      : normalize(event.clientX, event.clientY);
    const action =
      event.button === 2
        ? "right_down"
        : event.button === 1
          ? "middle_down"
          : "left_down";
    session.sendMouse(action, point.x, point.y);
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (!connected) return;
    const point = locked
      ? virtualRef.current
      : normalize(event.clientX, event.clientY);
    const action =
      event.button === 2
        ? "right_up"
        : event.button === 1
          ? "middle_up"
          : "left_up";
    session.sendMouse(action, point.x, point.y);
  };

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (!connected) return;
      const point = locked
        ? virtualRef.current
        : normalize(event.clientX, event.clientY);
      session.sendMouse("wheel", point.x, point.y, {
        delta: Math.round(event.deltaY),
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [connected, normalize, session, locked]);

  const toggleAudio = () => {
    const audio = audioRef.current;
    if (!audio) return;
    // 自动播放被拒绝时，第一次点击先尝试恢复播放，不改变静音状态。
    if (audioBlocked && !audioMuted) {
      audio.play().then(
        () => setAudioBlocked(false),
        () => setAudioBlocked(true),
      );
      return;
    }
    const next = !audioMuted;
    setAudioMuted(next);
    audio.muted = next;
    if (!next) {
      audio.play().then(
        () => setAudioBlocked(false),
        () => setAudioBlocked(true),
      );
    }
  };

  const togglePointerLock = () => {
    const element = containerRef.current;
    if (!element) return;
    if (document.pointerLockElement === element) {
      document.exitPointerLock();
      return;
    }
    // 从当前指针位置开始，避免锁定后光标跳到画面中心。
    const current = lastMove.current;
    virtualRef.current = {
      x: current.x >= 0 ? current.x : 0.5,
      y: current.y >= 0 ? current.y : 0.5,
    };
    element.requestPointerLock();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void containerRef.current?.requestFullscreen();
    }
  };

  const exit = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    onExit();
  };

  return (
    <div ref={containerRef} className="fixed inset-0 bg-[#070c14]">
      <div
        className={`absolute inset-0 touch-none select-none ${
          connected && insideVideo ? "cursor-none" : ""
        }`}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          setInsideVideo(false);
          moveLocalCursor(0, 0, false);
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <video
          ref={videoRef}
          muted
          autoPlay
          playsInline
          className="h-full w-full object-contain"
        />
        <audio ref={audioRef} autoPlay playsInline className="hidden" />
        <textarea
          ref={imeRef}
          tabIndex={-1}
          aria-hidden="true"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="pointer-events-none absolute z-[7] h-4 w-4 resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent opacity-0 outline-none"
          onInput={(event) => {
            if (composingRef.current) return;
            const element = event.currentTarget;
            const value = element.value;
            if (!value) return;
            element.value = "";
            // 输入法提交后可能还会补发一次 input，避免同一段文本发两遍。
            if (lastCommittedRef.current === value) {
              lastCommittedRef.current = "";
              return;
            }
            lastCommittedRef.current = "";
            session.sendText(value);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            const text = event.data;
            lastCommittedRef.current = text;
            event.currentTarget.value = "";
            if (text) session.sendText(text);
          }}
          onPaste={(event) => event.preventDefault()}
        />
        <div
          ref={cursorRef}
          data-cursor-shape={cursor.shape}
          className={`pointer-events-none absolute left-0 top-0 z-[6] opacity-0 ${
            cursor.visible ? "" : "hidden"
          }`}
        >
          <CursorGlyph shape={cursor.shape} />
        </div>
        {locked && (
          <div className="pointer-events-none absolute bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-full border border-slate-700 bg-slate-900/90 px-3 py-1 type-caption text-slate-300">
            鼠标已锁定 · 按 Esc 退出
          </div>
        )}
      </div>

      {menuOpen && (
        <>
          <button
            type="button"
            className="absolute inset-0 z-[29] cursor-default bg-transparent"
            aria-label="关闭控制菜单"
            onClick={() => setMenuOpen(false)}
          />
          <div
            className="absolute z-[31] flex flex-col gap-3 overflow-y-auto rounded-2xl border border-slate-700/70 bg-slate-950/95 p-3 shadow-2xl backdrop-blur"
            style={panelStyle}
            role="dialog"
            aria-label="远程控制菜单"
          >
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  connected
                    ? "bg-emerald-400"
                    : state === "closed"
                      ? "bg-slate-500"
                      : "animate-pulse bg-amber-400"
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate type-body-strong text-slate-100">
                  {target}
                </div>
                <div className="type-caption text-slate-400">
                  {STATE_TEXT[state]}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="btn-icon h-7 w-7 text-lg"
                aria-label="关闭菜单"
              >
                ×
              </button>
            </div>

            <div className="grid gap-2">
              {displays.length > 1 && (
                <label className="grid gap-1 type-caption text-slate-400">
                  显示器
                  <select
                    value={displayId ?? displays[0].id}
                    disabled={!connected}
                    onChange={(event) => {
                      const id = Number(event.target.value);
                      setDisplayId(id);
                      session.setDisplay(id);
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 type-caption text-slate-200 outline-none disabled:opacity-50"
                    aria-label="选择显示器"
                  >
                    {displays.map((item) => (
                      <option key={item.id} value={item.id}>
                        显示器 {item.id}
                        {item.primary ? "（主）" : ""} · {item.width}×
                        {item.height}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {activeDisplay && (
                <label className="grid gap-1 type-caption text-slate-400">
                  分辨率
                  <select
                    value={knownResolution ? currentResolution : "current"}
                    disabled={!connected}
                    onChange={(event) => changeResolution(event.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 type-caption text-slate-200 outline-none disabled:opacity-50"
                    aria-label="分辨率"
                  >
                    {!knownResolution && (
                      <option value="current" disabled>
                        {currentResolution || "当前分辨率"}
                      </option>
                    )}
                    {RESOLUTION_PRESETS.map((item) => {
                      const value = `${item.width}x${item.height}`;
                      return (
                        <option key={value} value={value}>
                          {item.width} × {item.height}
                        </option>
                      );
                    })}
                    <option value="original">恢复原始分辨率</option>
                  </select>
                </label>
              )}
              <label className="grid gap-1 type-caption text-slate-400">
                画质
                <select
                  value={quality}
                  disabled={!connected}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setQuality(next);
                    session.setVideoSettings(
                      QUALITY_PRESETS[next].quality,
                      QUALITY_PRESETS[next].fps,
                    );
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 type-caption text-slate-200 outline-none disabled:opacity-50"
                  aria-label="画质"
                >
                  {QUALITY_PRESETS.map((preset, index) => (
                    <option key={preset.label} value={index}>
                      {preset.label} · {preset.fps}fps
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-4 gap-2 type-caption">
              <MenuTile
                label="网络"
                active={panel === "network"}
                tone={
                  health.level === "error"
                    ? "danger"
                    : health.level === "warn"
                      ? "warn"
                      : undefined
                }
                onClick={() => {
                  setPanel(panel === "network" ? null : "network");
                  setMenuOpen(false);
                }}
              >
                <SignalIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label="键盘"
                active={panel === "keyboard"}
                onClick={() => {
                  setPanel(panel === "keyboard" ? null : "keyboard");
                  setMenuOpen(false);
                }}
              >
                <KeyboardIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label="剪贴板"
                active={panel === "clipboard"}
                onClick={() => {
                  setPanel(panel === "clipboard" ? null : "clipboard");
                  setMenuOpen(false);
                }}
              >
                <ClipboardIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label="文件"
                active={panel === "files"}
                onClick={() => {
                  setPanel(panel === "files" ? null : "files");
                  setMenuOpen(false);
                }}
              >
                <FolderIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label={locked ? "已锁定" : "锁定鼠标"}
                active={locked}
                disabled={!connected}
                onClick={() => {
                  togglePointerLock();
                  setMenuOpen(false);
                }}
              >
                <MouseIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label={
                  audioMuted ? "已静音" : audioBlocked ? "开启声音" : "声音"
                }
                active={!audioMuted && !audioBlocked && !!audioStream}
                disabled={!audioStream}
                onClick={toggleAudio}
              >
                {audioMuted ? (
                  <SpeakerMutedIcon className="h-5 w-5" />
                ) : (
                  <SpeakerIcon className="h-5 w-5" />
                )}
              </MenuTile>
              <MenuTile
                label="隐私屏"
                active={privacyEnabled}
                disabled={!connected}
                onClick={() => session.setPrivacy(!privacyEnabled)}
              >
                <ShieldIcon className="h-5 w-5" />
              </MenuTile>
              <MenuTile
                label={fullscreen ? "退出全屏" : "全屏"}
                active={fullscreen}
                onClick={toggleFullscreen}
              >
                {fullscreen ? (
                  <MinimizeIcon className="h-5 w-5" />
                ) : (
                  <MaximizeIcon className="h-5 w-5" />
                )}
              </MenuTile>
            </div>

            <button
              type="button"
              onClick={() => setConfirmExit(true)}
              className="flex items-center justify-center gap-2 rounded-xl bg-rose-600/90 px-3 py-2 type-body-strong text-white transition hover:bg-rose-600"
            >
              <PowerIcon className="h-4 w-4" />
              断开连接
            </button>
          </div>
        </>
      )}

      <button
        type="button"
        onClick={toggleMenu}
        onPointerDown={onOrbPointerDown}
        onPointerMove={onOrbPointerMove}
        onPointerUp={onOrbPointerEnd}
        onPointerCancel={onOrbPointerEnd}
        style={{ left: orbPos.x, top: orbPos.y, width: ORB_SIZE, height: ORB_SIZE }}
        className={`absolute z-[30] flex touch-none select-none items-center justify-center rounded-full border border-white/20 text-white shadow-xl transition-opacity opacity-85 hover:opacity-100 ${
          menuOpen ? "bg-brand-600" : "bg-brand-500 hover:bg-brand-400"
        }`}
        aria-label="远程控制菜单"
        aria-expanded={menuOpen}
        title="点击打开控制菜单，可拖动"
      >
        <MenuIcon className="h-5 w-5" />
        <span
          className={`absolute right-0 top-0 h-2.5 w-2.5 rounded-full border-2 border-slate-950 ${health.dot}`}
        />
      </button>

      {panel === "files" && (
        <FilePanel
          session={session}
          connected={connected}
          transfers={fileTransfers}
          onNotice={onNotice}
          onClose={() => setPanel(null)}
        />
      )}

      {panel && panel !== "files" && (
        <div className="absolute right-4 top-20 z-10 w-80 rounded-2xl border border-slate-700/70 bg-slate-900/95 p-4 text-slate-200 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between">
            <span className="type-body-strong text-slate-100">
              {panel === "network"
                ? "网络状态"
                : panel === "keyboard"
                  ? "组合键"
                  : "文本剪贴板"}
            </span>
            <button
              type="button"
              onClick={() => setPanel(null)}
              className="type-caption text-slate-400 hover:text-slate-200"
            >
              关闭
            </button>
          </div>

          {panel === "network" && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div
                className={`col-span-2 rounded-lg border px-2.5 py-2 ${health.box}`}
              >
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${health.dot}`} />
                  <span className="type-body-strong">{health.label}</span>
                </div>
                <p className="mt-1 type-caption opacity-80">{health.detail}</p>
              </div>
              <Stat label="帧率" value={stats ? `${stats.fps} fps` : "—"} />
              <Stat
                label="码率"
                value={
                  stats ? `${(stats.bitrateKbps / 1000).toFixed(1)} Mbps` : "—"
                }
              />
              <Stat label="延迟" value={stats ? `${stats.rttMs} ms` : "—"} />
              <Stat
                label="丢包"
                value={stats ? `${stats.lossPercent}%` : "—"}
              />
              <Stat
                label="发送帧率"
                value={stats?.video ? `${stats.video.sentFps} fps` : "—"}
              />
              <Stat
                label="新帧率"
                value={stats?.video ? `${stats.video.freshFps} fps` : "—"}
              />
              <Stat
                label="目标码率"
                value={
                  stats?.video
                    ? `${(stats.video.targetKbps / 1000).toFixed(1)} Mbps`
                    : "—"
                }
              />
              <Stat
                label="丢帧"
                value={stats?.video ? `${stats.video.dropped}` : "—"}
              />
              <Stat
                label="分辨率"
                value={
                  stats && stats.width
                    ? `${stats.width}×${stats.height}`
                    : "—"
                }
              />
              <Stat label="解码" value={stats?.decoder ?? "—"} />
              <div className="col-span-2 rounded-lg bg-slate-800/60 px-2.5 py-1.5 type-caption text-slate-400">
                连接方式：
                {stats?.route === "relay"
                  ? "中继（TURN）"
                  : stats?.route === "direct"
                    ? "P2P 直连"
                    : "—"}
              </div>
            </div>
          )}

          {panel === "keyboard" && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {COMBOS.map((combo) => (
                <button
                  key={combo.label}
                  type="button"
                  disabled={!connected}
                  onClick={() => {
                    if (combo.sas) session.requestSas();
                    else if (combo.keys) session.sendCombo(combo.keys);
                    setEngaged(true);
                  }}
                  className="rounded-lg border border-slate-700 px-2 py-2 type-caption text-slate-200 transition-colors hover:border-brand-500/50 hover:bg-brand-500/10 disabled:opacity-40"
                >
                  {combo.label}
                </button>
              ))}
              <p className="col-span-2 type-caption text-slate-500">
                Ctrl+Alt+Del 需被控端以系统服务运行，否则会被系统拒绝。
              </p>
            </div>
          )}

          {panel === "clipboard" && (
            <div className="mt-3 space-y-2">
              <textarea
                value={clipboardText}
                onChange={(event) => setClipboardText(event.target.value)}
                rows={4}
                placeholder="输入要发送到远端的文本"
                className="w-full resize-none rounded-lg border border-slate-700 bg-slate-800/70 p-2 type-caption text-slate-100 outline-none focus:border-brand-500"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={readLocalClipboard}
                  className="flex-1 rounded-lg border border-slate-700 px-2 py-1.5 type-caption hover:bg-slate-800"
                >
                  读取本机
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!clipboardText) {
                      onNotice("先输入或读取文本");
                      return;
                    }
                    session.sendClipboard(clipboardText);
                    onNotice("已发送剪贴板到远端");
                  }}
                  className="flex-1 rounded-lg bg-brand-500 px-2 py-1.5 type-caption font-medium text-white hover:bg-brand-600"
                >
                  发送到远端
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 type-caption text-slate-400">
                <input
                  type="checkbox"
                  checked={autoClipboard}
                  onChange={toggleAutoClipboard}
                  className="h-3.5 w-3.5 rounded border-slate-600 text-brand-500"
                />
                自动同步远端剪贴板到本机
              </label>
              <div className="rounded-lg bg-slate-800/60 p-2 type-caption text-slate-400">
                <span className="text-slate-500">远端剪贴板：</span>
                {remoteClipboard ? remoteClipboard.slice(0, 120) : "（暂无）"}
              </div>
            </div>
          )}
        </div>
      )}

      {state !== "connected" && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/60 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900/90 p-6 text-center">
            {state === "closed" ? (
              <>
                <div className="type-h2 text-slate-100">连接已关闭</div>
                <p className="type-body mt-2 text-slate-400">
                  {error || "连接已结束"}
                </p>
              </>
            ) : (
              <>
                <Spinner className="mx-auto h-8 w-8 animate-spin text-brand-400" />
                <div className="type-h2 mt-4 text-slate-100">
                  {STATE_TEXT[state]}
                </div>
                {error && (
                  <p className="type-caption mt-2 text-red-400">{error}</p>
                )}
              </>
            )}
            <button type="button" onClick={exit} className="btn-primary mt-6">
              返回
            </button>
          </div>
        </div>
      )}

      {confirmExit && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-950/70 px-4 backdrop-blur-sm">
          <div className="w-full max-w-xs rounded-2xl border border-slate-700 bg-slate-900 p-5 text-center">
            <div className="type-h2 text-slate-100">断开远程连接？</div>
            <p className="type-caption mt-1 text-slate-400">
              被控端将释放本次会话，隐私屏与显示设置会同步复原。
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmExit(false)}
                className="flex-1 rounded-xl border border-slate-700 px-3 py-2 type-body text-slate-300 hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={exit}
                className="flex-1 rounded-xl bg-rose-500 px-3 py-2 type-body font-medium text-white hover:bg-rose-600"
              >
                断开
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <div className="pointer-events-none absolute inset-x-0 bottom-16 flex justify-center px-4">
          <span className="rounded-full bg-slate-900/85 px-4 py-1.5 type-caption text-amber-300 backdrop-blur">
            {notice}
          </span>
        </div>
      )}

      {connected && !engaged && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
          <span className="rounded-full bg-slate-900/70 px-4 py-1.5 type-caption text-slate-300 backdrop-blur">
            点击画面后可直接操作远端键鼠
          </span>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-800/60 px-2.5 py-1.5">
      <div className="type-caption text-slate-500">{label}</div>
      <div className="type-body-strong text-slate-100">{value}</div>
    </div>
  );
}
