// 与上游一致的流式下载：通过 Service Worker 把文件分块直接写入浏览器下载目录。
// 页面只负责按序推送分块，Service Worker 用 ReadableStream 生成附件响应。

const TIMEOUT = 30000;
const FAILURE = "浏览器下载已中断，请检查下载权限、存储空间后重新发送。";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
};

function workerURL(): string {
  return new URL("file_download_sw.js", document.baseURI).href;
}

let registration: Promise<ServiceWorker> | null = null;

async function getWorker(): Promise<ServiceWorker> {
  if (!registration) {
    const scope = new URL("./", document.baseURI).href;
    registration = navigator.serviceWorker
      .register(workerURL(), { scope, updateViaCache: "none" })
      .then(async (reg) => {
        if (reg.active?.state === "activated") return reg.active;
        const found = reg.installing || reg.waiting || reg.active;
        if (!found) throw new Error("Download worker unavailable");
        const worker: ServiceWorker = found;
        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(
            () => finish(new Error("Download worker timed out")),
            TIMEOUT,
          );
          const changed = () => {
            if (worker.state === "activated") finish();
            else if (worker.state === "redundant")
              finish(new Error("Download worker failed"));
          };
          function finish(error?: Error) {
            window.clearTimeout(timer);
            worker.removeEventListener("statechange", changed);
            if (error) reject(error);
            else resolve();
          }
          worker.addEventListener("statechange", changed);
          changed();
        });
        return worker;
      })
      .catch((error) => {
        registration = null;
        throw error;
      });
  }
  return registration;
}

function waitForControl(worker: ServiceWorker): Promise<void> {
  // 首次接收时激活可能早于 clients.claim() 生效，过早发起下载会绕过 Worker。
  return new Promise((resolve, reject) => {
    const changed = () => {
      if (navigator.serviceWorker.controller?.scriptURL === worker.scriptURL)
        finish();
    };
    const timer = window.setTimeout(
      () => finish(new Error("Download worker control timed out")),
      TIMEOUT,
    );
    function finish(error?: Error) {
      window.clearTimeout(timer);
      navigator.serviceWorker.removeEventListener("controllerchange", changed);
      if (error) reject(error);
      else resolve();
    }
    navigator.serviceWorker.addEventListener("controllerchange", changed);
    changed();
  });
}

export class FileDownloadWriter {
  static get supported(): boolean {
    return (
      window.isSecureContext &&
      ["https:", "http:"].includes(location.protocol) &&
      !!navigator.serviceWorker &&
      typeof MessageChannel === "function" &&
      typeof ReadableStream === "function"
    );
  }

  private pending = new Map<string | number, Pending>();
  private sequence = 0;
  private closed = false;
  private port: MessagePort | null = null;
  private frame: HTMLIFrameElement | null = null;

  private constructor(
    private readonly name: string,
    private readonly size: number,
  ) {}

  static async open(name: string, size: number): Promise<FileDownloadWriter> {
    const writer = new FileDownloadWriter(name, size);
    await writer.start();
    return writer;
  }

  private wait(key: string | number): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error(FAILURE));
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => this.fail(), TIMEOUT);
      this.pending.set(key, { resolve, reject, timer });
    });
  }

  private receive(message: { type?: string; sequence?: number; url?: string }) {
    if (message?.type === "error") {
      this.fail();
      return;
    }
    const key = message?.type === "ack" ? message.sequence! : message?.type!;
    const request = this.pending.get(key);
    if (!request) return;
    window.clearTimeout(request.timer);
    this.pending.delete(key);
    request.resolve(message);
  }

  private async start(): Promise<void> {
    try {
      if (!FileDownloadWriter.supported)
        throw new DOMException(
          "Streaming download unavailable",
          "NotSupportedError",
        );
      const worker = await getWorker();
      await waitForControl(worker);
      if (this.closed) throw new Error(FAILURE);
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.port.onmessage = (event) => this.receive(event.data);
      this.port.onmessageerror = () => this.fail();
      const token = crypto.randomUUID();
      const ready = this.wait("ready");
      try {
        worker.postMessage(
          {
            type: "open",
            version: 1,
            token,
            name: this.name,
            size: this.size,
          },
          [channel.port2],
        );
      } catch {
        this.fail();
      }
      const message = (await ready) as { url?: string };
      const scope = new URL("./", document.baseURI);
      const expected = new URL(`file-transfer-download/${token}`, scope).href;
      if (message.url !== expected || this.closed) throw new Error(FAILURE);
      const started = this.wait("started");
      // 用导航触发附件下载；download 属性会绕过 Service Worker 的流式响应。
      this.frame = document.createElement("iframe");
      this.frame.hidden = true;
      this.frame.src = expected;
      document.body.appendChild(this.frame);
      await started;
    } catch (error) {
      this.fail();
      throw error;
    }
  }

  private request(
    type: "chunk" | "end",
    data?: ArrayBuffer,
  ): Promise<unknown> {
    if (this.closed || !this.port)
      return Promise.reject(new Error(FAILURE));
    const sequence = ++this.sequence;
    const result = this.wait(sequence);
    try {
      this.port.postMessage({ type, sequence, data }, data ? [data] : []);
    } catch {
      this.fail();
    }
    return result;
  }

  write(bytes: Uint8Array): Promise<unknown> {
    return this.request("chunk", bytes.slice().buffer as ArrayBuffer);
  }

  async close(): Promise<void> {
    await this.request("end");
    this.closed = true;
    this.port?.close();
    // 附件导航交给下载管理器是异步的，过早移除 iframe 会取消下载。
    const frame = this.frame;
    this.frame = null;
    window.setTimeout(() => frame?.remove(), 60000);
  }

  fail(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.port?.postMessage({ type: "abort" });
    } catch {
      // 端口已关闭时忽略。
    }
    this.port?.close();
    for (const request of this.pending.values()) {
      window.clearTimeout(request.timer);
      request.reject(new Error(FAILURE));
    }
    this.pending.clear();
  }

  async abort(): Promise<void> {
    this.fail();
  }
}
