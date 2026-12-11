// 与本机文件目录对齐上游 CrossDesk 的 LocalDirectory：
// 优先使用 File System Access API 的真实目录句柄；不支持时退化为
// “用户已选择的文件列表”构成的虚拟目录树。

const MAX_ENTRIES = 4096;
const MAX_SELECTION = 256;

// 仅声明用到的 File System Access API 成员，避免依赖 lib.dom 之外的实验类型。
interface FsFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}

interface FsDirectoryHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterableIterator<FsFileHandle | FsDirectoryHandle>;
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<FsDirectoryHandle>;
  getFileHandle(name: string): Promise<FsFileHandle>;
}

export interface LocalRow {
  name: string;
  directory: boolean;
  link: boolean;
  size: number;
  mtimeMs: number;
  path: string;
  file?: File;
}

export interface LocalListing {
  path: string;
  parent: string;
  entries: LocalRow[];
}

export interface LocalUpload {
  file: File;
  directory: string;
}

const failure = (message: string) => new Error(message);

// 相对路径只允许普通目录名，拒绝绝对路径和上跳，防止越出已授权目录。
const normalizeRelative = (value: string): string => {
  const text = value.trim();
  if (!text || text.length > 4096 || text.includes("\0"))
    throw failure("文件路径无效");
  if (text.startsWith("/") || text.includes("\\") || text.includes(":"))
    throw failure("文件路径无效");
  const parts = text.split("/");
  if (parts.some((part) => !part || part === "." || part === ".."))
    throw failure("文件路径无效");
  return parts.join("/");
};

export const canPickDirectory = () =>
  typeof (window as unknown as { showDirectoryPicker?: unknown })
    .showDirectoryPicker === "function";

// 桌面浏览器可授权真实目录；Safari 等不支持时返回 null，由调用方回退到
// 文件/文件夹选择器。
export async function pickDirectory(): Promise<LocalDirectory | null> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (options?: {
        mode?: string;
        id?: string;
      }) => Promise<FsDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) return null;
  const handle = await picker({ mode: "readwrite", id: "odesk-files" });
  return new LocalDirectory(handle);
}

export class LocalDirectory {
  readonly base: string;
  readonly name: string;
  private readonly handle: FsDirectoryHandle | null;
  // 虚拟目录：相对路径 → 目录或文件；空字符串代表根。
  private readonly nodes = new Map<
    string,
    { directory: boolean; file?: File }
  >();

  constructor(handle: FsDirectoryHandle | null = null, files: File[] = []) {
    this.handle = handle;
    this.base = `/local/${crypto.randomUUID()}`;
    this.name = handle?.name || "已选择的文件";
    this.nodes.set("", { directory: true });
    for (const file of files) {
      const relative = normalizeRelative(
        (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name,
      );
      const parts = relative.split("/");
      for (let index = 1; index < parts.length; index += 1) {
        this.nodes.set(parts.slice(0, index).join("/"), { directory: true });
      }
      this.nodes.set(relative, { directory: false, file });
    }
  }

  display(path: string): string {
    return (
      this.name +
      (path?.startsWith(this.base) ? path.slice(this.base.length) : "")
    );
  }

  resolveDisplay(path: string): string {
    const text = path.trim();
    if (!text || text === this.name || text === "/") return this.base;
    return text.startsWith(this.name + "/")
      ? this.base + text.slice(this.name.length)
      : text;
  }

  private relative(path: string): string {
    if (!path || path === this.base) return "";
    if (!path.startsWith(this.base + "/")) throw failure("目录路径无效");
    return normalizeRelative(path.slice(this.base.length + 1));
  }

  private async directory(path: string): Promise<FsDirectoryHandle> {
    if (!this.handle) throw failure("请先选择本机目录");
    let handle = this.handle;
    const relative = this.relative(path);
    for (const part of relative ? relative.split("/") : []) {
      handle = await handle.getDirectoryHandle(part);
    }
    return handle;
  }

  async list(path = this.base): Promise<LocalListing> {
    const relative = this.relative(path);
    const prefix = relative ? `${this.base}/${relative}` : this.base;
    const entries: LocalRow[] = [];
    if (this.handle) {
      const directory = await this.directory(path);
      for await (const handle of directory.values()) {
        if (handle.name.startsWith(".odesk-")) continue;
        const file = handle.kind === "file" ? await handle.getFile() : null;
        entries.push({
          name: handle.name,
          directory: handle.kind === "directory",
          link: false,
          size: file?.size ?? 0,
          mtimeMs: file?.lastModified ?? 0,
          path: `${prefix}/${handle.name}`,
        });
      }
    } else {
      if (!this.nodes.get(relative)?.directory)
        throw failure("目录不可用，请重新选择");
      const childPrefix = relative ? relative + "/" : "";
      for (const [key, node] of this.nodes) {
        if (!key.startsWith(childPrefix) || key === relative) continue;
        const name = key.slice(childPrefix.length);
        if (name.includes("/")) continue;
        entries.push({
          name,
          directory: node.directory,
          link: false,
          size: node.file?.size ?? 0,
          mtimeMs: node.file?.lastModified ?? 0,
          path: `${prefix}/${name}`,
          file: node.file,
        });
      }
    }
    return {
      path: prefix,
      parent: relative ? prefix.slice(0, prefix.lastIndexOf("/")) : "",
      entries,
    };
  }

  async file(path: string): Promise<File> {
    const relative = this.relative(path);
    if (!this.handle) {
      const file = this.nodes.get(relative)?.file;
      if (!file) throw failure("无法读取文件，请重新选择");
      return file;
    }
    const parts = relative.split("/");
    const name = parts.pop();
    if (!name) throw failure("文件路径无效");
    const directory = await this.directory(
      parts.length ? `${this.base}/${parts.join("/")}` : this.base,
    );
    return (await directory.getFileHandle(name)).getFile();
  }

  private async isDirectory(path: string): Promise<boolean> {
    const relative = this.relative(path);
    if (!this.handle) return Boolean(this.nodes.get(relative)?.directory);
    const parts = relative.split("/");
    const name = parts.pop();
    if (!name) return true;
    const parent = parts.length
      ? await this.directory(`${this.base}/${parts.join("/")}`)
      : await this.directory(this.base);
    try {
      await parent.getDirectoryHandle(name);
      return true;
    } catch {
      return false;
    }
  }

  // 收集选中项下的所有文件，directory 为相对目标目录的子目录（与上游一致：
  // 选中整个文件夹时在远端重建同名目录）。
  async collect(paths: string[]): Promise<LocalUpload[]> {
    if (!paths.length) return [];
    if (paths.length > MAX_SELECTION)
      throw failure("每次最多选择 256 项，请分批发送。");
    const result: LocalUpload[] = [];
    const visited = new Set<string>();
    const add = async (path: string, relative: string, directory: boolean) => {
      if (visited.has(path)) return;
      visited.add(path);
      if (result.length >= MAX_ENTRIES)
        throw failure("每次最多发送 4096 个文件，请分批选择。");
      if (directory) {
        const listing = await this.list(path);
        for (const child of listing.entries) {
          await add(child.path, `${relative}/${child.name}`, child.directory);
        }
        return;
      }
      result.push({
        file: await this.file(path),
        directory: relative.includes("/")
          ? relative.slice(0, relative.lastIndexOf("/"))
          : "",
      });
    };
    // 先处理较短路径，父目录与子文件同时选中时不会重复发送。
    for (const path of [...paths].sort((a, b) => a.length - b.length)) {
      const relative = this.relative(path);
      if (!relative) throw failure("目录路径无效");
      await add(path, relative, await this.isDirectory(path));
    }
    return result;
  }
}
