import { useCallback, useEffect, useRef, useState } from "react";
import type {
  FileTransferView,
  RemoteListing,
  RemoteSession,
} from "./remoteSession";
import { ArrowUpIcon, DownloadIcon, FolderIcon, UploadIcon } from "./icons";

interface LocalFile {
  file: File;
  relative: string;
}

interface Props {
  session: RemoteSession;
  connected: boolean;
  transfers: FileTransferView[];
  onNotice(message: string): void;
  onClose(): void;
}

const MAX_LOCAL_FILES = 2000;

const separator = (path: string) => (path.includes("\\") ? "\\" : "/");

const joinPath = (base: string, relative: string) => {
  if (!relative) return base;
  if (!base || base === "@roots") return relative;
  const sep = separator(base);
  return `${base.replace(/[\\/]+$/, "")}${sep}${relative.replace(/\//g, sep)}`;
};

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

const formatTime = (ms: number) => {
  if (!ms) return "";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const STATUS_TEXT: Record<FileTransferView["status"], string> = {
  connecting: "准备中",
  running: "传输中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

// 递归收集拖入的文件与目录（目录按 webkitRelativePath 语义附上相对路径）。
async function collectEntry(
  entry: any,
  prefix: string,
  result: LocalFile[],
): Promise<void> {
  if (!entry || result.length >= MAX_LOCAL_FILES) return;
  if (entry.isFile) {
    const file: File = await new Promise((resolve, reject) =>
      entry.file(resolve, reject),
    );
    result.push({ file, relative: prefix + file.name });
    return;
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    for (;;) {
      const batch: any[] = await new Promise((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!batch.length) break;
      for (const child of batch) {
        await collectEntry(child, `${prefix}${entry.name}/`, result);
      }
    }
  }
}

export default function FilePanel({
  session,
  connected,
  transfers,
  onNotice,
  onClose,
}: Props) {
  const [listing, setListing] = useState<RemoteListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [locals, setLocals] = useState<LocalFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (path: string) => {
      setLoading(true);
      setError("");
      try {
        const next = await session.listDirectory(path);
        setListing(next);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "无法读取目录");
      } finally {
        setLoading(false);
      }
    },
    [session],
  );

  useEffect(() => {
    if (connected) void load("");
  }, [connected, load]);

  useEffect(() => {
    const input = folderInputRef.current;
    if (input) {
      input.setAttribute("webkitdirectory", "");
      input.setAttribute("directory", "");
    }
  }, []);

  const addFiles = (files: FileList | File[]) => {
    const list = Array.from(files).map((file) => ({
      file,
      relative: (file as File & { webkitRelativePath?: string })
        .webkitRelativePath || file.name,
    }));
    setLocals((current) => {
      const merged = [...current];
      for (const item of list) {
        if (merged.length >= MAX_LOCAL_FILES) break;
        if (merged.some((entry) => entry.relative === item.relative)) continue;
        merged.push(item);
      }
      return merged;
    });
  };

  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const items = Array.from(event.dataTransfer.items ?? []);
    const entries = items
      .map((item) =>
        item.kind === "file" && "webkitGetAsEntry" in item
          ? item.webkitGetAsEntry()
          : null,
      )
      .filter(Boolean);
    if (entries.length === 0) {
      if (event.dataTransfer.files.length) addFiles(event.dataTransfer.files);
      return;
    }
    const collected: LocalFile[] = [];
    for (const entry of entries) {
      await collectEntry(entry, "", collected);
    }
    if (collected.length) {
      setLocals((current) => [...current, ...collected].slice(0, MAX_LOCAL_FILES));
    }
  };

  const upload = () => {
    if (!listing || listing.path === "@roots") {
      onNotice("请先进入一个远端目录");
      return;
    }
    if (!locals.length) {
      onNotice("请先选择要上传的文件");
      return;
    }
    for (const item of locals) {
      const parts = item.relative.split("/");
      parts.pop();
      const dir = joinPath(listing.path, parts.join("/"));
      session.uploadFile(item.file, dir);
    }
    onNotice(`已加入上传队列：${locals.length} 个文件`);
    setLocals([]);
  };

  const remoteEntries = listing?.entries ?? [];
  const canGoUp = Boolean(listing && listing.parent);
  const uploadsDisabled = loading || !listing || listing.path === "@roots";

  return (
    <div className="absolute right-4 top-20 z-10 flex w-[680px] max-w-[calc(100vw-2rem)] flex-col rounded-2xl border border-slate-700/70 bg-slate-900/95 p-4 text-slate-200 shadow-2xl backdrop-blur">
      <div className="flex items-center justify-between">
        <span className="type-body-strong text-slate-100">文件传输</span>
        <button
          type="button"
          onClick={onClose}
          className="type-caption text-slate-400 hover:text-slate-200"
        >
          关闭
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <section
          className="flex h-64 flex-col rounded-xl border border-slate-700/70 bg-slate-950/40"
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div className="flex items-center gap-1.5 border-b border-slate-800 px-2 py-1.5">
            <button
              type="button"
              onClick={() => listing?.parent && load(listing.parent)}
              disabled={!canGoUp || loading}
              className="btn-icon h-7 w-7 disabled:opacity-30"
              title="上级目录"
              aria-label="上级目录"
            >
              <ArrowUpIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void load("@roots")}
              className="rounded-md px-1.5 py-1 type-caption text-slate-300 hover:bg-slate-800"
              title="盘符列表"
            >
              根
            </button>
            <span
              className="flex-1 truncate type-caption text-slate-400"
              title={listing?.path ?? ""}
            >
              {loading ? "读取中…" : listing?.path || "远端目录"}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-1">
            {error ? (
              <p className="px-2 py-4 type-caption text-rose-400">{error}</p>
            ) : remoteEntries.length === 0 && !loading ? (
              <p className="px-2 py-4 type-caption text-slate-500">目录为空</p>
            ) : (
              remoteEntries.map((entry) => {
                const path =
                  listing?.path === "@roots"
                    ? entry.name
                    : joinPath(listing?.path ?? "", entry.name);
                return (
                  <div
                    key={`${entry.name}-${entry.directory}`}
                    className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-slate-800/70"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (entry.directory) void load(path);
                        else session.downloadFile(path, entry.name);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      title={entry.directory ? `进入 ${entry.name}` : `下载 ${entry.name}`}
                    >
                      {entry.directory ? (
                        <FolderIcon className="h-4 w-4 shrink-0 text-brand-400" />
                      ) : (
                        <DownloadIcon className="h-4 w-4 shrink-0 text-slate-500" />
                      )}
                      <span className="min-w-0 flex-1 truncate type-caption text-slate-200">
                        {entry.name}
                      </span>
                      <span className="shrink-0 type-caption text-slate-500">
                        {entry.directory ? "" : formatSize(entry.size)}
                      </span>
                      <span className="w-24 shrink-0 text-right type-caption text-slate-600">
                        {entry.directory ? "" : formatTime(entry.mtimeMs)}
                      </span>
                    </button>
                  </div>
                );
              })
            )}
          </div>
          <p className="border-t border-slate-800 px-2 py-1 type-caption text-slate-600">
            点击文件即可下载到本机
          </p>
        </section>

        <section
          className={`flex h-64 flex-col rounded-xl border bg-slate-950/40 ${
            dragging ? "border-brand-500/70" : "border-slate-700/70"
          }`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
        >
          <div className="flex items-center gap-1.5 border-b border-slate-800 px-2 py-1.5">
            <span className="flex-1 type-caption text-slate-400">
              本机待上传 {locals.length ? `（${locals.length}）` : ""}
            </span>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="rounded-md px-1.5 py-1 type-caption text-slate-300 hover:bg-slate-800"
            >
              选文件
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="rounded-md px-1.5 py-1 type-caption text-slate-300 hover:bg-slate-800"
            >
              选文件夹
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-1">
            {locals.length === 0 ? (
              <p className="px-2 py-4 type-caption text-slate-500">
                拖拽文件或文件夹到这里
              </p>
            ) : (
              locals.map((item, index) => (
                <div
                  key={item.relative}
                  className="flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-slate-800/70"
                >
                  <span className="min-w-0 flex-1 truncate type-caption text-slate-200">
                    {item.relative}
                  </span>
                  <span className="shrink-0 type-caption text-slate-500">
                    {formatSize(item.file.size)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setLocals((current) =>
                        current.filter((_, position) => position !== index),
                      )
                    }
                    className="shrink-0 type-caption text-slate-500 hover:text-rose-400"
                  >
                    移除
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex items-center justify-between border-t border-slate-800 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate type-caption text-slate-600">
              上传到：{listing?.path || "—"}
            </span>
            <button
              type="button"
              onClick={upload}
              disabled={uploadsDisabled || !locals.length}
              className="flex items-center gap-1 rounded-lg bg-brand-500 px-2.5 py-1 type-caption font-medium text-white hover:bg-brand-600 disabled:opacity-40"
            >
              <UploadIcon className="h-3.5 w-3.5" />
              上传
            </button>
          </div>
        </section>
      </div>

      <div className="mt-3 max-h-40 overflow-y-auto rounded-xl border border-slate-700/70 bg-slate-950/40">
        {transfers.length === 0 ? (
          <p className="px-3 py-2 type-caption text-slate-500">暂无传输任务</p>
        ) : (
          transfers
            .slice()
            .reverse()
            .map((item) => {
              const percent =
                item.size > 0
                  ? Math.min(100, Math.round((item.bytes / item.size) * 100))
                  : item.status === "completed"
                    ? 100
                    : 0;
              const active =
                item.status === "connecting" || item.status === "running";
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-2 border-b border-slate-800/70 px-3 py-1.5 last:border-b-0"
                >
                  {item.direction === "upload" ? (
                    <UploadIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  ) : (
                    <DownloadIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate type-caption text-slate-200">
                        {item.name}
                      </span>
                      <span className="shrink-0 type-caption text-slate-500">
                        {item.size > 0
                          ? `${formatSize(item.bytes)} / ${formatSize(item.size)}`
                          : formatSize(item.bytes)}
                      </span>
                    </div>
                    <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className={`h-full rounded-full ${
                          item.status === "failed"
                            ? "bg-rose-500"
                            : item.status === "completed"
                              ? "bg-emerald-500"
                              : "bg-brand-500"
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <div className="mt-0.5 flex items-center gap-2">
                      <span
                        className={`type-caption ${
                          item.status === "failed"
                            ? "text-rose-400"
                            : item.status === "completed"
                              ? "text-emerald-400"
                              : "text-slate-500"
                        }`}
                      >
                        {STATUS_TEXT[item.status]}
                      </span>
                      {item.detail && (
                        <span className="min-w-0 truncate type-caption text-slate-600">
                          {item.detail}
                        </span>
                      )}
                    </div>
                  </div>
                  {active && (
                    <button
                      type="button"
                      onClick={() => session.cancelTransfer(item.id)}
                      className="shrink-0 type-caption text-slate-400 hover:text-rose-400"
                    >
                      取消
                    </button>
                  )}
                </div>
              );
            })
        )}
      </div>

      <p className="mt-2 type-caption text-slate-600">
        上传文件默认保留原文件名，同名自动追加序号；下载由浏览器保存到下载目录。
      </p>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          if (event.target.files) addFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          if (event.target.files) addFiles(event.target.files);
          event.target.value = "";
        }}
      />
    </div>
  );
}
