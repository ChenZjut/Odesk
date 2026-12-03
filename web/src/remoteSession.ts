import { EXTENDED_CODES, SCAN_CODES } from "./scanCodes";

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
  // 收到会话恢复凭据（session_accept）时回调，用于写入 sessionStorage。
  onResume?(sessionId: string, token: string): void;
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

const ERROR_TEXT: Record<string, string> = {
  DEVICE_OFFLINE: "设备不在线",
  BUSY: "该设备正在进行其他会话",
  PASSWORD_WRONG: "密码错误",
  RATE_LIMITED: "密码尝试过于频繁，请稍后重试",
  PASSWORD_INVALID: "密码格式不正确",
  INVALID_TARGET: "设备 ID 无效",
  NOT_LOGGED_IN: "尚未登录信令服务",
  HOST_LEFT: "被控端已断开",
  CONTROLLER_LEFT: "控制端已断开",
  PROTOCOL_ERROR: "协议错误",
};

// crypto.randomUUID 只在安全上下文（https / localhost）可用，局域网 http 访问会缺失。
function NewRequestId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class RemoteSession {
  private ws?: WebSocket;
  private pc?: RTCPeerConnection;
  // 服务端下发的 TURN/STUN（login_result.turn 或 turn_credentials）。
  private iceServers: RTCIceServer[] = [];
  private control?: RTCDataChannel;
  private motion?: RTCDataChannel;
  private file?: RTCDataChannel;
  private sessionId?: string;
  private resumeToken?: string;
  private seq = 0;
  private keysDown = new Set<string>();
  private pingTimer?: number;
  private acceptTimer?: number;
  private intentionalClose = false;
  private loginResolve?: () => void;
  private loginReject?: (error: Error) => void;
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
    const login = new Promise<void>((resolve, reject) => {
      this.loginResolve = resolve;
      this.loginReject = reject;
    });

    const ws = new WebSocket(this.url);
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("信令连接超时")),
        8000,
      );
      ws.onopen = () => {
        window.clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("无法连接信令服务器"));
      };
    });

    ws.onmessage = (event) => this.onMessage(event.data as string);
    ws.onclose = () => this.onSocketClosed();
    this.handlers.onState("signaling");
    this.send({
      type: "login",
      v: 1,
      client: { tag: "web", version: "0.1.0", platform: "browser" },
    });

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error("登录信令服务超时")),
        8000,
      );
      login.then(
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        (error) => {
          window.clearTimeout(timer);
          reject(error);
        },
      );
    });

    this.pingTimer = window.setInterval(
      () => this.send({ type: "ping", v: 1, ts: Date.now() }),
      15000,
    );
  }

  request(targetId: string, password: string): void {
    this.handlers.onState("waiting");
    this.send({
      type: "session_request",
      v: 1,
      request_id: NewRequestId(),
      target_id: targetId,
      password,
      controller: { tag: "web", version: "0.1.0", platform: "browser" },
    });
    this.acceptTimer = window.setTimeout(() => {
      this.handlers.onError("被控端未响应，请确认设备在线");
      this.handlers.onState("closed");
    }, 20000);
  }

  // 浏览器刷新后凭 sessionStorage 中的会话凭据接回同一会话，无需重新输入密码。
  resume(sessionId: string, token: string): void {
    this.handlers.onState("waiting");
    this.send({
      type: "session_resume",
      v: 1,
      request_id: NewRequestId(),
      session_id: sessionId,
      resume_token: token,
    });
    this.acceptTimer = window.setTimeout(() => {
      this.handlers.onError("会话恢复超时，请重新连接");
      this.handlers.onState("closed");
    }, 20000);
  }

  sendKey(code: string, down: boolean): boolean {
    const scan = SCAN_CODES[code];
    if (scan === undefined) return false;
    if (down) {
      // 重复 keydown 也要转发，目标系统才会持续产生自动重复。
      this.keysDown.add(code);
    } else {
      if (!this.keysDown.has(code)) return true;
      this.keysDown.delete(code);
    }
    this.sendControl({
      t: "key",
      code,
      state: down ? "down" : "up",
      scan,
      extended: EXTENDED_CODES.has(code),
      seq: ++this.seq,
    });
    return true;
  }

  // 可打印字符走 Unicode 文本注入，绕开被控端输入法：
  // 直接用扫描码注入时，被控端若开着中文输入法，字母会被拼音组合窗口吞掉。
  sendText(text: string): void {
    if (!text) return;
    this.sendControl({ t: "text", text, seq: ++this.seq });
  }

  sendMouse(
    action: string,
    x: number,
    y: number,
    extra?: { delta?: number },
  ): void {
    const message: Record<string, unknown> = {
      t: "mouse",
      action,
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      seq: ++this.seq,
    };
    if (extra?.delta !== undefined) message.delta = extra.delta;
    this.sendMotion(message);
  }

  releaseKeys(): void {
    for (const code of Array.from(this.keysDown)) this.sendKey(code, false);
  }

  setDisplay(id: number): void {
    this.sendControl({ t: "display_set", id, seq: ++this.seq });
  }

  setResolution(display: number, width: number, height: number): void {
    this.sendControl({
      t: "resolution_set",
      display,
      width,
      height,
      request_id: ++this.seq,
      seq: this.seq,
    });
  }

  setPrivacy(enabled: boolean): void {
    this.sendControl({
      t: "privacy_set",
      enabled,
      request_id: ++this.seq,
      seq: this.seq,
    });
  }

  setVideoSettings(fps: number, bitrateKbps: number): void {
    this.sendControl({
      t: "video_settings",
      codec: "h264",
      max_fps: fps,
      max_bitrate_kbps: bitrateKbps,
      degradation: "maintain_resolution",
      request_id: ++this.seq,
      seq: this.seq,
    });
  }

  // 组合键一次性按下并逆序释放，与用户真实按键状态解耦。
  sendCombo(codes: string[]): void {
    const entries = codes
      .map((code) => ({
        code,
        scan: SCAN_CODES[code],
        extended: EXTENDED_CODES.has(code),
      }))
      .filter((item) => item.scan !== undefined);
    for (const item of entries) {
      this.sendControl({
        t: "key",
        code: item.code,
        state: "down",
        scan: item.scan,
        extended: item.extended,
        seq: ++this.seq,
      });
    }
    for (const item of [...entries].reverse()) {
      this.sendControl({
        t: "key",
        code: item.code,
        state: "up",
        scan: item.scan,
        extended: item.extended,
        seq: ++this.seq,
      });
    }
  }

  // Ctrl+Alt+Del 无法用 SendInput 注入，需要被控端调用 SendSAS。
  requestSas(): void {
    this.sendControl({ t: "sas", seq: ++this.seq });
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

    // 每秒把接收侧实测质量回传被控端，驱动自适应码率与发送帧率。
    this.sendControl({
      t: "net_report",
      seq: ++this.seq,
      fps: roundedFps,
      kbps: roundedKbps,
      loss_percent: total > 0 ? (lost / total) * 100 : 0,
      rtt_ms: rttMs,
      jitter_ms: Math.round(Number(inbound.jitter ?? 0) * 1000),
    });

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
    this.intentionalClose = true;
    this.resumeToken = undefined;
    if (this.sessionId) {
      this.send({
        type: "session_end",
        v: 1,
        session_id: this.sessionId,
        reason: "user",
      });
    }
    this.closePeer();
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.ws?.close();
    this.handlers.onState("closed");
  }

  private onControl(raw: unknown): void {
    if (typeof raw !== "string") return;
    let message: Record<string, any>;
    try {
      message = JSON.parse(raw);
    } catch {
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

  private onMessage(raw: string): void {
    let message: Record<string, any>;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }

    switch (message.type) {
      case "login_result":
        if (message.success) {
          this.iceServers = this.parseIceServers(message.turn);
          if (this.iceServers.length > 0) {
            console.info(`[turn] ${this.iceServers.length} ICE server(s)`);
          }
          this.loginResolve?.();
        } else {
          this.loginReject?.(
            new Error(ERROR_TEXT[message.code] ?? "登录失败"),
          );
        }
        break;
      case "turn_credentials":
        this.iceServers = this.parseIceServers(message);
        break;
      case "session_accept":
        this.sessionId = message.session_id;
        this.resumeToken =
          typeof message.resume_token === "string"
            ? message.resume_token
            : undefined;
        if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
        if (this.resumeToken) {
          this.handlers.onResume?.(this.sessionId!, this.resumeToken);
        }
        this.handlers.onState("negotiating");
        break;
      case "session_resume_ok":
        if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
        this.sessionId = String(message.session_id ?? this.sessionId ?? "");
        this.handlers.onState("negotiating");
        break;
      case "offer":
        void this.onOffer(message);
        break;
      case "ice":
        if (this.pc && message.candidate) {
          void this.pc.addIceCandidate({
            candidate: message.candidate,
            sdpMid: message.mid ?? "0",
          });
        }
        break;
      case "session_reject": {
        // 服务端已明确拒绝（如 PASSWORD_REQUIRED），必须停掉等待计时器，
        // 否则 20 秒后旧会话的超时回调会把新连接/密码框覆盖掉。
        if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
        const code = message.code as string;
        const retryAfter = Number(message.retry_after ?? 0);
        const base = ERROR_TEXT[code] ?? "对方拒绝了连接";
        this.handlers.onError(
          code === "RATE_LIMITED" && retryAfter > 0
            ? `${base}（约 ${retryAfter} 秒后可再试）`
            : base,
          code,
        );
        this.handlers.onState("closed");
        break;
      }
      case "session_end":
        this.resumeToken = undefined;
        this.closePeer();
        this.handlers.onEnded("会话已结束");
        break;
      case "error":
        if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
        this.handlers.onError(
          ERROR_TEXT[message.code] ?? message.message ?? "服务端错误",
          message.code as string,
        );
        this.handlers.onState("closed");
        break;
      default:
        break;
    }
  }

  // 解析 {ice_servers:[{urls,username,credential}]}（login_result.turn 或 turn_credentials）。
  private parseIceServers(source: unknown): RTCIceServer[] {
    if (!source || typeof source !== "object") return [];
    const list = (source as { ice_servers?: unknown }).ice_servers;
    if (!Array.isArray(list)) return [];
    const servers: RTCIceServer[] = [];
    for (const entry of list) {
      if (!entry || typeof entry !== "object") continue;
      const urls = (entry as { urls?: unknown }).urls;
      if (typeof urls !== "string" && !Array.isArray(urls)) continue;
      const server: RTCIceServer = { urls: urls as string | string[] };
      const username = (entry as { username?: unknown }).username;
      const credential = (entry as { credential?: unknown }).credential;
      if (typeof username === "string") server.username = username;
      if (typeof credential === "string") server.credential = credential;
      servers.push(server);
    }
    return servers;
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
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.pc = pc;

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
        this.handlers.onStream(stream);
      }
    };
    pc.ondatachannel = (event) => {
      if (event.channel.label === "control") {
        this.control = event.channel;
        event.channel.onmessage = (message) => this.onControl(message.data);
        event.channel.onopen = () => {
          this.handlers.onState("connected");
        };
      } else if (event.channel.label === "motion") {
        // 鼠标移动走独立通道，不阻塞按键与剪贴板。
        this.motion = event.channel;
      } else if (event.channel.label === "file") {
        this.file = event.channel;
        event.channel.binaryType = "arraybuffer";
        event.channel.onmessage = (event) => this.onFileChunk(event.data);
        event.channel.onclose = () => {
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
      if (state === "connected" || state === "completed") {
        this.handlers.onState("connected");
      } else if (state === "failed") {
        this.handlers.onError("媒体连接失败，请检查网络");
        this.closePeer();
        this.handlers.onState("closed");
      }
    };
    // 被控端重启/断网时，ICE 往往先进入 disconnected 并停留很久；
    // 这里 3 秒不恢复就结束会话，避免前端一直停在最后一帧（例如旧的蓝色画面）。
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
        }, 3000);
      }
    };

    try {
      await pc.setRemoteDescription({ type: "offer", sdp: message.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.send({
        type: "answer",
        v: 1,
        session_id: this.sessionId,
        sdp: answer.sdp,
      });
    } catch {
      this.handlers.onError("媒体协商失败");
      this.handlers.onState("closed");
    }
  }

  private onSocketClosed(): void {
    if (this.intentionalClose) return;
    const active = this.sessionId !== undefined;
    this.closePeer();
    if (this.pingTimer) window.clearInterval(this.pingTimer);
    if (this.acceptTimer) window.clearTimeout(this.acceptTimer);
    this.handlers.onState("closed");
    if (active) {
      this.handlers.onEnded("与服务器的连接已断开");
    } else {
      this.handlers.onError("信令连接已断开，请检查服务端是否在线");
    }
  }

  private send(message: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  private sendControl(message: Record<string, unknown>): void {
    if (this.control?.readyState === "open") {
      this.control.send(JSON.stringify(message));
    }
  }

  private sendMotion(message: Record<string, unknown>): void {
    const channel =
      this.motion?.readyState === "open" ? this.motion : this.control;
    if (channel?.readyState === "open") {
      channel.send(JSON.stringify(message));
    }
  }

  private closePeer(): void {
    this.control = undefined;
    this.motion = undefined;
    this.file = undefined;
    this.lastVideoStatus = undefined;
    this.keysDown.clear();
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
    this.pc?.close();
    this.pc = undefined;
    this.sessionId = undefined;
  }
}
