/// <reference types="vite/client" />

interface ImportMetaEnv {
  // 被控端安装包下载地址；未配置时首页下载入口保持禁用。
  readonly VITE_DESKTOP_DOWNLOAD_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
