import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import "./fileManager.css";
import {
  LocalDirectory,
  canPickDirectory,
  pickDirectory,
} from "./localDirectory";
import type {
  FileTransferView,
  RemoteListing,
  RemoteSession,
} from "./remoteSession";

interface Props {
  session: RemoteSession;
  connected: boolean;
  transfers: FileTransferView[];
  // 被控端名称，显示在标题栏右侧（与上游 fm-peer 一致）。
  peer?: string;
  onNotice(message: string): void;
  onClose(): void;
}

type Side = "local" | "remote";

type SortKey = "name" | "modified" | "size";

interface Row {
  name: string;
  directory: boolean;
  link: boolean;
  size: number;
  mtimeMs: number;
  path: string;
}

interface PaneState {
  path: string;
  parent: string;
  entries: Row[];
  selected: Set<string>;
  sort: SortKey;
  descending: boolean;
  hidden: boolean;
  query: string;
  busy: boolean;
  error: string;
  loaded: boolean;
}

const STATUS_TEXT: Record<FileTransferView["status"], string> = {
  connecting: "准备中",
  running: "传输中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
};

const running = (item: FileTransferView) =>
  item.status === "connecting" || item.status === "running";

const directionText = (item: FileTransferView) =>
  item.direction === "upload" ? "发送" : "接收";

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

// 上游列表只显示日期部分（YYYY/MM/DD）。
const formatDate = (ms: number) => {
  if (!ms) return "";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(
    date.getDate(),
  )}`;
};

const joinPath = (base: string, name: string) => {
  if (!base || base === "@roots") return name;
  const separator = base.includes("\\") ? "\\" : "/";
  return `${base.replace(/[\\/]+$/, "")}${separator}${name}`;
};

const compareName = (a: Row, b: Row) =>
  a.name.localeCompare(b.name, undefined, {
    numeric: true,
    sensitivity: "base",
  }) || a.name.localeCompare(b.name);

// 目录优先，其次按名称 / 修改日期 / 大小排序，与上游 filter 一致。
const filterRows = (pane: PaneState): Row[] => {
  const query = pane.query.toLocaleLowerCase();
  const rows = pane.entries.filter(
    (entry) =>
      (pane.hidden || !entry.name.startsWith(".")) &&
      entry.name.toLocaleLowerCase().includes(query),
  );
  rows.sort((a, b) => {
    if (a.directory !== b.directory) return a.directory ? -1 : 1;
    if (pane.sort === "modified") {
      const aKnown = a.mtimeMs > 0;
      const bKnown = b.mtimeMs > 0;
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
    }
    let value = 0;
    if (pane.sort === "size" && !a.directory) value = a.size - b.size;
    else if (pane.sort === "modified") value = a.mtimeMs - b.mtimeMs;
    else value = compareName(a, b);
    return (value || compareName(a, b)) * (pane.descending ? -1 : 1);
  });
  return rows;
};

const remoteRows = (path: string, entries: RemoteListing["entries"]): Row[] =>
  entries.map((entry) => ({
    name: entry.name,
    directory: entry.directory,
    link: entry.link,
    size: entry.size,
    mtimeMs: entry.mtimeMs,
    path: path === "@roots" ? entry.name : joinPath(path, entry.name),
  }));

const emptyPane = (): PaneState => ({
  path: "",
  parent: "",
  entries: [],
  selected: new Set(),
  sort: "name",
  descending: false,
  hidden: false,
  query: "",
  busy: false,
  error: "",
  loaded: false,
});

// 递归收集拖入的文件与目录（拖拽接口没有 webkitdirectory，只能按 entry 展开）。
async function collectDropped(
  entry: any,
  prefix: string,
  result: { file: File; relative: string }[],
): Promise<void> {
  if (!entry || result.length >= 4096) return;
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
        await collectDropped(child, `${prefix}${entry.name}/`, result);
      }
    }
  }
}

const dropEntries = async (data: DataTransfer) => {  const items = Array.from(data.items ?? []).filter(
    (item) => item.kind === "file",
  );
  const entries = items
    .map((item) =>
      "webkitGetAsEntry" in item
        ? (
            item as DataTransferItem & {
              webkitGetAsEntry(): unknown;
            }
          ).webkitGetAsEntry()
        : null,
    )
    .filter(Boolean);
  if (!entries.length) {
    return Array.from(data.files ?? []).map((file) => ({
      file,
      directory: "",
    }));
  }
  const collected: { file: File; relative: string }[] = [];
  for (const entry of entries) await collectDropped(entry, "", collected);
  return collected.map((item) => ({
    file: item.file,
    directory: item.relative.includes("/")
      ? item.relative.slice(0, item.relative.lastIndexOf("/"))
      : "",
  }));
};

// 关闭窗口后保留本机授权目录与浏览位置，重开时无需再次授权（对齐上游单例行为）。
let cachedLocal: LocalDirectory | null = null;
let cachedLocalPath = "";

export default function FilePanel({
  session,
  connected,
  transfers,
  peer,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const filePickerRef = useRef<HTMLInputElement>(null);
  const folderPickerRef = useRef<HTMLInputElement>(null);
  // 主动关闭（点 × 或 Esc）时置位，避免被“意外关闭后重开”的逻辑拦回。
  const selfClosing = useRef(false);
  // 选择器是否仍处于打开状态；返回后延迟复位，覆盖 UA 事件的先后顺序。
  const pickerActive = useRef(false);
  const localRef = useRef<LocalDirectory | null>(null);
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const panesRef = useRef<Record<Side, PaneState>>({
    local: emptyPane(),
    remote: emptyPane(),
  });

  const [localDir, setLocalDirState] = useState<LocalDirectory | null>(
    () => cachedLocal,
  );
  localRef.current = localDir;
  const setLocalDir = useCallback((directory: LocalDirectory | null) => {
    cachedLocal = directory;
    cachedLocalPath = directory?.base ?? "";
    setLocalDirState(directory);
  }, []);
  const [panes, setPanes] = useState<Record<Side, PaneState>>(() => ({
    local: emptyPane(),
    remote: emptyPane(),
  }));
  panesRef.current = panes;
  const [drafts, setDrafts] = useState<Record<Side, string>>({
    local: "",
    remote: "",
  });
  const [source, setSource] = useState<Side>("local");
  const [feedback, setFeedback] = useState({ text: "", error: false });
  // 与上游一致：有任务时自动展开，之后尊重用户的折叠选择。
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const showRates = expanded === true && transfers.some(item => item.status === "running");
  const [sampleTime, setSampleTime] = useState(() => performance.now());
  useEffect(() => {
    if (!showRates) return;
    setSampleTime(performance.now());
    const timer = window.setInterval(() => setSampleTime(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [showRates]);
  const [context, setContext] = useState<{
    side: Side;
    path: string;
    x: number;
    y: number;
  } | null>(null);
  const [treeSide, setTreeSide] = useState<Side | null>(null);
  const [treeOpen, setTreeOpen] = useState<Set<string>>(new Set());
  const [treeChildren, setTreeChildren] = useState<
    Record<string, Row[] | "loading">
  >({});
  const [dropSide, setDropSide] = useState<Side | null>(null);

  const tickets = useRef<Record<Side, number>>({ local: 0, remote: 0 });
  const anchors = useRef<Record<Side, number>>({ local: -1, remote: -1 });
  const dragSide = useRef<Side | null>(null);
  const lastStatuses = useRef(new Map<number, string>());

  const localVisible = useMemo(() => filterRows(panes.local), [panes.local]);
  const remoteVisible = useMemo(() => filterRows(panes.remote), [panes.remote]);

  const updatePane = useCallback(
    (side: Side, patch: (pane: PaneState) => Partial<PaneState>) => {
      setPanes((current) => ({
        ...current,
        [side]: { ...current[side], ...patch(current[side]) },
      }));
    },
    [],
  );

  const fail = useCallback((message: string) => {
    setFeedback({ text: message, error: true });
  }, []);

  const load = useCallback(
    async (side: Side, path: string) => {
      const ticket = ++tickets.current[side];
      setTreeSide(null);
      setContext(null);
      updatePane(side, () => ({ busy: true, error: "" }));
      try {
        let listing: { path: string; parent: string; entries: Row[] };
        if (side === "local") {
          const directory = localRef.current;
          if (!directory) throw new Error("请先选择本机目录");
          const result = await directory.list(path || directory.base);
          listing = {
            path: result.path,
            parent: result.parent,
            entries: result.entries,
          };
        } else {
          if (!connectedRef.current) throw new Error("等待被控端连接…");
          const result = await session.listDirectory(path);
          listing = {
            path: result.path,
            parent: result.parent,
            entries: remoteRows(result.path, result.entries),
          };
        }
        if (tickets.current[side] !== ticket) return;
        updatePane(side, () => ({
          ...listing,
          busy: false,
          error: "",
          loaded: true,
          selected: new Set<string>(),
        }));
        const display =
          side === "local"
            ? (localRef.current?.display(listing.path) ?? listing.path)
            : listing.path;
        if (side === "local") cachedLocalPath = listing.path;
        setDrafts((current) => ({ ...current, [side]: display }));
      } catch (error) {
        if (tickets.current[side] !== ticket) return;
        updatePane(side, () => ({
          busy: false,
          error: error instanceof Error ? error.message : "无法读取目录",
          loaded: true,
        }));
      }
    },
    [session, updatePane],
  );

  const close = useCallback(() => {
    selfClosing.current = true;
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    onClose();
  }, [onClose]);

  // 原生 dialog 提供居中、遮罩和焦点管理；打开时进入模态层级。
  // iOS 在系统文件选择器返回后会自行摘掉 open 属性（对话框被 UA 关闭），
  // 表现为“只有文件面板消失、远端画面还在”。这里监听 close 并重开，
  // 让 DOM 状态与 React 的打开状态保持一致。
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const reopen = () => {
      if (selfClosing.current || !dialog.isConnected) return;
      dialog.showModal();
      dialog.focus({ preventScroll: true });
    };
    dialog.addEventListener("close", reopen);
    if (!dialog.open) dialog.showModal();
    dialog.focus({ preventScroll: true });
    return () => {
      // 先摘监听再关闭，避免卸载时把已断开的 dialog 重新打开。
      dialog.removeEventListener("close", reopen);
      selfClosing.current = true;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    const input = folderPickerRef.current;
    if (!input) return;
    input.setAttribute("webkitdirectory", "");
    input.setAttribute("directory", "");
  }, []);

  // 从系统选择器返回时页面会重新获得焦点；延迟一小段时间再复位，
  // 保证紧随其后的 cancel/close 事件仍被识别为“选择器返回”。
  useEffect(() => {
    const reset = () => {
      window.setTimeout(() => {
        pickerActive.current = false;
      }, 800);
    };
    window.addEventListener("focus", reset);
    return () => window.removeEventListener("focus", reset);
  }, []);

  // 连接建立（或窗口在已连接状态下重新打开）时加载远端默认目录。
  const wasConnected = useRef(false);
  useEffect(() => {
    if (connected && !wasConnected.current) {
      void load("remote", panesRef.current.remote.path || "");
    }
    wasConnected.current = connected;
  }, [connected, load]);

  useEffect(() => {
    if (localDir) void load("local", cachedLocalPath || localDir.base);
  }, [localDir, load]);

  useEffect(() => {
    if (expanded === null && transfers.length) setExpanded(true);
  }, [expanded, transfers.length]);

  // 提示 3.5 秒后自动消失；错误提示保留到下一次操作。
  useEffect(() => {
    if (!feedback.text || feedback.error) return;
    const timer = window.setTimeout(
      () => setFeedback({ text: "", error: false }),
      3500,
    );
    return () => window.clearTimeout(timer);
  }, [feedback]);

  // 传输完成后刷新对应侧目录（发送→远端，接收→本机）。
  useEffect(() => {
    const statuses = lastStatuses.current;
    let refreshLocal = false;
    let refreshRemote = false;
    for (const item of transfers) {
      const previous = statuses.get(item.id);
      statuses.set(item.id, item.status);
      if (previous && previous !== "completed" && item.status === "completed") {
        if (item.direction === "upload") refreshRemote = true;
        else refreshLocal = true;
      }
    }
    if (statuses.size > transfers.length * 2 + 64) {
      for (const id of [...statuses.keys()]) {
        if (!transfers.some((item) => item.id === id)) statuses.delete(id);
      }
    }
    const current = panesRef.current;
    if (refreshRemote && current.remote.loaded && !current.remote.busy) {
      void load("remote", current.remote.path);
    }
    if (
      refreshLocal &&
      localRef.current &&
      current.local.loaded &&
      !current.local.busy
    ) {
      void load("local", current.local.path);
    }
  }, [transfers, load]);

  const acceptPicked = (files: FileList | null) => {
    if (!files?.length) return;
    setLocalDir(new LocalDirectory(null, Array.from(files)));
    setFeedback({ text: "", error: false });
  };

  const chooseDirectory = async () => {
    if (!canPickDirectory()) {
      pickerActive.current = true;
      folderPickerRef.current?.click();
      return;
    }
    try {
      const directory = await pickDirectory();
      if (directory) {
        setLocalDir(directory);
        setFeedback({ text: "", error: false });
      }
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") return;
      fail("无法打开目录，请检查访问授权。");
    }
  };

  const chooseFiles = () => {
    pickerActive.current = true;
    filePickerRef.current?.click();
  };

  const changeSort = (side: Side, sort: SortKey) => {
    updatePane(side, (pane) => ({
      sort,
      descending: pane.sort === sort ? !pane.descending : sort !== "name",
    }));
  };

  const applySort = (side: Side, value: string) => {
    const [sort, order] = value.split(":");
    updatePane(side, () => ({
      sort: sort as SortKey,
      descending: order === "desc",
    }));
  };

  const setQuery = (side: Side, query: string) => {
    updatePane(side, () => ({ query, selected: new Set<string>() }));
    anchors.current[side] = -1;
  };

  const setHidden = (side: Side, hidden: boolean) => {
    updatePane(side, () => ({ hidden, selected: new Set<string>() }));
    anchors.current[side] = -1;
  };

  const clearOther = (current: Record<Side, PaneState>, side: Side) => {
    const other: Side = side === "local" ? "remote" : "local";
    return {
      ...current,
      [other]: { ...current[other], selected: new Set<string>() },
    };
  };

  const selectRow = (
    side: Side,
    index: number,
    rows: Row[],
    shiftKey = false,
  ) => {
    const row = rows[index];
    if (!row || row.link) return;
    const pane = panesRef.current[side];
    if (pane.busy) return;
    setSource(side);
    setPanes((current) => {
      const target = current[side];
      if (target.busy) return current;
      const selected = new Set(target.selected);
      const anchor = anchors.current[side];
      if (shiftKey && anchor >= 0) {
        for (let i = Math.min(index, anchor); i <= Math.max(index, anchor); i++) {
          const entry = rows[i];
          if (!entry.link) selected.add(entry.path);
        }
      } else {
        if (selected.has(row.path)) selected.delete(row.path);
        else selected.add(row.path);
        anchors.current[side] = index;
      }
      return clearOther(
        { ...current, [side]: { ...target, selected } },
        side,
      );
    });
  };

  const toggleRow = (side: Side, row: Row) => {
    if (row.link) return;
    setSource(side);
    setPanes((current) => {
      const pane = current[side];
      const selected = new Set(pane.selected);
      if (selected.has(row.path)) selected.delete(row.path);
      else selected.add(row.path);
      return clearOther(
        { ...current, [side]: { ...pane, selected } },
        side,
      );
    });
  };

  const toggleAll = (side: Side, rows: Row[], checked: boolean) => {
    setSource(side);
    setPanes((current) => {
      const pane = current[side];
      const selected = new Set(pane.selected);
      for (const row of rows) {
        if (row.link) continue;
        if (checked) selected.add(row.path);
        else selected.delete(row.path);
      }
      return clearOther(
        { ...current, [side]: { ...pane, selected } },
        side,
      );
    });
  };

  const clearSelection = (side: Side) => {
    setPanes((current) => ({
      ...current,
      [side]: { ...current[side], selected: new Set<string>() },
    }));
  };

  const sendSelection = async (side: Side) => {
    const pane = panesRef.current[side];
    if (!pane.selected.size || pane.busy) return;
    if (side === "local") {
      const directory = localRef.current;
      const target = panesRef.current.remote;
      if (!directory) {
        fail("请先选择本机目录。");
        return;
      }
      if (!connectedRef.current) {
        fail("等待被控端连接…");
        return;
      }
      if (!target.loaded || target.path === "@roots" || !target.path) {
        fail("请先进入远端目标目录。");
        return;
      }
      try {
        const entries = await directory.collect([...pane.selected]);
        if (!entries.length) {
          fail("所选目录没有可发送的文件。");
          return;
        }
        session.uploadEntries(entries, target.path);
        clearSelection("local");
        setFeedback({
          text: `已加入传输队列 · ${entries.length} 个文件`,
          error: false,
        });
      } catch (error) {
        fail(error instanceof Error ? error.message : "发送失败");
      }
      return;
    }
    if (!connectedRef.current) {
      fail("等待被控端连接…");
      return;
    }
    const entries = pane.entries.filter((entry) => pane.selected.has(entry.path));
    if (!entries.length) return;
    if (entries.some((entry) => entry.directory)) {
      fail("Web 端暂不支持接收文件夹，请逐个选择文件发送。");
      return;
    }
    if (entries.length > 256) {
      fail("每次最多选择 256 项，请分批发送。");
      return;
    }
    for (const entry of entries) {
      void session.downloadFile(entry.path, entry.name, entry.size);
    }
    clearSelection("remote");
    setFeedback({
      text: `已请求远端发送 · ${entries.length} 个文件将保存到浏览器下载目录`,
      error: false,
    });
  };

  const dropExternal = async (data: DataTransfer) => {
    const pane = panesRef.current.remote;
    if (
      !connectedRef.current ||
      pane.busy ||
      pane.error ||
      !pane.path ||
      pane.path === "@roots"
    ) {
      fail("请先进入远端目标目录。");
      return;
    }
    try {
      const entries = await dropEntries(data);
      if (!entries.length) return;
      session.uploadEntries(entries, pane.path);
      setFeedback({
        text: `已加入传输队列 · ${entries.length} 个文件`,
        error: false,
      });
    } catch (error) {
      fail(error instanceof Error ? error.message : "无法读取拖入的文件");
    }
  };

  const handleDragStart = (
    side: Side,
    row: Row,
    index: number,
    rows: Row[],
    event: ReactDragEvent,
  ) => {
    const pane = panesRef.current[side];
    if (row.link || pane.busy) {
      event.preventDefault();
      return;
    }
    if (!pane.selected.has(row.path)) selectRow(side, index, rows);
    dragSide.current = side;
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("application/x-odesk-files", side);
  };

  const handleDragOver = (side: Side, event: ReactDragEvent) => {
    const internal = dragSide.current && dragSide.current !== side;
    const external =
      side === "remote" &&
      !dragSide.current &&
      connected &&
      Array.from(event.dataTransfer.types ?? []).includes("Files");
    if (!internal && !external) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDropSide(side);
  };

  const handleDragLeave = (side: Side, event: ReactDragEvent) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) return;
    if (dropSide === side) setDropSide(null);
  };

  const handleDrop = (side: Side, event: ReactDragEvent) => {
    event.preventDefault();
    setDropSide(null);
    const from = dragSide.current;
    dragSide.current = null;
    if (from && from !== side) {
      void sendSelection(from);
      return;
    }
    if (!from && side === "remote") void dropExternal(event.dataTransfer);
  };

  const toggleTree = (side: Side) => {
    setContext(null);
    setTreeSide((current) => (current === side ? null : side));
  };

  const toggleTreeNode = async (side: Side, row: Row) => {
    const key = `${side}|${row.path}`;
    const open = treeOpen.has(key);
    setTreeOpen((current) => {
      const next = new Set(current);
      if (open) next.delete(key);
      else next.add(key);
      return next;
    });
    if (open || treeChildren[key]) return;
    setTreeChildren((current) => ({ ...current, [key]: "loading" }));
    try {
      let children: Row[];
      if (side === "local") {
        const directory = localRef.current;
        if (!directory) throw new Error("请先选择本机目录");
        const listing = await directory.list(row.path);
        children = listing.entries.filter(
          (entry) =>
            entry.directory &&
            (panesRef.current.local.hidden || !entry.name.startsWith(".")),
        );
      } else {
        const listing = await session.listDirectory(row.path);
        children = remoteRows(listing.path, listing.entries).filter(
          (entry) =>
            entry.directory &&
            (panesRef.current.remote.hidden || !entry.name.startsWith(".")),
        );
      }
      setTreeChildren((current) => ({ ...current, [key]: children }));
    } catch {
      setTreeChildren((current) => ({ ...current, [key]: [] }));
    }
  };

  const openContext = (
    side: Side,
    row: Row | undefined,
    event: ReactMouseEvent,
  ) => {
    event.preventDefault();
    if (!row?.directory || panesRef.current[side].busy) {
      setContext(null);
      return;
    }
    const rect = dialogRef.current?.getBoundingClientRect();
    if (!rect) return;
    setContext({
      side,
      path: row.path,
      x: Math.max(4, Math.min(event.clientX - rect.left, rect.width - 130)),
      y: Math.max(4, Math.min(event.clientY - rect.top, rect.height - 44)),
    });
  };

  const openPath = (side: Side) => {
    const value = drafts[side].trim();
    if (side === "local") {
      const directory = localRef.current;
      if (!directory) {
        void chooseDirectory();
        return;
      }
      void load("local", directory.resolveDisplay(value));
      return;
    }
    if (!connectedRef.current) return;
    void load("remote", value);
  };

  const refresh = () => {
    const current = panesRef.current;
    if (localRef.current) {
      void load("local", current.local.path || localRef.current.base);
    }
    if (connectedRef.current) void load("remote", current.remote.path);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDialogElement>) => {
    const target = event.target as Element;
    if (
      !target.closest(".fm-tree") &&
      !target.closest('[data-action="tree"]')
    ) {
      setTreeSide(null);
    }
    if (!target.closest(".fm-context")) setContext(null);
  };

  const handleRowKey = (
    side: Side,
    row: Row,
    index: number,
    rows: Row[],
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (row.directory) void load(side, row.path);
      else selectRow(side, index, rows);
      return;
    }
    if (event.key === " ") {
      event.preventDefault();
      selectRow(side, index, rows);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(
        0,
        Math.min(
          rows.length - 1,
          index + (event.key === "ArrowDown" ? 1 : -1),
        ),
      );
      const container = event.currentTarget.parentElement;
      requestAnimationFrame(() => {
        const target = container?.querySelector<HTMLElement>(
          `[data-index="${next}"]`,
        );
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "nearest" });
      });
    }
  };

  const renderTreeNode = (side: Side, row: Row, depth: number): ReactNode => {
    const key = `${side}|${row.path}`;
    const open = treeOpen.has(key);
    const children = treeChildren[key];
    return (
      <div key={key}>
        <div
          className="fm-tree-row"
          style={{ paddingLeft: `${Math.min(depth, 8) * 12}px` }}
        >
          <button
            type="button"
            aria-label={`展开 ${row.name}`}
            aria-expanded={open}
            onClick={() => void toggleTreeNode(side, row)}
          >
            {open ? "⌄" : "›"}
          </button>
          <button type="button" onClick={() => void load(side, row.path)}>
            {row.name}
          </button>
        </div>
        {open && children === "loading" && (
          <span className="fm-tree-empty">正在读取…</span>
        )}
        {open && Array.isArray(children) && (
          <div>
            {children.length ? (
              children.map((child) => renderTreeNode(side, child, depth + 1))
            ) : (
              <span className="fm-tree-empty">无子目录</span>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderTree = (side: Side) => {
    const pane = panes[side];
    const rows = side === "local" ? localVisible : remoteVisible;
    const directories = rows.filter((row) => row.directory);
    return (
      <div className="fm-tree">
        <div className="fm-tree-toolbar">
          <button
            type="button"
            onClick={() =>
              void load(
                side,
                side === "local" ? (localRef.current?.base ?? "") : "",
              )
            }
          >
            {side === "local" ? "根目录" : "主目录"}
          </button>
          <button
            type="button"
            onClick={() => {
              if (side === "local") void chooseDirectory();
              else void load("remote", "@roots");
            }}
          >
            {side === "local" ? "更换目录" : "磁盘"}
          </button>
          {side === "local" && (
            <button type="button" onClick={chooseFiles}>
              选择文件
            </button>
          )}
        </div>
        <div className="fm-tree-list">
          {directories.length ? (
            directories.map((row) => renderTreeNode(side, row, 0))
          ) : (
            <span className="fm-tree-empty">当前目录没有子目录</span>
          )}
        </div>
        {pane.busy && <span className="fm-tree-empty">正在读取…</span>}
      </div>
    );
  };

  const renderPane = (side: Side) => {
    const pane = panes[side];
    const title = side === "local" ? "本机" : "远端";
    const rows = side === "local" ? localVisible : remoteVisible;
    const selectable = rows.filter((row) => !row.link);
    const selectedVisible = selectable.filter((row) =>
      pane.selected.has(row.path),
    ).length;
    const needsLocal = side === "local" && !localDir;
    const unavailable = side === "remote" && !connected;
    const showEmpty =
      needsLocal ||
      unavailable ||
      (!pane.busy && !pane.error && rows.length === 0);
    const emptyHeading = needsLocal
      ? "选择要浏览的本机目录"
      : unavailable
        ? "等待被控端连接…"
        : pane.entries.length
          ? "没有匹配的文件"
          : "此目录为空";
    const statusText = pane.busy ? "正在读取目录…" : pane.error;
    return (
      <section
        className={`fm-pane${pane.busy ? " fm-busy" : ""}${
          dropSide === side ? " fm-drop" : ""
        }`}
        data-side={side}
        aria-label={`${title}文件目录`}
        onDragOver={(event) => handleDragOver(side, event)}
        onDragLeave={(event) => handleDragLeave(side, event)}
        onDrop={(event) => handleDrop(side, event)}
      >
        <div className="fm-pane-heading">
          <strong>{title}</strong>
          <span className="fm-location">
            {side === "local" ? (localDir?.name ?? "") : ""}
          </span>
          <label className="fm-search">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="10" cy="10" r="6" />
              <path d="m15 15 6 6" />
            </svg>
            <input
              type="search"
              placeholder="筛选名称"
              aria-label={`筛选${title}文件`}
              value={pane.query}
              onChange={(event) => setQuery(side, event.target.value)}
            />
          </label>
        </div>
        <div className="fm-pathbar">
          <button
            type="button"
            className="fm-icon"
            title="上级目录"
            aria-label="上级目录"
            disabled={pane.busy || !pane.parent || pane.parent === pane.path}
            onClick={() => void load(side, pane.parent)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m5 10 7-7 7 7M12 3v18" />
            </svg>
          </button>
          <input
            className="fm-path"
            aria-label={`${title}路径`}
            spellCheck={false}
            value={drafts[side]}
            disabled={pane.busy || unavailable || needsLocal}
            placeholder={
              needsLocal
                ? "选择本机目录"
                : unavailable
                  ? "等待被控端连接…"
                  : "输入路径，按 Enter 打开"
            }
            onChange={(event) =>
              setDrafts((current) => ({
                ...current,
                [side]: event.target.value,
              }))
            }
            onKeyDown={(event) => {
              if (event.key === "Enter") openPath(side);
            }}
          />
          <button
            type="button"
            className="fm-icon"
            data-action="tree"
            title="浏览目录"
            aria-label="浏览目录"
            disabled={pane.busy || unavailable}
            onClick={() => toggleTree(side)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 7V5h6l2 2h10v13H3Z" />
            </svg>
          </button>
        </div>
        <div className="fm-columns" role="row">
          <label className="fm-check">
            <input
              type="checkbox"
              aria-label={`全选${title}文件`}
              checked={
                selectable.length > 0 && selectedVisible === selectable.length
              }
              disabled={!selectable.length || pane.busy}
              ref={(node) => {
                if (node) {
                  node.indeterminate =
                    selectedVisible > 0 && selectedVisible < selectable.length;
                }
              }}
              onChange={(event) =>
                toggleAll(side, rows, event.target.checked)
              }
            />
          </label>
          <button type="button" onClick={() => changeSort(side, "name")}>
            名称
            <span>
              {pane.sort === "name" ? (pane.descending ? "⌄" : "⌃") : ""}
            </span>
          </button>
          <button
            type="button"
            data-sort="modified"
            onClick={() => changeSort(side, "modified")}
          >
            修改日期
            <span>
              {pane.sort === "modified" ? (pane.descending ? "⌄" : "⌃") : ""}
            </span>
          </button>
          <button
            type="button"
            data-sort="size"
            onClick={() => changeSort(side, "size")}
          >
            大小
            <span>
              {pane.sort === "size" ? (pane.descending ? "⌄" : "⌃") : ""}
            </span>
          </button>
        </div>
        <div
          className="fm-viewport"
          tabIndex={0}
          role="grid"
          aria-label={`${title}文件列表`}
          aria-multiselectable="true"
          aria-rowcount={rows.length}
          onContextMenu={(event) => {
            const row = (event.target as Element).closest<HTMLElement>(
              "[data-index]",
            );
            const index = row ? Number(row.dataset.index) : -1;
            openContext(side, rows[index], event);
          }}
        >
          <div className="fm-rows" style={{ height: rows.length * 28 }}>
            {rows.map((row, index) => {
              const selected = pane.selected.has(row.path);
              return (
                <div
                  key={row.path}
                  className={`fm-row${selected ? " selected" : ""}`}
                  style={{ top: index * 28 }}
                  data-index={index}
                  role="row"
                  aria-rowindex={index + 1}
                  aria-selected={selected}
                  tabIndex={0}
                  draggable={!row.link}
                  onClick={(event) => {
                    if (event.detail > 1) return;
                    if ((event.target as Element).closest("label")) return;
                    selectRow(side, index, rows, event.shiftKey);
                  }}
                  onDoubleClick={() => {
                    if (row.directory) void load(side, row.path);
                  }}
                  onKeyDown={(event) =>
                    handleRowKey(side, row, index, rows, event)
                  }
                  onDragStart={(event) =>
                    handleDragStart(side, row, index, rows, event)
                  }
                  onDragEnd={() => {
                    dragSide.current = null;
                    setDropSide(null);
                  }}
                >
                  <label className="fm-check">
                    <input
                      type="checkbox"
                      checked={selected}
                      disabled={row.link || pane.busy}
                      tabIndex={-1}
                      aria-label={`选择 ${row.name}`}
                      onClick={(event) => event.stopPropagation()}
                      onChange={() => toggleRow(side, row)}
                    />
                  </label>
                  <span className="fm-entry-name">
                    <span
                      className={`fm-entry-icon${
                        row.directory ? " is-folder" : ""
                      }`}
                    >
                      {row.directory ? (
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M3 7V5h6l2 2h10v13H3Z" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M14 3H5v18h14V8Zm0 0v5h5" />
                        </svg>
                      )}
                    </span>
                    <span
                      className="fm-entry-text"
                      title={`${row.name}${row.link ? " · 符号链接" : ""}`}
                    >
                      {row.name}
                    </span>
                  </span>
                  <span className="fm-date">
                    {formatDate(row.mtimeMs)}
                  </span>
                  <span className="fm-size">
                    {row.directory ? "—" : formatSize(row.size)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
        <div
          className={`fm-pane-status${pane.error ? " fm-error" : ""}`}
          role="status"
          hidden={!statusText}
        >
          {statusText}
        </div>
        <div className="fm-pane-empty" hidden={!showEmpty}>
          <strong>{emptyHeading}</strong>
          {needsLocal && (
            <>
              <p>
                {canPickDirectory()
                  ? "授权后可浏览、发送并接收文件夹"
                  : "选择文件或文件夹发送，接收文件保存到浏览器下载目录"}
              </p>
              <div className="fm-empty-actions">
                <button type="button" onClick={() => void chooseDirectory()}>
                  选择目录
                </button>
                <button type="button" onClick={chooseFiles}>
                  选择文件
                </button>
              </div>
            </>
          )}
          {unavailable && <p>连接建立后可浏览远端目录</p>}
          {!needsLocal &&
            !unavailable &&
            pane.entries.length > 0 &&
            rows.length === 0 && (
              <button
                type="button"
                onClick={() => setQuery(side, "")}
              >
                清空筛选
              </button>
            )}
        </div>
        <div className="fm-pane-footer">
          <span className="fm-count">
            {`${rows.length} 项${
              pane.selected.size ? ` · 已选 ${pane.selected.size} 项` : ""
            }`}
          </span>
          <select
            className="fm-sort-select"
            aria-label={`${title}排序`}
            value={`${pane.sort}:${pane.descending ? "desc" : "asc"}`}
            onChange={(event) => applySort(side, event.target.value)}
          >
            <option value="name:asc">名称↑</option>
            <option value="name:desc">名称↓</option>
            <option value="modified:desc">日期↓</option>
            <option value="modified:asc">日期↑</option>
            <option value="size:desc">大小↓</option>
            <option value="size:asc">大小↑</option>
          </select>
          <label>
            <input
              type="checkbox"
              className="fm-hidden"
              checked={pane.hidden}
              onChange={(event) => setHidden(side, event.target.checked)}
            />
            隐藏文件
          </label>
        </div>
        {treeSide === side && renderTree(side)}
      </section>
    );
  };

  const sourcePane = panes[source];
  const targetSide: Side = source === "local" ? "remote" : "local";
  const targetPane = panes[targetSide];
  const tasksOpen = expanded === true;
  const busyTasks = transfers.filter(running).length;
  const hasFinished = transfers.some((item) => !running(item));
  const sendDisabled =
    !sourcePane.selected.size ||
    sourcePane.busy ||
    targetPane.busy ||
    !!sourcePane.error ||
    !!targetPane.error ||
    (source === "local"
      ? !connected ||
        !localDir ||
        !targetPane.loaded ||
        !targetPane.path ||
        targetPane.path === "@roots"
      : !connected);
  const hint = !connected
    ? "等待文件通道连接…"
    : source === "local" && !localDir
      ? "请先选择本机目录"
      : sourcePane.selected.size
        ? `已选 ${sourcePane.selected.size} 项 · ${
            source === "local"
              ? "发送到远端当前目录"
              : "保存到浏览器下载目录"
          }`
        : "双击打开目录，拖到另一侧发送";

  return (
    <dialog
      id="file-manager"
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby="fm-title"
      onCancel={(event) => {
        event.preventDefault();
        // iOS 从系统选择器返回时会补发 cancel，此时保持面板打开。
        if (pickerActive.current) return;
        if (context || treeSide) {
          setContext(null);
          setTreeSide(null);
          return;
        }
        close();
      }}
      onPointerDown={handlePointerDown}
    >
      <header className="fm-titlebar">
        <h2 id="fm-title">文件传输</h2>
        <span className="fm-peer">{peer ?? ""}</span>
        <button type="button" className="fm-refresh" onClick={refresh}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2" />
          </svg>
          刷新目录
        </button>
        <button
          type="button"
          className="fm-icon"
          title="关闭文件传输"
          aria-label="关闭文件传输"
          onClick={close}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M6 18 18 6" />
          </svg>
        </button>
      </header>
      <div className="fm-body">
        <div className="fm-panes">
          {renderPane("local")}
          {renderPane("remote")}
        </div>
        <footer className="fm-transfer">
          <div className="fm-actions">
            <div className="fm-guidance">
              <span className="fm-hint">{hint}</span>
              <span
                className={`fm-feedback${feedback.error ? " fm-error" : ""}`}
                role="status"
                aria-live="polite"
              >
                {feedback.text}
              </span>
            </div>
            <button
              type="button"
              className="fm-send"
              disabled={sendDisabled}
              onClick={() => void sendSelection(source)}
            >
              {source === "local" ? "发送到远端" : "发送到本机"}
            </button>
          </div>
          <div className="fm-tasks-heading">
            <button
              type="button"
              className="fm-tasks-toggle"
              aria-expanded={tasksOpen}
              onClick={() => setExpanded(!tasksOpen)}
            >
              {`${tasksOpen ? "⌄" : "›"} 传输任务 · ${
                transfers.length
                  ? `${transfers.length} 项${
                      busyTasks ? `，${busyTasks} 项进行中` : ""
                    }`
                  : "暂无任务"
              }`}
            </button>
            <button
              type="button"
              className="fm-clear"
              disabled={!hasFinished}
              onClick={() => session.removeFinishedTransfers()}
            >
              清除已完成
            </button>
          </div>
          {tasksOpen &&
            (transfers.length ? (
              <div className="fm-tasks">
                <div
                  className="fm-task-rows"
                  style={{ height: transfers.length * 40 }}
                >
                  {transfers.map((item, index) => {
                    const active = running(item);
                    const elapsed = (sampleTime - (item.startedAtMs ?? sampleTime)) / 1000;
                    const rate = item.status === "running" && elapsed >= 1 && item.bytes
                      ? item.bytes / elapsed : 0;
                    const seconds = rate ? Math.ceil((item.size - item.bytes) / rate) : 0;
                    const estimate = seconds >= 60
                      ? `${Math.ceil(seconds / 60)} 分钟` : `${seconds} 秒`;
                    const speed = rate && seconds > 0
                      ? `平均 ${formatSize(Math.round(rate))}/s · 约剩 ${estimate}` : "";
                    const value =
                      item.status === "completed"
                        ? 1
                        : item.size
                          ? Math.min(1, item.bytes / item.size)
                          : 0;
                    return (
                      <div
                        key={item.id}
                        className="fm-task"
                        style={{ top: index * 40 }}
                      >
                        <div className="fm-task-identity">
                          <span className="fm-task-direction">
                            {directionText(item)}
                          </span>
                          <span className="fm-task-name" title={speed ? item.name + "\n" + speed : item.name}>
                            {item.name}
                            {speed && <small className="fm-task-speed">{speed}</small>}
                          </span>
                          <span className="fm-task-size">
                            {formatSize(item.size)}
                          </span>
                        </div>
                        <progress
                          max={1}
                          value={value}
                          aria-label={`${item.name} ${directionText(item)}进度`}
                        />
                        <span
                          className={`fm-task-status${
                            item.status === "failed" ? " fm-error" : ""
                          }`}
                          title={item.detail ?? ""}
                        >
                          {STATUS_TEXT[item.status]}
                        </span>
                        <button
                          type="button"
                          className="fm-task-cancel"
                          aria-label={`${
                            active ? `取消${directionText(item)}` : "移除记录"
                          } ${item.name}`}
                          onClick={() =>
                            active
                              ? session.cancelTransfer(item.id)
                              : session.removeTransfer(item.id)
                          }
                        >
                          {active ? "取消" : "×"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="fm-tasks">
                <p className="fm-no-tasks">暂无传输任务</p>
              </div>
            ))}
        </footer>
      </div>
      {context && (
        <div
          className="fm-context"
          role="menu"
          style={{ left: context.x, top: context.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = context;
              setContext(null);
              void load(target.side, target.path);
            }}
          >
            打开目录
          </button>
        </div>
      )}
      <input
        ref={filePickerRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          acceptPicked(event.target.files);
          event.target.value = "";
        }}
      />
      <input
        ref={folderPickerRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          acceptPicked(event.target.files);
          event.target.value = "";
        }}
      />
    </dialog>
  );
}
