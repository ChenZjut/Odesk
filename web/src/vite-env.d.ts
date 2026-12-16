/// <reference types="vite/client" />

interface ImportMetaEnv {
  // 被控端 Windows 安装版（NSIS 安装包）下载地址；未配置时弹窗内该项置灰。
  readonly VITE_DOWNLOAD_WINDOWS_INSTALLER?: string;
  // 被控端 Windows 免安装版（zip）下载地址；未配置时弹窗内该项置灰。
  readonly VITE_DOWNLOAD_WINDOWS_PORTABLE?: string;
  // 被控端 Linux 安装版（deb）与 Xfce 虚拟桌面附加包（deb）；未配置时置灰。
  readonly VITE_DOWNLOAD_LINUX_INSTALLER?: string;
  readonly VITE_DOWNLOAD_LINUX_VIRTUAL_DESKTOP?: string;
  // 被控端 macOS 安装版（pkg）与免安装版（zip）；未配置时置灰。
  readonly VITE_DOWNLOAD_MACOS_INSTALLER?: string;
  readonly VITE_DOWNLOAD_MACOS_PORTABLE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
