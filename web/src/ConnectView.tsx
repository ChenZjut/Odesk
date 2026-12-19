import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import pkg from "../package.json";
import supportAlipay from "./assets/support-alipay.png";
import supportWechat from "./assets/support-wechat.png";
import {
  EyeIcon,
  EyeOffIcon,
  HistoryIcon,
  MoonIcon,
  Spinner,
  SunIcon,
} from "./icons";

interface RecentDevice {
  id: string;
  last: number;
}

interface Props {
  error: string;
  busy: boolean;
  // 服务端要求密码（PASSWORD_REQUIRED）或密码错误时展开密码输入。
  passwordRequired: boolean;
  // 失败回到连接页时保留上次填写的目标，避免重新输入。
  initialMode: "code" | "id";
  initialCode: string;
  initialId: string;
  initialServer: string;
  theme: "light" | "dark";
  onToggleTheme(): void;
  onConnect(id: string, password: string, server: string): void;
  onConnectWithCode(code: string, server: string): void;
}

const RECENT_KEY = "odesk.recent";

const ID_PATTERN = /^\d{9}$/;
const PASSWORD_PATTERN = /^[A-Za-z0-9]{6}$/;
const CODE_PATTERN = /^[A-Z2-7]{8}$/;

// 下载地址优先取版本服务的最新清单（version.odesk.online/version.json），
// 构建时注入的 VITE_DOWNLOAD_* 仅作为清单不可用时的兜底；两者都没有时保持置灰占位。
const VERSION_MANIFEST_URL = "https://version.odesk.online/version.json";
const WINDOWS_INSTALLER_URL =
  import.meta.env.VITE_DOWNLOAD_WINDOWS_INSTALLER?.trim() ?? "";
const WINDOWS_PORTABLE_URL =
  import.meta.env.VITE_DOWNLOAD_WINDOWS_PORTABLE?.trim() ?? "";
const LINUX_INSTALLER_URL =
  import.meta.env.VITE_DOWNLOAD_LINUX_INSTALLER?.trim() ?? "";
const LINUX_VIRTUAL_DESKTOP_URL =
  import.meta.env.VITE_DOWNLOAD_LINUX_VIRTUAL_DESKTOP?.trim() ?? "";
const MACOS_INSTALLER_URL =
  import.meta.env.VITE_DOWNLOAD_MACOS_INSTALLER?.trim() ?? "";
const MACOS_PORTABLE_URL =
  import.meta.env.VITE_DOWNLOAD_MACOS_PORTABLE?.trim() ?? "";

interface ManifestDownload {
  url?: string;
  filename?: string;
  version?: string;
  size?: number;
}
type ManifestDownloads = Record<string, ManifestDownload>;

interface DownloadVariant {
  label: string;
  hint: string;
  file: string;
  url: string;
  manifestKey: string;
  extension: string;
}

interface DownloadPlatform {
  key: string;
  name: string;
  note: string;
  variants: DownloadVariant[];
}

const DOWNLOAD_PLATFORMS: DownloadPlatform[] = [
  {
    key: "windows",
    name: "Windows",
    note: "Windows 10 / 11 · x64",
    variants: [
      {
        label: "安装版",
        hint: "向导安装，注册系统服务，支持开机自启与锁屏解锁",
        file: ".exe",
        extension: ".exe",
        manifestKey: "windows-x64",
        url: WINDOWS_INSTALLER_URL,
      },
      {
        label: "免安装版",
        hint: "解压即用，不写入注册表，适合便携存放",
        file: ".zip",
        extension: ".zip",
        manifestKey: "windows-x64-portable",
        url: WINDOWS_PORTABLE_URL,
      },
    ],
  },
  {
    key: "linux",
    name: "Linux",
    note: "Debian / Ubuntu · x64",
    variants: [
      {
        label: "安装版",
        hint: "注册系统服务并集成桌面环境，适用于 X11 / Wayland 主机",
        file: ".deb",
        extension: ".deb",
        manifestKey: "linux-amd64",
        url: LINUX_INSTALLER_URL,
      },
      {
        label: "虚拟桌面版",
        hint: "附带 Xfce 虚拟桌面，适合无显示器的被控主机",
        file: ".deb",
        extension: ".deb",
        manifestKey: "linux-amd64-virtual-desktop-xfce",
        url: LINUX_VIRTUAL_DESKTOP_URL,
      },
    ],
  },
  {
    key: "macos",
    name: "macOS",
    note: "macOS 14+ · Apple Silicon",
    variants: [
      {
        label: "安装版",
        hint: "pkg 安装包；未签名，首次打开需在「隐私与安全性」中放行",
        file: ".pkg",
        extension: ".pkg",
        manifestKey: "macos-arm64",
        url: MACOS_INSTALLER_URL,
      },
      {
        label: "免安装版",
        hint: "解压后将 Odesk.app 拖入「应用程序」",
        file: ".zip",
        extension: ".zip",
        manifestKey: "macos-arm64-portable",
        url: MACOS_PORTABLE_URL,
      },
    ],
  },
];

function fileNameFromUrl(url: string): string | undefined {
  try {
    const path = new URL(url).pathname;
    const name = path.slice(path.lastIndexOf("/") + 1);
    return name || undefined;
  } catch {
    return undefined;
  }
}

// 赞助收款码：微信与支付宝各一张，点“请作者喝杯咖啡”后弹出。
const SUPPORT_CODES = [
  { name: "微信支付", hint: "微信扫一扫", src: supportWechat },
  { name: "支付宝", hint: "支付宝扫一扫", src: supportAlipay },
];

export default function ConnectView({
  error,
  busy,
  passwordRequired,
  initialMode,
  initialCode,
  initialId,
  initialServer,
  theme,
  onToggleTheme,
  onConnect,
  onConnectWithCode,
}: Props) {
  // 配对码是 R1-1 已验收能力，切换器保持可见；默认模式由 App 决定。
  const [mode, setMode] = useState<"code" | "id">(initialMode);
  const [code, setCode] = useState(initialCode);
  const [id, setId] = useState(initialId);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [idTouched, setIdTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  // 背景水印的高亮层：直接把指针坐标写进 CSS 变量，避免每次移动触发 React 重渲染。
  const glow = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const introRef = useRef<HTMLElement>(null);
  // 服务器地址不在普通用户界面暴露：默认走同源 /ws（nginx 代理到信令端口）。
  // 自托管/调试可用 ?server=wss://... 覆盖，重试时沿用上次提交的地址。
  const [server] = useState(() => {
    const auto =
      location.protocol === "https:"
        ? `wss://${location.host}/ws`
        : `ws://${location.hostname}:9099`;
    const override = new URLSearchParams(location.search).get("server");
    return initialServer || override || auto;
  });
  const [recent, setRecent] = useState<RecentDevice[]>([]);
  const [localError, setLocalError] = useState("");
  // 下载弹窗：平台在左列，安装方式在右侧，与官网下载面板一致。
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [downloadPlatform, setDownloadPlatform] = useState("windows");
  const [manifestDownloads, setManifestDownloads] = useState<ManifestDownloads>({});
  const [supportOpen, setSupportOpen] = useState(false);

  // 运行时拉取版本清单，避免每次发版都要重新构建 Web 才能更新下载地址。
  useEffect(() => {
    const controller = new AbortController();
    fetch(VERSION_MANIFEST_URL, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        if (!body || typeof body !== "object") return;
        const downloads = (body as { downloads?: unknown }).downloads;
        if (!downloads || typeof downloads !== "object") return;
        setManifestDownloads(downloads as ManifestDownloads);
      })
      .catch(() => {
        // 清单不可用时保留构建时注入的兜底地址或置灰占位。
      });
    return () => controller.abort();
  }, []);

  const platforms = useMemo<DownloadPlatform[]>(
    () =>
      DOWNLOAD_PLATFORMS.map((platform) => ({
        ...platform,
        variants: platform.variants.map((variant) => {
          const entry = manifestDownloads[variant.manifestKey];
          if (entry?.url) {
            return {
              ...variant,
              file: entry.filename ?? fileNameFromUrl(entry.url) ?? variant.file,
              url: entry.url,
            };
          }
          // macOS 免安装包未写入版本清单，按安装版版本号推导同版本资产地址。
          if (variant.manifestKey === "macos-arm64-portable") {
            const version = manifestDownloads["macos-arm64"]?.version;
            if (version) {
              const filename = `odesk-macos-arm64-portable-v${version}.zip`;
              return {
                ...variant,
                file: filename,
                url: `https://download.odesk.online/${filename}`,
              };
            }
          }
          return variant;
        }),
      })),
    [manifestDownloads],
  );

  useEffect(() => {
    if (!downloadOpen && !supportOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDownloadOpen(false);
      setSupportOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [downloadOpen, supportOpen]);

  // 水印以左侧文案为基准，再向左微调一点，让 “O” 的圈正好把下载按钮包在中间，
  // 避免按钮压在 O 的笔画上显得别扭；右侧放不下时允许尾巴被面板遮住。
  useLayoutEffect(() => {
    const root = rootRef.current;
    const intro = introRef.current;
    if (!root || !intro) return;
    const NUDGE = 26;
    const apply = () => {
      const rect = intro.getBoundingClientRect();
      const left = Math.max(0, rect.left - NUDGE);
      root.style.setProperty("--wm-left", `${left}px`);
      // 以左侧文案的垂直中心为基准，保证不同分辨率下水印相对文字的位置一致。
      root.style.setProperty("--wm-top", `${rect.top + rect.height / 2 + 26}px`);
    };
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
      if (Array.isArray(saved)) {
        setRecent(saved.slice(0, 5));
        const first = saved[0];
        // 失败重试时优先沿用上次提交的目标；连接密码不在浏览器中持久化。
        const target: string = initialId || first?.id || "";
        if (target) setId(target);
      }
    } catch {
      setRecent([]);
    }
    // 只在首次挂载时读取本地记录。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 服务端提示需要密码时，自动聚焦密码输入框。
  useEffect(() => {
    if (passwordRequired && mode === "id") passwordInput.current?.focus();
  }, [passwordRequired, mode]);

  const normalizedCode = code.replace(/[\s-]/g, "").toUpperCase();
  const idValid = ID_PATTERN.test(id);
  const passwordValid = PASSWORD_PATTERN.test(password);
  const codeValid = CODE_PATTERN.test(normalizedCode);
  const formValid = mode === "code" ? codeValid : idValid && passwordValid;

  const submit = () => {
    if (!/^wss?:\/\//.test(server)) {
      setLocalError("服务器地址需以 wss:// 或 ws:// 开头");
      return;
    }
    if (mode === "code") {
      if (!codeValid) {
        setLocalError("配对码为 8 位（字母 A-Z 或数字 2-7）");
        return;
      }
      setLocalError("");
      onConnectWithCode(normalizedCode, server);
      return;
    }
    if (!idValid) {
      setIdTouched(true);
      setLocalError("设备 ID 为 9 位数字");
      return;
    }
    if (!password) {
      setPasswordTouched(true);
      setLocalError("请输入 6 位连接密码");
      return;
    }
    if (!passwordValid) {
      setPasswordTouched(true);
      setLocalError("密码为 6 位字母或数字");
      return;
    }
    setLocalError("");
    onConnect(id, password, server);
  };

  const pickRecent = (deviceId: string) => {
    if (busy) return;
    setId(deviceId);
    setPassword("");
    setShowPassword(false);
    setIdTouched(false);
    setPasswordTouched(false);
    setLocalError("");
    // 连接密码每次由用户重新输入，浏览器只保留设备 ID 历史。
    passwordInput.current?.focus();
  };

  const message = localError || error;

  const trackGlow = (event: React.PointerEvent<HTMLDivElement>) => {
    // 触屏没有悬停，不做发光，避免留下一个停在手指位置的亮斑。
    if (event.pointerType !== "mouse") return;
    const element = glow.current;
    if (!element) return;
    element.style.setProperty("--glow-x", `${event.clientX}px`);
    element.style.setProperty("--glow-y", `${event.clientY}px`);
  };

  return (
    <div className="connect-root" ref={rootRef} onPointerMove={trackGlow}>
      <div ref={glow} className="connect-glow" aria-hidden="true">
        Odesk
      </div>
      <main className="connect-layout">
        <section className="connect-intro" ref={introRef}>
          <h1 className="connect-title">
            随时连接<span>你的电脑。</span>
          </h1>
          <p className="connect-lede">
            Odesk 是自托管的远程桌面：在浏览器里输入设备端显示的设备 ID 与密码，
            即可查看并操作远端桌面，无需安装插件。
          </p>
          <nav className="connect-resources" aria-label="Odesk 资源">
            <div className="connect-resource-actions">
              {platforms.some((platform) =>
                platform.variants.some((variant) => variant.url),
              ) ? (
                <button
                  type="button"
                  className="connect-action"
                  onClick={() => setDownloadOpen(true)}
                >
                  下载 Odesk
                </button>
              ) : (
                <span
                  className="connect-action connect-action-disabled"
                  aria-disabled="true"
                  title="暂未提供客户端下载"
                >
                  下载 Odesk
                </span>
              )}
              <a className="connect-action" href="#device-id">
                打开 Web 客户端
              </a>
              <button
                type="button"
                className="connect-action"
                onClick={() => setSupportOpen(true)}
              >
                请作者喝杯咖啡
              </button>
            </div>
            <div className="connect-resource-links">
              <span className="connect-link-placeholder" aria-hidden="true">
                查看源代码
              </span>
              <span className="connect-link-placeholder" aria-hidden="true">
                自托管指南
              </span>
            </div>
          </nav>
        </section>

        <section className="connect-panel" aria-label="连接设备">
          <button
            type="button"
            onClick={onToggleTheme}
            className="connect-theme"
            aria-label={theme === "dark" ? "切换到亮色" : "切换到暗色"}
          >
            {theme === "dark" ? <SunIcon className="h-5 w-5" /> : <MoonIcon className="h-5 w-5" />}
          </button>

          <div className="connect-modes" role="tablist" aria-label="连接方式">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "code"}
              onClick={() => {
                setMode("code");
                setLocalError("");
              }}
              className={mode === "code" ? "connect-mode connect-mode-active" : "connect-mode"}
            >
              配对码
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "id"}
              onClick={() => {
                setMode("id");
                setLocalError("");
              }}
              className={mode === "id" ? "connect-mode connect-mode-active" : "connect-mode"}
            >
              设备 ID
            </button>
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {mode === "code" && (
              <div className="connect-option">
                <label htmlFor="pair-code">一次性配对码</label>
                <input
                  id="pair-code"
                  value={code}
                  onChange={(event) => {
                    setCode(
                      event.target.value
                        .replace(/[^A-Za-z2-7]/g, "")
                        .toUpperCase()
                        .slice(0, 8),
                    );
                    setLocalError("");
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="8 位配对码"
                  className="connect-code-input"
                />
              </div>
            )}

            {mode === "id" && (
              <>
                <div className="connect-option">
                  <label htmlFor="device-id">远程设备 ID</label>
                  <input
                    id="device-id"
                    value={id}
                    onChange={(event) => {
                      setId(event.target.value.replace(/\D/g, "").slice(0, 9));
                      setIdTouched(false);
                      setLocalError("");
                    }}
                    onBlur={() => {
                      if (!id) {
                        setIdTouched(true);
                        setLocalError("请输入远程设备 ID");
                        return;
                      }
                      if (!idValid) {
                        setIdTouched(true);
                        setLocalError("设备 ID 为 9 位数字");
                      }
                    }}
                    inputMode="numeric"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="输入远程设备 ID"
                    aria-invalid={idTouched && !idValid}
                    aria-describedby="connect-feedback"
                  />
                </div>

                <div className="connect-option">
                  <label htmlFor="device-password">密码</label>
                  <div className="connect-password-field">
                    <input
                      id="device-password"
                      ref={passwordInput}
                      value={password}
                      onChange={(event) => {
                        setPassword(
                          event.target.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 6),
                        );
                        setPasswordTouched(false);
                        setLocalError("");
                      }}
                      onBlur={() => {
                        if (!password) {
                          setPasswordTouched(true);
                          setLocalError("请输入 6 位密码");
                          return;
                        }
                        if (!passwordValid) {
                          setPasswordTouched(true);
                          setLocalError("密码为 6 位字母或数字");
                        }
                      }}
                      type={showPassword ? "text" : "password"}
                      name="password"
                      inputMode="text"
                      autoComplete="current-password"
                      maxLength={6}
                      placeholder="输入 6 位密码"
                      aria-invalid={passwordTouched && !passwordValid}
                      aria-describedby="connect-feedback"
                    />
                    <button
                      type="button"
                      className="connect-password-toggle"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? "隐藏密码" : "显示密码"}
                      aria-pressed={showPassword}
                      title={showPassword ? "隐藏密码" : "显示密码"}
                    >
                      {showPassword ? (
                        <EyeOffIcon className="h-4 w-4" />
                      ) : (
                        <EyeIcon className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}

            <p
              id="connect-feedback"
              className="connect-feedback"
              role="status"
              aria-live="polite"
              data-tone={message ? "error" : undefined}
            >
              {message}
            </p>

            <div className="connect-actions">
              <button
                type="submit"
                className="connect-submit"
                disabled={busy || !formValid}
              >
                {busy ? (
                  <>
                    <Spinner className="h-4 w-4 animate-spin" />
                    正在连接
                  </>
                ) : (
                  "连接"
                )}
              </button>
            </div>
          </form>

          {recent.length > 0 && mode === "id" && (
            <div className="connect-recent">
              <div className="connect-recent-head">
                <HistoryIcon className="h-3.5 w-3.5" />
                <span>最近连接</span>
              </div>
              <div className="connect-recent-list">
                {recent.map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => pickRecent(device.id)}
                    className="connect-recent-item"
                  >
                    <span className="connect-recent-id">{device.id}</span>
                    <span className="connect-recent-date">
                      {new Date(device.last).toLocaleDateString("zh-CN")}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <p className="connect-version">version {pkg.version}</p>
          <p className="connect-legal">
            <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">
              浙ICP备2026111709号
            </a>
          </p>
        </section>
      </main>

      {downloadOpen && (
        <div
          className="download-overlay"
          role="presentation"
          onClick={() => setDownloadOpen(false)}
        >
          <div
            className="download-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="download-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="download-head">
              <div>
                <h2 className="download-title" id="download-title">
                  下载 Odesk
                </h2>
                <p className="download-subtitle">
                  选择平台与安装方式，安装包用于被控端
                </p>
              </div>
              <button
                type="button"
                className="download-close"
                aria-label="关闭"
                onClick={() => setDownloadOpen(false)}
              >
                ×
              </button>
            </header>

            <div className="download-body">
              <div className="download-platforms" role="tablist" aria-label="平台">
                {platforms.map((item) => {
                  const active = item.key === downloadPlatform;
                  const ready = item.variants.some((variant) => variant.url);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      disabled={!ready}
                      onClick={() => setDownloadPlatform(item.key)}
                      className={
                        active
                          ? "download-platform download-platform-active"
                          : "download-platform"
                      }
                    >
                      <span className="download-platform-name">{item.name}</span>
                      <span className="download-platform-note">{item.note}</span>
                    </button>
                  );
                })}
              </div>

              <div className="download-variants">
                {platforms.filter(
                  (item) => item.key === downloadPlatform,
                ).map((item) =>
                  item.variants.length === 0 ? (
                    <p className="download-empty" key={item.key}>
                      {item.name} 客户端还在构建中，暂时请选择其他平台。
                    </p>
                  ) : (
                    item.variants.map((variant) => (
                      <div className="download-variant" key={variant.label}>
                        <div className="download-variant-info">
                          <span className="download-variant-name">
                            {variant.label}
                          </span>
                          <span className="download-variant-hint">
                            {variant.hint}
                          </span>
                          <span className="download-variant-file">{variant.file}</span>
                        </div>
                        {variant.url ? (
                          <a
                            className="download-variant-action"
                            href={variant.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            下载
                          </a>
                        ) : (
                          <span
                            className="download-variant-action download-variant-action-disabled"
                            aria-disabled="true"
                          >
                            暂未提供
                          </span>
                        )}
                      </div>
                    ))
                  ),
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {supportOpen && (
        <div
          className="download-overlay"
          role="presentation"
          onClick={() => setSupportOpen(false)}
        >
          <div
            className="download-dialog support-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="support-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="download-head">
              <div>
                <h2 className="download-title" id="support-title">
                  请作者喝杯咖啡
                </h2>
                <p className="download-subtitle">
                  Odesk 完全免费且开源，如果它帮到了你，欢迎扫码请作者喝杯咖啡
                </p>
              </div>
              <button
                type="button"
                className="download-close"
                aria-label="关闭"
                onClick={() => setSupportOpen(false)}
              >
                ×
              </button>
            </header>

            <div className="support-codes">
              {SUPPORT_CODES.map((code) => (
                <figure className="support-code" key={code.name}>
                  <img src={code.src} alt={`${code.name}收款码`} />
                  <figcaption>
                    {code.name} · {code.hint}
                  </figcaption>
                </figure>
              ))}
            </div>

            <p className="support-note">
              赞助完全自愿，不影响任何功能；款项仅用于域名、服务器与开发开销。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
