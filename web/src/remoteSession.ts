import {
  CrossDeskSignaling,
  parseIceConfiguration,
  type SignalingLogin,
} from "./crossdeskSignaling";

// Vite 开发态诊断开关；不引入 vite/client 类型，避免影响生产类型检查。
const DEV_DIAGNOSTICS = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV,
);

// CrossDesk 控制协议，与 desktop/libs/wire/include/remote_action.h 保持一致。
const ControlType = {
  mouse: 0,
  keyboard: 1,
  audioCapture: 2,
  hostInformation: 3,
  displayId: 4,
  serviceCommand: 6,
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
  bitrateKbps: number;
  rttMs: number;
  lossPercent: number;
  width: number;
  height: number;
  decoder: string;
  route: "direct" | "relay" | "-";
  // 累计解码帧数：用于判断画面是否真的停止更新（帧率瞬时为 0 不算卡住）。
  decodedFrames: number;
  // 被控端上报的发送侧状态（每 2 秒一次），用于区分静止重发与真卡住。
  video?: VideoStatus;
}

export interface VideoStatus {
  sentFps: number; // 被控端实际编码送出的帧率
  freshFps: number; // 内容真正变化的帧率；0 表示静止画面
  targetKbps: number; // 自适应后的目标码率
  actualKbps: number; // 窗口内实际发送码率
  dropped: number; // 窗口内发送侧丢帧数
  captureOk: boolean;
  encoderOk: boolean;
  width: number;
  height: number;
  monitor: number;
  lastError: string;
  at: number; // performance.now()，用于判断状态上报是否超时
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
  status: FileTransferStatus;
  detail?: string;
  remotePath?: string;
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
  onClipboard?(text: string): void;
  onCursor?(cursor: { visible: boolean; shape: string }): void;
  onFileTransfers?(transfers: FileTransferView[]): void;
  // 收到会话恢复票据（session_ticket）时回调，用于写入 sessionStorage。
  onResume?(transmissionId: string, token: string): void;
}

// file 通道二进制分块：与 core/wire/file_chunk.h 保持一致。
const CHUNK_MAGIC = 0x4f444643;
const CHUNK_HEADER_SIZE = 28;
const CHUNK_SIZE = 16 * 1024;
const SEND_WINDOW = 1024 * 1024;
const ACK_THRESHOLD = 256 * 1024;
const BUFFER_LIMIT = 512 * 1024;
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024;

interface UploadState {
  file: File;
  dir: string;
  sent: number;
  acked: number;
  accepted: boolean;
  cancelled: boolean;
  pumping: boolean;
}

interface IncomingDownload {
  name: string;
  total: number;
  received: number;
  lastAck: number;
  chunks: Uint8Array[];
}

export class RemoteSession {
  private signaling?: CrossDeskSignaling;
  private pc?: RTCPeerConnection;
  // 服务端下发的 TURN/STUN（登录消息或 offer 中的 ice / turn）。
  private iceServers: RTCIceServer[] = [];
  private control?: RTCDataChannel;
  private motion?: RTCDataChannel;
  private file?: RTCDataChannel;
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
  // CrossDesk 输入协议：确认升级后每条输入都带 epoch/seq 屏障。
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
  private seq = 0;
  // 键位 code → Windows 虚拟键值，用于释放按键和组合键。
  private keysDown = new Map<string, number>();
  private acceptTimer?: number;
  private lastStats?: { bytes: number; frames: number; at: number };
  private lastVideoStatus?: VideoStatus;
  private pendingDirs = new Map<
    number,
    { resolve: (value: RemoteListing) => void; reject: (error: Error) => void }
  >();
  private transfers = new Map<number, FileTransferView>();
  private uploads = new Map<number, UploadState>();
  private downloads = new Map<number, IncomingDownload>();
  private nextTransferId = Math.floor(Math.random() * 0x7fffffff) + 1;

  constructor(
    private readonly url: string,
    private readonly handlers: SessionHandlers,
  ) {}

  async connect(): Promise<void> {
    const signaling = new CrossDeskSignaling(this.url, {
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

  // CrossDesk 键盘值是 Windows 虚拟键码；官方 Web 端直接使用 event.keyCode，
  // 因此由调用方透传，组合键则显式给出键值。
  sendKey(code: string, down: boolean, keyValue?: number): boolean {
    let vk = keyValue ?? 0;
    if (down) {
      if (!vk) return false;
      // 重复 keydown 也要转发，目标系统才会持续产生自动重复。
      this.keysDown.set(code, vk);
    } else {
      const pressed = this.keysDown.get(code);
      if (pressed === undefined) {
        if (!vk) return false;
      } else {
        vk = pressed;
        this.keysDown.delete(code);
      }
    }
    this.sendInput({
      type: ControlType.keyboard,
      keyboard: { key_value: vk, flag: down ? 0 : 1 },
    });
    return true;
  }

  // 可打印字符走 Unicode 文本注入，绕开被控端输入法：
  // 直接用扫描码注入时，被控端若开着中文输入法，字母会被拼音组合窗口吞掉。
  sendText(text: string): void {
    if (!text || !this.hostSupportsTextInput) return;
    this.sendInput({ type: ControlType.textInput, text });
  }

  sendMouse(
    action: string,
    x: number,
    y: number,
    extra?: { delta?: number },
  ): void {
    const flag = MOUSE_FLAG_BY_NAME[action];
    if (flag === undefined) return;
    // 被控端按滚轮刻度处理：正值向上，一格为 ±1。
    const scroll =
      flag === MouseFlag.wheelVertical ? Math.sign(-(extra?.delta ?? 0)) : 0;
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
    for (const [code, vk] of Array.from(this.keysDown)) {
      this.keysDown.delete(code);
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
    this.sendInput({
      type: ControlType.privacyCommand,
      privacy_command: { flag: enabled ? 1 : 2, block_local_input: false },
    });
  }

  // quality: 0 低 / 1 中 / 2 高；frameRate 必须是 30/60/120/144。
  setVideoSettings(quality: number, frameRate: number): void {
    if (!this.hostSupportsVideoSettings) return;
    const rate = this.hostSupportsHighFrameRate
      ? frameRate
      : Math.min(frameRate, 60);
    this.videoRequestId = (this.videoRequestId + 1) >>> 0;
    this.sendInput({
      type: ControlType.videoSettings,
      video_settings: {
        quality,
        frame_rate: rate,
        preference: 1,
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

  sendClipboard(text: string): void {
    this.sendControl({ t: "clipboard_set", seq: ++this.seq, text });
  }

  // ------------------------------------------------------------ 文件

  listDirectory(path: string): Promise<RemoteListing> {
    const requestId = ++this.seq;
    return new Promise<RemoteListing>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pendingDirs.delete(requestId);
        reject(new Error("目录请求超时"));
      }, 12000);
      this.pendingDirs.set(requestId, {
        resolve: (value) => {
          window.clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      });
      this.sendControl({
        t: "dir_list",
        seq: ++this.seq,
        request_id: requestId,
        path,
      });
    });
  }

  // dir 为远端绝对目录；文件按 16KB 分块经 file 通道上传。
  uploadFile(file: File, dir: string): void {
    const id = this.allocateTransferId();
    this.transfers.set(id, {
      id,
      direction: "upload",
      name: file.name,
      size: file.size,
      bytes: 0,
      status: "connecting",
    });
    this.uploads.set(id, {
      file,
      dir,
      sent: 0,
      acked: 0,
      accepted: false,
      cancelled: false,
      pumping: false,
    });
    this.emitTransfers();
    this.sendControl({
      t: "file_offer",
      seq: ++this.seq,
      request_id: id,
      transfer_id: id,
      name: file.name,
      size: file.size,
      dir,
      direction: "upload",
    });
  }

  downloadFile(path: string, name: string): void {
    const id = this.allocateTransferId();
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
    this.sendControl({
      t: "file_request",
      seq: ++this.seq,
      request_id: id,
      transfer_id: id,
      path,
    });
  }

  cancelTransfer(id: number): void {
    const upload = this.uploads.get(id);
    if (upload) {
      upload.cancelled = true;
      this.uploads.delete(id);
    }
    this.downloads.delete(id);
    this.sendControl({
      t: "file_cancel",
      seq: ++this.seq,
      transfer_id: id,
      reason: "user",
    });
    this.finishTransfer(id, "cancelled", "已取消");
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
    this.transfers.set(id, { ...current, ...patch });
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
    this.downloads.delete(id);
    this.finishTransfer(id, "failed", detail);
  }

  private async pumpUpload(id: number): Promise<void> {
    const state = this.uploads.get(id);
    const view = this.transfers.get(id);
    if (!state || !view || state.pumping || state.cancelled || !state.accepted) {
      return;
    }
    state.pumping = true;
    try {
      while (!state.cancelled && state.sent < state.file.size) {
        if (state.sent - state.acked >= SEND_WINDOW) break; // 等接收端 ACK
        const channel = this.file;
        if (!channel || channel.readyState !== "open") {
          throw new Error("文件通道未就绪");
        }
        if (channel.bufferedAmount > BUFFER_LIMIT) {
          await new Promise((resolve) => window.setTimeout(resolve, 8));
          continue;
        }
        const end = Math.min(state.file.size, state.sent + CHUNK_SIZE);
        const payload = await state.file.slice(state.sent, end).arrayBuffer();
        if (state.cancelled) return;
        const packet = new ArrayBuffer(CHUNK_HEADER_SIZE + payload.byteLength);
        const header = new DataView(packet);
        header.setUint32(0, CHUNK_MAGIC, true);
        header.setUint32(4, id, true);
        header.setBigUint64(8, BigInt(state.sent), true);
        header.setBigUint64(16, BigInt(state.file.size), true);
        header.setUint32(24, payload.byteLength, true);
        new Uint8Array(packet, CHUNK_HEADER_SIZE).set(new Uint8Array(payload));
        channel.send(packet);
        state.sent += payload.byteLength;
        this.updateTransfer(id, { bytes: state.sent, status: "running" });
      }
    } catch (error) {
      this.failTransfer(
        id,
        error instanceof Error ? error.message : "发送失败",
      );
      this.sendControl({
        t: "file_cancel",
        seq: ++this.seq,
        transfer_id: id,
        reason: "send failed",
      });
    } finally {
      state.pumping = false;
    }
  }

  private onFileChunk(raw: unknown): void {
    if (!(raw instanceof ArrayBuffer) || raw.byteLength < CHUNK_HEADER_SIZE) {
      return;
    }
    const header = new DataView(raw);
    if (header.getUint32(0, true) !== CHUNK_MAGIC) return;
    const id = header.getUint32(4, true);
    const offset = Number(header.getBigUint64(8, true));
    const total = Number(header.getBigUint64(16, true));
    const size = header.getUint32(24, true);
    if (raw.byteLength !== CHUNK_HEADER_SIZE + size) return;
    const state = this.downloads.get(id);
    if (!state) return;
    if (total !== state.total || offset !== state.received) {
      this.downloads.delete(id);
      this.sendControl({
        t: "file_cancel",
        seq: ++this.seq,
        transfer_id: id,
        reason: "invalid chunk",
      });
      this.finishTransfer(id, "failed", "数据校验失败");
      return;
    }
    if (size > 0) {
      state.chunks.push(new Uint8Array(raw.slice(CHUNK_HEADER_SIZE)));
      state.received += size;
    }
    this.updateTransfer(id, { bytes: state.received, status: "running" });
    if (state.received >= state.total) {
      this.finalizeDownload(id);
      return;
    }
    if (state.received - state.lastAck >= ACK_THRESHOLD) {
      state.lastAck = state.received;
      this.sendControl({
        t: "file_ack",
        seq: ++this.seq,
        transfer_id: id,
        bytes: state.received,
      });
    }
  }

  private finalizeDownload(id: number): void {
    const state = this.downloads.get(id);
    if (!state) return;
    this.downloads.delete(id);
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
    this.sendControl({ t: "file_ack", seq: ++this.seq, transfer_id: id, bytes: state.total });
    this.sendControl({ t: "file_result", seq: ++this.seq, transfer_id: id, ok: true });
    this.updateTransfer(id, {
      bytes: state.total,
      status: "completed",
      detail: "已保存到下载目录",
    });
  }

  async getStats(): Promise<SessionStats | undefined> {
    if (!this.pc) return undefined;
    let report: RTCStatsReport;
    try {
      report = await this.pc.getStats();
    } catch {
      return undefined;
    }

    let inbound: any;
    let pair: any;
    const candidates = new Map<string, any>();
    const codecs = new Map<string, any>();
    report.forEach((entry: any) => {
      if (entry.type === "inbound-rtp" && entry.kind === "video") inbound = entry;
      if (
        entry.type === "candidate-pair" &&
        entry.state === "succeeded" &&
        (entry.nominated || !pair)
      ) {
        pair = entry;
      }
      if (entry.type === "local-candidate") candidates.set(entry.id, entry);
      if (entry.type === "codec") codecs.set(entry.id, entry);
    });
    if (!inbound) return undefined;

    const now = performance.now();
    const bytes = Number(inbound.bytesReceived ?? 0);
    const frames = Number(inbound.framesDecoded ?? 0);
    const previous = this.lastStats;
    let fps = Number(inbound.framesPerSecond ?? 0);
    let bitrateKbps = 0;
    if (previous && now > previous.at) {
      const delta = now - previous.at;
      bitrateKbps = Math.max(0, ((bytes - previous.bytes) * 8) / delta);
      if (!fps) fps = Math.max(0, ((frames - previous.frames) * 1000) / delta);
    }
    this.lastStats = { bytes, frames, at: now };

    const lost = Number(inbound.packetsLost ?? 0);
    const received = Number(inbound.packetsReceived ?? 0);
    const total = lost + received;
    const local = pair ? candidates.get(pair.localCandidateId) : undefined;
    const codec = codecs.get(inbound.codecId);
    const decoder =
      String(inbound.decoderImplementation ?? "").trim() ||
      String(codec?.mimeType ?? "").replace("video/", "").toUpperCase() ||
      "H264";
    const rttMs = pair?.currentRoundTripTime
      ? Math.round(pair.currentRoundTripTime * 1000)
      : 0;
    const roundedFps = Math.round(fps);
    const roundedKbps = Math.round(bitrateKbps);

    return {
      fps: roundedFps,
      bitrateKbps: roundedKbps,
      rttMs,
      lossPercent: total > 0 ? Math.round((lost / total) * 1000) / 10 : 0,
      width: Number(inbound.frameWidth ?? 0),
      height: Number(inbound.frameHeight ?? 0),
      decoder,
      route: local ? (local.candidateType === "relay" ? "relay" : "direct") : "-",
      decodedFrames: Math.round(frames),
      video: this.lastVideoStatus,
    };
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
    } else if (message.t === "clipboard_update") {
      const text = String(message.text ?? "");
      if (text) this.handlers.onClipboard?.(text);
    } else if (message.t === "video_status") {
      this.lastVideoStatus = {
        sentFps: Number(message.sent_fps ?? 0),
        freshFps: Number(message.fresh_fps ?? 0),
        targetKbps: Number(message.target_kbps ?? 0),
        actualKbps: Number(message.actual_kbps ?? 0),
        dropped: Number(message.dropped ?? 0),
        captureOk: message.capture_ok !== false,
        encoderOk: message.encoder_ok !== false,
        width: Number(message.width ?? 0),
        height: Number(message.height ?? 0),
        monitor: Number(message.monitor ?? -1),
        lastError: String(message.last_error ?? ""),
        at: performance.now(),
      };
    } else if (message.t === "cursor") {
      this.handlers.onCursor?.({
        visible: message.visible !== false,
        shape: String(message.shape ?? "arrow"),
      });
    } else if (message.t === "clipboard_result" && !message.ok) {
      this.handlers.onNotice?.(
        `远端剪贴板写入失败：${message.reason ?? "未知原因"}`,
      );
    } else if (message.t === "sas_result" && !message.ok) {
      this.handlers.onNotice?.(
        `安全组合键发送失败：${message.reason ?? "需要被控端以系统服务运行"}`,
      );
    } else if (message.t === "dir_result") {
      this.onDirResult(message);
    } else if (message.t === "file_offer") {
      this.onFileOffer(message);
    } else if (message.t === "file_accept") {
      this.onFileAccept(message);
    } else if (message.t === "file_ack") {
      const id = Number(message.transfer_id ?? 0);
      const state = this.uploads.get(id);
      if (state) {
        state.acked = Math.min(Number(message.bytes ?? 0), state.sent);
        void this.pumpUpload(id);
      }
    } else if (message.t === "file_result") {
      const id = Number(message.transfer_id ?? 0);
      this.uploads.delete(id);
      if (message.ok) {
        this.updateTransfer(id, {
          status: "completed",
          bytes: this.transfers.get(id)?.size ?? 0,
          detail: message.path ? `已保存到 ${message.path}` : "传输完成",
        });
      } else {
        this.finishTransfer(id, "failed", String(message.reason ?? "传输失败"));
      }
    } else if (message.t === "file_cancel") {
      const id = Number(message.transfer_id ?? 0);
      if (this.downloads.delete(id)) {
        this.finishTransfer(id, "failed", "远端已取消");
      } else {
        this.uploads.delete(id);
        this.finishTransfer(id, "failed", String(message.reason ?? "远端已取消"));
      }
    }
  }

  private onDirResult(message: Record<string, any>): void {
    const requestId = Number(message.request_id ?? 0);
    const pending = this.pendingDirs.get(requestId);
    if (!pending) return;
    this.pendingDirs.delete(requestId);
    if (!message.ok) {
      pending.reject(
        new Error(String(message.error ?? "无法读取目录")),
      );
      return;
    }
    const entries: RemoteFileEntry[] = Array.isArray(message.entries)
      ? message.entries.map((entry: Record<string, any>) => ({
          name: String(entry.name ?? ""),
          directory: Boolean(entry.directory),
          link: Boolean(entry.link),
          size: Number(entry.size ?? 0),
          mtimeMs: Number(entry.mtime_ms ?? 0),
        }))
      : [];
    pending.resolve({
      path: String(message.path ?? ""),
      parent: String(message.parent ?? ""),
      entries,
    });
  }

  private onFileOffer(message: Record<string, any>): void {
    if (message.direction !== "download") return;
    const id = Number(message.transfer_id ?? 0);
    const name = String(message.name ?? "download");
    const size = Number(message.size ?? 0);
    const total = Number.isFinite(size) && size >= 0 ? size : 0;
    if (total > MAX_DOWNLOAD_BYTES) {
      this.sendControl({
        t: "file_cancel",
        seq: ++this.seq,
        transfer_id: id,
        reason: "文件过大",
      });
      this.transfers.set(id, {
        id,
        direction: "download",
        name,
        size: total,
        bytes: 0,
        status: "failed",
        detail: "文件超过 1GB，暂不支持直接下载",
      });
      this.emitTransfers();
      return;
    }
    this.transfers.set(id, {
      id,
      direction: "download",
      name,
      size: total,
      bytes: 0,
      status: "running",
    });
    this.downloads.set(id, {
      name,
      total,
      received: 0,
      lastAck: 0,
      chunks: [],
    });
    this.emitTransfers();
    this.sendControl({
      t: "file_accept",
      seq: ++this.seq,
      transfer_id: id,
      ok: true,
    });
    if (total === 0) this.finalizeDownload(id);
  }

  private onFileAccept(message: Record<string, any>): void {
    const id = Number(message.transfer_id ?? 0);
    const state = this.uploads.get(id);
    if (!state) return;
    if (!message.ok) {
      this.failTransfer(id, String(message.reason ?? "远端拒绝接收"));
      return;
    }
    state.accepted = true;
    if (message.name) {
      this.updateTransfer(id, { name: String(message.name) });
    }
    this.updateTransfer(id, { status: "running" });
    if (state.file.size === 0) {
      // 0 字节文件由远端直接回 file_result。
      return;
    }
    void this.pumpUpload(id);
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
      case "turn_credentials":
        if (message.status !== "success") {
          console.warn(
            "[turn] 动态 TURN 凭据刷新失败：",
            message.reason ?? "未知错误",
          );
        }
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
        // CrossDesk 每个显示器一条视频轨道，按 m-line 顺序对应显示器序号。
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
          // 通知被控端升级输入路由；它随后创建不可靠的鼠标移动通道。
          try {
            channel.send(JSON.stringify({ type: "web_qos_hello", version: 1 }));
          } catch {
            // 旧主机不支持握手时保持无 epoch 的兼容发送。
          }
          this.queryPrivacy();
        };
        channel.addEventListener("open", opened);
        if (channel.readyState === "open") opened();
      } else if (label === "crossdesk-input-v1") {
        // 鼠标移动走独立不可靠通道，不阻塞按键与点击。
        this.motion = channel;
        this.inputProtocol = true;
        if (DEV_DIAGNOSTICS) console.info("[odesk] motion channel ready");
      } else if (label === "file") {
        this.file = channel;
        channel.binaryType = "arraybuffer";
        channel.onmessage = (event) => this.onFileChunk(event.data);
        channel.onclose = () => {
          for (const id of Array.from(this.uploads.keys())) {
            this.failTransfer(id, "文件通道已关闭");
          }
          for (const id of Array.from(this.downloads.keys())) {
            this.failTransfer(id, "文件通道已关闭");
          }
        };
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

  // 可靠流输入：升级为 CrossDesk 输入协议后，每条动作都要推进 epoch/seq，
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
    this.videoTrack = undefined;
    this.videoStreams = [];
    this.clearPendingMotion();
    this.inputProtocol = false;
    this.inputEpoch = 0;
    this.inputSequence = 0;
    this.lastVideoStatus = undefined;
    this.keysDown.clear();
    this.hostSupportsPrivacy = false;
    this.privacyQueried = false;
    for (const pending of this.pendingDirs.values()) {
      pending.reject(new Error("连接已结束"));
    }
    this.pendingDirs.clear();
    for (const id of Array.from(this.uploads.keys())) {
      this.failTransfer(id, "连接已结束");
    }
    for (const id of Array.from(this.downloads.keys())) {
      this.failTransfer(id, "连接已结束");
    }
    this.pendingCandidates = [];
    this.pc?.close();
    this.pc = undefined;
  }
}
