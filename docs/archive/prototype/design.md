# 教室运行中心 · 前端设计规范（design.md）

> **本文件是本项目的唯一视觉权威。**
> 每次新建或修改页面/组件前，**必须先完整阅读本文件**，严格按下述 token 与组件规范实现，确保全项目风格统一，禁止自创色值、圆角、阴影。
>
> 适用范围：`frontend/`（React 19 + TypeScript + Tailwind v3 + Semi Design 19 组件内核）。
> 设计体系来源：koi-ui 企业级后台规范（主色 `#2992FF`）+ Semi Design 组件内核；桌面端与移动端**共用同一套 token**，仅在断点呈现不同布局。
> 视觉外壳以本文件为准；Semi 只承担「表格 / 表单 / 弹窗 / 选择器」内核，接入边界与约束见 **4.16**。

---

## 一、配色

### 1.1 主色（品牌蓝 brand，9 级色阶）

主色为 koi-ui 官方 primary `#2992FF`，色阶按 Element Plus 官方混色算法生成。**所有蓝色一律使用 `brand-*` 工具类，禁止使用 `blue-*` / `violet-*` 等 Tailwind 原生蓝色系或紫色。**

| token | 色值 | 用途 |
|---|---|---|
| `brand-50` | `#EAF4FF` | hover 淡底、选中态淡背景 |
| `brand-100` | `#D4E9FF` | 更淡的分隔/描边、徽章边框 |
| `brand-200` | `#A9D3FF` | 搜索框 focus ring、浅描边 |
| `brand-300` | `#94C9FF` | 卡片 hover 描边、focus ring（表单） |
| `brand-400` | `#7FBEFF` | 暗色下的浅蓝字 |
| `brand-500` | `#2992FF` | **primary：主按钮、激活态、链接、图标、强调** |
| `brand-600` | `#2992FF` | 主按钮（与 500 同值）、正文蓝字 |
| `brand-700` | `#2175CC` | 主按钮按压（可省略，默认用 600） |
| `brand-800` | `#1A5EAA` | 深蓝（少用） |
| `brand-900` | `#123E80` | 极深蓝（少用） |

**用法铁律**
- 主按钮 / 侧栏激活 / Tab 下划线 / 进度条 → 直接用 `brand-500`（hover 用 `brand-600`）。
- 淡底强调（选中行、hover 底）→ `brand-50`。
- 文字/图标强调 → `text-brand-600`；图标可用 `text-brand-500`。
- 暗色下的蓝色淡底 → `dark:bg-brand-500/15`，文字 `dark:text-brand-300`，描边 `dark:border-brand-500/30`。

### 1.2 状态语义色（辅助色）

状态一律走「浅底 + 深字 + 同色系描边」的胶囊徽章（见 `StatusTag` 组件），**禁止手工写橙色/绿色胶囊的成套样式**。

| 语义 | 主色（文字/图标） | 淡底 | 描边 | 用途 |
|---|---|---|---|---|
| 信息 info（蓝）| `brand-600 #2992FF` | `brand-50 #EAF4FF` | `brand-100 #D4E9FF` | 检查中 |
| 成功 success（绿）| `emerald-600 #059669` | `emerald-50 #ECFDF5` | `emerald-100 #D1FAE5` | 已完成、正常 |
| 警告 warning（橙）| `orange-600 #EA580C` | `orange-50 #FFF7ED` | `orange-100 #FFEDD5` | 待检查、需注意 |
| 危险 danger（红）| `red-600 #DC2626` | `red-50 #FEF2F2` | `red-100 #FEE2E2` | 有故障、错误 |
| 中性 neutral（灰）| `slate-500 #64748B` | `slate-100 #F1F5F9` | `slate-200 #E2E8F0` | 未知、禁用 |

**破坏性操作按钮**用 `rose-500 #F43F5E`（hover `rose-600 #E11D48`），与「危险状态标签」的红色区分开。

### 1.3 背景色

| 层级 | 明亮 | 暗色 |
|---|---|---|
| 页面画布背景 | `#F5F7FA`（即 `bg-[#F5F7FA]`）| `slate-950 #020617` |
| 卡片 / 面板 | `white #FFFFFF` | `slate-900 #0F172A` |
| 侧栏 / 顶栏（固定深色，不随主题切换） | `slate-900 #0F172A` | `slate-900 #0F172A` |
| 次级填充（输入框、表头、hover 底）| `slate-50 #F8FAFC` / `slate-100 #F1F5F9` | `slate-800 #1E293B` |
| 遮罩 | `slate-900/40` | 同 |

### 1.4 文字色

| 用途 | 明亮 | 暗色 |
|---|---|---|
| 主标题 / 强调数值 | `slate-800 #1E293B`（标题条用 `gray-800 #1F2937`）| `slate-100 #F1F5F9` |
| 正文 / 次级正文 | `slate-600 #475569` / `slate-700 #334155` | `slate-200/300` |
| 辅助说明 / 占位符 | `slate-400 #94A3B8` / `slate-500 #64748B` | `slate-400/500` |
| 品牌蓝文字 | `brand-600 #2992FF` | `brand-300/brand-400` |

### 1.5 边框色

| 用途 | 明亮 | 暗色 |
|---|---|---|
| 卡片 / 分隔线（默认）| `slate-100 #F1F5F9` | `slate-800 #1E293B` |
| 输入框 / 次级描边 | `slate-200 #E2E8F0` | `slate-700 #334155` |
| hover 强调描边 | `brand-200 #A9D3FF` | `slate-700` |

### 1.6 教务中控界面 · 亮色调优（工作台 / 教室详情 / 全部后台内容页）

适用于**桌面端管理后台的全部内容页面**（工作台「教室总览」、教室详情、课程表、教室二维码、用户管理、角色管理、登录日志、操作日志、个人中心等），用于解决亮色过白刺眼、层级弱、长时间查看疲劳的问题。
> 本节只改**亮色**；**深色一律沿用第 1.1~1.5 节的 token，不得改动**。本节 token 覆盖所有后台内容页，作为全局亮色基调的补充。

**核心色值速查（亮色）**

| 语义 | token | 色值 |
|---|---|---|
| 页面画布背景 | `bg-[#eef1f5]` | `#eef1f5` |
| 卡片背景（替代纯白）| `bg-[#f7f8fa]` | `#f7f8fa` |
| 图标/次级填充底（卡内小圆角块）| `bg-[#eef1f5]` | `#eef1f5` |
| 低饱和品牌蓝（统计/开机/文本强调）| `text-[#5b7aa6]` | `#5b7aa6` |
| 低饱和砖红（占用/故障/一键关机）| `text-[#b55454]` / `bg-[#b55454]` | `#b55454` |
| 低饱和青绿（空闲）| `text-[#3f7d6d]` | `#3f7d6d` |
| 主文字 | `text-[#1f2430]` | `#1f2430` |
| 次级文字 | `text-[#5c6270]` | `#5c6270` |
| 弱化文字 / 占位 | `text-[#8a8f99]` | `#8a8f99` |
| 输入框边框（默认）| `border-[#d9dde3]` | `#d9dde3` |
| 输入框聚焦边框（低饱和蓝）| `focus:border-[#5b7aa6] focus:ring-[#5b7aa6]/20` | `#5b7aa6` |

**状态胶囊降饱和（亮色）**

| 状态 | 淡底 | 文字 | 边框 | 圆点 |
|---|---|---|---|---|
| 占用（砖红）| `bg-[#f6edea]` | `text-[#b55454]` | `border-[#e3cdc7]` | `bg-[#b55454]` |
| 空闲（青绿）| `bg-[#ebf3f0]` | `text-[#3f7d6d]` | `border-[#cfe0d8]` | `bg-[#3f7d6d]` |
| 卡片弱填充（占用）| `bg-[#f6edea]/50` | — | — | — |
| 卡片弱填充（空闲）| `bg-[#ebf3f0]/50` | — | — | — |

**筛选 / 楼栋标签（亮色）**
- 选中：浅蓝灰底 `bg-[#e8edf5]` + 低饱和蓝边框 `border-[#b9c6d8]` + 文字 `text-[#4a6790]`
- 未选中：`bg-[#f7f8fa]` + 文字 `text-[#5c6270]`，hover 文字 `text-[#4a6790]`

**阴影与层级（亮色）**
- 卡片极轻阴影：`shadow-[0_2px_8px_rgba(0,0,0,0.04)]` + 细描边 `ring-1 ring-[rgba(0,0,0,0.06)]`
- hover 抬升克制：`hover:-translate-y-0.5` + `hover:shadow-[0_2px_10px_rgba(0,0,0,0.07)]`
- **禁止**大发光 / 强阴影（如 `0_16px_40px`）、禁止亮翠绿 / 亮鲜红的高饱和背景平铺；状态一律用「边框高亮 + 小标签」

> 说明：本小结色值适用于全部后台内容页的亮色分支；新页面实现前先读本节 token 再实现，禁止自创新色值。

---

## 二、字体

> 全站只有**一套字体栈、一套字阶**。页面禁止再出现 `text-[11px]` / `text-[13px]` 这类硬编码字号。

### 2.1 字体族（唯一）

```css
'Inter Variable', 'Noto Sans SC', 'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei', system-ui, sans-serif
```

- 拉丁字符优先 `Inter Variable`（随包打包，按 unicode-range 分片，实际只下载 latin 分片约 47KB），跨 Windows / macOS / 鸿蒙一致。
- 中文依次回退 `Noto Sans SC` / 苹方 / 鸿蒙黑体 / 微软雅黑；除代码场景的 `font-mono` 外，禁止在组件内单独声明字体。
- `tailwind.config.js` 的 `fontFamily.sans` 必须与本条一致；Semi 组件内部的 `font-family` 统一改为 `inherit`。

### 2.2 字阶（7 个语义 token）

| token | class | 字号 / 行高 | 字重 | 用途 |
|---|---|---|---|---|
| display | `type-display` | 24 / 32 | 600 | `StatCard` 数值、登录大标题 |
| h1 | `type-h1` | 20 / 28 | 600 | `PageHeader` 页面标题 |
| h2 | `type-h2` | 16 / 24 | 600 | 卡片 / 弹窗 / 侧栏 / 区块标题 |
| body | `type-body` | 14 / 20 | 400 | 表格、表单、按钮、正文 |
| body-strong | `type-body-strong` | 14 / 20 | 500 | 关键字段、当前项、表格首列 |
| caption | `type-caption` | 12 / 16 | 400 | 辅助说明、指标名、时间 |
| caption-strong | `type-caption-strong` | 12 / 16 | 500 | 表头、状态标签、徽章 |

### 2.3 效果约定

- **字重上限 600**：不再使用 `font-bold`(700)，中文 700 会糊；标题一律 600。
- **数字对齐**：全站 `font-variant-numeric: tabular-nums`，表格 / 指标 / 时间列自动对齐。
- **中文不加字距**：禁止 `tracking-wide`；只有全大写英文小标签才允许 `tracking-[0.04em]`。
- **行高固定**：使用 token 自带行高，不手写 `leading-*`（特殊紧凑场景除外）。
- **抗锯齿**：`-webkit-font-smoothing: antialiased` / `-moz-osx-font-smoothing: grayscale` 全站开启。
- **大屏例外**：`dp-stage`（固定 1920×1080 深色舞台）保留自己的 30 / 42 / 64 大字号，不受本字阶约束。

### 2.4 存量写法映射（禁止新增旧写法）

| 旧写法 | 新 token |
|---|---|
| `text-[9px]` / `text-[10px]` / `text-[11px]` / `text-[12px]` / `text-xs` | `type-caption` |
| `text-[13px]` / `text-sm` | `type-body` |
| `text-[15px]` / `text-[18px]` / `text-base` / `text-lg` | `type-h2` |
| `text-xl` | `type-h1` |
| `text-[22px]` / `text-2xl` | `type-display` |
| `font-bold` | `font-semibold`（600） |
| `tracking-wide` | 删除，字距归 0 |

全站已按上表批量替换（约 750 处），不改 JSX 结构、不改业务逻辑。仅两处例外：富文本编辑器内容区（`rte-content`，`@layer` 之外的行内排版）与 `dp-stage` 大屏字号不参与替换。

---

## 三、间距

采用 Tailwind 4px 基准（`1` = 4px）。

### 3.1 页面内边距（主内容区 `<main>`）

| 场景 | class | 值 |
|---|---|---|
| 桌面 | `p-8` | 32px |
| 移动端 | `p-4 pb-16` | 16px（底部再留出底部 Tab 高度）|
| 桌面普通用户（底栏布局）| `p-8 pb-28` | 32px + 底部留白 |

### 3.2 卡片内边距

| 场景 | class | 值 |
|---|---|---|
| 紧凑卡（统计卡）| `p-4` | 16px |
| 标准卡 | `p-5` | 20px |
| 宽松卡 / 弹窗 | `p-6` | 24px |

### 3.3 模块与元素间距

| 用途 | class | 值 |
|---|---|---|
| 标题条与内容之间 | `mb-5` | 20px |
| 卡片网格间距 | `gap-3` ~ `gap-4` | 12–16px |
| 表单行之间 | `space-y-4` | 16px |
| 列表项之间 | `space-y-1` ~ `space-y-2` | 4–8px |
| 标签/按钮组内 | `gap-1.5` ~ `gap-2` | 6–8px |
| 图标与文字之间 | `gap-1.5` / `gap-2` / `gap-3` | 6/8/12px |

### 3.4 触屏最小尺寸（移动端）

- 可点触目标 **≥ 44px**（`min-h-[44px]`）。
- 主操作大按钮 **≥ 52px**（`min-h-[52px]`，如扫码、确认打卡）。
- 底部 Tab 项 **≥ 52px**（`min-h-[52px]`）。

---

## 四、组件样式

### 4.1 圆角规范（统一，禁止随意取值）

| 元素 | class | 值 |
|---|---|---|
| 小元素（徽章、分页、标签页）| `rounded-lg` | 8px |
| 标准控件（按钮、输入框、图标按钮、下拉）| `rounded-xl` | 12px |
| 卡片 / 面板 / 弹窗 | `rounded-2xl` | 16px |
| 胶囊 / 圆点 | `rounded-full` | 9999px |
| 底部抽屉（Bottom Sheet）顶角 | `rounded-t-3xl` | 24px |

### 4.2 阴影规范

| 场景 | class |
|---|---|
| 一般卡片 | `shadow-sm` |
| 精致卡片（柔和多层，工作台卡片/统计卡）| `shadow-[0_1px_2px_rgba(0,0,0,0.03),0_4px_20px_rgba(0,0,0,0.06)]` |
| 卡片 hover 抬升 | `hover:shadow-[0_1px_3px_rgba(0,0,0,0.04),0_16px_40px_rgba(0,0,0,0.10)]`，配合 `hover:-translate-y-0.5` ~ `-y-1` |
| 弹窗 / 抽屉 | `shadow-xl` |
| 下拉菜单 | `shadow-lg` |

> 暗色下阴影普遍不透光，以 `dark:border-slate-800` + 提亮背景来区分层级，阴影可弱化。

### 4.3 按钮

统一：`transition-colors`、`disabled:opacity-60`、圆角 `rounded-xl`、正文 `text-sm font-medium`。

| 类型 | 规范 class |
|---|---|
| **主按钮** | `flex items-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-600 disabled:opacity-60` |
| **次按钮 / 幽灵** | `rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-600 transition-colors hover:bg-slate-50` |
| **危险按钮** | `... bg-rose-500 text-white hover:bg-rose-600 ...` |
| **图标按钮（工具栏）** | `flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-brand-50 hover:text-brand-600` |
| **移动端主按钮** | `flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-500 text-base font-semibold text-white`，按压 `active:scale-[0.99]` |
| **文字操作（表格行）** | 蓝色 `text-brand-600 hover:text-brand-700`；删除 `text-red-600` |

### 4.4 卡片

| 类型 | 规范 class |
|---|---|
| **标准卡** | `rounded-2xl bg-white p-5 shadow-sm dark:bg-slate-900` |
| **统计卡** | `rounded-xl border border-slate-100 bg-white p-4 shadow-[0_1px_2px_rgba(31,41,55,0.04),0_1px_3px_rgba(31,41,55,0.04)] transition-all duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[0_2px_6px_rgba(31,41,55,0.05),0_8px_24px_rgba(31,41,55,0.06)] dark:border-slate-800 dark:bg-slate-900` |
| **可点击卡（列表项）** | 标准卡 + `cursor-pointer transition-all hover:-translate-y-1 hover:shadow-[...] active:scale-[0.98]` |

卡片结构建议：主标题（`text-sm/base font-semibold`）+ 状态胶囊（`StatusTag`）+ 副信息（`text-xs text-slate-400`）。

### 4.5 导航

**桌面侧边栏 `Sidebar`**：**固定深色**，不随亮/暗主题切换，`bg-slate-900 border-r border-slate-800`，宽 `w-64`（折叠 `w-20`）。文字固定使用白色系：主文字 `text-slate-100`、次级 `text-slate-400`。
- 一级菜单项：`flex items-center rounded-xl px-3 py-2.5 text-sm`；激活 `font-medium text-brand-300`（图标 `text-brand-400`），非激活 `text-slate-400 hover:bg-white/5 hover:text-slate-100`。
- 二级菜单项：`flex items-center rounded-lg border-l-2 py-2 pl-3 pr-2 text-sm`；激活 `border-brand-400 bg-brand-500/15 font-medium text-brand-300`。
- 折叠逻辑：默认仅展开「当前路由所在分组」，其余收起。
- Logo 区：`border-b border-slate-800`，校徽容器保留白底以突出校徽，标题 `text-slate-100`。
- 收起态悬浮面板：同样固定深色 `bg-slate-800/95 border-slate-600`。

**桌面顶栏 `Topbar`**：高 `h-16`（移动 `h-14`），**固定深色**、与侧栏同色 `bg-slate-900 border-b border-slate-800`，不随主题切换。
- 面包屑：当前级 `text-slate-100`，上级 `text-slate-500`，分隔符 `text-slate-600`。
- 工具栏图标按钮：`text-slate-400 hover:bg-white/10 hover:text-white`；分隔线 `bg-white/10`；搜索框 `bg-white/10 text-slate-200 placeholder:text-slate-500`。
- 用户区：姓名 `text-slate-200`，hover 底色 `bg-white/10`；退出按钮 hover `bg-rose-500/15 text-rose-400`。
- 主题切换下拉：固定深色面板 `bg-slate-800 border-slate-700`。

**主题作用范围**：亮/暗切换只作用于**内容区**（页面画布、卡片、面板、`TabsBar`、表单等），侧栏与顶栏始终为深色，形成固定深色外壳 + 可变内容区的结构。

**多标签栏 `TabsBar`**：跟随主题，`border-b bg-white px-4 py-2 dark:bg-slate-900`；激活项底部高亮线 `h-0.5 rounded-full bg-brand-500`。

**页面切换动效**：仅教室总览 ↔ 教室详情的跳转加方向性进入动画——进入详情从右向左滑入（`page-enter-forward`），从详情返回则从左向右滑入（`page-enter-back`）；位移 `clamp(28px, 3vw, 64px)`（大屏更明显，窄屏不小于 28px）+ 透明度 0 → 1，时长 320ms，缓动 `cubic-bezier(0.16,1,0.3,1)`。只做进入动画、不做离场层，避免双页面叠加造成布局跳动；滚动容器需 `overflow-x-hidden` 防止位移产生横向滚动条；`prefers-reduced-motion` 下关闭动画。其余路由切换保持即时，不额外加动效。

**移动端底部 Tab `MobileTabBar`**：`fixed bottom-0 border-t bg-white`，含 `env(safe-area-inset-bottom)` 安全区；每项 `flex min-h-[52px] flex-col items-center justify-center gap-1 text-xs`；激活 `text-brand-600`。
- **普通用户三区布局**：左「工作台」/ 右「我的」各 `flex-1`，中间为 `w-24` 占位区内的**上凸圆形相机按钮**（`h-16 w-16 rounded-full bg-brand-500 text-white`，`-translate-y-6` 凸出栏体，`ring-4 ring-white dark:ring-slate-900` 制造缺口感，`shadow-[0_10px_28px_rgba(41,146,255,0.5)]`，无文字，仅 `aria-label="扫码打卡"`）；点击直接唤起系统相机拍照解码（**禁止浏览器实时摄像头预览**），解码中按钮显示 `Loader2` 并禁用；成功后跳 `/workbench/:roomId`。
- **拍照解码链路**：纯 canvas 解码，不依赖任何隐藏 DOM 容器。顺序为「原生 `BarcodeDetector`（整图，最长边 ≤2200px）→ `jsQR`（`inversionAttempts:'attemptBoth'`）1600px → 1000px → 中心 60% 裁切 1400px → 700px」，全部失败即抛错提示重拍。**禁止使用 html5-qrcode 的 `scanFile` 兜底**：它依赖隐藏 DOM 容器，内部 `onload` 抛错时 Promise 永久挂起，表现为按钮一直转圈；其 ZXing 固定 `TRY_HARDER=false` 且不缩放原图，手机大图识别率低。
- **file input 可点击性**：必须由 `<label htmlFor={inputId}>` 原生触发（禁止仅用程序化 `input.click()`，部分 WebView 会拦截导致相机完全不弹）；input 不得 `display:none`，用 `absolute h-px w-px overflow-hidden opacity-0`；**不设 `capture` 属性**（部分 WebView/内置浏览器会因此静默失败，去掉后系统选择器仍提供「拍照」入口）；每次选择后清空 `value` 以便重拍同一张。
- **扫码失败反馈**：失败提示必须渲染在 Tab 栏上方的固定浮层（`fixed z-50`，`bottom: calc(92px + env(safe-area-inset-bottom))`，4s 自动消失），不依赖页面级 `<Toaster>`——「我的」页未挂载 Toaster，`toast` 不可见；同时 `console.error` 输出原始错误便于真机排查。
- **管理员布局**：保持 `grid grid-cols-3` 的「教室总览 / 监控 / 账号管理」，不出现中间相机按钮。
- 由于中间按钮上凸 20px，普通用户移动端内容区底部留白用 `pb-24`。

### 4.6 输入框 / 表单

标准：`w-full rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-300 dark:bg-slate-800 dark:text-slate-100`。

- 搜索框：`rounded-xl bg-slate-100 py-2 pl-9`（左侧留图标位），focus ring 用 `brand-200`。
- 表单必填校验错误：`text-xs text-red-600`。

### 4.7 状态徽章 `StatusTag`

`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 type-caption-strong` + 第 1.2 节的语义色。可选前置圆点 `h-1.5 w-1.5 rounded-full`。

用法：`<StatusTag tone="warning" label="待检查" dot />`。**禁止**再手写状态胶囊的成套颜色。

### 4.8 弹窗 / 底部面板 `AppDialog`

统一壳，`placement="center"` 为居中对话框，`placement="bottom"` 为底部面板（Bottom Sheet）。
- 遮罩 `bg-slate-900/40`，点击关闭，打开时锁背景滚动。
- 居中：`rounded-2xl p-6`；底部：`rounded-t-3xl`，标题/底栏 sticky，带安全区内边距。
- 关闭按钮：`h-8 w-8 rounded-xl text-slate-400 hover:bg-slate-100`。
- **禁止**各页面自写 Modal，一律复用 `AppDialog`。
- **实现层**：外观与 `placement` 契约不变，内核可换 Semi `Modal`（center）/ `SideSheet`（bottom）；遮罩、关闭与滚动锁定由内核提供。

---

### 4.9 教室扫码工作台（移动端大圆操作面板）

手机扫教室码进入的工作台，整屏只保留**一个圆形主操作**，不堆卡片、不出现第二个主按钮。

- **布局**：顶部一行「返回 + 教室名」，**不显示「待打卡/已打卡」状态标签**（打卡状态已由圆盘颜色与文案表达）；数据胶囊则**位于大圆盘正上方**（与大圆盘同处一个纵向居中容器，间距 `mb-8`(32px)，水平居中，需大于装饰圆环 24px 的外扩范围）：`flex w-fit`、`rounded-full`、`border-brand-100 bg-brand-50/50`、无阴影；左侧 15px 电脑图标，其后依次为 `开机`（`text-xs` 浅灰）+ 数字（`text-2xl font-bold` 深色）+ `/` + `共 Y 台`（`text-xs` 浅灰）；**禁止使用横跨屏幕的白色宽卡片**，也不得让胶囊与圆盘之间出现大片空白；不在界面展示打卡进度，打卡是否完成由圆钮变绿表达。
- **圆按钮尺寸**：`min(78vw, 46vh, 360px)`，桌面端封顶 360px，保持正圆；触控目标远大于 44px 下限。
- **配色**（状态驱动，亮/暗双主题，主文案统一 `text-white`）：

  | 状态 | 明亮 | 暗色 |
  |---|---|---|
  | 默认（待打卡）| `from-brand-400 via-brand-500 to-brand-600` + 蓝色外发光 | `dark:from-brand-500 dark:via-brand-600 dark:to-brand-700` |
  | 可关机（有电脑开机）| `from-rose-400 via-rose-500 to-rose-600` + 玫瑰外发光 | `dark:from-rose-500 dark:via-rose-600 dark:to-rose-700` |
  | 关机中 | 同可关机，中心图标换 Loader 旋转 | 同左 |
  | 已打卡 | `from-emerald-400 via-emerald-500 to-emerald-600` + 白色对勾图标 | `dark:from-emerald-500 dark:via-emerald-600 dark:to-emerald-700` |

  > 禁止使用灰色渐变表达默认态（会被误读为 Disabled）；默认态必须是可点击的品牌蓝/科技青。

- **质感**：主圆外叠一层同色低透明度大模糊光晕（`blur-3xl` + `shadow-[...0_0_60px...]` 外发光，幅度克制）；圆内左上 `radial-gradient` 高光；圆外两条低透明度同心动效环（45–60s 线性旋转），`prefers-reduced-motion` 下静止。
- **按压反馈**：`hover:scale-105 active:scale-95`，过渡 200ms；关机中禁用重复点击。
- **文案**：主文案 20–24px 粗体（一键值班打卡 / 一键关机 / 正在关机… / 已完成），副文案 12px `text-white/60`（点击进入值班打卡 / 关机自动进入值班打卡 / 点击查看打卡详情）。
- **关机确认**：沿用 `AppDialog` 居中确认框，确认后才下发整间关机；成功后自动打开底部值班打卡面板，并自动勾选「电脑关机」（仅在成功下发台数 > 0 时勾选）。
- **状态同步**：关机指令下发 ≠ 终端已离线，进入工作台时先静默拉取一次 VOI 真实状态；关机成功后按 3/5/7/10/15 秒间隔轮询本机房 VOI 状态（`?sync=0` 不做全量同步），全部离线即提前结束，期间圆钮显示「正在关机…」并禁止重复点击；轮询结束仍有终端在线则恢复「一键关机」供补关。
- **可返回**：打卡面板关闭即回到大圆界面，可再次关机补关；勾选进度按账号保存在服务端，重进教室自动恢复。
- **提交反馈**：确认打卡按钮点击后立即进入「提交中…」态——`Loader2` 旋转图标 + 按钮 `disabled` + `aria-busy`，禁止重复提交；`checkInRoom` 成功则 toast 提示并关闭面板，失败则 toast 报错并在 `finally` 中恢复按钮可点击；未全选时按钮保持禁用灰态。
- **降级**：开机 0 台或无关机权限时圆钮保持默认蓝色「一键值班打卡」，点击后给出提示并直接打开打卡面板。
- **角色开关（一键打卡大圆盘）**：角色管理 →「移动端布局」提供「一键打卡大圆盘」开关，字段 `mobile.checkin`（布尔，缺省开启）；需该角色开放「值班工作台」（`duty.entry`）后才能配置，失去该权限时自动关闭。关闭后该角色进入教室工作台，圆盘**仍然渲染但整体置灰**（`slate` 渐变 + 无外发光 + 无同心动效环高亮），`aria-disabled="true"`、`cursor-not-allowed`，点击不下发关机、不打开打卡面板，仅 toast 提示「该功能已关闭」；灰态仅用于此明确关闭场景，不影响「默认态禁止灰色」的既有规范。开关保存后经 `/auth/events` 刷新 `/auth/me`，移动端实时生效。

### 4.10 值班打卡记录（用户维度）

**数据绑定（后端事实源）**：
- 用户打卡记录以 `duty_user_checks`（日期 + 机房 + 账号唯一）为唯一事实源，表扩展 `completed_at`（可空）。
- 保存勾选清单 = 草稿（`completed_at` 为空）；提交「确认打卡」= 正式记录（写入 `completed_at`）。**口径：提交完成才算一条打卡记录**，草稿不进记录列表。
- `night_duty_records` 仍为房间级完成状态（`completed_by` 为最后提交人），与用户维度记录解耦，逻辑零改动；历史数据兼容：`my-records` 合并 `completed_by` 命中的旧记录，新老数据均可展示。

**手机端「我的」页（`MyRecordsPage`）**：
- 顶部账号卡保留；「打卡记录（稍后）」占位替换为当前用户打卡记录，数据源 `GET /duty/my-records?date=YYYY-MM-DD`（单日查询）。
- **按天左右切换展示，禁止把全部日期一股脑平铺**：标题行左侧「打卡记录」、右侧当日次数「N 次」；其下为日期切换条 `rounded-2xl` 白底卡片，两端为 40×40 圆形按钮（`ChevronLeft` / `ChevronRight`，触控 ≥ 44px），中间为「YYYY-MM-DD + 星期」，当天显示「今天 · 周X」；后一天按钮在未来日期时禁用置灰，**禁止翻到未来**。
- 单日记录卡片：教室名（`text-base`）+ 状态胶囊（已打卡 = emerald、未完成 = slate）· 提交时间 · 勾选摘要「已勾 x/y 项」；卡片内不显示日期（日期由切换器承担）；触控高度 ≥ 44px。
- 空状态：图标 + 主文案「当日暂无打卡记录」+ 副文案「可点击左右箭头查看其他日期」。
- **时间口径**：后端 `completed_at` 以 UTC naive 存储，接口序列化统一补 `Z`（`_iso_utc`），前端 `new Date(iso)` 才会正确换算成本地时间；禁止直接 `isoformat()` 输出不带时区的时间串。

**Web 端「日常管理-值班打卡」（仅管理员）**：
- 新增「日常管理」菜单分组 + 「值班打卡」子菜单（注册 `menu.ts`）；普通用户不显示菜单，后端接口做管理员鉴权兜底。
- 页面双视图，复用 `PageHeader / ProTable / StatusTag / AppDialog`：
  - **记录查询（默认）**：筛选栏（日期范围 + 机房 + 用户 + 状态）+ 表格；列 = 日期 | 星期 | 机房 | 用户 | 勾选项摘要 | 提交时间 | 状态；分页样式与登录日志页一致（「共X条」居左，右侧每页条数 / 页码 / 跳页）。
  - **日视图**：选中日期 → 该天全部机房打卡状态（谁打卡 / 是否完成 / 勾选详情可展开）。
- 状态配色复用 1.2 节语义色：「已打卡」用 emerald、「草稿 / 未完成」用 slate。

### 4.11 移动端扫码工作台（待打卡教室列表）

- **页面高度**：根容器 `mx-auto flex min-h-[calc(100dvh-8.5rem)] w-full max-w-lg flex-col`，与教室扫码工作台口径一致（扣除顶栏 56px + 主内容上下留白 + 底部 Tab 预留）。
- **标题**：固定顶部，不参与垂直居中、不随列表滚动。
- **列表定位**：**顶部对齐**，紧随标题成块排列（标题 `mb-5` + 列表 `pt-6`，合计约 44px 呼吸间距）；条目多时自然向下延伸并由 `<main>` 滚动，位置可预测、数量变化不跳位。**禁止**用 `m-auto` / `justify-center` 让列表在剩余空间居中（会造成标题与列表脱节、卡片悬浮在屏幕中部），也禁止 `justify-center` + `overflow-y-auto` 组合（内容溢出时顶部会被裁切）。
- **卡片**：`px-5 py-8 min-h-[120px]`（上下内边距 32px；32 + 图标 56 + 32 = 120），圆角 `rounded-2xl`，列表间距 `space-y-3`；左侧 `h-14 w-14` 品牌淡底图标块（图标 26px），教室名 `text-lg font-semibold`、楼栋 `text-xs mt-1`；沿用「精致卡片」阴影 + hover 上浮 + `active:scale-[0.98]`。
- **状态一致**：loading 与空态容器同为 `flex flex-1` 居中（空态居中不受列表顶部对齐影响），列表底部留 `pb-6`，多条目滚动到底时不贴 Tab 栏。
- **角色可见性**：`待打卡教室` 分组仅对绑定了「夜班组」角色（`me.roles` 中 `code === 'duty'`）的账号渲染；系统管理员、普通用户等其他角色不展示该分组（`pendingRooms` 直接置空）。判定依据为**绑定角色**而非 `department` 字段（部门可能填「经管实验中心」等，与角色不一致）；「待办任务」分组与空态逻辑保持不变。

---

### 4.12 教室总览 · 卡片内监控小窗

- **卡片内容**：只保留教室名 + 占用/空闲胶囊；移除楼栋/编号副标题，底部操作收为四个等分图标按钮（「教室详情」「场景切换」「一键重启」「一键关机」，占用时后三者置灰，逻辑不变）。不再提供跳转监控中心的按钮。
- **占用临时解锁（课表错误兜底）**：置灰按钮不用 `disabled`（禁用态收不到指针事件，长按接不住），改为 `aria-disabled` + 置灰配色；短按只 toast 提示（有权限时提示「长按可临时解锁」），按住 1.2s（底部出现琥珀色进度条、按钮轻微缩放、触屏震动 15ms）弹出确认框（标题「解除占用限制 · 具体操作」，正文只保留一句「当前按课表显示为『占用』。如课表有误，可临时解锁。」）。**解锁粒度按「教室 + 操作」隔离**：只放开当前长按的那个按钮（如只想重启就只解锁一键重启），其余按钮仍置灰；确认后调用 `POST /api/rooms/<id>/unlock-busy`（后端只写审计 `room.unlock_busy`「解除占用限制」，不持久化状态），前端记录该 `roomId:操作` 的到期时间戳（**1 分钟**，每 5s 检查过期）并自动恢复置灰；解锁期间卡片不显示额外标记，按钮恢复彩色可用。权限点 `room.unlock_busy`（依赖 `room.view`），默认授予管理员；值班角色需在角色管理里勾选。
  - 重启按钮沿用信息蓝（`#5b7aa6` / `dark:brand-300`），与关机的警示红区分；两者都走二次确认弹窗（重启用品牌蓝主按钮），确认文案明确为「当前开机的所有电脑」。
  - 接口：`POST /api/rooms/:id/reboot` → VOI `/8081/thor/clients` 的 `method=reboot`；审计动作 `client.reboot_room`。
  - 场景切换沿用紫调（`#7a6aa6` / `dark:violet-300`），弹窗结构对齐 VOI 原生：已选终端（只读、显示台数）→ 选择场景（下拉，来自 `GET /api/rooms/:id/scenes`，即 VOI `GET /thor/3v/switch_mode?pool_id=class_id` 的 `modes`）→「以编辑模式进入目标场景」复选框（仅 `product_type=voi` 可勾，**默认不勾选**——编辑模式可写且退出需提交/还原，风险较高；不勾选=还原模式 `mode_type=1`，勾选=编辑模式 `mode_type=2`，为该 VOI 接口实测语义）→ 确定；首次下发若 VOI 返回在用终端 `macs`，弹内转为警示态并「确认切换」再带 `confirm` 下发。接口 `POST /api/rooms/:id/switch-scene`，审计动作 `client.switch_scene`。
- **教室详情 · 单台操作**：终端行操作区在「重启」左侧新增「场景切换」按钮（紫调，关机态也可用，仅切换下次启动场景），弹同一场景切换弹窗且只选该终端；「重启」按钮（`h-8 w-8`，仅开机状态可用，关机态置灰）点击弹「确认重启」二次确认；接口 `POST /api/rooms/:id/clients/:clientId/reboot`，审计动作 `client.reboot`。
- **屏幕外观**：显示器窄边框造型，外层 `rounded-[10px] border border-[#2c3e55] bg-[#141d2a] p-1`，内层 `aspect-video rounded-[7px] bg-[#070c14]`；屏幕固定深色，不随亮/暗主题变化。
- **待机态**：显示一帧真实快照预览（`/api/cameras/<channel>/snapshot?ticket=...`），叠加 `bg-[#070c14]/35` 暗化层保证播放键可读；预览按 `IntersectionObserver`（rootMargin 200px）**进入视口才抓一张**，不轮询、不建立推流连接；页面隐藏时跳过抓取，回到前台补抓。
  - 媒体票据随页面常驻并每 8 分钟续签一次，保证待机预览可取图。
  - 实时 `<img>` 使用 `alt=""`，待机无 `src` 时不渲染破图图标/alt 文案；预览图常驻垫在实时画面下方，起播时无黑屏闪烁。
- **播放态**：`<img>` 承载 MJPEG（`/api/cameras/<channel>/mjpeg?ticket=...&q=sd`）；左上 LIVE 胶囊（5px 红点 + `text-[10px]` 文案），右下 `h-7 w-7` 半透明暂停键。
- **暂停态**：断开前先用 canvas 把当前帧定格为 dataURL（jpeg 0.82），以 `object-cover opacity-50 grayscale` 展示静帧 + 左上「已暂停」+ 居中播放键；同时清空 `img.src` 并调用 stop 接口立即断流。
- **机位切换**：同一教室匹配到多路通道时，屏幕左下一个深色半透明胶囊组展示「机位 1 / 机位 2 …」（移动端 `min-h-8`、桌面 `lg:min-h-6`），高亮当前机位；播放中切换先调用 stop 断旧流、再以同一票据接通新机位（保持播放态），待机/暂停切换仅换机位并重抓预览图，切换时清空上一路的定格帧。
- **全屏切换**：屏幕右下角提供 `Maximize2 / Minimize2` 全屏按钮（有实时画面或预览帧时显示，移动端 `h-11 w-11`、桌面 `lg:h-7 lg:w-7`），与暂停键同行排列；点击后**同一块屏幕容器**切为 `fixed inset-0 z-[70] bg-black` 铺满视口（复用同一个 `<img>`，不新建推流），画面改 `object-contain` 防裁切，控件内移到 `inset-6`；再次点击或按 Esc 退出，全屏期间锁定 body 滚动，离开卡片时自动恢复。
- **并发约束**：同一时间只允许一张卡片播放；点亮另一张时先停旧流再建新流；离开页面、切换楼栋筛选时兜底断流。
- **通道匹配**：按 `fetchCameras()` 的 `displayName`（统一大写去空格）与教室名匹配并保留全部同名通道，按返回顺序编号为机位；通道未加载完成时点击播放会补拉一次。
- **失败处理**：未匹配到通道或画面连接失败时 toast 提示，回到待机/暂停态，不影响其他卡片。

### 4.13 监控中心 · 左侧机位树

桌面端（`lg+`）在监控中心左侧固定一列 `w-60 / xl:w-64` 的「教室机位」树，右侧摄像头分组网格占满剩余宽度（`min-w-0 flex-1`），窄屏（`<lg`）隐藏该树，保留原有的楼栋胶囊 + 搜索框。

- **层级**：楼栋（`E栋`、`F栋`）→ 教室（`displayName`，多机位时名称后跟数量胶囊）→ 机位（`机位 1 / 机位 2 …` + 通道号）。
- **数据源**：复用页面上已生效的筛选结果（楼栋胶囊 + 搜索关键词），保证树与右侧列表口径一致；楼栋按名称升序，教室沿用接口返回顺序。
- **交互**：楼栋默认展开、可点整行折叠；教室行左侧的 chevron 单独负责展开机位，点教室名直接打开该教室第一路实时画面；点具体机位打开对应通道。打开实时画面时自动展开所属教室，当前教室 `bg-[#e8edf5]`（深色 `bg-brand-500/15`）高亮、当前机位加粗高亮。
- **样式**：`rounded-2xl` 容器 + 页面卡片色 `bg-[#f7f8fa]`（深色 `slate-900`）+ 极轻阴影；树体 `sticky top-4`、`max-h-[calc(100vh-13rem)] overflow-y-auto`，行高紧凑（教室 `text-xs`、机位 `text-[11px]`），缩进用左侧竖线分层，不使用彩色背景块。
- **数据源（多台 NVR）**：后端 `Config.NVR_SOURCES` 维护 NVR 列表，每项含 `id`（通道键前缀）、`site`（展示楼栋名）、`host`、账号密码。E/F 教学楼 NVR 通道号保持纯数字；会计学院楼 NVR（`172.19.223.90`）通道键统一加 `kj-` 前缀（如 `kj-3`），避免通道号冲突。接口返回的 `site` 为展示楼栋名（`E栋`/`F栋`/`会计学院楼`），楼栋胶囊、分组标题、左侧树一律使用 `site` 而非原始 `building` 代码；同一教室的多机位按 `site + displayName` 归组，机位号取 NVR 通道名末段（`2-203-2` → 机位 2）。单台 NVR 故障时仅跳过该台，其余仍正常展示。
- **网格悬停浮层预览**：桌面鼠标在卡片上停留 260ms 后，在卡片**正上方**弹出 352×288（与子码流 704×576 同比例）的浮层并接通该机位标清 MJPEG（首帧前用抓图垫底；左上教室名 + 通道、右上「实时」红点、右下「点击查看大图」）。上方空间不足时翻到卡片下方，水平居中并 clamp 在视口内；浮层 `z-[60]`，低于实时画面弹窗。指针可移入浮层继续观看（不中断），**移出卡片 + 浮层后延迟 1.2s 再 `POST /stop` 断流**（给「点开弹窗」留出接管时间，也过滤鼠标抖动）；同一时间只保留一路，划到另一机位先断旧流再建新流；页面滚动 / 窗口尺寸变化直接收起，且**滚动结束后 500ms 内不再弹出**（否则滚轮滚动时会「刚开流就被 scroll 收起」，反复抖动并撞上并发上限）。移动端无 hover：**长按 350ms 弹出预览**，手指移动超过 8px 视为滚动（取消长按并收起），**松手 / 取消立即断开**；长按后抑制随后的 click，避免误开弹窗。点击卡片或浮层打开实时画面弹窗；打开时若为同一机位则复用该流，不同机位则断开；筛选变化、组件卸载时兜底断流。
- **实时画面弹窗**：宽度 `max-w-xl`（576px），只做小窗预览不做大屏；画面保持 `aspect-[4/3]`，需要铺满时由工具栏全屏按钮切 `fixed inset-0`。**首帧到达前垫一张抓图**（`onLoad` 后撤掉），避免 RTSP 起流约 1.5s 的纯黑等待。
- **共享流自愈与订阅标识（sid）**：同一通道同一画质的所有观看者共享一个 ffmpeg 进程（后端 `_streams` 以 `channel:quality` 为键）。每个 MJPEG `<img>` 生成唯一 `sid`（`services/camera.ts` 的 `cameraStreamSid()`），随流地址与 `/stop` 一并带上：
  - **停流只退订自己**：`POST /stop?...&sid=xxx` 仅从该路流的订阅集合移除该 sid，仍有其他人观看时保留共享流，避免一个人关窗把别人的画面一起杀掉；没人看时才真正结束 ffmpeg。
  - **流内自愈**：后端首帧 `NVR_STREAM_FIRST_FRAME_TIMEOUT`（8s）未到、或出过帧后停滞 `NVR_STREAM_STALL_TIMEOUT`（5s）无新帧时，**不结束 HTTP 响应**，而是在同一路响应里重启 ffmpeg（先推进进程代次，旧进程退出不影响仍挂着的响应），新帧到达后浏览器继续播放，无需刷新页面；连续重启 `NVR_STREAM_MAX_RESTARTS`（3）次仍无画面才结束该流，前端落「实时画面连接失败 + 重新连接」态。重启会写入 `backend/logs/ffmpeg.log` 的 `stream restart`，便于排查。
  - 断流顺序固定为「先清空 `img.src` → 用旧 sid 调 `/stop` → 生成新 sid 供下一次连接」，切换机位 / 切画质 / 重连 / 关闭弹窗 / 离开页面均遵循该顺序。
  - **并发上限判定**：达 `NVR_MAX_LIVE_STREAMS`（6）前先回收一批「无人订阅且空闲 >1s」的流（悬停抖动期常见），仍超限才返回 429；后台回收线程空闲阈值 `NVR_STREAM_IDLE_SECONDS` 为 2s。
- **上游超时与抓图并发（防 NVR 假死拖垮服务）**：
  - **ffmpeg**：实时流与声音流的 RTSP 输入在 `-rtsp_transport tcp` 后加 `-timeout 5000000`（socket I/O 超时 5s，单位微秒），NVR/摄像机假死时 ffmpeg 会自行退出，随后由既有首帧/停滞自愈逻辑重启。**注意**：服务器上的 imageio-ffmpeg 7.0.2 不支持 `-rw_timeout`（会报 `Option rw_timeout not found` 并直接退出），只能用 `-timeout`。
  - **抓图（snapshot）**：`requests` 超时拆成 `(连接 2s, 读取 4s)`（`CAMERA_SNAPSHOT_CONNECT_TIMEOUT` / `CAMERA_SNAPSHOT_READ_TIMEOUT`），取代原单一 6s；同通道并发请求做 in-flight 去重（leader 拉取，其余等待同一结果，避免同一机位并发打爆 NVR）；全局在途抓图上限 `CAMERA_SNAPSHOT_CONCURRENCY`（默认 8），超时返回 504、超限返回 503。
- **右侧列表（`AppCard`）**：分组沿用「楼栋 · 楼层」，分组头**随内容滚动，不做吸顶**（无 `sticky`、无半透明底色/毛玻璃），仅保留底部 1px 分隔线 + 左侧品牌色圆点 + 「楼栋 · 楼层」+ 右侧「N 路」胶囊。
  - **卡片**：统一走 `components/card/AppCard.tsx`（内核 Semi `Card`，皮肤 `.ui-card`），`rounded-2xl` + `bg-[#f7f8fa]`（深色 `slate-900`）+ 细描边 `#e6e9ee` + 极轻阴影；hover 上浮 `2px` 并加深阴影，`active` 归位；整卡可点击，Tab 聚焦（2px 品牌蓝焦点环）、Enter / Space 打开。卡身为 `padding="sm"`（12px）。
  - **结构**：`aspect-[4/3]` 封面（抓图打底，左上教室名、右上「未纳管」；实时画面只在悬停浮层里播放，卡片内不再叠流、不再有右下「实时」胶囊）+ 12px 卡身（教室名 `type-body` 500 + `通道 x · IP` `type-caption` + 右侧 `MonitorPlay` 图标）。
  - **网格**：沿用 Tailwind 栅格 `grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4`（卡片保持紧凑，不铺满单行）；卡片以 `channel` 作为 key，筛选后不串图。
  - **加载与空态**：加载为 4 张 `Skeleton` 骨架卡（4:3 封面 + 两行占位）；无匹配时用 Semi `Empty`（`ui-empty`）+「重置筛选」按钮，外层保留虚线容器。

### 4.13.1 监控中心 · 云台、声音监听与语音喊话（仅会计学院楼）

实时画面弹窗内仅在 `CameraChannel.ptz` / `talk` / `audio` 为 true 时渲染对应控件。能力来源为 `NVR_SOURCES` 中的 `direct=True`（会计学院楼 `kj-` 通道，摄像机为 `DS-2DC2404MW-DE3` 球机）；E/F 教学楼 NVR 不支持透传，控件不显示。

- **右下角统一工具栏**：云台、声音监听、对讲、画质、全屏全部收进贴底一条深色毛玻璃横条（`bottom-2 right-2`、`rounded-xl`、`bg-slate-900/55`），纯图标按钮 `32×32`（`rounded-lg`，hover 背景微亮 + 中文 `title`/`aria-label`）；按「云台 │ 声音 对讲 │ 画质 │ 全屏」四组排列，组间用 `1px bg-white/10` 竖分割线。非直连通道自动隐藏云台/声音/对讲按钮，画质与全屏始终显示。
- **云台面板（ptz）**：点击工具栏云台图标后在横条上方（`bottom-12 right-2`）向上展开 `188px` 卡片，`rounded-2xl` + `bg-slate-950/75` + 毛玻璃 + 细描边，`transform-origin: bottom right` 做 150ms 缩放淡入（`ptzPanelIn`）；标题栏右侧 `ChevronDown` 收起。点击工具栏外部、按 Esc、切换机位或退出全屏时自动收起。速度写入 `localStorage`（`camera-ptz-speed`），读取失败回退 60。
- **八向盘**：`144px` 圆形底座内 `3×3` 排布，含四个斜向（左上/右上/左下/右下）+ 中心停止；按住立即下发并每 400ms 重发，松开、指针移出、收起面板、关闭弹窗或切换机位时立即 `POST /ptz/stop`。
- **速度与变倍**：方向盘下方「减速 —— 加速」滑杆（20~100，步长 10，默认 60），仅在按住方向时生效；再下方一行 `− / +` 变倍按钮，同样按住连续。
- **声音监听（audio）**：工具栏耳机图标，点击变绿 + 右上角呼吸点；`<audio>` 直接播放 `GET /api/cameras/<channel>/audio?ticket=`（后端 ffmpeg 直连摄像机主码流抽音频轨，转 64k 单声道 MP3 流式输出）。再次点击或关闭弹窗/切换机位时 `POST /audio/stop` 立即结束 ffmpeg 并释放 RTSP 会话。同一通道以最后一次请求为准，全局并发受 `NVR_AUDIO_MAX_STREAMS` 限制（默认 2 路，超出返回 429）。MP3 流式播放有 1~3 秒延迟，仅用于现场声音监听；与语音喊话互斥使用，避免回授。
- **画质（quality）**：单按钮显示当前档位 `SD` / `HD` 小字徽标，点击在标清/高清间循环切换；高清态按钮底色为主色 `bg-brand-500/85`，`title` 提示「当前高清，点击切回标清」。
- **全屏**：工具栏最右端图标，展开为 `Maximize2`、全屏中为 `Minimize2`，点击切换页内铺满。
- **语音喊话（talk）**：声音按钮下方按钮点一下**先申请麦克风权限**（`getUserMedia`：回声消除 + 降噪 + 单声道），再让后端准备对讲会话（顺序不可颠倒，否则浏览器授权弹窗会因等待后端而错失用户手势）；授权后按钮变红并显示角标 `Ns`，再点一下结束并上传，发送中显示转圈。录音上限 8 秒，到时自动结束发送。页面必须挂 `<Toaster>`，否则所有成功/失败提示都是空操作。
- **音频编码**：`ScriptProcessor` 采集 → 按 `AudioContext.sampleRate / 8000` 线性重采样到 8kHz → G.711 A-law 编码 → 整段以 `audio/G.711alaw` 二进制 `POST /talk/audio`（≤64KB），后端串行执行 `open → audioData → close`，避免摄像机 audioData 约 10 秒传输窗口内重复请求返回 403。
- **网络限制**：浏览器仅在安全上下文允许麦克风。`app.py` 支持通过 `SSL_CERT_FILE` / `SSL_KEY_FILE` 环境变量启用 TLS；自签证书放在服务器 `/home/lab/certs/classroom.{crt,key}`，已生成但**当前未启用**——自签证书不在客户端信任库时 Chrome 报 `ERR_CERT_AUTHORITY_INVALID` 并可能不给「继续前往」入口，因此服务器保持 HTTP（`http://172.16.5.1:5000`），语音喊话暂不可用。待客户端导入根证书或换成受信任证书后再加回这两个环境变量即可切到 HTTPS。`window.isSecureContext` 为 false 或缺少 `navigator.mediaDevices` 时直接 toast 提示「HTTP 页面无法使用麦克风，请改用 HTTPS 访问」，不打开录音；麦克风被拒（`NotAllowedError`）/ 无设备（`NotFoundError`）分别给出对应提示。
- **清理与权限**：切换机位/关闭弹窗时停止录音、清掉计时器并 `POST /talk/close`；`ptz` / `talk` 全部接口要求 JWT + 管理员，`audio` / `audio/stop` 使用媒体票据；非直连通道返回 403。

### 4.14 下拉选择器 `Select`（全站统一，禁用原生 `<select>`）

原生 `<select>` 的展开列表由系统绘制（蓝底高亮、方角、暗色失效、移动端弹系统转轮/全屏列表），无法与设计体系对齐，故全站统一改用 `components/form/Select.tsx`。

- **触发器**：与输入框同规格 `rounded-xl` + 统一边框 `#e5e7eb`（深色 `slate-700`）+ 白底/`slate-800`，展开时 `border-brand-500 ring-2 ring-brand-500/20`；右侧 `ChevronDown`（展开旋转 180°）；选中文案单行 `truncate`，无值时显示 `placeholder`（`text-slate-400`）。
- **尺寸**：`size="sm"`（筛选行，桌面 32px）/ `size="md"`（表单，桌面 36px）；移动端统一抬到 44px 触控高度（`min-h-11`）。
- **面板**：与触发器同宽、紧贴字段下方的 portal 浮层（`rounded-xl` + `shadow-lg` + `max-h-[264px]` 滚动）；下方空间不足时自动向上翻转；移动端同样吸附在字段旁（贴近宽度、不弹系统转轮、不做整屏底部面板）。
- **选项**：`min-h-10`（移动端 `min-h-12`，保证触控），选中项 `bg-brand-50 text-brand-700`（深色 `brand-500/10 + brand-300`）并右侧显示 `Check`；hover/键盘焦点 `bg-slate-100`（深色 `slate-800`）；禁用项 `opacity-50`。
- **交互与无障碍**：点击外部/滚动/窗口变化/Esc 关闭；↑↓ 移动（跳过禁用项）、Enter/Space 选中、Tab 关闭；`role="combobox"` + `aria-haspopup="listbox"` + `aria-expanded`，面板 `role="listbox"`、选项 `role="option"` + `aria-selected`。
- **用法**：`options: { value, label, disabled? }[]`，`onChange(value: string)`；空值占位用 `placeholder`，若「全部/不限」是真实可选项则放进 options 且 `value: ''`。调用处只传宽度/布局类，不传颜色、边框、高度、内边距。
- **实现层**：外观与 API 契约不变，内核可换 Semi `Select`；上述触发器 / 面板 / 选项规范由 4.16 的皮肤覆盖实现，移动端 44px 由适配层强制。

### 4.15 移动端下拉刷新 `PullToRefresh`

- **范围**：仅在 `isMobile` 时挂载，监听主内容滚动容器（App.tsx（历史路径 `frontend/src/App.tsx`） 的 `main`），桌面端继续用顶栏刷新按钮。
- **手势**：容器 `scrollTop === 0`、单指、纵向向下且横向位移不超过 12px 才接管；纵向位移经 0.5 阻尼后最大下移 56px，手指位移 ≥ 64px 判定可刷新；向上滑、横向滑动、弹窗打开（`body` 锁滚动）时不触发。容器加 `overscroll-behavior-y: contain`，避免与浏览器原生回弹叠加。
- **手感（跟手 + 回弹）**：下拉时整个路由内容区随手指 `translate3d` 下移（与指示器同步、阻尼 0.5、上限 56px，仅改 style 不重渲染）；松手无论是否触发刷新都先让页面上弹：从当前位置用 Web Animations 播放 420ms、`cubic-bezier(0.22, 0.61, 0.36, 1)`，过冲 **-6px** 后归位；`prefers-reduced-motion` 改为 200ms 直接归位。
- **指示器**：顶部居中的 36px 半透明胶囊（`bg-white/90` + `backdrop-blur`，深色 `slate-800/90`），**只有图标不带文案**：下拉为 `ArrowDown`，过阈值旋转 180°；刷新中停在内容上方 8px 换成品牌色 `Loader2` 旋转，结束后 200ms 淡出收起。
- **刷新动作**：松手后派发 `app:refresh`，复用各页面 `usePageRefresh` 重拉数据（与顶栏刷新同链路），指示器至少停留 600ms；未过阈值不请求。
- **实现**：`components/mobile/PullToRefresh.tsx`，无第三方依赖，不改业务页面。

### 4.16 组件内核 · Semi Design 适配层

> **定位**：Semi 只承担「表格 / 表单 / 弹窗 / 选择器」内核。品牌外壳、课表、监控、扫码等重交互界面继续自研；本文件的视觉规范优先级高于 Semi 默认样式。
>
> **原则：接口不变、内核替换。** 页面保留现有 import 路径与 props，适配层内部换成 Semi，并负责 value 结构转换与皮肤覆盖；出问题可按组件单独回滚，不需要整站回退。

#### 4.16.1 分层清单

| 层 | 范围 | 处理 |
|---|---|---|
| A · 可换内核 | `Select`、`DateRangePicker`、单日 `DatePicker`、`AppDialog`、`RightDrawer`、`StatusTag`、`TabsBar`、`Toast`、`Card`（`AppCard`）、`List`、页面手写 `<table>`、`Empty`、`Skeleton`、`Checkbox` / `Radio` | 适配层包裹 Semi，对外契约不变 |
| B · 保留自研 | `Sidebar` / `Topbar` 外壳、`NotificationBell`、`MobileTabBar`、`ScanFab`、`PullToRefresh`、课表 6 件套、`Dashboard` 大屏、`CameraControls`、`ScanWorkbench`、`RichTextEditor` | 不换，避免丢识别度与重交互 |
| C · 后续评估 | `Form` 校验、`Tree` 树选择、`Upload` | 新页面先用，存量后续评估 |

#### 4.16.2 适配层契约

| 组件 | 对外 API（不得变） | Semi 内核 | 转换点 |
|---|---|---|---|
| `Select` | `value` / `onChange(string)` / `options` / `size: sm\|md` | `Select` | size → small / default；移动端强制 44px |
| `DateRangePicker` | `value: {start,end}` / `onChange({start,end})` | `DatePicker type="dateRange"` | 对象 ↔ 字符串数组；选中区间后即时生效（无草稿态） |
| `AppDialog` | 现有 props（含 `placement: center\|bottom`） | `Modal` / `SideSheet` | center → Modal；bottom → SideSheet `placement="bottom"` |
| `RightDrawer` | 现有 props + 最大化 | `SideSheet` | 「最大化 / 还原」继续自研按钮，Semi 无此能力 |
| `StatusTag` | `tone` / `label` / `dot` | `Tag` | 5 个语义色映射到 1.2 节胶囊 |
| `Toast` | `success / error / warning / info` | `Toast` | 全站统一收口，替换 `react-hot-toast` |

#### 4.16.3 接入约束（必须遵守）

1. React 19 必须使用 `@douyinfe/semi-ui-19`（普通包的 peer 不含 19）。
2. CSS 只能按真实路径引入：`@import '../node_modules/@douyinfe/semi-ui-19/dist/css/semi.min.css'`；包的 `exports` 未声明该文件，从包名引入会被拦截。
3. 打包后 Semi 规则顺序不可控，**所有覆盖选择器统一加 `html body` 前缀提权**，禁止依赖引入顺序。
4. 暗色双轨：`html.dark`（Tailwind）与 `body[theme-mode="dark"]`（Semi）必须同步切换；暗色覆盖用 `html body[theme-mode='dark']`（0,1,2）压过 Semi 自带（0,1,1）。
5. 字体：Semi 组件内 `font-family` 统一 `inherit`，字阶按第二章覆盖（表格正文 14/20、表头 12/16 600）。
6. 尺寸：Semi 默认高度与现有规范不同，桌面覆盖为 36px（筛选 32px）、移动端 44px；控件圆角 10px，弹窗 / 抽屉 16px，底部面板顶角 24px。
7. 体积：禁止从包根全量 import（实测约 1MB JS）；按组件路径按需引入；页面在 `config/menu.ts` 统一用 `lazy()` 注册，首屏只加载外壳与登录页。
8. 骨架：`Select` / `DateRangePicker` / `AppDialog` / `RightDrawer` / `StatusTag` 的适配实现就在原 import 路径下（`components/*`），不要另建平行组件；Toast 统一从 `src/adapters/Toast` 引入。

#### 4.16.4 表格规范（Semi Table）

- 统一走 `components/table/DataTable.tsx`：页面只声明 `columns` / `dataSource` / `rowKey` / `loading` / `emptyText` / `scrollX` / `onRow`。
- 表头 `12 / 16 / 600`，正文 `14 / 20`，行高 44（表头）/ 54（数据行）。
- 表格铺满卡片：`scrollX` 只作为**最小宽度**（写入 `--ui-table-min-w`），宽屏按 100% 铺满、窄屏横滑；不要把它当 Semi `scroll.x` 的固定像素宽度用（那会在宽屏右侧留白）。
- 勾选列、固定列、空态、移动端横滚由 Table 承担；**分页条保留各页现有的外部分页（已使用适配层 Select）**，DataTable 固定 `pagination={false}`。
- 页面手写 `<table>` 迁移时只改表格主体，筛选区与 `PageHeader` 结构不动；`Dashboard` 大屏（`dp-stage`）不迁移。
- 操作列固定在右侧时用 `fixed: 'right'`；整行可点击用 `onRow`。

#### 4.16.5 构建产物约定

- JS 按路由分包（`config/menu.ts` 的 `lazy()`），首屏 chunk 约 322KB / gzip 101KB；`Dashboard`（echarts）只在进入看板页时加载。
- CSS 保持单文件（`vite.config.ts` 设 `build.cssCodeSplit: false`）：Semi 全量样式约 683KB，若随异步 chunk 拆分会被重复下发，单文件 gzip 约 97KB。

### 4.17 使用手册页

> 完整规格见 `.trae/documents/使用手册页规格.md`。

- **入口**：顶栏「全屏」按钮之后的 `CircleHelp` 图标按钮，仅桌面管理端（`!compact`）显示；点击进入 `/manual`。
- **路由**：登录即可访问，不新增权限点；加入 `ROUTE_META` 与 `PAGE_COMPONENTS`（`lazy()`），但**不加入 `MENU_GROUPS`**，侧边栏不增加菜单项。
- **页面结构**：3px sticky 阅读进度条 → `PageHeader` → 封面卡（图文版/视频版分段切换）→ 左侧 sticky 目录（窄屏降级为横向标签条）+ 右侧章节列表。
- **内容模型**：`ManualBook → ManualChapter → ManualStep → ManualFigure`；步骤行为「圆形序号 + 一句话一步」，截图卡图注统一「图 NN-k …」。
- **图片**：存 `frontend/public/images/manual/`，路径一律用 `import.meta.env.BASE_URL` 拼接，兼容 `base='/admin/'`。
- **截图**：1280×800、亮色主题、真实运行系统、关键操作红框+序号标注、姓名/账号/IP/画面人物脱敏。
- 全部元素补齐 `dark:`；视频版仅占位骨架，不引入视频文件与播放器。

---

## 五、暗色模式

三态：**明亮 / 暗黑 / 跟随系统**（`hooks/useTheme.ts`，持久化键 `web-admin-theme-mode`）。

- 通过 `html.dark` + Tailwind `darkMode: 'class'` 驱动。**所有新增元素必须同时补 `dark:` 变体**，不得只写明亮样式。
- **Semi 同步**：切换主题时必须同时设置 `body[theme-mode="dark|light"]`，否则 Semi 的弹窗、下拉、日期面板仍是亮色。
- 切换用 View Transitions「圆形揭示」动画（圆心=画布中心，600ms），无需页面额外处理。
- 暗色映射速查：
  - `bg-white` → `dark:bg-slate-900`；页面底 → `dark:bg-slate-950`
  - `border-slate-100` → `dark:border-slate-800`；`border-slate-200` → `dark:border-slate-700`
  - `text-slate-800/700/600` → `dark:text-slate-100/200/300`
  - 品牌淡底 `bg-brand-50` → `dark:bg-brand-500/15`，文字 → `dark:text-brand-300`，描边 → `dark:border-brand-500/30`
  - 其余语义淡底同理：`dark:bg-{color}-500/15 dark:text-{color}-300 dark:border-{color}-500/30`

---

## 六、布局与交互约定

1. **信息降维**：列表页只负责「找」；新增/编辑/删除等操作统一收进**详情页或弹窗**，不在列表卡片里堆按钮，避免误触与布局崩坏。
2. **操作入口一栏化**：页面级操作放 `PageHeader` 右侧主操作区；全局操作（刷新/主题/全屏）放 `Topbar` 工具栏，不在页面里四处散放。
   - 可通过 `usePageRefresh()` 让页面响应顶栏「刷新」按钮（监听 `app:refresh` 事件）。
3. **页面骨架**：`PageHeader`（标题条）→ 统计卡（可选）→ 筛选/工具条 → 内容区（卡片列表 / 表格）。内容区在窄屏自动降级为卡片列表。
4. **反馈统一**：成功/失败/警告统一走 `adapters/Toast`（内核 Semi Toast，暗色由皮肤接管）；破坏性操作前先二次确认（`AppDialog`），成功后刷新当前列表。
5. **空状态**：给「图标 + 主文案 + 次文案 + 一个行动按钮」，不要只留一行灰字。
6. **桌面 / 移动切换**：用 `useIsMobile()`，桌面端逻辑与样式保持零改动；移动端隐藏侧栏/多标签栏，操作收进详情页或 Bottom Sheet。

---

## 七、新页面开发检查清单

- [ ] 主色只用 `brand-*`（不出现 `blue-*` / `violet-*`）。
- [ ] 圆角只用 `rounded-lg / xl / 2xl / full`（及底部面板 `rounded-t-3xl`）。
- [ ] 按钮、卡片、输入框、徽章复用上述规范 class，或复用 `StatCard / StatusTag / PageHeader / AppDialog / Table` 组件。
- [ ] 每个元素都补齐 `dark:` 变体。
- [ ] 页面以 `PageHeader` 起头，操作进标题条右侧。
- [ ] 破坏性操作有二次确认；空状态有行动按钮。
- [ ] 触屏目标 ≥ 44px，移动端主按钮 ≥ 52px。
- [ ] 桌面端布局与既有逻辑不受影响（`useIsMobile()` 分流）。
- [ ] 字号只用 7 个 `type-*` token，不写 `text-[Npx]`，不用 `font-bold`。
- [ ] 表格 / 弹窗 / 选择器 / Toast 优先走 4.16 适配层，不新写自研实现。
