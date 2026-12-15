/// <reference types="vite/client" />

interface ImportMetaEnv {
  // 被控端 Windows 安装版（NSIS 安装包）下载地址；未配置时弹窗内该项置灰。
  readonly VITE_DOWNLOAD_WINDOWS_INSTALLER?: string;
  // 被控端 Windows 免安装版（zip）下载地址；未配置时弹窗内该项置灰。
  readonly VITE_DOWNLOAD_WINDOWS_PORTABLE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
