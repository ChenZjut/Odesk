import {
  OdeskSignaling,
  parseIceConfiguration,
  type SignalingLogin,
} from "./odeskSignaling";
import { FileDownloadWriter } from "./fileDownloadWriter";

// Vite 开发态诊断开关；不引入 vite/client 类型，避免影响生产类型检查。
const DEV_DIAGNOSTICS = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV,
);

// Odesk 控制协议，与 desktop/libs/wire/include/remote_action.h 保持一致。
const ControlType = {
  mouse: 0,
  keyboard: 1,
  audioCapture: 2,
  hostInformation: 3,
  displayId: 4,
  serviceCommand: 6,
  cursorState: 8,
  privacyCommand: 9,
  privacyStatus: 10,
  videoSettings: 11,
  videoSettingsStatus: 12,
  textInput: 13,
  displayResolution: 15,
} as const;

const MouseFlag = {
  move: 0,
  leftDown: 1,
  leftUp: 2,
  rightDown: 3,
  rightUp: 4,
  middleDown: 5,
  middleUp: 6,
  wheelVertical: 7,
  wheelHorizontal: 8,
} as const;

const MOUSE_FLAG_BY_NAME: Record<string, number> = {
  move: MouseFlag.move,
  left_down: MouseFlag.leftDown,
  left_up: MouseFlag.leftUp,
  right_down: MouseFlag.rightDown,
  right_up: MouseFlag.rightUp,
  middle_down: MouseFlag.middleDown,
  middle_up: MouseFlag.middleUp,
  wheel: MouseFlag.wheelVertical,
  wheel_horizontal: MouseFlag.wheelHorizontal,
};

// 隐私状态：unsupported/off/starting/on/stopping/failed。
const PRIVACY_STATE_ON = 3;

export type SessionState =
  | "signaling"
  | "waiting"
  | "negotiating"
  | "connected"
  | "closed";

export interface RemoteDisplay {
  id: number;
  name: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface SessionStats {
  fps: number;
  receivedBps: number;
  hostBudget?: { networkBps: number; videoBps: number; queueMs: number };
  packets: number;
  lost: number;
  lossPercent: number;
  rttMs: number;
  jitterMs: number;
  decodeMs: number;
  width: number;
  height: number;
  route: "direct" | "relay" | "-";
  relayProtocol?: "udp" | "tcp" | "tls" | "unknown";
  frozen: boolean;
  // 累计解码帧数：用于判断画面是否真的停止更新（帧率瞬时为 0 不算卡住）。
  decodedFrames: number;
}

export interface RemoteFileEntry {
  name: string;
  directory: boolean;
  link: boolean;
  size: number;
  mtimeMs: number;
}

export interface RemoteListing {
  path: string;
  parent: string;
  entries: RemoteFileEntry[];
}

export type FileTransferStatus =
  | "connecting"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface FileTransferView {
  id: number;
  direction: "upload" | "download";
  name: string;
  size: number;
  bytes: number;
  startedAtMs?: number;
  status: FileTransferStatus;
  detail?: string;
  remotePath?: string;
}

// 上传项：directory 为相对目标目录的子目录，用 / 分隔，空串表示目标目录本身。
export interface UploadEntry {
  file: File;
  directory: string;
}

export type CursorRenderMode =
  | "legacy"
  | "separate"
  | "embedded"
  | "hidden"
  | "unknown";

// 光标呈现方式决定浏览器是否还要自己画一个光标：
// - embedded：光标已烧进视频帧，网页不能再画，否则会出现两个光标；
// - separate：视频里没有光标，由网页按本地指针位置绘制，零延迟；
// - hidden/unknown：不显示。
export interface RemoteCursorState {
  visible: boolean;
  shape: string;
  renderMode: CursorRenderMode;
}

export interface SessionHandlers {
  onState(state: SessionState): void;
  // code 用于区分 PASSWORD_REQUIRED / PASSWORD_WRONG 等交互分支。
  onError(message: string, code?: string): void;
  onStream(stream: MediaStream): void;
  // 远端音频轨单独回调，避免音频流覆盖视频流。
  onAudioStream?(stream: MediaStream): void;
  onEnded(message: string): void;
  onDisplays(displays: RemoteDisplay[]): void;
  onNotice?(message: string): void;
  onPrivacy?(enabled: boolean): void;
  // 被控端是否启用隐私屏能力（取决于是否以系统服务运行），用于禁用入口并提示。
  onPrivacySupport?(supported: boolean): void;
  onClipboard?(text: string): void;
  onCursor?(cursor: RemoteCursorState): void;
  onFileTransfers?(transfers: FileTransferView[]): void;
  // 收到会话恢复票据（session_ticket）时回调，用于写入 sessionStorage。
  onResume?(transmissionId: string, token: string): void;
}

// Odesk 文件协议：小端 FileChunkHeader / FileTransferAck，
// 与 desktop/libs/wire/include/file_transfer_format.h 保持一致。
const FILE_CHUNK_MAGIC = 0x4a4e544d; // 'JNTM'
const FILE_ACK_MAGIC = 0x4a4e5443; // 'JNTC'
const FILE_HEADER_SIZE = 31;
const FILE_ACK_SIZE = 28;
const FILE_CHUNK_SIZE = 16 * 1024;
const FILE_WINDOW = 1024 * 1024;
const FILE_BUFFER_LIMIT = 256 * 1024;
const FILE_BROWSER_TIMEOUT = 12000;

// Odesk 剪贴板协议：16 字节小端头，与 web_clipboard_protocol.h 保持一致。
const CLIPBOARD_HEADER = 16;
const CLIPBOARD_CHUNK = 16 * 1024;
const CLIPBOARD_LIMIT = 128 * 1024;
const CLIPBOARD_VERSION = 1;
const ClipboardKind = {
  text: 1,
  applied: 2,
  rejected: 3,
  hello: 4,
  ready: 5,
} as const;

// RemoteCursorShape（desktop/libs/wire/include/remote_cursor_shape.h）→ 本地图形。
const CURSOR_SHAPE_NAMES: Record<number, string> = {
  0: "arrow",
  1: "none",
  2: "help",
  3: "hand",
  4: "wait",
  5: "wait",
  6: "cross",
  7: "ibeam",
  8: "hand",
  9: "hand",
  10: "move",
  11: "no",
  12: "no",
  13: "hand",
  14: "hand",
  15: "size_we",
  16: "size_ns",
  17: "size_ns",
  18: "size_we",
  19: "size_ns",
  20: "size_we",
  21: "size_nesw",
  22: "size_nwse",
  23: "size_nwse",
  24: "size_nesw",
  25: "size_we",
  26: "size_ns",
  27: "size_nesw",
  28: "size_nwse",
};

const CURSOR_RENDER_MODES: CursorRenderMode[] = [
  "legacy",
  "separate",
  "embedded",
  "hidden",
  "unknown",
];

const cursorShapeName = (value: number) => CURSOR_SHAPE_NAMES[value] ?? "arrow";

const cursorRenderMode = (value: number): CursorRenderMode =>
  CURSOR_RENDER_MODES[value] ?? "legacy";

interface UploadState {
  id: number;
  file: File;
  sent: number;
  acked: number;
  last: boolean;
  pumping: boolean;
  cancelled: boolean;
}

interface IncomingDownload {
  wireId: number;
  transferId: number;
  name: string;
  total: number;
  received: number;
  chunks: Uint8Array[];
}

interface BrowserPending {
  resolve(value: Record<string, any>): void;
  reject(error: Error): void;
  timer: number;
}

export class RemoteSession {
  private signaling?: OdeskSignaling;
  private pc?: RTCPeerConnection;
  // 仅使用 STUN；中继候选由桌面宿主收集，Web 端不接收 TURN 凭据。
  private iceServers: RTCIceServer[] = [];
  private control?: RTCDataChannel;
  private motion?: RTCDataChannel;
  private file?: RTCDataChannel;
  private fileFeedback?: RTCDataChannel;
  // web-clipboard 应用层握手与分块状态。
  private clipboard?: RTCDataChannel;
  private clipboardReady = false;
  private clipboardHelloTimer?: number;
  private clipboardProbeTimer?: number;
  private clipboardPending?: {
    id: number;
    resolve(): void;
    reject(error: Error): void;
    timer: number;
  };
  private clipboardIncoming?: { bytes: Uint8Array; offset: number };
  private nextClipboardId = 0;
  private clipboardWriteVersion = 0;
  private clientId = "";
  private targetId?: string;
  private targetPassword?: string;
  // 会话恢复票据（session_ticket），用于 session_report。
  private ticket?: { transmissionId: string; token: string };
  private joinAttempt = 0;
  private loginCount = 0;
  // 是否处于一次已发起的加入流程（信令重连后据此自动重新 join）。
  private activeJoin = false;
  // offer 后、setRemoteDescription 完成前到达的候选先暂存，避免被静默丢弃。
  private pendingCandidates: RTCIceCandidateInit[] = [];
  // 仅开发态诊断使用：记录 ontrack / ICE 事件与最近一次视频轨道状态。
  private devTrackEvents = 0;
  private devIceEvents = 0;
  private devReportedConnected = false;
  private devVideoTracks = "";
  // 当前绑定到 <video> 的视频轨道（多显示器时只保留正在出帧的那一条）。
  private videoTrack?: MediaStreamTrack;
  // 按 offer 中 m-line 顺序排列的视频流，索引对应主机显示器序号。
  private videoStreams: (MediaStream | undefined)[] = [];
  private selectedDisplay = 0;
  // Odesk 输入协议：确认升级后每条输入都带 epoch/seq 屏障。
  private inputProtocol = false;
  private inputEpoch = 0;
  private inputSequence = 0;
  private pendingMotion: Record<string, unknown> | null = null;
  private motionTimer?: number;
  private lastMotionAt = 0;
  private hostSupportsTextInput = false;
  private hostSupportsHighFrameRate = false;
  private hostSupportsVideoSettings = false;
  private hostSupportsPrivacy = false;
  private privacyQueried = false;
  private videoRequestId = 0;
  private resolutionRequestId = 0;
  // display_id → 主机侧显示器原生标识，用于分辨率切换。
  private displayResolutions = new Map<
    number,
    { key: string; width: number; height: number }
  >();
  // 键位 code → Windows 虚拟键值，用于释放按键和组合键。
  private keysDown = new Map<string, number>();
  private acceptTimer?: number;
  // 与最新 CrossDesk Web 对齐：浏览器通过 crossdesk-qos-v1 上报接收侧 QoS。
  private qos?: RTCDataChannel;
  private hostBudget?: {
    at: number;
    value: SessionStats["hostBudget"];
  };
  private uploadAllowance?: {
    at: number;
    relayShareBps: number;
    fileBps?: number;
    disabled: boolean;
  };
  private uploadRoute: SessionStats["route"] = "-";
  private routeAt = -Infinity;
  private uploadTurn = Promise.resolve();
  private nextUploadAt = 0;
  private qosTimer?: number;
  private qosSequence = 0;
  private qosPrevious = new Map<
    string,
    { report: Record<string, any>; lastDecoded: number }
  >();
  private lastSessionStats?: SessionStats;
  // 仅供 UI 展示的平滑统计。QoS 上报仍用 500ms 原始值，避免影响主机的
  // 自适应判断；这里做约 2.5 秒的指数滑动平均，消除短窗口的锯齿。
  private displayStats?: SessionStats;
  // file_browser JSON-RPC（目录列表 / 上传预占 / 下载请求）。
  private browserPending = new Map<number, BrowserPending>();
  private browserSequence = 0;
  // 下载请求 transfer_id → 本地传输视图 id。
  private downloadRequests = new Map<string, number>();
  // 预占目录后 file_id → 本地传输视图 id。
  private downloadWireViews = new Map<number, number>();
  private finishedDownloads = new Map<
    number,
    { total: number; received: number; flags: number; at: number }
  >();
  private transfers = new Map<number, FileTransferView>();
  private uploads = new Map<number, UploadState>();
  private downloads = new Map<number, IncomingDownload>();
  // 大文件流式写入：transferId → 已选好的本地文件句柄，边收边写不占内存。
  private streamDownloads = new Map<
    number,
    { writer: FileDownloadWriter; chain: Promise<void>; failed: boolean }
  >();
  private nextTransferId = Math.floor(Math.random() * 0x7fffffff) + 1;

  constructor(
    private readonly url: string,
    private readonly handlers: SessionHandlers,
  ) {}

  /** 本次会话使用的信令地址，用于按「服务器 + 设备」维度保存本地偏好。 */
  get signalingUrl(): string {
    return this.url;
  }

  async connect(): Promise<void> {
    const signaling = new OdeskSignaling(this.url, {
      onState: (state) => {
        if (state === "connecting") {
          this.handlers.onState("signaling");
        } else if (state === "reconnecting") {
          this.handlers.onNotice?.("信令连接中断，正在重连…");
        }
      },
      onLogin: (login) => this.applyLogin(login),
      onMessage: (message) => this.onMessage(message),
      onLost: (reason) => this.onSignalingLost(reason),
    });
    this.signaling = signaling;
    this.handlers.onState("signaling");
    try {
      await signaling.connect();
    } catch (error) {
      this.signaling = undefined;
      throw error instanceof Error ? error : new Error("信令登录失败");
    }
  }

  private applyLogin(login: SignalingLogin): void {
    if (login.iceServers) this.iceServers = login.iceServers;
    const reconnected = this.loginCount > 0;
    this.loginCount += 1;
    this.clientId = login.clientId;
    if (!reconnected || !this.activeJoin) return;
    // 会话中信令断开并重连成功后，用同一目标自动重新加入。
    this.handlers.onState("waiting");
    this.sendJoinRequest();
  }

  request(targetId: string, password: string): void {
    this.targetId = targetId;
    this.targetPassword = password;
    this.activeJoin = true;
    this.handlers.onState("waiting");
    this.sendJoinRequest();
    this.startAcceptTimer("被控端未响应，请确认设备在线");
  }

  // 首帧长时间未到：与上游一致，整条连接断开后重连并重新加入同一目标。
  async reconnect(): Promise<void> {
    const targetId = this.targetId;
    const password = this.targetPassword;
    if (!targetId || !password) return;
    this.hangup();
    await this.connect();
    this.request(targetId, password);
  }

  private sendJoinRequest(): void {
    this.joinAttempt += 1;
    this.signaling?.send({
      type: "join_transmission",
      request_id: String(this.joinAttempt),
      user_id: this.clientId,
      transmission_id: `${this.targetId ?? ""}@${this.targetPassword ?? ""}`,
    });
  }

  private startAcceptTimer(message: string): void {
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.acceptTimer = window.setTimeout(() => {
      this.acceptTimer = undefined;
      this.handlers.onError(message);
      this.handlers.onState("closed");
    }, 20000);
  }

  // 浏览器刷新后凭 sessionStorage 中的 session_ticket 尝试恢复会话。
  resume(transmissionId: string, token: string): void {
    this.ticket = { transmissionId, token };
    this.activeJoin = false;
    this.handlers.onState("waiting");
    this.reportSession(true);
    this.startAcceptTimer("会话恢复超时，请重新连接");
  }

  // Odesk 键盘值是 Windows 虚拟键码；官方 Web 端直接使用 event.keyCode，
  // 因此由调用方透传，组合键则显式给出键值。
  sendKey(code: string, down: boolean, keyValue?: number): boolean {
    const vk = this.keysDown.get(code) ?? keyValue ?? 0;
    if (!vk) return false;
    // Physical Ctrl and macOS Command may own the same remote modifier.
    // Release it only after the last owner lets go.
    if (vk === 17 && Array.from(this.keysDown).some(([key, value]) =>
        key !== code && value === vk)) {
      if (down) this.keysDown.set(code, vk);
      else this.keysDown.delete(code);
      return true;
    }
    if (!this.sendInput({
      type: ControlType.keyboard,
      keyboard: { key_value: vk, flag: down ? 0 : 1 },
    })) return false;
    if (down) this.keysDown.set(code, vk);
    else this.keysDown.delete(code);
    return true;
  }

  // 可打印字符走 Unicode 文本注入，绕开被控端输入法：
  // 直接用扫描码注入时，被控端若开着中文输入法，字母会被拼音组合窗口吞掉。
  // 被控端未声明支持时返回 false，由调用方给出可见提示，避免静默丢字符。
  sendText(text: string): boolean {
    if (!text) return false;
    if (!this.hostSupportsTextInput) return false;
    return this.sendInput({ type: ControlType.textInput, text });
  }

  get textInputSupported(): boolean {
    return this.hostSupportsTextInput;
  }

  sendMouse(
    action: string,
    x: number,
    y: number,
    extra?: { notches?: number },
  ): void {
    const flag = MOUSE_FLAG_BY_NAME[action];
    if (flag === undefined) return;
    // 被控端按滚轮刻度处理：垂直方向正值向上，一格为 ±1。
    // 触控板会高频发出小增量，调用方先累积成刻度，这里再做幅度兜底。
    const scroll =
      flag === MouseFlag.wheelVertical || flag === MouseFlag.wheelHorizontal
        ? Math.max(-10, Math.min(10, Math.trunc(extra?.notches ?? 0)))
        : 0;
    const payload = {
      type: ControlType.mouse,
      mouse: {
        x: this.clamp01(x),
        y: this.clamp01(y),
        s: scroll,
        flag,
      },
    };
    if (flag === MouseFlag.move) {
      this.queueMotion(payload);
      return;
    }
    // 按键/滚轮是可靠流屏障：先丢弃还没发出的旧移动，避免点击落在旧坐标。
    this.clearPendingMotion();
    this.sendInput(payload);
  }

  releaseKeys(): void {
    const held = new Set(this.keysDown.values());
    this.keysDown.clear();
    for (const vk of held) {
      this.sendInput({
        type: ControlType.keyboard,
        keyboard: { key_value: vk, flag: 1 },
      });
    }
  }

  setDisplay(id: number): void {
    this.selectedDisplay = id;
    this.clearPendingMotion();
    this.sendInput({ type: ControlType.displayId, display_id: id });
    const stream = this.videoStreams[id];
    if (stream) this.bindVideoStream(stream);
  }

  setResolution(display: number, width: number, height: number): void {
    const info = this.displayResolutions.get(display);
    if (!info) {
      this.handlers.onNotice?.("该显示器暂不支持调整分辨率");
      return;
    }
    // 0×0 表示恢复显示器当前（原生）模式。
    const nextWidth = width || info.width;
    const nextHeight = height || info.height;
    this.resolutionRequestId = (this.resolutionRequestId + 1) >>> 0;
    this.sendInput({
      type: ControlType.displayResolution,
      display_resolution: {
        display_id: display,
        display_key: info.key,
        width: nextWidth,
        height: nextHeight,
        request_id: this.resolutionRequestId,
        accepted: true,
      },
    });
  }

  setPrivacy(enabled: boolean): void {
    if (!this.hostSupportsPrivacy) {
      this.handlers.onNotice?.("被控端未启用隐私屏能力，需要以系统服务运行");
      return;
    }
    this.sendInput({
      type: ControlType.privacyCommand,
      privacy_command: { flag: enabled ? 1 : 2, block_local_input: false },
    });
  }

  // quality: 0 低 / 1 中 / 2 高；frameRate 必须是 30/60/120/144；
  // preference 固定为 2（平衡/自动），由宿主机按编码与网络负载自动适配。
  setVideoSettings(quality: number, frameRate: number, preference = 2): void {
    if (!this.hostSupportsVideoSettings) return;
    const rate = this.hostSupportsHighFrameRate
      ? frameRate
      : Math.min(frameRate, 60);
    const pref = preference >= 0 && preference <= 2 ? preference : 2;
    this.videoRequestId = (this.videoRequestId + 1) >>> 0;
    this.sendInput({
      type: ControlType.videoSettings,
      video_settings: {
        quality,
        frame_rate: rate,
        preference: pref,
        request_id: this.videoRequestId,
        accepted: true,
      },
    });
  }

  // 组合键一次性按下并逆序释放，与用户真实按键状态解耦。
  sendCombo(keys: number[]): void {
    for (const vk of keys) {
      this.sendInput({
        type: ControlType.keyboard,
        keyboard: { key_value: vk, flag: 0 },
      });
    }
    for (const vk of [...keys].reverse()) {
      this.sendInput({
        type: ControlType.keyboard,
        keyboard: { key_value: vk, flag: 1 },
      });
    }
  }

  // Ctrl+Alt+Del 无法用 SendInput 注入，需要被控端调用 SendSAS。
  requestSas(): void {
    this.sendInput({
      type: ControlType.serviceCommand,
      service_command: { flag: 0 },
    });
  }

  pasteRemoteClipboard(): boolean {
    // Recheck at ACK time. Never mix a synthetic V with a newly held Win,
    // Shift or Alt, or rely on a Ctrl down that failed to reach the channel.
    const held = Array.from(this.keysDown.values());
    if (held.some(vk => vk !== 17 && vk !== 0xa2 && vk !== 0xa3)) {
      this.handlers.onNotice?.("其他按键仍按下，已取消粘贴");
      return false;
    }
    const injectCtrl = held.length === 0;
    if (injectCtrl && !this.sendKey("ControlLeft", true, 17)) return false;
    const pressed = this.sendKey("KeyV", true, 86);
    const released = pressed && this.sendKey("KeyV", false, 86);
    const restored = !injectCtrl || this.sendKey("ControlLeft", false, 17);
    return released && restored;
  }

  // 剪贴板文本经 web-clipboard 通道分块发送，由被控端写入系统剪贴板后回执。
  // 返回是否写入成功，便于快捷键粘贴等调用方决定后续动作。
  sendClipboard(
    text: string,
    options: { active?: () => boolean; paste?: boolean } = {},
  ): Promise<boolean> {
    if (!text || options.active?.() === false) return Promise.resolve(false);
    const channel = this.clipboard;
    const version = ++this.clipboardWriteVersion;
    const active = () => version === this.clipboardWriteVersion && options.active?.() !== false;
    // A newer copy supersedes the old retry, including while waiting for READY.
    const previous = this.clipboardPending;
    if (previous) {
      this.clipboardPending = undefined;
      window.clearTimeout(previous.timer);
      previous.reject(new Error("已有更新的剪贴板内容"));
    }
    return this.sendClipboardText(text, active).then(
      () => {
        if (!active() || channel !== this.clipboard || channel?.readyState !== "open") return false;
        return !options.paste || this.pasteRemoteClipboard();
      },
      (error) => {
        if (!active()) return false;
        this.handlers.onNotice?.(
          error instanceof Error ? error.message : "剪贴板发送失败",
        );
        return false;
      },
    );
  }

  private async sendClipboardText(text: string, active = () => true): Promise<void> {
    if (!text) return;
    const channel = this.clipboard;
    // 被控端写入系统剪贴板可能因 OpenClipboard 忙、剪贴板被其它程序占用，
    // 或上一笔写入尚未落地而失败；这类失败短时间内容易恢复，退避重试三次
    // 再上报，避免用户“点好几次才成功”。
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (attempt > 0) {
        await new Promise((resolve) =>
          window.setTimeout(resolve, attempt === 1 ? 120 : 320),
        );
        if (this.clipboard !== channel) throw new Error("剪贴板通道已断开");
      }
      if (!active()) throw new Error("剪贴板操作已取消");
      try {
        await this.sendClipboardOnce(text);
        return;
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "";
        // Windows 服务重连用户前端后，SCTP 可能仍在线，但前端已丢失握手。
        if (!active()) throw error;
        if (message === "等待远端写入剪贴板超时" && channel === this.clipboard) {
          this.clipboardReady = false;
          this.clipboardIncoming = undefined;
          this.startClipboardHandshake();
          if (attempt < 2) {
            for (let i = 0; i < 15 && active() && !this.clipboardReady && channel === this.clipboard; ++i)
              await new Promise((resolve) => window.setTimeout(resolve, 100));
          }
        }
        const retryable =
          message === "等待远端写入剪贴板超时" ||
          message === "远端未能写入剪贴板" ||
          message === "正在同步剪贴板，请稍后重试" ||
          message === "网络繁忙，请稍后重试";
        if (!retryable) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("剪贴板发送失败");
  }

  // SCTP 限制整条消息（含协议头和 UTF-8 文件名），所有通道共享该上限。
  private messageLimit(): number {
    const limit = this.pc?.sctp?.maxMessageSize;
    return limit && limit > 0 ? Math.floor(limit) : 16 * 1024;
  }

  private async sendClipboardOnce(text: string): Promise<void> {
    if (!text) return;
    if (!this.clipboardReady || this.clipboard?.readyState !== "open") {
      throw new Error("剪贴板通道未就绪");
    }
    if (this.clipboardPending) throw new Error("正在同步剪贴板，请稍后重试");
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > CLIPBOARD_LIMIT) throw new Error("剪贴板文本超过 128 KiB");
    if (this.clipboard.bufferedAmount > FILE_BUFFER_LIMIT) {
      throw new Error("网络繁忙，请稍后重试");
    }
    const chunk = Math.min(CLIPBOARD_CHUNK, this.messageLimit() - CLIPBOARD_HEADER);
    if (chunk <= 0) throw new Error("剪贴板通道单条消息上限不足，请重新连接");
    const id = (this.nextClipboardId = (this.nextClipboardId + 1) >>> 0 || 1);
    const channel = this.clipboard;
    for (let offset = 0; offset < bytes.length; offset += chunk) {
      const part = bytes.subarray(offset, offset + chunk);
      const frame = new Uint8Array(CLIPBOARD_HEADER + part.length);
      const view = new DataView(frame.buffer);
      view.setUint32(0, ClipboardKind.text, true);
      view.setUint32(4, id, true);
      view.setUint32(8, bytes.length, true);
      view.setUint32(12, offset, true);
      frame.set(part, CLIPBOARD_HEADER);
      channel.send(frame);
    }
    // send 同步入队，ACK 由后续事件投递。全部入队成功才占用等待槽。
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.clipboardPending?.id !== id) return;
        this.clipboardPending = undefined;
        reject(new Error("等待远端写入剪贴板超时"));
      }, 5000);
      this.clipboardPending = { id, resolve, reject, timer };
    });
  }

  private attachClipboard(channel: RTCDataChannel): boolean {
    if (channel.label !== "web-clipboard") return false;
    if (
      this.clipboard ||
      !channel.ordered ||
      channel.maxRetransmits != null ||
      channel.maxPacketLifeTime != null
    ) {
      channel.close();
      return true;
    }
    this.clipboard = channel;
    this.clipboardReady = false;
    channel.binaryType = "arraybuffer";
    const reset = () => {
      if (this.clipboard === channel) this.resetClipboard();
    };
    channel.addEventListener("open", () => this.startClipboardHandshake());
    channel.addEventListener("message", (event) => {
      if (this.clipboard === channel) this.onClipboardFrame(event.data);
    });
    channel.addEventListener("close", reset);
    channel.addEventListener("error", reset);
    this.startClipboardHandshake();
    return true;
  }

  private startClipboardHandshake(): void {
    const channel = this.clipboard;
    if (channel?.readyState !== "open" || this.clipboardReady ||
        this.clipboardHelloTimer !== undefined) return;
    const hello = () => {
      if (this.clipboard !== channel || this.clipboardReady) return;
      const frame = new Uint8Array(CLIPBOARD_HEADER);
      const view = new DataView(frame.buffer);
      view.setUint32(0, ClipboardKind.hello, true);
      view.setUint32(8, CLIPBOARD_VERSION, true);
      try {
        channel.send(frame);
      } catch {
        // 通道尚未真正可写时由下一次定时重试。
      }
    };
    // 传输就绪可能早于被控端授权，持续重试应用层握手。
    this.clipboardHelloTimer = window.setInterval(hello, 500);
    this.clipboardProbeTimer = window.setTimeout(() => {
      if (!this.clipboardReady) {
        this.handlers.onNotice?.("远端剪贴板不可用，请检查被控端是否已打开并启用同步");
      }
    }, 8000);
    hello();
  }

  private resetClipboard(): void {
    if (this.clipboardHelloTimer !== undefined) {
      window.clearInterval(this.clipboardHelloTimer);
    }
    if (this.clipboardProbeTimer !== undefined) {
      window.clearTimeout(this.clipboardProbeTimer);
    }
    this.clipboardHelloTimer = undefined;
    this.clipboardProbeTimer = undefined;
    this.clipboardReady = false;
    this.clipboardIncoming = undefined;
    const pending = this.clipboardPending;
    this.clipboardPending = undefined;
    if (pending) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error("剪贴板通道已断开"));
    }
    this.clipboard = undefined;
  }

  private onClipboardFrame(data: unknown): void {
    if (
      !(data instanceof ArrayBuffer) ||
      data.byteLength < CLIPBOARD_HEADER ||
      data.byteLength > CLIPBOARD_HEADER + CLIPBOARD_CHUNK
    ) {
      this.clipboardIncoming = undefined;
      return;
    }
    const view = new DataView(data);
    const kind = view.getUint32(0, true);
    const id = view.getUint32(4, true);
    const total = view.getUint32(8, true);
    const offset = view.getUint32(12, true);
    if (
      kind === ClipboardKind.ready &&
      !id &&
      total === CLIPBOARD_VERSION &&
      !offset &&
      data.byteLength === CLIPBOARD_HEADER
    ) {
      if (this.clipboardHelloTimer !== undefined) {
        window.clearInterval(this.clipboardHelloTimer);
      }
      if (this.clipboardProbeTimer !== undefined) {
        window.clearTimeout(this.clipboardProbeTimer);
      }
      this.clipboardHelloTimer = undefined;
      this.clipboardProbeTimer = undefined;
      this.clipboardReady = true;
      return;
    }
    if (!this.clipboardReady) return;
    if (
      (kind === ClipboardKind.applied || kind === ClipboardKind.rejected) &&
      data.byteLength === CLIPBOARD_HEADER &&
      !total &&
      !offset
    ) {
      const pending = this.clipboardPending;
      if (!pending || pending.id !== id) return;
      this.clipboardPending = undefined;
      window.clearTimeout(pending.timer);
      if (kind === ClipboardKind.applied) pending.resolve();
      else pending.reject(new Error("远端未能写入剪贴板"));
      return;
    }
    const bytes = new Uint8Array(data, CLIPBOARD_HEADER);
    if (
      kind !== ClipboardKind.text ||
      id !== 0 ||
      !total ||
      total > CLIPBOARD_LIMIT ||
      !bytes.length ||
      offset > total ||
      bytes.length > total - offset ||
      bytes.includes(0)
    ) {
      this.clipboardIncoming = undefined;
      return;
    }
    if (offset === 0) {
      this.clipboardIncoming = { bytes: new Uint8Array(total), offset: 0 };
    }
    const incoming = this.clipboardIncoming;
    if (
      !incoming ||
      incoming.bytes.length !== total ||
      incoming.offset !== offset
    ) {
      this.clipboardIncoming = undefined;
      return;
    }
    incoming.bytes.set(bytes, offset);
    incoming.offset += bytes.length;
    if (incoming.offset !== total) return;
    this.clipboardIncoming = undefined;
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        incoming.bytes,
      );
      // A host-side copy takes precedence over a delayed local retry.
      ++this.clipboardWriteVersion;
      this.handlers.onClipboard?.(text);
    } catch {
      // 非法 UTF-8 直接丢弃。
    }
  }

  // ------------------------------------------------------------ 文件

  private browserError(code: unknown): string {
    const map: Record<string, string> = {
      timeout: "目录请求超时，请重试",
      disconnected: "连接已结束",
      directory_unavailable: "无法打开目录，请检查路径和访问权限",
      directory_not_writable: "无法写入目标目录，请检查可用空间",
      file_unreadable: "无法读取文件，请重新选择",
      symbolic_link: "暂不支持发送符号链接",
      too_many_files: "单次最多发送 4096 个文件和目录",
      unsupported: "远端暂不支持文件浏览，请更新客户端",
      pagination_unsupported: "远端未返回完整目录，请更新客户端",
      invalid_listing: "远端目录数据无效，请刷新重试",
      invalid_path: "目录路径无效",
      invalid_request: "文件请求无效",
      busy: "传输任务较多，请稍后重试",
      browser_not_open: "请先在另一端打开文件传输窗口",
      folder_download: "暂不支持直接下载文件夹",
      _default: "",
    };
    const key = typeof code === "string" ? code : "";
    return map[key] || "文件操作失败，请重试";
  }

  private browserRequest(
    message: Record<string, unknown>,
  ): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
      const control = this.control;
      if (control?.readyState !== "open") {
        reject(new Error("控制通道未就绪"));
        return;
      }
      const id = ++this.browserSequence;
      const timer = window.setTimeout(() => {
        this.browserPending.delete(id);
        reject(new Error("目录请求超时"));
      }, FILE_BROWSER_TIMEOUT);
      this.browserPending.set(id, { resolve, reject, timer });
      try {
        control.send(
          JSON.stringify({
            ...message,
            type: "file_browser",
            version: 1,
            id,
          }),
        );
      } catch {
        window.clearTimeout(timer);
        this.browserPending.delete(id);
        reject(new Error("控制通道已断开"));
      }
    });
  }

  async listDirectory(path: string): Promise<RemoteListing> {
    const entries: RemoteFileEntry[] = [];
    let cursor = "";
    let first: Record<string, any> | undefined;
    let pages = 0;
    do {
      const page = await this.browserRequest({
        op: "list",
        path,
        pagination: 1,
        ...(cursor ? { cursor } : {}),
      });
      if (!page.ok) throw new Error(this.browserError(page.error));
      if (typeof page.path !== "string" || typeof page.parent !== "string") {
        throw new Error("远端目录数据无效");
      }
      first = first ?? page;
      for (const entry of Array.isArray(page.entries) ? page.entries : []) {
        entries.push({
          name: String(entry?.name ?? ""),
          directory: Boolean(entry?.directory),
          link: Boolean(entry?.link),
          size: Number(entry?.size ?? 0),
          mtimeMs: Number(entry?.modified_ms ?? 0),
        });
      }
      cursor = typeof page.next === "string" ? page.next : "";
      if (cursor && ++pages > 64) throw new Error("远端目录分页过多");
    } while (cursor);
    return {
      path: String(first?.path ?? path),
      parent: String(first?.parent ?? ""),
      entries,
    };
  }

  // dir 为远端绝对目录：先向被控端预占目录，再按 16KB 分块发送。
  uploadFile(file: File, dir: string): void {
    void this.uploadEntries([{ file, directory: "" }], dir);
  }

  // 批量上传（支持文件夹）：先按 32 项一批预占目录，预占成功后逐个小文件发送。
  async uploadEntries(
    entries: UploadEntry[],
    destination: string,
  ): Promise<void> {
    if (!entries.length) return;
    const prepared = entries.map((entry) => {
      const id = this.allocateTransferId();
      this.transfers.set(id, {
        id,
        direction: "upload",
        name: entry.file.name,
        size: entry.file.size,
        bytes: 0,
        status: "connecting",
      });
      return { id, file: entry.file, directory: entry.directory };
    });
    this.emitTransfers();
    for (let start = 0; start < prepared.length; start += 32) {
      const batch = prepared.slice(start, start + 32);
      try {
        await this.browserRequest({
          op: "prepare",
          destination,
          items: batch.map((item) => ({
            file_id: item.id,
            directory: item.directory,
          })),
        });
      } catch (error) {
        const detail =
          error instanceof Error ? error.message : "无法写入远端目录";
        for (const item of batch) this.failTransfer(item.id, detail);
        continue;
      }
      for (const item of batch) {
        if (this.transfers.get(item.id)?.status === "cancelled") continue;
        this.uploads.set(item.id, {
          id: item.id,
          file: item.file,
          sent: 0,
          acked: 0,
          last: false,
          pumping: false,
          cancelled: false,
        });
        this.updateTransfer(item.id, { status: "running" });
        void this.pumpUpload(item.id);
      }
    }
  }


  // 与上游一致：通过 Service Worker 流式写入浏览器下载目录，不在内存里
  // 攒完整文件；不支持或大小未知时仍回退到 Blob 一次性保存。
  async downloadFile(path: string, name: string, size = 0): Promise<void> {
    let streamWriter: FileDownloadWriter | null = null;
    if (size > 0 && FileDownloadWriter.supported) {
      try {
        streamWriter = await FileDownloadWriter.open(name, size);
      } catch {
        streamWriter = null;
      }
    }
    const id = this.allocateTransferId();
    if (streamWriter) {
      this.streamDownloads.set(id, {
        writer: streamWriter,
        chain: Promise.resolve(),
        failed: false,
      });
    }
    this.transfers.set(id, {
      id,
      direction: "download",
      name,
      size: 0,
      bytes: 0,
      status: "connecting",
      remotePath: path,
    });
    this.emitTransfers();
    const transferId = `web-${id}-${Date.now().toString(36)}`;
    this.downloadRequests.set(transferId, id);
    void this.browserRequest({
      op: "copy",
      paths: [path],
      destination: `/downloads/${transferId}`,
      transfer_id: transferId,
    })
      .then(() => {
        const current = this.transfers.get(id);
        if (current?.status === "connecting") {
          this.updateTransfer(id, { detail: "远端正在发送…" });
        }
      })
      .catch((error) => {
        this.downloadRequests.delete(transferId);
        this.failTransfer(
          id,
          error instanceof Error ? error.message : "远端无法发送文件",
        );
      });
  }

  cancelTransfer(id: number): void {
    const upload = this.uploads.get(id);
    if (upload) {
      upload.cancelled = true;
      this.uploads.delete(id);
      this.sendFileCancel(id, upload.file.size);
    }
    for (const [wireId, viewId] of Array.from(this.downloadWireViews)) {
      if (viewId !== id) continue;
      const download = this.downloads.get(wireId);
      this.downloads.delete(wireId);
      this.downloadWireViews.delete(wireId);
      this.sendFileCancel(wireId, download?.total ?? 0);
      void this.browserRequest({ op: "cancel", file_id: wireId }).catch(
        () => undefined,
      );
    }
    for (const [transferId, viewId] of Array.from(this.downloadRequests)) {
      if (viewId === id) this.downloadRequests.delete(transferId);
    }
    this.abortStreamDownload(id);
    this.finishTransfer(id, "cancelled", "已取消");
  }

  // 仅移除已结束的记录；进行中的任务需先取消。
  removeTransfer(id: number): void {
    const current = this.transfers.get(id);
    if (!current || current.status === "connecting" || current.status === "running")
      return;
    this.transfers.delete(id);
    this.emitTransfers();
  }

  removeFinishedTransfers(): void {
    let changed = false;
    for (const [id, item] of Array.from(this.transfers)) {
      if (item.status === "connecting" || item.status === "running") continue;
      this.transfers.delete(id);
      changed = true;
    }
    if (changed) this.emitTransfers();
  }

  private sendFileCancel(wireId: number, total: number): void {
    const channel = this.file;
    if (channel?.readyState !== "open" || this.messageLimit() < FILE_HEADER_SIZE) return;
    const packet = new ArrayBuffer(FILE_HEADER_SIZE);
    const view = new DataView(packet);
    view.setUint32(0, FILE_CHUNK_MAGIC, true);
    view.setUint32(4, wireId, true);
    view.setBigUint64(16, BigInt(total), true);
    view.setUint8(30, 0x04);
    try {
      channel.send(packet);
    } catch {
      // 通道已断开时无需再发取消标记。
    }
  }

  fileTransfers(): FileTransferView[] {
    return Array.from(this.transfers.values()).slice(-40);
  }

  private allocateTransferId(): number {
    do {
      this.nextTransferId = (this.nextTransferId + 1) >>> 0 || 1;
    } while (this.transfers.has(this.nextTransferId));
    return this.nextTransferId;
  }

  private emitTransfers(): void {
    this.handlers.onFileTransfers?.(this.fileTransfers());
  }

  private updateTransfer(
    id: number,
    patch: Partial<FileTransferView>,
  ): void {
    const current = this.transfers.get(id);
    if (!current) return;
    const startedAtMs = patch.status === "running" && current.status !== "running"
      ? performance.now() : current.startedAtMs;
    this.transfers.set(id, { ...current, ...patch, startedAtMs });
    this.emitTransfers();
  }

  private finishTransfer(
    id: number,
    status: FileTransferStatus,
    detail?: string,
  ): void {
    this.updateTransfer(id, { status, detail });
  }

  private failTransfer(id: number, detail: string): void {
    this.uploads.delete(id);
    for (const [wireId, viewId] of Array.from(this.downloadWireViews)) {
      if (viewId !== id) continue;
      this.downloadWireViews.delete(wireId);
      this.downloads.delete(wireId);
    }
    this.finishTransfer(id, "failed", detail);
  }

  private failFileTransfers(detail: string): void {
    for (const id of Array.from(this.uploads.keys())) this.failTransfer(id, detail);
    for (const state of Array.from(this.downloads.values())) {
      this.finishTransfer(state.transferId, "failed", detail);
    }
    for (const id of Array.from(this.streamDownloads.keys())) {
      this.abortStreamDownload(id);
    }
    this.downloads.clear();
    this.downloadWireViews.clear();
  }

  private observeUploadRoute(route: SessionStats["route"], now: number): void {
    if (route === "-" || now < this.routeAt) return;
    if (route !== this.uploadRoute) {
      this.uploadAllowance = undefined;
      this.nextUploadAt = 0;
    }
    this.routeAt = now;
    this.uploadRoute = route;
  }

  private uploadRate(now: number): number {
    const budget = this.uploadAllowance;
    // ICE samples also arrive when control-channel feedback is blocked.
    if (this.uploadRoute === "direct" && now - this.routeAt < 3000) return 0;
    if (!budget) return this.uploadRoute === "-" && !this.qos ? 0 : 32768;
    if (!budget.relayShareBps) {
      // Older senders used zero both for direct and for a disabled pool.
      if (now - budget.at < 3000 && (budget.disabled || this.uploadRoute === "-")) return 0;
      return 32768;
    }
    const fallback = Math.max(4000, Math.min(32768, Math.floor(budget.relayShareBps / 16)));
    return now - budget.at >= 3000 || !budget.fileBps ? fallback : budget.fileBps;
  }

  // Each file gets one turn, including when several File.slice() reads
  // finish together. Do not accumulate burst credit while a tab is asleep.
  private takeUploadTurn(id: number, state: UploadState, channel: RTCDataChannel, bytes: number) {
    const turn = this.uploadTurn.then(async () => {
      while (!state.cancelled && this.uploads.get(id) === state && this.file === channel) {
        if (channel.readyState !== "open") throw new Error("文件通道已关闭");
        const now = performance.now();
        const rate = this.uploadRate(now);
        const wait = rate ? this.nextUploadAt - now : 0;
        if (wait <= 0 && channel.bufferedAmount <= (rate ? 8192 : FILE_BUFFER_LIMIT)) {
          this.nextUploadAt = rate ? now + (bytes + 64) * 8000 / rate : 0;
          return true;
        }
        await new Promise((resolve) => window.setTimeout(resolve, Math.max(8, Math.min(100, wait))));
      }
      return false;
    });
    this.uploadTurn = turn.then(() => {}, () => {});
    return turn;
  }

  private async pumpUpload(id: number): Promise<void> {
    const state = this.uploads.get(id);
    if (!state || state.pumping || state.cancelled) return;
    const channel = this.file;
    if (!channel || channel.readyState !== "open") {
      this.failTransfer(id, "文件通道未就绪");
      return;
    }
    state.pumping = true;
    const encoder = new TextEncoder();
    try {
      while (!state.cancelled && !state.last) {
        if (this.uploads.get(id) !== state) return;
        const rate = this.uploadRate(performance.now());
        const fileWindow = rate ? 64 * 1024 : FILE_WINDOW;
        if (state.sent - state.acked >= fileWindow) break;
        const first = state.sent === 0;
        const name = first
          ? encoder.encode(state.file.name)
          : new Uint8Array(0);
        const overhead = FILE_HEADER_SIZE + name.length;
        const capacity = this.messageLimit() - overhead;
        const remaining = state.file.size - state.sent;
        if (capacity < 0 || (remaining > 0 && capacity === 0)) {
          throw new Error("文件通道单条消息上限不足，请缩短文件名或重新连接");
        }
        const size = Math.min(
          rate ? Math.max(512, Math.min(4096, Math.floor(rate / 64))) : FILE_CHUNK_SIZE,
          capacity,
          fileWindow - (state.sent - state.acked),
          remaining,
        );
        const payload =
          size > 0
            ? await state.file.slice(state.sent, state.sent + size).arrayBuffer()
            : new ArrayBuffer(0);
        if (state.cancelled || this.uploads.get(id) !== state) return;
        if (payload.byteLength !== size) throw new Error("读取文件失败");
        const last = state.sent + size === state.file.size;
        const packet = new ArrayBuffer(overhead + size);
        const header = new DataView(packet);
        header.setUint32(0, FILE_CHUNK_MAGIC, true);
        header.setUint32(4, id, true);
        header.setBigUint64(8, BigInt(state.sent), true);
        header.setBigUint64(16, BigInt(state.file.size), true);
        header.setUint32(24, size, true);
        header.setUint16(28, name.length, true);
        header.setUint8(30, (first ? 0x01 : 0) | (last ? 0x02 : 0));
        new Uint8Array(packet, FILE_HEADER_SIZE, name.length).set(name);
        if (size > 0) {
          new Uint8Array(packet, overhead).set(new Uint8Array(payload));
        }
        if (!(await this.takeUploadTurn(id, state, channel, packet.byteLength))) return;
        if (state.cancelled || this.uploads.get(id) !== state || this.file !== channel) return;
        channel.send(packet);
        state.sent += size;
        state.last = last;
        // Only remote ACKs advance the displayed progress. The SCTP queue
        // can be a full window ahead of the receiver on a slow link.
      }
    } catch (error) {
      this.uploads.delete(id);
      this.failTransfer(
        id,
        error instanceof Error ? error.message : "文件发送失败",
      );
      this.sendFileCancel(id, state.file.size);
    } finally {
      state.pumping = false;
    }
  }

  private onFileAck(raw: unknown): void {
    if (!(raw instanceof ArrayBuffer) || raw.byteLength !== FILE_ACK_SIZE) return;
    const view = new DataView(raw);
    if (view.getUint32(0, true) !== FILE_ACK_MAGIC) return;
    const id = view.getUint32(4, true);
    const state = this.uploads.get(id);
    if (!state) return;
    const acked = Number(view.getBigUint64(8, true));
    const total = Number(view.getBigUint64(16, true));
    const flags = view.getUint32(24, true);
    if (!Number.isFinite(acked) || total !== state.file.size || flags > 3) return;
    if (flags & 2) {
      this.uploads.delete(id);
      this.finishTransfer(id, "failed", "远端取消或无法保存文件");
      return;
    }
    if (flags & 1) {
      if (state.last && acked === total) {
        this.uploads.delete(id);
        this.updateTransfer(id, {
          bytes: total,
          status: "completed",
          detail: "传输完成",
        });
      }
      return;
    }
    if (acked > state.acked && acked <= state.sent) {
      state.acked = acked;
      this.updateTransfer(id, { bytes: acked });
      void this.pumpUpload(id);
    }
  }

  private onFileChunk(raw: unknown): void {
    if (!(raw instanceof ArrayBuffer) || raw.byteLength < FILE_HEADER_SIZE) {
      return;
    }
    const view = new DataView(raw);
    if (view.getUint32(0, true) !== FILE_CHUNK_MAGIC) return;
    const wireId = view.getUint32(4, true);
    const offset = Number(view.getBigUint64(8, true));
    const total = Number(view.getBigUint64(16, true));
    const size = view.getUint32(24, true);
    const nameLength = view.getUint16(28, true);
    const flags = view.getUint8(30);
    if (
      !Number.isFinite(offset) ||
      !Number.isFinite(total) ||
      raw.byteLength !== FILE_HEADER_SIZE + nameLength + size
    ) {
      return;
    }
    const finished = this.finishedDownloads.get(wireId);
    if (finished) {
      const match = finished.total === total;
      this.sendFileAck(
        wireId,
        match ? finished.received : 0,
        total,
        match ? finished.flags : 2,
      );
      return;
    }
    if (flags === 0x04) {
      const state = this.downloads.get(wireId);
      if (state) {
        this.downloads.delete(wireId);
        this.downloadWireViews.delete(wireId);
        this.abortStreamDownload(state.transferId);
        this.finishTransfer(state.transferId, "cancelled", "远端已取消");
      }
      this.rememberDownload(wireId, total, 0, 2);
      this.sendFileAck(wireId, 0, total, 2);
      return;
    }
    const first = (flags & 0x01) !== 0;
    const last = (flags & 0x02) !== 0;
    let state = this.downloads.get(wireId);
    if (!state) {
      const viewId = this.downloadWireViews.get(wireId);
      if (!viewId || !first || offset !== 0 || !nameLength) {
        this.rejectDownload(wireId, total, "收到无效的文件数据");
        return;
      }
      let name = "download";
      try {
        name = new TextDecoder("utf-8", { fatal: true }).decode(
          new Uint8Array(raw, FILE_HEADER_SIZE, nameLength),
        );
      } catch {
        this.rejectDownload(wireId, total, "文件名编码无效");
        return;
      }
      state = {
        wireId,
        transferId: viewId,
        name: name.replace(/[\\/]/g, "_") || "download",
        total,
        received: 0,
        chunks: [],
      };
      this.downloads.set(wireId, state);
      this.updateTransfer(viewId, {
        name: state.name,
        size: total,
        status: "running",
      });
    }
    if (
      total !== state.total ||
      offset !== state.received ||
      size > 65536 ||
      last !== (offset + size === total) ||
      (!size && !last)
    ) {
      this.rejectDownload(wireId, total, "数据校验失败");
      return;
    }
    if (size > 0) {
      const stream = this.streamDownloads.get(state.transferId);
      if (stream) {
        // 顺序写入本地文件，避免多块并发导致内容乱序。
        const chunk = new Uint8Array(raw, FILE_HEADER_SIZE + nameLength, size);
        stream.chain = stream.chain
          .then(async () => {
            await stream.writer.write(chunk);
          })
          .catch(() => {
            stream.failed = true;
          });
      } else {
        state.chunks.push(
          new Uint8Array(raw, FILE_HEADER_SIZE + nameLength, size),
        );
      }
      state.received += size;
    }
    this.updateTransfer(state.transferId, { bytes: state.received });
    if (last) {
      this.finalizeDownload(state);
    } else {
      this.sendFileAck(wireId, state.received, total, 0);
    }
  }

  private sendFileAck(
    wireId: number,
    acked: number,
    total: number,
    flags: number,
  ): void {
    const channel = this.fileFeedback;
    if (channel?.readyState !== "open") return;
    const packet = new ArrayBuffer(FILE_ACK_SIZE);
    const view = new DataView(packet);
    view.setUint32(0, FILE_ACK_MAGIC, true);
    view.setUint32(4, wireId, true);
    view.setBigUint64(8, BigInt(acked), true);
    view.setBigUint64(16, BigInt(total), true);
    view.setUint32(24, flags, true);
    try {
      channel.send(packet);
    } catch {
      // 通道关闭后由连接状态统一结束传输。
    }
  }

  private rememberDownload(
    wireId: number,
    total: number,
    received: number,
    flags: number,
  ): void {
    this.finishedDownloads.set(wireId, {
      total,
      received,
      flags,
      at: Date.now(),
    });
    if (this.finishedDownloads.size <= 1024) return;
    const oldest = this.finishedDownloads.keys().next().value;
    if (oldest !== undefined) this.finishedDownloads.delete(oldest);
  }

  // 中止流式写入并释放本地文件句柄，避免取消后留下半截文件。
  private abortStreamDownload(transferId: number): void {
    const stream = this.streamDownloads.get(transferId);
    if (!stream) return;
    this.streamDownloads.delete(transferId);
    void stream.writer.abort().catch(() => undefined);
  }

  private rejectDownload(wireId: number, total: number, detail: string): void {
    const state = this.downloads.get(wireId);
    if (state) {
      this.downloads.delete(wireId);
      this.downloadWireViews.delete(wireId);
      this.abortStreamDownload(state.transferId);
      this.finishTransfer(state.transferId, "failed", detail);
    }
    this.rememberDownload(wireId, total, 0, 2);
    this.sendFileAck(wireId, 0, total, 2);
  }

  private finalizeDownload(state: IncomingDownload): void {
    this.downloads.delete(state.wireId);
    this.downloadWireViews.delete(state.wireId);
    this.rememberDownload(state.wireId, state.total, state.total, 1);
    this.sendFileAck(state.wireId, state.total, state.total, 1);
    const stream = this.streamDownloads.get(state.transferId);
    if (stream) {
      this.streamDownloads.delete(state.transferId);
      state.chunks = [];
      void stream.chain
        .then(() =>
          stream.failed ? stream.writer.abort() : stream.writer.close(),
        )
        .then(
          () =>
            this.updateTransfer(state.transferId, {
              bytes: state.total,
              status: stream.failed ? "failed" : "completed",
              detail: stream.failed
                ? "写入本地文件失败"
                : `已保存为 ${state.name}`,
            }),
          () =>
            this.updateTransfer(state.transferId, {
              status: "failed",
              detail: "写入本地文件失败",
            }),
        );
      return;
    }
    const blob = new Blob(state.chunks as BlobPart[], {
      type: "application/octet-stream",
    });
    state.chunks = [];
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = state.name;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    this.updateTransfer(state.transferId, {
      bytes: state.total,
      status: "completed",
      detail: "已保存到本机下载目录",
    });
  }

  // file_browser 目录 RPC 与下载预占请求（被控端发起的 prepare）。
  private onFileBrowser(message: Record<string, any>): void {
    const id = Number(message.id ?? 0);
    if (message.op === "reply") {
      const pending = this.browserPending.get(id);
      if (!pending) return;
      this.browserPending.delete(id);
      window.clearTimeout(pending.timer);
      if (message.ok === false) {
        pending.reject(new Error(this.browserError(message.error)));
      } else {
        pending.resolve(message);
      }
      return;
    }
    if (message.op === "notice") {
      const viewId = this.downloadRequests.get(String(message.transfer_id ?? ""));
      if (viewId && message.ok === false) {
        this.failTransfer(viewId, this.browserError(message.error));
      }
      return;
    }
    if (message.op === "prepare") {
      const viewId = this.downloadRequests.get(
        String(message.transfer_id ?? ""),
      );
      const items = Array.isArray(message.items) ? message.items : [];
      let ok = Boolean(viewId) && items.length > 0;
      for (const item of items) {
        const fileId = Number(item?.file_id ?? 0);
        if (!viewId || !Number.isInteger(fileId) || fileId <= 0) {
          ok = false;
          break;
        }
        this.downloadWireViews.set(fileId, viewId);
      }
      this.browserReply(id, ok, ok ? undefined : "invalid_request");
    }
  }

  private browserReply(id: number, ok: boolean, error?: string): void {
    if (!Number.isInteger(id) || id <= 0) return;
    this.sendControl({
      type: "file_browser",
      version: 1,
      op: "reply",
      id,
      ok,
      ...(error ? { error } : {}),
    });
  }

  async getStats(): Promise<SessionStats | undefined> {
    const stats = this.lastSessionStats ?? (await this.sampleStats());
    if (!stats) return undefined;
    const budget = this.hostBudget;
    return budget && performance.now() - budget.at < 3000
      ? { ...stats, hostBudget: budget.value } : stats;
  }

  private startQosSampling(): void {
    if (this.qosTimer !== undefined || !this.pc) return;
    const tick = () => void this.sampleStats();
    void tick();
    this.qosTimer = window.setInterval(tick, 500);
  }

  private attachQos(channel: RTCDataChannel): void {
    this.qos = channel;
    this.hostBudget = undefined;
    this.uploadAllowance = undefined;
    this.nextUploadAt = 0;
    // Optional upload telemetry cannot invalidate or refresh unrelated fields.
    channel.addEventListener("message", ({ data }) => {
      if (this.qos !== channel || typeof data !== "string" || data.length > 4096) return;
      try {
        const status = JSON.parse(data);
        if (status?.type !== "web_qos_status" || status.version !== 1) return;
        const { network_bps, video_bps, queue_ms } = status;
        const { relay_share_bps, file_bps } = status;
        if (![network_bps, video_bps, queue_ms].every(Number.isSafeInteger) ||
            network_bps <= 0 || network_bps > 125_000_000 || video_bps < 0 ||
            video_bps > network_bps || queue_ms < 0 || queue_ms > 60000) return;
        const at = performance.now();
        this.hostBudget = {
          at,
          value: { networkBps: network_bps, videoBps: video_bps, queueMs: queue_ms },
        };
        if (!Number.isSafeInteger(relay_share_bps) || relay_share_bps < 0 ||
            relay_share_bps > 125_000_000) return;
        // At the 64 kbit/s floor each direction can get 64000 / 8 / 2.
        if (file_bps !== undefined &&
            (!Number.isSafeInteger(file_bps) || file_bps < 0 ||
             file_bps > Math.min(network_bps / 8, 262144) ||
             (file_bps > 0 && (!relay_share_bps || file_bps < 4000)))) return;
        this.uploadAllowance = {
          // A large pool share cannot override a smaller measured path budget.
          at, relayShareBps: Math.min(network_bps, relay_share_bps), fileBps: file_bps,
          disabled: relay_share_bps === 0 && status.relay_budget_disabled === true,
        };
      } catch {
        // Unsupported telemetry must not disturb video or local statistics.
      }
    });
    const start = () => this.startQosSampling();
    channel.addEventListener("open", start);
    if (channel.readyState === "open") start();
    channel.addEventListener("close", () => {
      if (this.qos === channel) {
        this.qos = undefined;
        this.hostBudget = undefined;
        this.uploadAllowance = undefined;
      }
    });
  }

  private selectedIcePair(report: RTCStatsReport): Record<string, any> | null {
    let pair: Record<string, any> | null = null;
    report.forEach((entry: any) => {
      if (entry.type === "transport" && entry.selectedCandidatePairId) {
        pair = report.get(entry.selectedCandidatePairId) ?? pair;
      }
    });
    if (pair) return pair;
    const nominated: Record<string, any>[] = [];
    report.forEach((entry: any) => {
      if (entry.type !== "candidate-pair" || entry.state !== "succeeded") return;
      if (entry.selected) pair = entry;
      if (entry.nominated) nominated.push(entry);
    });
    return pair ?? (nominated.length === 1 ? nominated[0] : null);
  }

  private async sampleStats(): Promise<SessionStats | undefined> {
    const pc = this.pc;
    const started = performance.now();
    if (!pc) return undefined;
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      return undefined;
    }

    if (pc !== this.pc || started < this.routeAt) return this.lastSessionStats;
    const pair = this.selectedIcePair(report);
    const local = pair ? report.get(pair.localCandidateId) : undefined;
    const remote = pair ? report.get(pair.remoteCandidateId) : undefined;
    const directTypes = ["host", "srflx", "prflx"];
    const route: SessionStats["route"] =
      local?.candidateType === "relay" || remote?.candidateType === "relay"
        ? "relay"
        : directTypes.includes(local?.candidateType) &&
            directTypes.includes(remote?.candidateType)
          ? "direct"
          : "-";
    this.observeUploadRoute(route, started);
    const previous = this.qosPrevious;
    const next = new Map<
      string,
      { report: Record<string, any>; lastDecoded: number }
    >();
    const displayedTrack = this.videoTrack?.id;
    let packets = 0;
    let lost = 0;
    let jitterMs = 0;
    let decodeMs = 0;
    let fps = 0;
    let frozen = false;
    let sampled = false;
    let receivedBps = 0;
    let width = 0;
    let height = 0;
    let decodedFrames = 0;

    report.forEach((entry: any) => {
      if (
        entry.type !== "inbound-rtp" ||
        (entry.kind ?? entry.mediaType) !== "video"
      ) {
        return;
      }
      const prev = previous.get(entry.id);
      const current = {
        report: entry as Record<string, any>,
        lastDecoded: prev?.lastDecoded ?? entry.timestamp,
      };
      next.set(entry.id, current);
      if (!prev) return;

      const elapsed = (entry.timestamp - prev.report.timestamp) / 1000;
      const delta = (key: string) => {
        const value = Number(entry[key]);
        const before = Number(prev.report[key]);
        return Number.isFinite(value) &&
          Number.isFinite(before) &&
          value >= before
          ? value - before
          : 0;
      };
      // 新 SSRC/解码器会让计数器回绕，不能把两段统计混在一起。
      if (
        !(elapsed > 0 && elapsed <= 5) ||
        entry.packetsReceived < prev.report.packetsReceived ||
        entry.framesDecoded < prev.report.framesDecoded
      ) {
        current.lastDecoded = entry.timestamp;
        return;
      }
      sampled = true;
      const received = delta("packetsReceived");
      const missing = delta("packetsLost");
      packets += received + missing;
      lost += missing;
      receivedBps += (delta("bytesReceived") * 8) / elapsed;

      // 未选中的显示器可能没有被浏览器解码，不能据此判定画面卡住。
      if (
        displayedTrack &&
        entry.trackIdentifier &&
        entry.trackIdentifier !== displayedTrack
      ) {
        return;
      }
      // 只统计当前显示的那一路解码帧数，切换显示器时基线会随轨道重置。
      decodedFrames = Math.max(decodedFrames, Number(entry.framesDecoded ?? 0));
      width = entry.frameWidth || width;
      height = entry.frameHeight || height;
      const frames = delta("framesDecoded");
      if (frames) current.lastDecoded = entry.timestamp;
      // freezeCount 可能在恢复后才递增；只在确实收到新包时判定冻结。
      if (received > 0 && entry.timestamp - current.lastDecoded >= 1500) {
        frozen = true;
      }
      const emitted = delta("jitterBufferEmittedCount");
      if (emitted) {
        jitterMs = Math.max(
          jitterMs,
          (delta("jitterBufferDelay") * 1000) / emitted,
        );
      }
      if (frames) {
        decodeMs = Math.max(decodeMs, (delta("totalDecodeTime") * 1000) / frames);
      }
      fps = Math.max(fps, frames / elapsed);
    });

    this.qosPrevious = next;
    if (!sampled) return this.lastSessionStats;
    const relayProtocol =
      local?.candidateType === "relay"
        ? (String(local.relayProtocol ?? "unknown") as
            | "udp"
            | "tcp"
            | "tls"
            | "unknown")
        : undefined;
    const rttMs = Number.isFinite(pair?.currentRoundTripTime)
      ? Math.round(Number(pair?.currentRoundTripTime) * 1000)
      : 0;
    const stats: SessionStats = {
      fps: Math.round(fps * 10) / 10,
      receivedBps: Math.round(receivedBps),
      packets,
      lost,
      lossPercent: packets > 0 ? (lost / packets) * 100 : 0,
      rttMs,
      jitterMs: Math.round(jitterMs * 10) / 10,
      decodeMs: Math.round(decodeMs * 10) / 10,
      width,
      height,
      route,
      relayProtocol,
      frozen,
      decodedFrames,
    };
    // 500ms 采样窗口遇到关键帧/调度停顿时会出现 60→40 的瞬时跳变，
    // 展示层用指数滑动平均平滑；QoS 上报仍使用上面的原始 stats。
    const alpha = 0.2;
    const smooth = (previous: number | undefined, next: number) =>
      previous === undefined ? next : previous + (next - previous) * alpha;
    const display: SessionStats = {
      ...stats,
      fps: Math.round(smooth(this.displayStats?.fps, stats.fps) * 10) / 10,
      jitterMs:
        Math.round(smooth(this.displayStats?.jitterMs, stats.jitterMs) * 10) /
        10,
      decodeMs:
        Math.round(smooth(this.displayStats?.decodeMs, stats.decodeMs) * 10) /
        10,
    };
    this.displayStats = display;
    this.lastSessionStats = display;

    if (this.qos?.readyState === "open" && this.qos.bufferedAmount <= 4096) {
      try {
        this.qos.send(
          JSON.stringify({
            type: "web_qos",
            version: 1,
            upload_active: this.uploads.size > 0,
            sequence: ++this.qosSequence,
            packets,
            lost,
            rtt_ms: rttMs,
            jitter_ms: jitterMs,
            received_bps: Math.round(receivedBps),
            decode_ms: decodeMs,
            fps,
            frozen,
            width,
            height,
            route: route === "-" ? "unknown" : route,
            relay_protocol: relayProtocol ?? "unknown",
          }),
        );
      } catch {
        // 主机不接收遥测时保持播放，不影响控制。
      }
    }

    return display;
  }

  hangup(): void {
    if (this.signaling?.loggedIn) {
      this.reportSession(false);
      if (this.targetId) {
        this.signaling.send({
          type: "user_leave_transmission",
          user_id: this.clientId,
          transmission_id: this.targetId,
        });
      }
    }
    this.activeJoin = false;
    this.targetPassword = undefined;
    this.ticket = undefined;
    this.closePeer();
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.acceptTimer = undefined;
    this.signaling?.close();
    this.signaling = undefined;
    this.handlers.onState("closed");
  }

  // 新协议（RemoteAction）消息：type 为数字，未知类型一律忽略。
  private onWireAction(message: Record<string, any>): void {
    switch (message.type) {
      case ControlType.hostInformation:
        this.onHostInformation(message.host_info ?? {});
        break;
      case ControlType.cursorState: {
        const state = message.cursor_state ?? {};
        this.handlers.onCursor?.({
          visible: state.visible === true,
          shape: cursorShapeName(Number(state.shape ?? 0)),
          renderMode: cursorRenderMode(Number(state.render_mode ?? 0)),
        });
        break;
      }
      case ControlType.privacyStatus:
        this.handlers.onPrivacy?.(
          Number(message.privacy_status?.state ?? 0) === PRIVACY_STATE_ON,
        );
        break;
      case ControlType.videoSettingsStatus:
        if (message.video_settings?.accepted === false) {
          this.handlers.onNotice?.("画质切换未被接受");
        }
        break;
      default:
        break;
    }
  }

  // 被控端能力与显示器列表（连接建立时下发）。
  private onHostInformation(info: Record<string, any>): void {
    const displays = Array.isArray(info.displays) ? info.displays : [];
    if (displays.length > 0) {
      this.handlers.onDisplays(
        displays.map((entry: Record<string, any>, index: number) => ({
          id: index,
          name: String(entry?.name ?? ""),
          width: Math.max(
            0,
            Number(entry?.right ?? 0) - Number(entry?.left ?? 0),
          ),
          height: Math.max(
            0,
            Number(entry?.bottom ?? 0) - Number(entry?.top ?? 0),
          ),
          primary: index === 0,
        })),
      );
    }
    this.hostSupportsTextInput = info.supports_text_input === true;
    this.hostSupportsVideoSettings = info.supports_video_settings === true;
    this.hostSupportsHighFrameRate = info.supports_high_frame_rate === true;
    this.hostSupportsPrivacy = info.supports_privacy_screen === true;
    this.handlers.onPrivacySupport?.(this.hostSupportsPrivacy);
    const resolutions = Array.isArray(info.display_resolutions)
      ? info.display_resolutions
      : [];
    this.displayResolutions.clear();
    for (const entry of resolutions) {
      const id = Number(entry?.display_id ?? -1);
      const key = String(entry?.display_key ?? "");
      if (id < 0 || !key) continue;
      this.displayResolutions.set(id, {
        key,
        width: Number(entry?.width ?? 0),
        height: Number(entry?.height ?? 0),
      });
    }
    this.queryPrivacy();
  }

  private queryPrivacy(): void {
    if (!this.hostSupportsPrivacy || this.privacyQueried) return;
    this.privacyQueried = true;
    this.sendInput({
      type: ControlType.privacyCommand,
      privacy_command: { flag: 0, block_local_input: false },
    });
  }

  private onControl(raw: unknown): void {
    // 被控端用可靠数据帧下发，浏览器可能收到 ArrayBuffer；官方 Web 端同样按
    // UTF-8 解码后再解析 JSON。
    if (raw instanceof ArrayBuffer) {
      this.onControlText(new TextDecoder().decode(raw));
      return;
    }
    if (ArrayBuffer.isView(raw)) {
      this.onControlText(
        new TextDecoder().decode(
          new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
        ),
      );
      return;
    }
    if (typeof raw === "string") {
      this.onControlText(raw);
      return;
    }
    if (raw && typeof (raw as Blob).text === "function") {
      void (raw as Blob)
        .text()
        .then((text) => this.onControlText(text))
        .catch(() => undefined);
    }
  }

  private onControlText(raw: string): void {
    let message: Record<string, any>;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof message.type === "number") {
      this.onWireAction(message);
      return;
    }
    if (message.t === "display_list" && Array.isArray(message.displays)) {
      this.handlers.onDisplays(
        message.displays.map((entry: Record<string, any>) => ({
          id: Number(entry.id ?? 0),
          name: String(entry.name ?? ""),
          width: Number(entry.width ?? 0),
          height: Number(entry.height ?? 0),
          primary: Boolean(entry.primary),
        })),
      );
    } else if (message.t === "resolution_result" && !message.ok) {
      this.handlers.onNotice?.(
        `分辨率切换失败：${message.reason ?? "显示器不支持该模式"}`,
      );
    } else if (message.t === "privacy_result") {
      this.handlers.onPrivacy?.(Boolean(message.enabled));
      if (!message.ok) {
        this.handlers.onNotice?.(
          `隐私屏不可用：${message.reason ?? "未知原因"}`,
        );
      }
    } else if (message.type === "file_browser") {
      this.onFileBrowser(message);
    } else if (message.t === "cursor") {
      this.handlers.onCursor?.({
        visible: message.visible !== false,
        shape: String(message.shape ?? "arrow"),
        renderMode: "legacy",
      });
    } else if (message.t === "sas_result" && !message.ok) {
      this.handlers.onNotice?.(
        `安全组合键发送失败：${message.reason ?? "需要被控端以系统服务运行"}`,
      );
    }
  }

  private onMessage(message: Record<string, any>): void {
    switch (message.type) {
      case "session_ticket": {
        const transmissionId = message.transmission_id;
        const guestId = message.guest_id;
        const token = message.token;
        if (
          typeof transmissionId !== "string" ||
          typeof guestId !== "string" ||
          typeof token !== "string" ||
          token.length !== 64 ||
          !/^[0-9a-f]+$/.test(token) ||
          (this.clientId && guestId !== this.clientId)
        ) {
          break;
        }
        this.ticket = { transmissionId, token };
        this.handlers.onResume?.(transmissionId, token);
        break;
      }
      case "session_resumed":
        if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
        this.acceptTimer = undefined;
        this.handlers.onNotice?.("会话已恢复");
        // 已在会话中（例如 session_report 的回执）时不要回退到协商态，
        // 否则会把已经建立的画面状态覆盖掉。
        if (!this.pc) this.handlers.onState("negotiating");
        break;
      case "join_delivery":
        if (
          message.request_id !== undefined &&
          message.request_id !== String(this.joinAttempt)
        ) {
          break;
        }
        this.handlers.onNotice?.(
          message.status === "checking"
            ? "正在确认对端连接…"
            : "对端已收到请求，正在建立远控…",
        );
        break;
      case "user_join_transmission":
        if (
          message.request_id !== undefined &&
          message.request_id !== String(this.joinAttempt)
        ) {
          break;
        }
        if (message.status === "failed") this.onJoinFailed(message);
        break;
      case "offer":
        this.handlers.onState("negotiating");
        void this.onOffer(message);
        break;
      case "new_candidate_mid":
        this.onRemoteCandidate(message);
        break;
      default:
        break;
    }
  }

  private onJoinFailed(message: Record<string, any>): void {
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.acceptTimer = undefined;
    this.activeJoin = false;
    const reason = typeof message.reason === "string" ? message.reason : "";
    const code =
      typeof message.error_code === "string" ? message.error_code : "";
    let text = "连接失败，请稍后重试";
    let uiCode: string | undefined = code || undefined;
    if (code === "PASSWORD_REQUIRED") {
      text = "";
      uiCode = "PASSWORD_REQUIRED";
    } else if (
      reason === "Incorrect password" ||
      code === "AUTHENTICATION_FAILED"
    ) {
      text = "密码错误";
      uiCode = "PASSWORD_WRONG";
    } else if (
      reason === "No such transmission id" ||
      code === "REMOTE_UNAVAILABLE"
    ) {
      text = "被控设备不在线";
      uiCode = "DEVICE_OFFLINE";
    } else if (code === "REMOTE_UNRESPONSIVE") {
      text = "对端未响应，请确认设备在线后重试";
    } else if (
      code === "CREDENTIAL_SERVICE_BUSY" ||
      code === "AUTHENTICATION_THROTTLED"
    ) {
      const retryAfter = Number(message.retry_after ?? 0);
      text =
        retryAfter > 0
          ? `服务繁忙，请 ${retryAfter} 秒后重试`
          : "服务繁忙，请稍后重试";
    } else if (code === "NOT_AUTHENTICATED") {
      text = "信令登录已失效，请重试";
    }
    this.handlers.onError(text, uiCode);
    this.handlers.onState("closed");
  }

  private onRemoteCandidate(message: Record<string, any>): void {
    if (!this.pc || typeof message.candidate !== "string") return;
    const candidate: RTCIceCandidateInit = { candidate: message.candidate };
    if (typeof message.mid === "string") candidate.sdpMid = message.mid;
    else if (typeof message.sdpMid === "string") {
      candidate.sdpMid = message.sdpMid;
    }
    if (Number.isInteger(message.sdpMLineIndex)) {
      candidate.sdpMLineIndex = message.sdpMLineIndex;
    }
    // 远端描述尚未就绪时先排队，等 setRemoteDescription 完成后统一补加。
    if (!this.pc.remoteDescription) {
      if (this.pendingCandidates.length < 128) {
        this.pendingCandidates.push(candidate);
      }
      return;
    }
    void this.pc.addIceCandidate(candidate).catch(() => {
      // 过期或重复的候选直接忽略。
    });
  }

  private startDevDiagnostics(pc: RTCPeerConnection): void {
    const tick = async () => {
      if (this.pc !== pc) return;
      let rxBytes = 0;
      let rxPackets = 0;
      let framesReceived = 0;
      let framesDecoded = 0;
      let codecMime = "";
      let dtls = "";
      let pair = "";
      try {
        const stats = await pc.getStats();
        const codecs = new Map<string, string>();
        stats.forEach((report) => {
          const r = report as Record<string, any>;
          if (r.type === "codec" && typeof r.mimeType === "string") {
            codecs.set(String(r.id), r.mimeType);
          }
        });
        stats.forEach((report) => {
          const r = report as Record<string, any>;
          if (r.type === "inbound-rtp" && r.kind === "video") {
            rxBytes += Number(r.bytesReceived ?? 0);
            rxPackets += Number(r.packetsReceived ?? 0);
            framesReceived += Number(r.framesReceived ?? 0);
            framesDecoded += Number(r.framesDecoded ?? 0);
            if (r.codecId && codecs.has(String(r.codecId))) {
              codecMime = codecs.get(String(r.codecId)) ?? "";
            }
          }
          if (r.type === "transport" && r.dtlsState) dtls = String(r.dtlsState);
          if (r.type === "candidate-pair" && r.selected) pair = String(r.state ?? "");
        });
      } catch {
        return;
      }
      if (this.pc !== pc) return;
      const video = document.querySelector("video");
      const videoWidth = video?.videoWidth ?? 0;
      const videoState = video?.readyState ?? 0;
      let node = document.getElementById("odesk-diag");
      if (!node) {
        node = document.createElement("pre");
        node.id = "odesk-diag";
        node.style.cssText =
          "position:fixed;left:8px;bottom:8px;z-index:99999;margin:0;padding:6px 8px;" +
          "background:rgba(0,0,0,.75);color:#7cf;font:11px/1.4 monospace;border-radius:4px;" +
          "pointer-events:none;white-space:pre";
        document.body.appendChild(node);
      }
      node.textContent =
        `ice=${pc.iceConnectionState} conn=${pc.connectionState} dtls=${dtls} pair=${pair} ` +
        `rxtap=${pc.getReceivers().length} rx=${rxBytes}B/${rxPackets}pkt ` +
        `dec=${framesDecoded}/${framesReceived} codec=${codecMime} v=${videoState}/${videoWidth} ` +
        `track=${this.devTrackEvents}[${this.devVideoTracks}] iceEv=${this.devIceEvents} rep=${this.devReportedConnected}`;
      window.setTimeout(tick, 2000);
    };
    void tick();
  }

  private async flushPendingCandidates(pc: RTCPeerConnection): Promise<void> {
    const pending = this.pendingCandidates;
    this.pendingCandidates = [];
    for (const candidate of pending) {
      if (pc !== this.pc) return;
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // 单个候选失败不影响后续候选。
      }
    }
  }

  private reportSession(alive: boolean): void {
    const ticket = this.ticket;
    if (!ticket) return;
    this.signaling?.send({
      type: "session_report",
      transmission_id: ticket.transmissionId,
      guest_id: this.clientId,
      token: ticket.token,
      alive,
    });
  }

  private onSignalingLost(reason: string): void {
    const active = this.activeJoin || this.ticket !== undefined;
    this.activeJoin = false;
    this.closePeer();
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.acceptTimer = undefined;
    this.handlers.onState("closed");
    if (active) this.handlers.onEnded(reason);
    else this.handlers.onError(reason);
  }

  private async onOffer(message: Record<string, any>): Promise<void> {
    // 恢复会话时可能还残留旧连接，先释放再创建新的 PC。
    if (this.pc) {
      try {
        this.pc.close();
      } catch {
        // 旧连接已关闭，忽略。
      }
      this.pc = undefined;
    }
    if (Object.prototype.hasOwnProperty.call(message, "ice")) {
      const configured = parseIceConfiguration(message.ice);
      if (!configured) {
        this.handlers.onError("连接配置无效或已过期，请重试");
        this.handlers.onState("closed");
        return;
      }
      this.iceServers = configured;
    }
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;
    if (DEV_DIAGNOSTICS) {
      // 开发态诊断入口：浏览器控制台可直接查看 ICE/候选状态。
      (window as unknown as Record<string, unknown>).__odeskPeer = pc;
      this.startDevDiagnostics(pc);
    }

    pc.onicecandidate = ({ candidate }) => {
      if (pc !== this.pc || !candidate) return;
      this.signaling?.send({
        type: "new_candidate_mid",
        transmission_id: this.targetId ?? "",
        user_id: this.clientId,
        remote_user_id: this.targetId ?? "",
        candidate: candidate.candidate,
        mid: candidate.sdpMid ?? undefined,
        ...(Number.isInteger(candidate.sdpMLineIndex)
          ? { sdpMLineIndex: candidate.sdpMLineIndex }
          : {}),
        ...(candidate.usernameFragment
          ? { ufrag: candidate.usernameFragment }
          : {}),
      });
    };

    pc.ontrack = (event) => {
      // 视频与音频是两条独立轨道（不同 mid），必须分开处理；
      // 否则后到达的音频流会把视频的 srcObject 覆盖成纯音频。
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      if (event.track.kind === "audio") {
        this.handlers.onAudioStream?.(stream);
      } else {
        // 局域网低延迟：尽量缩小接收端抖动缓冲，避免滚动/拖动时画面滞后。
        const receiver = event.receiver as RTCRtpReceiver & {
          playoutDelayHint?: number;
          jitterBufferTarget?: number;
        };
        // 低延迟但不能为零：完全无缓存在关键帧这类大帧到达时会出现
        // 短暂停帧/追帧，视觉上就是“隔一会闪一下”。留一点缓冲更平滑。
        try {
          if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0.08;
          if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 60;
        } catch {
          // 浏览器不支持时忽略，不影响正常播放。
        }
        // Odesk 每个显示器一条视频轨道，按 m-line 顺序对应显示器序号。
        const index = this.videoStreams.length;
        this.videoStreams[index] = stream;
        const adopt = () => {
          if (this.pc !== pc) return;
          // 只绑定当前选中显示器的轨道；若它还没出帧，退回第一支有数据的轨道。
          if (index === this.selectedDisplay) {
            this.bindVideoStream(stream);
            return;
          }
          if (index < this.selectedDisplay) {
            const selected = this.videoStreams[this.selectedDisplay];
            const selectedLive = selected
              ?.getVideoTracks()
              .some((item) => !item.muted);
            if (!selectedLive) this.bindVideoStream(stream);
            return;
          }
          if (this.videoTrack && !this.videoTrack.muted) return;
          this.bindVideoStream(stream);
        };
        event.track.addEventListener("unmute", adopt);
        if (!event.track.muted) adopt();
      }
    };
    pc.ondatachannel = (event) => {
      const channel = event.channel;
      const label = channel.label;
      if (
        label === "ping-pong" ||
        label === "data-stream" ||
        label === "control"
      ) {
        // 可靠控制通道：官方 Web 端用 ping-pong + DCEP 协议标识新输入协议。
        this.control = channel;
        this.inputProtocol = channel.protocol === "crossdesk-control-v1";
        channel.binaryType = "arraybuffer";
        channel.onmessage = (message) => this.onControl(message.data);
        const opened = () => {
          this.handlers.onState("connected");
          if (DEV_DIAGNOSTICS) {
            console.info(
              `[odesk] control channel ${channel.label} protocol=${channel.protocol || "-"}`,
            );
          }
          // 通知被控端升级输入路由；它随后创建鼠标和 QoS 通道。
          try {
            channel.send(JSON.stringify({ type: "web_qos_hello", version: 1 }));
          } catch {
            // 旧主机不支持握手时保持无 epoch 的兼容发送。
          }
          // 即使主机没有 QoS 通道，也保持本地统计供网络面板使用。
          this.startQosSampling();
          this.queryPrivacy();
        };
        channel.addEventListener("open", opened);
        if (channel.readyState === "open") opened();
      } else if (label === "crossdesk-input-v1") {
        // 鼠标移动走独立不可靠通道，不阻塞按键与点击。
        this.motion = channel;
        this.inputProtocol = true;
        if (DEV_DIAGNOSTICS) console.info("[odesk] motion channel ready");
      } else if (label === "crossdesk-qos-v1") {
        // 与最新 CrossDesk Web 对齐：接收来自主机的 QoS 通道并回传接收侧遥测。
        this.attachQos(channel);
      } else if (label === "web-clipboard") {
        this.attachClipboard(channel);
      } else if (label === "file") {
        this.file = channel;
        channel.binaryType = "arraybuffer";
        channel.onmessage = (event) => this.onFileChunk(event.data);
        channel.onclose = () => this.failFileTransfers("文件通道已关闭");
      } else if (label === "file_feedback") {
        this.fileFeedback = channel;
        channel.binaryType = "arraybuffer";
        channel.onmessage = (event) => this.onFileAck(event.data);
        channel.onclose = () =>
          this.failFileTransfers("文件确认通道已关闭");
      }
    };
    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      this.devIceEvents += 1;
      if (DEV_DIAGNOSTICS) console.info("[odesk] ice state:", state);
      if (state === "connected" || state === "completed") {
        this.devReportedConnected = true;
        this.handlers.onState("connected");
        this.reportSession(true);
      } else if (state === "failed") {
        this.handlers.onError("媒体连接失败，请检查网络");
        this.closePeer();
        this.handlers.onState("closed");
      }
    };
    // 被控端重启/断网时，ICE 往往先进入 disconnected 并停留很久；
    // 这里 5 秒不恢复就结束会话，避免前端一直停在最后一帧。
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === "failed" || state === "closed") {
        this.closePeer();
        this.handlers.onEnded("媒体连接已断开");
        return;
      }
      if (state === "disconnected") {
        window.setTimeout(() => {
          if (this.pc === pc && pc.connectionState === "disconnected") {
            this.closePeer();
            this.handlers.onEnded("媒体连接已断开");
          }
        }, 5000);
      }
    };

    try {
      await pc.setRemoteDescription({ type: "offer", sdp: message.sdp });
      await this.flushPendingCandidates(pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.signaling?.send({
        type: "answer",
        transmission_id: this.targetId ?? "",
        user_id: this.clientId,
        remote_user_id: this.targetId ?? "",
        sdp: answer.sdp,
      });
    } catch {
      this.handlers.onError("媒体协商失败");
      this.handlers.onState("closed");
    }
  }

  private sendControl(message: Record<string, unknown>): void {
    if (this.control?.readyState === "open") {
      this.control.send(JSON.stringify(message));
    }
  }

  private clamp01(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(1, Math.max(0, value));
  }

  // 可靠流输入：升级为 Odesk 输入协议后，每条动作都要推进 epoch/seq，
  // 被控端据此保证按键、点击不会被尚未发出的旧移动消息越过。
  private sendInput(action: Record<string, unknown>): boolean {
    const channel = this.control;
    if (channel?.readyState !== "open") return false;
    const payload = this.inputProtocol
      ? {
          ...action,
          _input_epoch: ++this.inputEpoch,
          _input_seq: ++this.inputSequence,
        }
      : action;
    try {
      channel.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  // 移动走不可靠通道，16ms 合并一帧；仅保留最新位置。
  private queueMotion(action: Record<string, unknown>): void {
    this.pendingMotion = action;
    if (this.motionTimer !== undefined) return;
    const flush = () => {
      this.motionTimer = undefined;
      const pending = this.pendingMotion;
      this.pendingMotion = null;
      const channel = this.motion;
      if (!pending || channel?.readyState !== "open") return;
      if (channel.bufferedAmount > 512) {
        this.motionTimer = window.setTimeout(flush, 16);
        return;
      }
      const payload = this.inputProtocol
        ? {
            ...pending,
            _input_epoch: this.inputEpoch,
            _input_seq: ++this.inputSequence,
          }
        : pending;
      this.lastMotionAt = performance.now();
      try {
        channel.send(JSON.stringify(payload));
      } catch {
        // 下一帧位置会覆盖失败的移动消息。
      }
    };
    const wait = Math.max(0, 16 - (performance.now() - this.lastMotionAt));
    this.motionTimer = window.setTimeout(flush, wait);
  }

  private clearPendingMotion(): void {
    if (this.motionTimer !== undefined) window.clearTimeout(this.motionTimer);
    this.motionTimer = undefined;
    this.pendingMotion = null;
  }

  private bindVideoStream(stream: MediaStream): void {
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    this.videoTrack = track;
    this.handlers.onStream(stream);
    this.devTrackEvents += 1;
    this.devVideoTracks = `${track.readyState}/${track.muted ? 1 : 0}`;
  }

  private closePeer(): void {
    this.control = undefined;
    this.motion = undefined;
    this.file = undefined;
    this.fileFeedback = undefined;
    this.qos = undefined;
    this.uploadTurn = Promise.resolve();
    this.nextUploadAt = 0;
    this.hostBudget = undefined;
    this.uploadAllowance = undefined;
    this.uploadRoute = "-";
    this.routeAt = -Infinity;
    if (this.qosTimer !== undefined) window.clearInterval(this.qosTimer);
    this.qosTimer = undefined;
    this.qosSequence = 0;
    this.qosPrevious.clear();
    this.lastSessionStats = undefined;
    this.displayStats = undefined;
    this.videoTrack = undefined;
    this.videoStreams = [];
    this.clearPendingMotion();
    this.inputProtocol = false;
    this.inputEpoch = 0;
    this.inputSequence = 0;
    this.keysDown.clear();
    this.hostSupportsPrivacy = false;
    this.privacyQueried = false;
    this.resetClipboard();
    for (const pending of this.browserPending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error("连接已结束"));
    }
    this.browserPending.clear();
    this.downloadRequests.clear();
    this.failFileTransfers("连接已结束");
    this.pendingCandidates = [];
    this.pc?.close();
    this.pc = undefined;
  }
}
