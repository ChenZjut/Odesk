// CrossDesk 信令协议客户端：负责 WebSocket 连接、登录、心跳与自动重连。
// 会话层（RemoteSession）只处理 join/offer/answer/ticket 等业务消息。

export type SignalingState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected";

export interface SignalingLogin {
  // 服务端分配的控制端 ID（临时控制器形如 web-xxxx）。
  clientId: string;
  // 完整登录身份；重连时原样作为 user_id 发回，可能带 @password。
  identity: string;
  heartbeatSeconds: number;
  // 登录消息下发的 ICE 配置；没有时沿用旧配置。
  iceServers?: RTCIceServer[];
}

export interface SignalingHandlers {
  onState(state: SignalingState): void;
  // 每次登录成功都会回调（含重连成功后），会话层据此决定是否重新 join。
  onLogin(login: SignalingLogin): void;
  onMessage(message: Record<string, unknown>): void;
  // 登录被拒绝或重连次数耗尽；调用方负责结束会话。
  onLost(reason: string): void;
}

const HEARTBEAT_INTERVAL_MS = 3000;
const HEARTBEAT_TIMEOUT_MS = 10000;
const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 30000;
const RECONNECT_MAX_ATTEMPTS = 8;
const LOGIN_TIMEOUT_MS = 8000;

const TRANSIENT_LOGIN_ERRORS = new Set([
  "CREDENTIAL_SERVICE_BUSY",
  "CREDENTIAL_RATE_LIMITED",
  "AUTHENTICATION_THROTTLED",
]);

// 解析 CrossDesk 的 ice 配置（version: 1，servers 数组）。
// 任何一项非法都整体丢弃，避免混用多次连接尝试的凭据。
export function parseIceConfiguration(
  source: unknown,
): RTCIceServer[] | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return null;
  }
  const ice = source as Record<string, unknown>;
  if (
    ice.version !== 1 ||
    !Array.isArray(ice.servers) ||
    ice.servers.length > 16
  ) {
    return null;
  }
  const servers: RTCIceServer[] = [];
  for (const entry of ice.servers) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return null;
    }
    const item = entry as Record<string, unknown>;
    const urls = typeof item.urls === "string" ? [item.urls] : item.urls;
    if (!Array.isArray(urls) || urls.length === 0) return null;
    if (!urls.every((url): url is string => typeof url === "string")) {
      return null;
    }
    const server: RTCIceServer = { urls };
    if (typeof item.username === "string" && item.username) {
      server.username = item.username;
    }
    if (typeof item.credential === "string" && item.credential) {
      server.credential = item.credential;
    }
    servers.push(server);
  }
  return servers;
}

// 兼容旧版 turn 字段（host/port/username/password/expires_at）。
export function parseTurnCredentials(turn: unknown): RTCIceServer | null {
  if (!turn || typeof turn !== "object" || Array.isArray(turn)) return null;
  const item = turn as Record<string, unknown>;
  const host = typeof item.host === "string" ? item.host.trim() : "";
  const port = item.port;
  const username = typeof item.username === "string" ? item.username : "";
  const password = typeof item.password === "string" ? item.password : "";
  const expiresAt = item.expires_at;
  if (
    !host ||
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !username ||
    !password
  ) {
    return null;
  }
  if (typeof expiresAt === "number" && expiresAt * 1000 <= Date.now()) {
    return null;
  }
  const urlHost = host.includes(":") ? `[${host}]` : host;
  return {
    urls: [
      `turn:${urlHost}:${port}?transport=udp`,
      `turn:${urlHost}:${port}?transport=tcp`,
    ],
    username,
    credential: password,
  };
}

export class CrossDeskSignaling {
  private ws?: WebSocket;
  private identity = "web";
  private isLoggedIn = false;
  private loggedInOnce = false;
  private intentional = false;
  private loginRejected = false;
  private reconnectAttempt = 0;
  private retryAfterMs = 0;
  private reconnectTimer?: number;
  private heartbeatTimer?: number;
  private loginTimer?: number;
  private lastPongAt = 0;
  private socketGeneration = 0;
  private connectResolve?: () => void;
  private connectReject?: (error: Error) => void;
  private connectSettled = false;

  constructor(
    private readonly url: string,
    private readonly handlers: SignalingHandlers,
    initialIdentity?: string | null,
  ) {
    if (initialIdentity) this.identity = initialIdentity;
  }

  get loggedIn(): boolean {
    return this.isLoggedIn;
  }

  connect(): Promise<void> {
    if (this.connectSettled && this.isLoggedIn) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectSettled = false;
      this.intentional = false;
      this.loginRejected = false;
      this.reconnectAttempt = 0;
      this.openSocket(false);
    });
  }

  send(message: Record<string, unknown>): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }

  close(): void {
    this.intentional = true;
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.stopHeartbeat();
    if (this.loginTimer) window.clearTimeout(this.loginTimer);
    this.loginTimer = undefined;
    const socket = this.ws;
    this.ws = undefined;
    this.isLoggedIn = false;
    if (socket) {
      try {
        socket.close();
      } catch {
        // 已关闭时忽略。
      }
    }
    this.handlers.onState("disconnected");
  }

  private openSocket(isReconnect: boolean): void {
    const previous = this.ws;
    if (previous) {
      this.ws = undefined;
      try {
        previous.close();
      } catch {
        // 已关闭时忽略。
      }
    }

    const generation = ++this.socketGeneration;
    this.handlers.onState(isReconnect ? "reconnecting" : "connecting");

    let socket: WebSocket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (socket !== this.ws || generation !== this.socketGeneration) return;
      this.lastPongAt = Date.now();
      this.sendLogin();
      this.startHeartbeat();
      if (this.loginTimer) window.clearTimeout(this.loginTimer);
      this.loginTimer = window.setTimeout(() => {
        this.loginTimer = undefined;
        if (socket === this.ws && !this.isLoggedIn) {
          this.triggerReconnect();
        }
      }, LOGIN_TIMEOUT_MS);
    };

    socket.onmessage = (event) => {
      if (socket !== this.ws || generation !== this.socketGeneration) return;
      if (typeof event.data !== "string") return;
      let message: Record<string, any>;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message || typeof message.type !== "string") return;
      if (message.type === "pong") {
        this.lastPongAt = Date.now();
        return;
      }
      if (message.type === "login") {
        this.onLoginMessage(message);
        return;
      }
      this.handlers.onMessage(message);
    };

    socket.onclose = () => {
      if (socket !== this.ws || generation !== this.socketGeneration) return;
      this.ws = undefined;
      this.isLoggedIn = false;
      this.stopHeartbeat();
      if (this.loginTimer) window.clearTimeout(this.loginTimer);
      this.loginTimer = undefined;
      if (this.intentional || this.loginRejected) {
        this.handlers.onState("disconnected");
        return;
      }
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // 浏览器随后会触发 close；这里只兜底关闭，避免个别环境不回调 close。
      if (socket === this.ws && generation === this.socketGeneration) {
        try {
          socket.close();
        } catch {
          // 已关闭时忽略。
        }
      }
    };
  }

  private sendLogin(): void {
    this.send({
      type: "login",
      user_id: this.identity,
      session_resume_version: 1,
      heartbeat_version: 1,
      heartbeat_profile: "web",
      join_delivery_version: 1,
      ice_config_version: 1,
    });
  }

  private onLoginMessage(message: Record<string, any>): void {
    if (message.status === "fail") {
      const code =
        typeof message.error_code === "string" ? message.error_code : "";
      if (TRANSIENT_LOGIN_ERRORS.has(code)) {
        this.retryAfterMs =
          Math.min(900, Math.max(1, Number(message.retry_after) || 1)) * 1000;
        this.scheduleReconnect();
        return;
      }
      this.loginRejected = true;
      this.stopHeartbeat();
      if (this.loginTimer) window.clearTimeout(this.loginTimer);
      this.loginTimer = undefined;
      const reason =
        code === "DEVICE_KEY_REQUIRED"
          ? "信令登录被拒绝：设备密钥认证失败"
          : "信令登录被拒绝，请检查服务端配置";
      this.handlers.onState("disconnected");
      this.failConnect(new Error(reason));
      this.ws?.close();
      this.handlers.onLost(reason);
      return;
    }

    const userId =
      typeof message.user_id === "string" ? message.user_id.trim() : "";
    if (!userId) return;

    this.isLoggedIn = true;
    this.loggedInOnce = true;
    this.identity = userId;
    this.reconnectAttempt = 0;
    this.retryAfterMs = 0;
    if (this.loginTimer) window.clearTimeout(this.loginTimer);
    this.loginTimer = undefined;

    this.handlers.onState("connected");
    this.handlers.onLogin({
      clientId: userId.split("@")[0],
      identity: userId,
      heartbeatSeconds:
        typeof message.heartbeat_seconds === "number"
          ? message.heartbeat_seconds
          : 20,
      iceServers: this.resolveIceServers(message),
    });
    this.settleConnect();
  }

  private resolveIceServers(
    message: Record<string, any>,
  ): RTCIceServer[] | undefined {
    if (Object.prototype.hasOwnProperty.call(message, "ice")) {
      const parsed = parseIceConfiguration(message.ice);
      if (parsed) return parsed;
    }
    if (Object.prototype.hasOwnProperty.call(message, "turn")) {
      const turn = parseTurnCredentials(message.turn);
      if (turn) return [turn];
    }
    return undefined;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (!this.isLoggedIn) return;
      this.send({ type: "ping", ts: Date.now() });
      if (Date.now() - this.lastPongAt > HEARTBEAT_TIMEOUT_MS) {
        this.triggerReconnect();
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (!this.heartbeatTimer) return;
    window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = undefined;
  }

  private triggerReconnect(): void {
    const socket = this.ws;
    if (!socket) {
      this.scheduleReconnect();
      return;
    }
    try {
      socket.close();
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.intentional || this.loginRejected || this.reconnectTimer) return;
    this.stopHeartbeat();

    // 首次连接就失败时不再无限重试，直接把错误返回给连接页。
    if (!this.loggedInOnce) {
      this.handlers.onState("disconnected");
      this.failConnect(new Error("无法连接信令服务器"));
      return;
    }

    if (this.reconnectAttempt >= RECONNECT_MAX_ATTEMPTS) {
      this.isLoggedIn = false;
      this.handlers.onState("disconnected");
      this.handlers.onLost("信令连接已断开，请检查服务端是否在线");
      return;
    }

    this.reconnectAttempt += 1;
    const base = Math.max(
      this.retryAfterMs,
      Math.min(
        RECONNECT_MAX_MS,
        RECONNECT_BASE_MS * 2 ** (this.reconnectAttempt - 1),
      ),
    );
    this.retryAfterMs = 0;
    const delay = Math.round(base * (1 + Math.random() * 0.25));
    this.handlers.onState("reconnecting");
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      this.openSocket(true);
    }, delay);
  }

  private settleConnect(): void {
    if (this.connectSettled) return;
    this.connectSettled = true;
    this.connectResolve?.();
    this.connectResolve = undefined;
    this.connectReject = undefined;
  }

  private failConnect(error: Error): void {
    if (this.connectSettled) return;
    this.connectSettled = true;
    this.connectReject?.(error);
    this.connectResolve = undefined;
    this.connectReject = undefined;
  }
}
