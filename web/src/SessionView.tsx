import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import pkg from "../package.json";
import FilePanel from "./FilePanel";
import VirtualKeyboard from "./VirtualKeyboard";
import VirtualMouse from "./VirtualMouse";
import type {
  FileTransferView,
  RemoteCursorState,
  RemoteDisplay,
  RemoteSession,
  SessionState,
  SessionStats,
} from "./remoteSession";
import {
  BoltIcon,
  ClipboardIcon,
  EyeIcon,
  FollowPointerIcon,
  FolderIcon,
  InvertWheelIcon,
  KeyboardIcon,
  MaximizeIcon,
  MenuIcon,
  MinimizeIcon,
  MonitorIcon,
  PowerIcon,
  RelativeMouseIcon,
  ShieldIcon,
  SignalIcon,
  SlidersIcon,
  SpeakerIcon,
  SpeakerMutedIcon,
  Spinner,
  TouchMouseIcon,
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
  privacySupported: boolean;
  clipboardEvent: { text: string; at: number } | null;
  cursor: RemoteCursorState;
  fileTransfers: FileTransferView[];
  onNotice(message: string): void;
  onExit(): void;
}

// 画面设置与上游 Web 一致：质量、帧率上限、画面偏好分开设置。
const QUALITY_OPTIONS = [
  { label: "低", value: 0 },
  { label: "中", value: 1 },
  { label: "高", value: 2 },
];

const FRAME_RATE_OPTIONS = [30, 60, 120, 144];

// 自动画质策略固定为平衡模式（协议字段 preference=2），不再暴露手动偏好。
const AUTOMATIC_PREFERENCE = 2;

const MOUSE_MODE_KEY = "odesk.mouse.mode";
const VM_FOLLOW_KEY = "odesk.virtualMouse.follow";
const INVERT_WHEEL_KEY = "odesk.mouse.invertWheel";
// 与上游 Web 一致：滚轮翻转按「信令服务器 + 设备 ID」分别记忆，
// 同一浏览器连不同设备可以各用各的方向。
function invertWheelKey(signalingUrl: string, target: string): string {
  try {
    const url = new URL(signalingUrl);
    return `${INVERT_WHEEL_KEY}:${JSON.stringify([url.origin, url.pathname, target])}`;
  } catch {
    return `${INVERT_WHEEL_KEY}:${JSON.stringify([signalingUrl, target])}`;
  }
}

type MenuPage =
  | "main"
  | "keys"
  | "video"
  | "display"
  | "network"
  | "files"
  | "clipboard";

const PAGE_TITLE: Record<MenuPage, string> = {
  main: "远程控制",
  keys: "组合键",
  video: "画面设置",
  display: "显示器",
  network: "网络状态",
  files: "文件传输",
  clipboard: "剪贴板",
};

const FILE_STATUS_TEXT: Record<FileTransferView["status"], string> = {
  connecting: "准备中",
  running: "传输中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const RESOLUTION_PRESETS = [
  { width: 3840, height: 2160 },
  { width: 2560, height: 1440 },
  { width: 1920, height: 1080 },
  { width: 1600, height: 900 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
];

// Windows 虚拟键值，与 Odesk 键盘协议（remote_action.h）一致。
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
// 悬浮控制球尺寸：参考 Odesk 的独立 orb，不常驻整条顶栏。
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

// 控制菜单里的图标磁贴，与 Odesk 的 session-tile 类似：图标在上、文字在下。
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
      className={`flex min-h-[64px] min-w-0 flex-col items-center justify-center gap-1.5 rounded-[9px] border px-0.5 py-2 text-[11px] transition ${style} disabled:opacity-40`}
    >
      {children}
      <span className="w-full truncate text-center">{label}</span>
    </button>
  );
}

// 健康度依据浏览器 WebRTC getStats()，宿主预算仅用于对照。
// 静止画面下仍会持续收到包但不再产生新解码帧，因此“静止”与“卡住”分开判定：
// 静止由 frozen 判定，卡住由累计解码帧数长时间不增长判定。
function DeriveHealth(stats: SessionStats | null, stalled: boolean): VideoHealth {
  const idle: VideoHealth = {
    level: "idle",
    label: "等待数据",
    detail: "连接建立后开始统计",
    box: "border-slate-700 bg-slate-800/60 text-slate-300",
    dot: "bg-slate-400",
  };
  if (!stats) return idle;
  if (stalled) {
    return {
      level: "error",
      label: "画面卡住",
      detail: "解码帧数已 4 秒没有增长，可能链路中断或被控端停止输出",
      box: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dot: "bg-rose-400",
    };
  }
  if (stats.lossPercent >= 5) {
    return {
      level: "warn",
      label: "网络拥塞",
      detail: `视频丢包率 ${stats.lossPercent.toFixed(1)}%，画面可能降质`,
      box: "border-amber-500/40 bg-amber-500/10 text-amber-200",
      dot: "bg-amber-400",
    };
  }
  if (stats.frozen) {
    return {
      level: "static",
      label: "画面静止（正常）",
      detail: "被控端桌面无变化，持续重发上一帧以维持流畅",
      box: "border-teal-500/40 bg-teal-500/10 text-teal-200",
      dot: "bg-teal-400",
    };
  }
  if (stats.fps <= 0) {
    return {
      level: "warn",
      label: "等待画面",
      detail: "已建立连接，但暂未收到可解码的视频帧",
      box: "border-amber-500/40 bg-amber-500/10 text-amber-200",
      dot: "bg-amber-400",
    };
  }
  return {
    level: "ok",
    label: "正常",
    detail: "画面持续更新，链路与解码均正常",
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
  privacySupported,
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
  // 触摸输入层：用原生非 passive 监听，才能 preventDefault 阻止 iOS 把
  // 双指手势当成页面缩放/滚动（React 的 touch 监听是 passive 的）。
  const surfaceRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  // 隐藏输入框：承载本机输入法的组合过程，提交后整段发给被控端。
  // 没有可编辑元素时浏览器不会启动输入法组合，中文就永远打不出来。
  const imeRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const lastCommittedRef = useRef("");
  // 被控端不支持文本注入时只提示一次，避免每次按键都弹提示。
  const textUnsupportedRef = useRef(false);
  const sendText = (text: string) => {
    if (!text) return;
    if (session.sendText(text)) return;
    if (session.textInputSupported || textUnsupportedRef.current) return;
    textUnsupportedRef.current = true;
    onNotice("被控端未开启文本输入，字母与中文无法上屏；可先用剪贴板发送");
  };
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
  const [quality, setQuality] = useState(2);
  const [frameRate, setFrameRate] = useState(30);
  const [displayId, setDisplayId] = useState<number | null>(null);
  // Web 默认按高画质 30fps 建链，避免连接后就被限制在 1080p。
  const defaultVideoApplied = useRef(false);
  useEffect(() => {
    if (state !== "connected" || defaultVideoApplied.current) return;
    defaultVideoApplied.current = true;
    session.setVideoSettings(2, 30, AUTOMATIC_PREFERENCE);
  }, [state, session]);
  // 页面式菜单：主网格点进子页，返回键回到主网格，与上游 Web 一致。
  const [page, setPage] = useState<MenuPage>("main");
  const [filesOpen, setFilesOpen] = useState(false);
  // 仅观看：本地不再发送鼠标/键盘输入，只保留画面与声音。
  const [viewOnly, setViewOnly] = useState(false);
  const [mouseMode, setMouseMode] = useState<"absolute" | "relative">(() =>
    localStorage.getItem(MOUSE_MODE_KEY) === "relative"
      ? "relative"
      : "absolute",
  );
  // 触摸设备默认打开虚拟鼠标；桌面端默认关闭，仍可在菜单里手动开启。
  const [virtualMouse, setVirtualMouse] = useState(
    () => window.matchMedia("(pointer: coarse)").matches,
  );
  const [followPointer, setFollowPointer] = useState(
    () => localStorage.getItem(VM_FOLLOW_KEY) === "1",
  );
  // 翻转滚轮方向：只影响垂直滚轮，按「服务器 + 设备」记忆（上游 681bf82）。
  const wheelKey = invertWheelKey(session.signalingUrl, target);
  const [invertWheel, setInvertWheel] = useState(
    () => localStorage.getItem(wheelKey) === "1",
  );
  useEffect(() => {
    setInvertWheel(localStorage.getItem(wheelKey) === "1");
  }, [wheelKey]);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  // 输入模式：铺一层真实可点击的输入框，手机浏览器才会稳定弹出系统键盘。
  const [inputMode, setInputMode] = useState(false);
  const [vmPos, setVmPos] = useState({ x: 16, y: 16 });
  const mouseModeRef = useRef(mouseMode);
  const [stats, setStats] = useState<SessionStats | null>(null);
  // 连接后前 3 秒滑动平均尚未收敛（编码器初始化、首帧 IDR、码率爬升），
  // 这段时间帧率/解码耗时先显示“—”，避免启动抖动被误读为掉帧。
  const [statsSettled, setStatsSettled] = useState(false);
  // 解码帧计数与时间戳：4 秒不增长判定为“真卡住”，区别于静止重发。
  const decodedRef = useRef({ frames: 0, at: 0 });
  // Ctrl+V 同步本地剪贴板期间，物理 V 的抬键不能转发，避免被控端收到孤立 keyup。
  const pasteSyncRef = useRef(false);
  const clipboardActionRef = useRef(0);
  const handledClipboardRef = useRef<typeof clipboardEvent>(null);
  const pasteKeyUpGuardRef = useRef(false);
  // 与上游一致：50ms 内只处理一次滚轮，避免触控板高频事件把页面滚飞。
  const lastWheelAtRef = useRef(0);
  // 本地视图缩放：双指捏合或 Ctrl+滚轮调整，只影响网页显示，不改变远端分辨率。
  const [zoomView, setZoomView] = useState({ zoom: 1, x: 0, y: 0 });
  const zoomViewRef = useRef(zoomView);
  const applyZoomView = (next: { zoom: number; x: number; y: number }) => {
    zoomViewRef.current = next;
    setZoomView(next);
  };
  const clampZoomPan = (x: number, y: number, zoom: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const maxX = ((rect?.width ?? 0) * (zoom - 1)) / 2;
    const maxY = ((rect?.height ?? 0) * (zoom - 1)) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  };
  // 触摸捏合状态：记录起点距离、中点与当时的缩放，移动时按比例换算。
  const touchPointsRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{
    distance: number;
    midpoint: { x: number; y: number };
    zoom: number;
    pan: { x: number; y: number };
    // 双指轻点会有轻微抖动；超过阈值后才真正进入缩放/平移。
    active: boolean;
  } | null>(null);
  // 自动同步本机剪贴板时，记录最近一次远端文本，避免把刚同步下来的内容推回去。
  const remoteClipboardRef = useRef("");
  const lastPushedClipboardRef = useRef("");
  // 触摸手势状态：与上游一致，按下不立即发左键，全部手指抬起后才判定点击。
  const touchGestureRef = useRef<{
    startedAt: number;
    moved: boolean;
    cancelled: boolean;
    // 双指轻点要等所有手指抬起才判定，需记住本次手势最多几根手指。
    maxFingers: number;
  } | null>(null);
  const touchLastPosRef = useRef<{ x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const [stalled, setStalled] = useState(false);
  // 连接后 20 秒仍未解出任何帧：给出重新连接入口，避免一直黑屏等待。
  const [firstFrameTimedOut, setFirstFrameTimedOut] = useState(false);
  const [clipboardText, setClipboardText] = useState("");
  const [remoteClipboard, setRemoteClipboard] = useState("");
  // 与上游一致：自动同步默认关闭，开启后双向同步（需浏览器剪贴板权限）。
  const [autoClipboard, setAutoClipboard] = useState(
    () => localStorage.getItem(CLIPBOARD_AUTO_KEY) === "1",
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
    // A Mac Command press precedes the async clipboard read. Sending it as
    // Win and adding Ctrl only after ACK would leave Win down during V.
    const macKeyboard = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
    const remoteVk = (event: KeyboardEvent) =>
      macKeyboard && (event.code === "MetaLeft" || event.code === "MetaRight")
        ? 17 : event.keyCode;
    // 单个字符的 key（含空格）走文本注入；其余（Enter/Tab/方向键/组合键）走扫描码。
    const isPrintable = (event: KeyboardEvent) =>
      event.key.length === 1 && !event.ctrlKey && !event.altKey &&
      !event.metaKey;
    // 隐藏输入框聚焦时，字符与死键都由本地输入法/布局合成，再整段提交。
    const imeOwnsInput = () =>
      !!imeRef.current && document.activeElement === imeRef.current;
    // 会话内的本地输入框（如剪贴板编辑框）由页面自己处理键盘，
    // 否则字符会被转发到被控端、本地也无法退格与粘贴。
    const localEditableOwnsInput = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
      if (!element || element === imeRef.current) return false;
      return (
        element.tagName === "INPUT" ||
        element.tagName === "TEXTAREA" ||
        element.isContentEditable
      );
    };
    const cancelPaste = () => {
      ++clipboardActionRef.current;
      pasteSyncRef.current = false;
      pasteKeyUpGuardRef.current = false;
    };
    const syncPaste = async () => {
      if (pasteSyncRef.current) return;
      const action = ++clipboardActionRef.current;
      const active = () => action === clipboardActionRef.current;
      pasteSyncRef.current = true;
      try {
        const clipboard = navigator.clipboard;
        if (!window.isSecureContext || !clipboard?.readText) {
          onNotice("无法读取本机剪贴板。可在剪贴板面板选择粘贴远端已有内容");
          return;
        }
        const text = await clipboard.readText();
        if (!active()) return;
        if (!text) {
          onNotice("本机剪贴板没有可同步的文本，已取消粘贴");
          return;
        }
        const sent = await session.sendClipboard(text, { active, paste: true });
        if (sent && active()) lastPushedClipboardRef.current = text;
      } catch {
        if (active()) onNotice("读取本机剪贴板失败，已取消粘贴");
      } finally {
        if (active()) pasteSyncRef.current = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (viewOnly) return;
      if (localEditableOwnsInput(event.target)) return;
      if (event.code === "KeyV") {
        // Own the matching up even after a long hold or a slow clipboard ACK.
        // A new physical press also clears a missing key-up from macOS Command.
        if (!event.repeat) {
          pasteKeyUpGuardRef.current = !event.altKey && !event.shiftKey &&
            ((event.ctrlKey && !event.metaKey) || (macKeyboard && event.metaKey && !event.ctrlKey));
        }
        if (pasteKeyUpGuardRef.current) {
          event.preventDefault();
          if (!event.repeat) void syncPaste();
          return;
        }
      }
      // 输入法组合过程中的按键不能转发，否则被控端会收到一串原始字母。
      if (event.isComposing || event.keyCode === 229) return;
      // 非 US 布局的死键（如 AZERTY 的 ^）不能转发扫描码：
      // 被控端会留下一个待组合的死键，随后提交的 Unicode 文本会被再次组合。
      if (event.key === "Dead" && imeOwnsInput()) return;
      if (isPrintable(event)) {
        // 输入框聚焦时由 input/组合事件统一发送，避免重复。
        if (imeOwnsInput()) return;
        sendText(event.key);
        event.preventDefault();
        // 只有可编辑元素能启动输入法；把焦点交给隐藏输入框，下一次按键就能组词。
        imeRef.current?.focus({ preventScroll: true });
        return;
      }
      if (session.sendKey(event.code, true, remoteVk(event))) event.preventDefault();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (viewOnly) return;
      if (localEditableOwnsInput(event.target)) return;
      if (event.code === "KeyV" && pasteKeyUpGuardRef.current) {
        pasteKeyUpGuardRef.current = false;
        event.preventDefault();
        return;
      }
      if (event.isComposing || event.keyCode === 229) return;
      // 文本注入没有对应的 keyup，避免目标端收到孤立的抬键。
      if (isPrintable(event)) return;
      if (event.key === "Dead" && imeOwnsInput()) return;
      if (session.sendKey(event.code, false, remoteVk(event))) event.preventDefault();
    };
    const onBlur = () => {
      cancelPaste();
      session.releaseKeys();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      cancelPaste();
      session.releaseKeys();
    };
  }, [session, state, viewOnly, onNotice]);

  // 输入模式切换时，在同一个点击任务内聚焦/失焦，手机浏览器才认作用户激活。
  useLayoutEffect(() => {
    if (inputMode) {
      imeRef.current?.focus({ preventScroll: true });
    } else {
      imeRef.current?.blur();
    }
  }, [inputMode]);

  // 会话期间保持隐藏输入框聚焦，输入法候选框才会跟随光标出现。
  // 触屏设备不自动聚焦：否则连上就弹软键盘，改由输入模式显式唤起。
  useEffect(() => {
    if (state !== "connected" || viewOnly) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const focus = () => imeRef.current?.focus({ preventScroll: true });
    focus();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [state, viewOnly]);

  // 刷新/关闭标签页不主动发 session_end：服务端会把会话挂起一小段时间，
  // 刷新后凭 sessionStorage 中的恢复凭据接回；显式“断开连接”才会立即释放。

  const connected = state === "connected";
  // 视频帧已内嵌光标（embedded）时不能再画本地光标，否则会出现两个光标，
  // 且低帧率下两者移动不同步；separate 时才由网页按本地指针绘制。
  const drawLocalCursor =
    cursor.renderMode === "separate" ||
    (cursor.renderMode === "legacy" && cursor.visible);
  // 启动阶段平滑窗口未收敛，帧率类指标先不参与展示与健康判定。
  const shownStats = statsSettled ? stats : null;
  const health = DeriveHealth(shownStats, stalled);
  // 面板宽度对齐 CrossDesk：横屏（高度不足 400 且宽度够）用 380，否则 280–340，
  // 并留出 16px 边距，避免窄屏溢出。
  const panelLandscape = viewport.height < 400 && viewport.width >= 400;
  const panelWidth = Math.min(
    Math.max(200, viewport.width - 16),
    panelLandscape
      ? 380
      : Math.max(280, Math.min(340, viewport.width - 144)),
  );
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
      setStatsSettled(false);
      decodedRef.current = { frames: 0, at: 0 };
      setStalled(false);
      return;
    }
    const settleTimer = window.setTimeout(() => setStatsSettled(true), 3000);
    let cancelled = false;
    const tick = async () => {
      const snapshot = await session.getStats();
      if (cancelled || !snapshot) return;
      setStats(snapshot);
      // 帧率瞬时为 0 不代表卡住；只有累计解码帧数持续 4 秒不增长才算。
      // 切换显示器会让解码计数器重置，此时按新基线重新计时。
      const now = performance.now();
      const previous = decodedRef.current;
      if (!previous.at || snapshot.decodedFrames !== previous.frames) {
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
      window.clearTimeout(settleTimer);
      window.clearInterval(timer);
    };
  }, [session, connected]);

  // 切换显示器或重新连接后回到 1:1，避免沿用上一路的缩放偏移。
  useEffect(() => {
    pinchRef.current = null;
    touchPointsRef.current.clear();
    touchGestureRef.current = null;
    touchLastPosRef.current = null;
    zoomViewRef.current = { zoom: 1, x: 0, y: 0 };
    setZoomView({ zoom: 1, x: 0, y: 0 });
  }, [displayId, connected, viewOnly]);

  useEffect(() => {
    if (!connected) {
      setFirstFrameTimedOut(false);
      return;
    }
    const deadline = performance.now() + 20000;
    setFirstFrameTimedOut(false);
    const timer = window.setInterval(() => {
      if (decodedRef.current.frames > 0) {
        setFirstFrameTimedOut(false);
        window.clearInterval(timer);
        return;
      }
      if (performance.now() >= deadline) setFirstFrameTimedOut(true);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [connected]);

  useEffect(() => {
    if (!clipboardEvent?.text || handledClipboardRef.current === clipboardEvent) return;
    handledClipboardRef.current = clipboardEvent;
    ++clipboardActionRef.current;
    pasteSyncRef.current = false;
    remoteClipboardRef.current = clipboardEvent.text;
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

  // 本机→远端自动同步：定时读取本机剪贴板，内容变化且不是远端刚同步来的才推送。
  // 浏览器要求用户授权读取剪贴板；被拒绝时自动关闭，避免反复弹窗。
  useEffect(() => {
    if (!connected || viewOnly || !autoClipboard) return;
    let stopped = false;
    let syncing = false;
    const tick = async () => {
      if (stopped || syncing || pasteSyncRef.current || document.visibilityState !== "visible") return;
      const clipboard = navigator.clipboard;
      if (!window.isSecureContext || !clipboard?.readText) return;
      const action = clipboardActionRef.current;
      const active = () => !stopped && action === clipboardActionRef.current &&
        document.visibilityState === "visible";
      syncing = true;
      try {
        const text = await clipboard.readText();
        if (!active() || !text) return;
        if (
          text === remoteClipboardRef.current ||
          text === lastPushedClipboardRef.current
        ) {
          return;
        }
        const sent = await session.sendClipboard(text, { active });
        if (sent && active()) {
          lastPushedClipboardRef.current = text;
          onNotice("已自动同步本机剪贴板到远端");
        }
      } catch {
        if (!active()) return;
        onNotice("自动同步本机剪贴板失败，已关闭该功能");
        setAutoClipboard(false);
        localStorage.setItem(CLIPBOARD_AUTO_KEY, "0");
      } finally {
        syncing = false;
      }
    };
    const timer = window.setInterval(tick, 1500);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [connected, viewOnly, autoClipboard, session, onNotice]);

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

  const closeMenu = () => {
    setMenuOpen(false);
    setPage("main");
  };

  const applyVideoSettings = (next: {
    quality?: number;
    frameRate?: number;
  }) => {
    const q = next.quality ?? quality;
    const f = next.frameRate ?? frameRate;
    setQuality(q);
    setFrameRate(f);
    session.setVideoSettings(q, f, AUTOMATIC_PREFERENCE);
  };

  const toggleMouseMode = () => {
    const next = mouseMode === "relative" ? "absolute" : "relative";
    setMouseMode(next);
    mouseModeRef.current = next;
    localStorage.setItem(MOUSE_MODE_KEY, next);
    if (next === "absolute") {
      if (document.pointerLockElement) document.exitPointerLock();
      return;
    }
    if (window.matchMedia("(pointer: coarse)").matches) {
      onNotice("相对鼠标：在画面上拖动即可移动远端指针");
    } else {
      // 从当前指针位置开始，避免锁定后光标跳到画面中心。
      const current = lastMove.current;
      virtualRef.current = {
        x: current.x >= 0 ? current.x : 0.5,
        y: current.y >= 0 ? current.y : 0.5,
      };
      containerRef.current?.requestPointerLock();
    }
  };

  const toggleVirtualMouse = () => {
    const next = !virtualMouse;
    setVirtualMouse(next);
    if (next) {
      setVmPos({
        x: Math.max(8, viewport.width / 2 - 74),
        y: Math.max(8, viewport.height - 110),
      });
    }
    closeMenu();
  };

  const toggleFollowPointer = () => {
    const next = !followPointer;
    setFollowPointer(next);
    localStorage.setItem(VM_FOLLOW_KEY, next ? "1" : "0");
    // 跟随开关需要虚拟鼠标可见才有意义。
    if (next) setVirtualMouse(true);
  };

  const toggleInvertWheel = () => {
    const next = !invertWheel;
    setInvertWheel(next);
    localStorage.setItem(wheelKey, next ? "1" : "0");
  };

  const toggleViewOnly = () => {
    const next = !viewOnly;
    setViewOnly(next);
    if (next) {
      setKeyboardOpen(false);
      setVirtualMouse(false);
      setFilesOpen(false);
      closeMenu();
      if (document.pointerLockElement) document.exitPointerLock();
      session.releaseKeys();
      onNotice("已进入仅观看模式");
    } else {
      onNotice("已恢复远程控制");
    }
  };

  const qualityLine = shownStats
    ? `${shownStats.width && shownStats.height ? `${shownStats.width}×${shownStats.height} · ` : ""}${Math.round(
        shownStats.fps,
      )} fps · ${(shownStats.receivedBps / 1_000_000).toFixed(2)} Mbps · ${Math.round(shownStats.rttMs)} ms · ${
        shownStats.route === "relay"
          ? `中继${
              shownStats.relayProtocol && shownStats.relayProtocol !== "unknown"
                ? `/${shownStats.relayProtocol.toUpperCase()}`
                : ""
            }`
          : shownStats.route === "direct"
            ? "直连"
            : "路径待确认"
      }`
    : STATE_TEXT[state];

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

  // 跟随指针时把虚拟鼠标按钮条挪到远端指针附近。
  const followVirtualMouse = useCallback(
    (clientX: number, clientY: number) => {
      const width = 148;
      const height = 76;
      setVmPos({
        x: Math.min(
          Math.max(8, clientX + 16),
          Math.max(8, viewport.width - width - 8),
        ),
        y: Math.min(
          Math.max(8, clientY + 16),
          Math.max(8, viewport.height - height - 8),
        ),
      });
    },
    [viewport.width, viewport.height],
  );

  // 相对移动远端指针：虚拟鼠标握把和移动端相对鼠标模式共用。
  const movePointerBy = useCallback(
    (dxPx: number, dyPx: number) => {
      const rect = contentRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const next = virtualRef.current;
      next.x = Math.min(1, Math.max(0, next.x + dxPx / rect.width));
      next.y = Math.min(1, Math.max(0, next.y + dyPx / rect.height));
      const clientX = rect.left + next.x * rect.width;
      const clientY = rect.top + next.y * rect.height;
      moveLocalCursor(clientX, clientY, drawLocalCursor);
      lastMove.current = { x: next.x, y: next.y, at: performance.now() };
      session.sendMouse("move", next.x, next.y);
      if (virtualMouse && followPointer) followVirtualMouse(clientX, clientY);
    },
    [
      contentRect,
      moveLocalCursor,
      drawLocalCursor,
      session,
      virtualMouse,
      followPointer,
      followVirtualMouse,
    ],
  );

  useEffect(() => {
    mouseModeRef.current = mouseMode;
  }, [mouseMode]);

  // 跟踪 Pointer Lock 状态；Esc 由浏览器自动释放。
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onChange = () => {
      const lockedNow = document.pointerLockElement === element;
      setLocked(lockedNow);
      // 桌面端退出指针锁定后回到绝对鼠标，避免状态与行为不一致。
      if (
        !lockedNow &&
        mouseModeRef.current === "relative" &&
        !window.matchMedia("(pointer: coarse)").matches
      ) {
        mouseModeRef.current = "absolute";
        setMouseMode("absolute");
        localStorage.setItem(MOUSE_MODE_KEY, "absolute");
      }
    };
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
        drawLocalCursor,
      );
      if (virtualMouse && followPointer) {
        followVirtualMouse(
          rect.left + next.x * rect.width,
          rect.top + next.y * rect.height,
        );
      }
      const now = performance.now();
      if (now - lastMove.current.at < 16) return;
      lastMove.current = { x: next.x, y: next.y, at: now };
      session.sendMouse("move", next.x, next.y);
    };
    document.addEventListener("mousemove", onMove);
    return () => document.removeEventListener("mousemove", onMove);
  }, [
    locked,
    connected,
    contentRect,
    moveLocalCursor,
    drawLocalCursor,
    session,
    virtualMouse,
    followPointer,
    followVirtualMouse,
  ]);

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
    if (inputMode) return;
    if (event.pointerType === "touch") return;
    if (!connected || viewOnly) return;
    // 锁定后由 document 的 mousemove 处理相对移动，这里不再重复发送。
    if (locked) return;
    if (mouseMode === "relative") {
      if (event.movementX || event.movementY) {
        movePointerBy(event.movementX, event.movementY);
        return;
      }
    }
    const inside = isInsideContent(event.clientX, event.clientY);
    setInsideVideo((previous) => (previous === inside ? previous : inside));
    // 指针由客户端本地绘制，不等远端视频帧，避免鼠标发飘和切换显示器后消失。
    moveLocalCursor(event.clientX, event.clientY, inside && drawLocalCursor);
    if (!inside) return;
    const now = performance.now();
    if (now - lastMove.current.at < 16) return;
    const point = normalize(event.clientX, event.clientY);
    virtualRef.current = point;
    lastMove.current = { x: point.x, y: point.y, at: now };
    session.sendMouse("move", point.x, point.y);
    if (virtualMouse && followPointer) {
      followVirtualMouse(event.clientX, event.clientY);
    }
  };

  // 与上游一致，触摸走原生 touch 事件：iOS Safari 下 pointer 事件在多指
  // 手势里会丢 up/cancel，导致双指轻点无法判定。
  const beginPinch = (touches: ArrayLike<{ clientX: number; clientY: number }>) => {
    const first = touches[0];
    const second = touches[1];
    pinchRef.current = {
      distance: Math.max(
        1,
        Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
      ),
      midpoint: {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
      },
      zoom: zoomViewRef.current.zoom,
      pan: { x: zoomViewRef.current.x, y: zoomViewRef.current.y },
      active: false,
    };
  };

  const onTouchStart = (event: TouchEvent) => {
    if (inputMode) return;
    // 关键：阻止 Safari 的原生页面手势，否则双指轻点会被 touchcancel 吞掉。
    event.preventDefault();
    let gesture = touchGestureRef.current;
    if (!gesture) {
      gesture = {
        startedAt: performance.now(),
        moved: false,
        cancelled: viewOnly || !connected,
        maxFingers: event.touches.length,
      };
      touchGestureRef.current = gesture;
      const first = event.touches[0];
      touchLastPosRef.current = { x: first.clientX, y: first.clientY };
      if (connected && !viewOnly) {
        if (mouseMode === "relative") {
          movePointerBy(0, 0);
        } else {
          const point = normalize(first.clientX, first.clientY);
          virtualRef.current = point;
          moveLocalCursor(first.clientX, first.clientY, drawLocalCursor);
          session.sendMouse("move", point.x, point.y);
        }
      }
    }
    const current = gesture;
    current.maxFingers = Math.max(current.maxFingers, event.touches.length);
    for (const touch of Array.from(event.changedTouches)) {
      if (!touchPointsRef.current.has(touch.identifier)) {
        touchPointsRef.current.set(touch.identifier, {
          x: touch.clientX,
          y: touch.clientY,
        });
      }
    }
    if (event.touches.length > 2) current.cancelled = true;
    if (event.touches.length === 2 && !pinchRef.current) {
      // 双指落下进入缩放；双指轻点时不会先发左键。
      lastTapRef.current = null;
      touchLastPosRef.current = null;
      current.moved = true;
      // 以第二根手指落下作为轻点计时起点，避免两指先后落下时超时。
      current.startedAt = performance.now();
      beginPinch(event.touches);
    }
    imeRef.current?.blur();
  };

  const onTouchMove = (event: TouchEvent) => {
    if (inputMode) return;
    const gesture = touchGestureRef.current;
    if (!gesture) return;
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      const start = touchPointsRef.current.get(touch.identifier);
      if (!start) continue;
      if (
        Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10
      ) {
        gesture.moved = true;
        gesture.cancelled = true;
      }
    }
    const pinch = pinchRef.current;
    if (pinch && event.touches.length >= 2) {
      const first = event.touches[0];
      const second = event.touches[1];
      const distance = Math.max(
        1,
        Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY),
      );
      const midpoint = {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
      };
      if (!pinch.active) {
        // 6px 距离 / 8px 中点以内的抖动视为双指轻点，不触发缩放。
        const distanceDelta = Math.abs(distance - pinch.distance);
        const midpointDelta = Math.hypot(
          midpoint.x - pinch.midpoint.x,
          midpoint.y - pinch.midpoint.y,
        );
        if (distanceDelta < 6 && midpointDelta < 8) return;
        pinch.active = true;
      }
      const zoom = Math.min(
        3,
        Math.max(1, pinch.zoom * (distance / Math.max(1, pinch.distance))),
      );
      const pan = clampZoomPan(
        pinch.pan.x + midpoint.x - pinch.midpoint.x,
        pinch.pan.y + midpoint.y - pinch.midpoint.y,
        zoom,
      );
      applyZoomView({ zoom, x: pan.x, y: pan.y });
      return;
    }
    if (!connected || viewOnly || !gesture.moved) return;
    const touch = event.touches[0];
    if (!touch) return;
    if (mouseMode === "relative") {
      const last = touchLastPosRef.current;
      if (last) {
        const dx = touch.clientX - last.x;
        const dy = touch.clientY - last.y;
        if (dx || dy) movePointerBy(dx, dy);
      }
      touchLastPosRef.current = { x: touch.clientX, y: touch.clientY };
      const zoom = zoomViewRef.current.zoom;
      const rect = videoRef.current?.getBoundingClientRect();
      const view = containerRef.current?.getBoundingClientRect();
      if (zoom > 1 && rect && view && rect.width > 0 && rect.height > 0) {
        const inset = 18;
        const cursorX = rect.left + virtualRef.current.x * rect.width;
        const cursorY = rect.top + virtualRef.current.y * rect.height;
        const panX =
          Math.min(Math.max(cursorX, view.left + inset), view.right - inset) -
          cursorX;
        const panY =
          Math.min(Math.max(cursorY, view.top + inset), view.bottom - inset) -
          cursorY;
        if (panX || panY) {
          const pan = clampZoomPan(
            zoomViewRef.current.x + panX,
            zoomViewRef.current.y + panY,
            zoom,
          );
          applyZoomView({ zoom, x: pan.x, y: pan.y });
        }
      }
      session.sendMouse(
        "move",
        virtualRef.current.x,
        virtualRef.current.y,
      );
      return;
    }
    const point = normalize(touch.clientX, touch.clientY);
    virtualRef.current = point;
    moveLocalCursor(touch.clientX, touch.clientY, drawLocalCursor);
    session.sendMouse("move", point.x, point.y);
  };

  const onTouchEnd = (event: TouchEvent) => {
    const gesture = touchGestureRef.current;
    if (!gesture) return;
    event.preventDefault();
    for (const touch of Array.from(event.changedTouches)) {
      touchPointsRef.current.delete(touch.identifier);
    }
    if (event.touches.length > 0) {
      if (event.touches.length < 2) pinchRef.current = null;
      return;
    }
    pinchRef.current = null;
    touchGestureRef.current = null;
    touchLastPosRef.current = null;
    const now = performance.now();
    if (gesture.cancelled || now - gesture.startedAt > 300) {
      lastTapRef.current = null;
      return;
    }
    if (!connected || viewOnly) return;
    const point = virtualRef.current;
    if (gesture.maxFingers === 2) {
      // 双指轻点 = 右键。
      session.sendMouse("right_down", point.x, point.y);
      session.sendMouse("right_up", point.x, point.y);
      return;
    }
    session.sendMouse("left_down", point.x, point.y);
    session.sendMouse("left_up", point.x, point.y);
    const tap = event.changedTouches[0];
    if (!tap) return;
    const last = lastTapRef.current;
    if (
      last &&
      now - last.at <= 300 &&
      Math.hypot(tap.clientX - last.x, tap.clientY - last.y) <= 12
    ) {
      lastTapRef.current = null;
      zoomViewRef.current = { zoom: 1, x: 0, y: 0 };
      setZoomView({ zoom: 1, x: 0, y: 0 });
    } else {
      lastTapRef.current = { x: tap.clientX, y: tap.clientY, at: now };
    }
  };

  const onTouchCancel = () => {
    touchPointsRef.current.clear();
    touchGestureRef.current = null;
    touchLastPosRef.current = null;
    pinchRef.current = null;
    lastTapRef.current = null;
  };

  // 原生监听只绑一次，通过 ref 调用最新回调；passive:false 才能真正阻止
  // iOS 的原生缩放/滚动，双指轻点才会收到完整的 touchend。
  const touchHandlersRef = useRef({
    start: onTouchStart,
    move: onTouchMove,
    end: onTouchEnd,
    cancel: onTouchCancel,
  });
  touchHandlersRef.current = {
    start: onTouchStart,
    move: onTouchMove,
    end: onTouchEnd,
    cancel: onTouchCancel,
  };
  useEffect(() => {
    const element = surfaceRef.current;
    if (!element) return;
    const start = (event: TouchEvent) => touchHandlersRef.current.start(event);
    const move = (event: TouchEvent) => touchHandlersRef.current.move(event);
    const end = (event: TouchEvent) => touchHandlersRef.current.end(event);
    const cancel = () => touchHandlersRef.current.cancel();
    const options = { passive: false } as const;
    element.addEventListener("touchstart", start, options);
    element.addEventListener("touchmove", move, options);
    element.addEventListener("touchend", end, options);
    element.addEventListener("touchcancel", cancel);
    return () => {
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", cancel);
    };
  }, []);

  const onPointerDown = (event: React.PointerEvent) => {
    if (inputMode) return;
    if (event.pointerType === "touch") return;
    if (!connected || viewOnly) return;
    setEngaged(true);
    setInsideVideo(true);
    // 鼠标点击画面后把焦点交回隐藏输入框，输入法组合才会生效。
    imeRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const relative = locked || mouseMode === "relative";
    if (relative) {
      // 相对模式：先让本地光标与远端指针同步，点击位置以远端指针为准。
      movePointerBy(0, 0);
    } else {
      moveLocalCursor(event.clientX, event.clientY, drawLocalCursor);
    }
    const point = relative
      ? virtualRef.current
      : normalize(event.clientX, event.clientY);
    if (!relative) virtualRef.current = point;
    const action =
      event.button === 2
        ? "right_down"
        : event.button === 1
          ? "middle_down"
          : "left_down";
    session.sendMouse(action, point.x, point.y);
  };

  const onPointerUp = (event: React.PointerEvent) => {
    if (inputMode) return;
    if (event.pointerType === "touch") return;
    if (!connected || viewOnly) return;
    const relative = locked || mouseMode === "relative";
    const point = relative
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
      if (inputMode) return;
      // Ctrl+滚轮（含触控板捏合）只调整本地显示大小，不发送给被控端。
      if (event.ctrlKey) {
        const nextZoom = Math.min(
          3,
          Math.max(
            1,
            zoomViewRef.current.zoom * Math.exp(-event.deltaY * 0.005),
          ),
        );
        const pan = clampZoomPan(
          zoomViewRef.current.x,
          zoomViewRef.current.y,
          nextZoom,
        );
        applyZoomView({ zoom: nextZoom, x: pan.x, y: pan.y });
        return;
      }
      if (!connected || viewOnly) return;
      const relative = locked || mouseMode === "relative";
      const point = relative
        ? virtualRef.current
        : normalize(event.clientX, event.clientY);
      // 与上游一致：每个事件发送一格；垂直正值向上。
      const horizontal = event.deltaY === 0 && event.deltaX !== 0;
      let step = Math.sign(horizontal ? event.deltaX : -event.deltaY);
      // 翻转只作用于垂直滚轮，与上游 681bf82 一致。
      if (invertWheel && !horizontal) step = -step;
      if (!step) return;
      const now = performance.now();
      if (now - lastWheelAtRef.current < 50) return;
      lastWheelAtRef.current = now;
      session.sendMouse(
        horizontal ? "wheel_horizontal" : "wheel",
        point.x,
        point.y,
        { notches: step },
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [connected, normalize, session, locked, viewOnly, mouseMode, inputMode, invertWheel]);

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
    <div ref={containerRef} className="fixed inset-0 overflow-hidden bg-[#06100c]">
      <div
        ref={surfaceRef}
        className={`absolute inset-0 touch-none select-none ${
          connected && insideVideo && !viewOnly ? "cursor-none" : ""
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
          style={{
            transform: `translate(${zoomView.x}px, ${zoomView.y}px) scale(${zoomView.zoom})`,
          }}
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
          className={
            inputMode
              ? "absolute inset-0 z-[9] h-full w-full resize-none overflow-hidden border-0 bg-transparent p-3 text-transparent caret-transparent outline-none"
              : "pointer-events-none absolute z-[7] h-4 w-4 resize-none overflow-hidden border-0 bg-transparent p-0 text-transparent opacity-0 outline-none"
          }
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
            sendText(value);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={(event) => {
            composingRef.current = false;
            const text = event.data;
            lastCommittedRef.current = text;
            event.currentTarget.value = "";
            if (text) sendText(text);
          }}
          onPaste={(event) => event.preventDefault()}
        />
        <div
          ref={cursorRef}
          data-cursor-shape={cursor.shape}
          className={`pointer-events-none absolute left-0 top-0 z-[6] opacity-0 ${
            drawLocalCursor ? "" : "hidden"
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

      {firstFrameTimedOut && (
        <div className="absolute inset-0 z-[20] flex items-center justify-center bg-black/45">
          <div className="flex w-[300px] flex-col items-center gap-3 rounded-2xl border border-slate-700/70 bg-slate-950/95 p-5 text-center shadow-2xl backdrop-blur">
            <p className="type-body-strong text-slate-100">仍未收到远端画面</p>
            <p className="type-caption text-slate-400">
              网络可能刚恢复，重新连接通常能重新取到首帧。
            </p>
            <button
              type="button"
              onClick={() => {
                setFirstFrameTimedOut(false);
                // 与上游一致：断开整条连接后重连，再重新加入同一目标。
                void session.reconnect().catch(() => {
                  onNotice("重连失败，请返回重新连接");
                });
              }}
              className="w-full rounded-xl bg-brand-500 px-3 py-2 type-body-strong text-white transition hover:bg-brand-400"
            >
              重新连接
            </button>
          </div>
        </div>
      )}

      {menuOpen && (
        <>
          <button
            type="button"
            className="absolute inset-0 z-[29] cursor-default bg-transparent"
            aria-label="关闭控制菜单"
            onClick={closeMenu}
          />
          <div
            className="absolute z-[31] flex flex-col gap-2.5 overflow-y-auto rounded-[18px] border border-slate-700/70 bg-slate-950/95 p-3 shadow-2xl backdrop-blur"
            style={panelStyle}
            role="dialog"
            aria-label="远程控制菜单"
          >
            <div className="flex items-center gap-2">
              {page !== "main" && (
                <button
                  type="button"
                  onClick={() => setPage("main")}
                  className="btn-icon h-[30px] w-[30px] text-2xl leading-none"
                  aria-label="返回主菜单"
                >
                  ‹
                </button>
              )}
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  connected
                    ? "bg-emerald-400"
                    : state === "closed"
                      ? "bg-slate-500"
                      : "animate-pulse bg-amber-400"
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate type-body-strong text-slate-100">
                  {page === "main" ? target : PAGE_TITLE[page]}
                </div>
                <div className="truncate type-caption text-slate-400">
                  {page === "main"
                    ? stats
                      ? qualityLine
                      : STATE_TEXT[state]
                    : qualityLine}
                </div>
              </div>
              <button
                type="button"
                onClick={closeMenu}
                className="btn-icon h-[30px] w-[30px] text-2xl leading-none"
                aria-label="关闭菜单"
              >
                ×
              </button>
            </div>

            {page === "main" && (
              <div className="grid grid-cols-3 gap-2 type-caption landscape:grid-cols-4">
              <MenuTile
                label="仅观看"
                active={viewOnly}
                tone={viewOnly ? "warn" : undefined}
                onClick={toggleViewOnly}
              >
                <EyeIcon className="h-[22px] w-[22px]" />
              </MenuTile>
              {!viewOnly && (
                <>
                  <MenuTile
                    label="键盘"
                    active={keyboardOpen}
                    onClick={() => {
                      setKeyboardOpen((open) => !open);
                      closeMenu();
                    }}
                  >
                    <KeyboardIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label="系统键盘"
                    active={inputMode}
                    onClick={() => {
                      closeMenu();
                      // 切换输入模式：覆盖层是真实可点击的输入框，
                      // 手机浏览器才会在同一次点击里弹出软键盘。
                      if (inputMode) {
                        setInputMode(false);
                        return;
                      }
                      // iOS Safari 只在同一次用户手势内响应 focus()；React 18 的
                      // 状态更新会推迟到微任务，必须先同步提交再加尺寸已生效的
                      // 覆盖层聚焦，否则点击“系统键盘”不会弹出键盘。
                      flushSync(() => setInputMode(true));
                      imeRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    <KeyboardIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label={mouseMode === "relative" ? "相对鼠标" : "绝对鼠标"}
                    active={mouseMode === "relative"}
                    onClick={() => {
                      toggleMouseMode();
                      closeMenu();
                    }}
                  >
                    <RelativeMouseIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label="翻转滚轮方向"
                    active={invertWheel}
                    onClick={toggleInvertWheel}
                  >
                    <InvertWheelIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label="虚拟鼠标"
                    active={virtualMouse}
                    onClick={toggleVirtualMouse}
                  >
                    <TouchMouseIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label="按键跟随指针"
                    active={followPointer}
                    onClick={toggleFollowPointer}
                  >
                    <FollowPointerIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                </>
              )}
              <MenuTile label="显示器" onClick={() => setPage("display")}>
                <MonitorIcon className="h-[22px] w-[22px]" />
              </MenuTile>
              <MenuTile label="画面设置" onClick={() => setPage("video")}>
                <SlidersIcon className="h-[22px] w-[22px]" />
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
                  <SpeakerMutedIcon className="h-[22px] w-[22px]" />
                ) : (
                  <SpeakerIcon className="h-[22px] w-[22px]" />
                )}
              </MenuTile>
              <MenuTile
                label="网络状态"
                tone={
                  health.level === "error"
                    ? "danger"
                    : health.level === "warn"
                      ? "warn"
                      : undefined
                }
                onClick={() => setPage("network")}
              >
                <SignalIcon className="h-[22px] w-[22px]" />
              </MenuTile>
              {!viewOnly && (
                <>
                  <MenuTile
                    label="文件传输"
                    onClick={() => setPage("files")}
                  >
                    <FolderIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile
                    label="剪贴板"
                    onClick={() => setPage("clipboard")}
                  >
                    <ClipboardIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                  <MenuTile label="组合键" onClick={() => setPage("keys")}>
                    <BoltIcon className="h-[22px] w-[22px]" />
                  </MenuTile>
                </>
              )}
              <MenuTile
                label="隐私屏"
                active={privacyEnabled}
                disabled={!connected}
                onClick={() =>
                  onNotice("Web 端暂不支持隐私屏，请在桌面客户端中使用")
                }
              >
                <ShieldIcon className="h-[22px] w-[22px]" />
              </MenuTile>
              <MenuTile
                label={fullscreen ? "退出全屏" : "全屏"}
                active={fullscreen}
                onClick={toggleFullscreen}
              >
                {fullscreen ? (
                  <MinimizeIcon className="h-[22px] w-[22px]" />
                ) : (
                  <MaximizeIcon className="h-[22px] w-[22px]" />
                )}
              </MenuTile>
              {connected && !privacySupported && (
                <p className="col-span-3 type-caption text-amber-300/80 landscape:col-span-4">
                  隐私屏暂不支持 Web 端，请在桌面客户端中使用
                </p>
              )}
              </div>
            )}

            {page === "keys" && (
              <div className="grid grid-cols-2 gap-2">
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
                <p className="col-span-2 type-caption text-amber-300/80">
                  Ctrl+Alt+Del 需被控端以系统服务运行；普通权限下会被系统拒绝且无响应。
                </p>
              </div>
            )}

            {page === "video" && (
              <div className="grid gap-3">
                <div className="grid gap-1">
                  <span className="type-caption text-slate-400">画面质量</span>
                  <div className="flex gap-1">
                    {QUALITY_OPTIONS.map((option) => (
                      <Segment
                        key={option.value}
                        active={quality === option.value}
                        disabled={!connected}
                        onClick={() =>
                          applyVideoSettings({ quality: option.value })
                        }
                      >
                        {option.label}
                      </Segment>
                    ))}
                  </div>
                </div>
                <div className="grid gap-1">
                  <span className="type-caption text-slate-400">帧率上限</span>
                  <div className="flex gap-1">
                    {FRAME_RATE_OPTIONS.map((option) => (
                      <Segment
                        key={option}
                        active={frameRate === option}
                        disabled={!connected}
                        onClick={() => applyVideoSettings({ frameRate: option })}
                      >
                        {option} fps
                      </Segment>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {page === "display" && (
              <div className="grid gap-2">
                <label className="grid gap-1 type-caption text-slate-400">
                  当前显示器
                  <select
                    value={displayId ?? displays[0]?.id ?? ""}
                    disabled={!connected || viewOnly || displays.length === 0}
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
                {activeDisplay && (
                  <label className="grid gap-1 type-caption text-slate-400">
                    分辨率
                    <select
                      value={knownResolution ? currentResolution : "current"}
                      disabled={!connected || viewOnly}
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
                {displays.length <= 1 && (
                  <p className="type-caption text-slate-500">
                    被控端只汇报了一个显示器。
                  </p>
                )}
              </div>
            )}

            {page === "network" && (
              <div className="grid gap-2">
                {health.level !== "ok" && (
                  <div
                    className={`rounded-lg border px-2.5 py-1.5 type-caption ${health.box}`}
                  >
                    <span className="font-medium">{health.label}</span>
                    <span className="ml-1 opacity-75">{health.detail}</span>
                  </div>
                )}
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-2.5 py-1">
                  <NetworkRow
                    label="分辨率"
                    value={
                      stats && stats.width
                        ? `${stats.width} × ${stats.height}`
                        : "—"
                    }
                  />
                  <NetworkRow
                    label="帧率"
                    value={shownStats ? `${Math.round(shownStats.fps)} fps` : "—"}
                  />
                  <NetworkRow
                    label="视频接收速率"
                    value={
                      stats
                        ? `${(stats.receivedBps / 1_000_000).toFixed(2)} Mbps`
                        : "—"
                    }
                  />
                  {stats?.hostBudget && (
                    <>
                      <NetworkRow
                        label="宿主视频预算"
                        value={`${(stats.hostBudget.videoBps / 1_000_000).toFixed(2)} Mbps`}
                      />
                      <NetworkRow
                        label="宿主网络预算"
                        value={`${(stats.hostBudget.networkBps / 1_000_000).toFixed(2)} Mbps`}
                      />
                      <NetworkRow label="宿主发送排队" value={`${stats.hostBudget.queueMs} ms`} />
                    </>
                  )}
                  <NetworkRow
                    label="视频丢包率"
                    value={
                      stats && stats.packets > 0
                        ? `${stats.lossPercent.toFixed(1)}%`
                        : "—"
                    }
                  />
                  <NetworkRow
                    label="往返延迟"
                    value={stats ? `${Math.round(stats.rttMs)} ms` : "—"}
                  />
                  <NetworkRow
                    label="画面缓冲"
                    value={shownStats ? `${Math.round(shownStats.jitterMs)} ms` : "—"}
                  />
                  <NetworkRow
                    label="解码耗时"
                    value={shownStats ? `${Math.round(shownStats.decodeMs)} ms` : "—"}
                  />
                  <NetworkRow
                    label="连接方式"
                    value={
                      stats?.route === "relay"
                        ? `中继${
                            stats.relayProtocol &&
                            stats.relayProtocol !== "unknown"
                              ? ` / ${stats.relayProtocol.toUpperCase()}`
                              : ""
                          }`
                        : stats?.route === "direct"
                          ? "直连"
                          : "—"
                    }
                  />
                </div>
                <div className="text-center text-[10px] leading-[15px] text-slate-600">
                  version {pkg.version}
                </div>
              </div>
            )}

            {page === "files" && (
              <div className="grid gap-2">
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                  {fileTransfers.length === 0 ? (
                    <p className="type-caption text-slate-500">
                      暂无文件传输记录
                    </p>
                  ) : (
                    <div className="grid gap-1.5">
                      {fileTransfers.slice(-6).map((transfer) => (
                        <div
                          key={transfer.id}
                          className="flex items-center justify-between gap-2 type-caption"
                        >
                          <span className="min-w-0 truncate text-slate-200">
                            {transfer.name}
                          </span>
                          <span className="shrink-0 text-slate-500">
                            {transfer.direction === "upload" ? "上传" : "下载"} ·{" "}
                            {FILE_STATUS_TEXT[transfer.status]}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closeMenu();
                    setFilesOpen(true);
                  }}
                  className="rounded-lg bg-brand-500 px-2 py-1.5 type-caption font-medium text-white transition hover:bg-brand-600"
                >
                  打开文件浏览器
                </button>
              </div>
            )}

            {page === "clipboard" && (
              <div className="space-y-2">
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
                    disabled={!connected || viewOnly}
                    onClick={async () => {
                      if (!clipboardText) {
                        onNotice("先输入或读取文本");
                        return;
                      }
                      const action = ++clipboardActionRef.current;
                      const active = () => action === clipboardActionRef.current;
                      pasteSyncRef.current = true;
                      try {
                        const sent = await session.sendClipboard(clipboardText, { active });
                        if (sent && active()) onNotice("远端已写入剪贴板");
                      } finally {
                        if (active()) pasteSyncRef.current = false;
                      }
                    }}
                    className="flex-1 rounded-lg bg-brand-500 px-2 py-1.5 type-caption font-medium text-white hover:bg-brand-600"
                  >
                    发送到远端
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!connected || viewOnly}
                  onClick={() => {
                    if (pasteSyncRef.current) {
                      onNotice("正在同步剪贴板，请稍后重试");
                      return;
                    }
                    ++clipboardActionRef.current;
                    session.pasteRemoteClipboard();
                  }}
                  className="w-full rounded-lg border border-slate-700 px-2 py-1.5 type-caption hover:bg-slate-800 disabled:opacity-50"
                >
                  粘贴远端已有内容
                </button>
                <label className="flex cursor-pointer items-center gap-2 type-caption text-slate-400">
                  <input
                    type="checkbox"
                    checked={autoClipboard}
                    onChange={toggleAutoClipboard}
                    className="h-3.5 w-3.5 rounded border-slate-600 text-brand-500"
                  />
                  自动同步剪贴板（双向）
                </label>
                <div className="rounded-lg bg-slate-800/60 p-2 type-caption text-slate-400">
                  <span className="text-slate-500">远端剪贴板：</span>
                  {remoteClipboard ? remoteClipboard.slice(0, 120) : "（暂无）"}
                </div>
              </div>
            )}

            {page !== "clipboard" && page !== "files" && (
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  setConfirmExit(true);
                }}
                className="flex items-center justify-center gap-2 rounded-xl bg-rose-600/90 px-3 py-2 type-body-strong text-white transition hover:bg-rose-600"
              >
                <PowerIcon className="h-4 w-4" />
                断开连接
              </button>
            )}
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

      {zoomView.zoom > 1.01 && (
        <button
          type="button"
          onClick={() => {
            zoomViewRef.current = { zoom: 1, x: 0, y: 0 };
            setZoomView({ zoom: 1, x: 0, y: 0 });
          }}
          className="absolute left-1/2 top-3 z-[31] -translate-x-1/2 touch-none rounded-full border border-white/20 bg-slate-950/80 px-3 py-1.5 type-caption text-slate-100 backdrop-blur"
          title="还原画面大小；两指拖动可平移缩放后的画面"
        >
          {zoomView.zoom.toFixed(1)}× · 还原
        </button>
      )}

      {inputMode && (
        <button
          type="button"
          onClick={() => setInputMode(false)}
          className="absolute left-1/2 top-16 z-[31] -translate-x-1/2 touch-none rounded-full border border-white/20 bg-slate-950/80 px-3 py-1.5 type-caption text-slate-100 backdrop-blur"
        >
          完成输入
        </button>
      )}

      {filesOpen && (
        <FilePanel
          session={session}
          connected={connected}
          transfers={fileTransfers}
          peer={target}
          onNotice={onNotice}
          onClose={() => setFilesOpen(false)}
        />
      )}

      {keyboardOpen && connected && !viewOnly && (
        <VirtualKeyboard
          disabled={!connected}
          onKey={(vk, down) => session.sendKey(`vk${vk}`, down, vk)}
          onClose={() => setKeyboardOpen(false)}
        />
      )}

      {virtualMouse && connected && !viewOnly && (
        <VirtualMouse
          position={vmPos}
          follow={followPointer}
          disabled={!connected}
          onPosition={setVmPos}
          onMove={movePointerBy}
          onButton={(button, down) =>
            session.sendMouse(
              button === "left"
                ? down
                  ? "left_down"
                  : "left_up"
                : button === "middle"
                  ? down
                    ? "middle_down"
                    : "middle_up"
                  : down
                    ? "right_down"
                    : "right_up",
              virtualRef.current.x,
              virtualRef.current.y,
            )
          }
          onWheel={(delta) =>
            session.sendMouse(
              "wheel",
              virtualRef.current.x,
              virtualRef.current.y,
              { notches: -Math.sign(delta) },
            )
          }
          onClose={() => setVirtualMouse(false)}
        />
      )}

      {viewOnly && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-full bg-slate-900/80 px-4 py-1.5 type-caption text-amber-300 backdrop-blur">
          仅观看模式 · 键盘和鼠标输入已禁用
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

      {connected && !engaged && !viewOnly && (
        <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center">
          <span className="rounded-full bg-slate-900/70 px-4 py-1.5 type-caption text-slate-300 backdrop-blur">
            点击画面后可直接操作远端键鼠
          </span>
        </div>
      )}
    </div>
  );
}

function NetworkRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 px-1.5 py-[7px] text-[12px] leading-[18px] last:border-0">
      <span className="text-slate-400">{label}</span>
      <span className="text-slate-100">{value}</span>
    </div>
  );
}

function Segment({
  active,
  disabled,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
      className={`flex-1 rounded-lg border px-2 py-1.5 type-caption transition disabled:opacity-40 ${
        active
          ? "border-brand-500/60 bg-brand-500/15 text-brand-200"
          : "border-slate-700 text-slate-300 hover:bg-slate-800/70"
      }`}
    >
      {children}
    </button>
  );
}
