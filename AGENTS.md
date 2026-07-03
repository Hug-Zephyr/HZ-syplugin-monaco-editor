# AGENTS.md

本文件为 CoStrict 在此仓库中工作时提供指导。

## 项目概述

[思源笔记](https://github.com/siyuan-note/siyuan) 插件，集成 [Monaco Editor](https://github.com/Microsoft/monaco-editor) 和 [Vditor](https://github.com/Vanessa219/vditor)，用于工作空间内的文件管理、代码/文本编辑以及 Markdown 所见即所得编辑。基于 [Zuoqiu-Yingyi/siyuan-plugin-monaco-editor](https://github.com/Zuoqiu-Yingyi/siyuan-plugin-monaco-editor) 修改而来。

## 构建与开发命令

- **`pnpm dev`** — 同时监听构建插件和 iframe（开发输出到 `dev/`）
- **`pnpm build`** — 生产构建：图标 → 插件 CJS 包 → iframe HTML 页面（输出到 `dist/`）
- **`pnpm check`** — 通过 `svelte-check` 对所有 `.svelte`、`.ts`、`.js` 文件进行类型检查
- **`pnpm make-link`** — 将开发构建产物创建符号链接到思源插件目录，用于本地调试
- **`pnpm make-link-win`** — 同上，但通过管理员提权运行（Windows）
- **无测试。** 本项目没有单元测试或集成测试。

如果思源内核未运行，需在 `.env` 中设置 `SIYUAN_PLUGIN_DIR` 指向插件目录，再使用 `make-link`。

## 架构

### Monorepo 结构（pnpm workspace）

```
/                          # 主包：插件入口、Svelte UI、配置
packages/components/       # 可复用 Svelte 组件（Arco Design、思源 UI 封装）
packages/utils/            # 共享工具函数（DOM、文件、markdown、路径、思源 API 等）
packages/types/            # 共享 TypeScript 类型声明（Electron、思源全局变量等）
packages/tsconfig/         # 共享 tsconfig 基础配置
```

`@workspace/components`、`@workspace/utils`、`@workspace/types` 通过 workspace 协议（`workspace:^`）引用，并在 Vite/TS 配置中设置别名。

### 双构建目标

插件通过 `vite.config.ts` 中合并的独立 Vite 配置生成**两个独立的构建产物**：

| 模式 | 入口 | 输出 | 配置 |
|------|-------|--------|--------|
| `plugin` | `src/index.ts` | `dist/index.js`（CJS）+ `index.css` | `vite.plugin.config.ts` |
| `iframes` | `iframes/editor.html`、`iframes/vditor.html` | `dist/iframes/*.html` + JS/CSS | `vite.iframes.config.ts` |

两者共享 `vite.share.config.ts`（Svelte 插件、Less 预处理器、路径别名 `@/` 和 `~/`、将 `siyuan` 和 `@electron/*` 标记为外部依赖）。

插件构建使用 `vite-plugin-static-copy` 将第三方资源（Monaco Editor、Vditor、StreamSaver）打包到 `dist/libs/`。

### 插件入口（`src/index.ts`）

主类 `MonacoEditorPlugin`（79KB）是核心中枢，负责：

1. 注册思源插件生命周期钩子（`onload`、`onLayoutReady`、`onunload`）
2. 实例化处理器门面、面包屑系统、Bridge 主控端
3. 将 Svelte UI 组件（编辑器、Vditor、设置、资源管理器）挂载到思源侧边栏面板
4. 通过 `siyuan.config` API 管理插件配置

### Bridge 系统（主窗口 ↔ Iframe 通信）

插件在**独立 iframe 窗口**中打开编辑器（`iframes/editor.html` 用于 Monaco、`iframes/vditor.html` 用于 Vditor）。主思源窗口与这些 iframe 之间的通信使用 Master/Slave 模式：

- **`src/bridge/master.ts`** — 运行在主窗口。创建 `MessageChannel`/`MessageChannelMain`（Electron），管理浏览器窗口生命周期。
- **`src/bridge/slave.ts`** — 运行在 iframe 中。接收 `MessagePort`，建立双向消息传递。
- 每种编辑器类型有对应的特化子类：`EditorMaster`/`EditorSlave`、`VditorMaster`/`VditorSlave`。

每个 Bridge 类型定义自己的带类型消息事件映射，实现类型安全的 IPC。

### Handler + Facade 系统（策略模式）

不同的"打开"操作（打开块、打开文件、打开代码片段、打开历史记录等）通过 Handler 抽象：

- **`src/handlers/handler.ts`** — 抽象基类。每个 Handler 生成一个 `IHandler`，可选实现 `update()` 方法（用于将编辑后的内容保存回源）。
- **具体 Handler**：`BlockHandler`、`AssetHandler`、`LocalHandler`、`NetworkHandler`、`HistoryHandler`、`SnapshotHandler`、`SnippetHandler`、`InboxHandler` — 各自负责从其来源加载内容并保存回去。
- **`src/facades/facade.ts`** — 聚合所有 Handler，根据资源类型（URL scheme、块上下文等）将"打开"请求路由到正确的 Handler。

**面包屑**（`src/breadcrumb/`）遵循同样的模式 — 每种面包屑类型为编辑器标签页渲染对应的导航路径/上下文。

### 编辑器集成

- **`src/editor/`** — Monaco Editor 封装：语言检测（`language.ts`）、自动补全（`markdown/completion.ts`，52KB）、格式化（`markdown/formatter.ts`）、窗口抽象（`window.ts`）。
- **`src/vditor/`** — Vditor（Markdown 所见即所得）封装：主题、资源上传处理、窗口抽象。
- **`src/components/`** — Svelte 4 UI 组件：`Editor.svelte`、`Vditor.svelte`、`Settings.svelte`、`EditorTab.svelte` 等。

### 配置系统

- **`src/configs/default.ts`** — 完整的默认配置对象（`DEFAULT_CONFIG`），包含编辑器选项、Vditor 选项、菜单开关、侧边栏面板设置、快捷键和资源权限规则等嵌套配置段。
- **`src/types/config.d.ts`** — 配置结构的完整 TypeScript 类型定义（`IConfig`）。

### 路径别名

- `@/` → `src/`
- `~/` → 项目根目录
- `@workspace/utils`、`@workspace/components`、`@workspace/types` → `packages/*/`

## 关键依赖

| 包 | 用途 |
|---------|---------|
| `monaco-editor` 0.48 | 代码/文本编辑器 |
| `@siyuan-community/vditor` | Markdown 所见即所得编辑器 |
| `@siyuan-community/siyuan-sdk` | 思源 API 客户端 |
| `svelte` 4 + `@sveltejs/vite-plugin-svelte` 3 | UI 框架 |
| `streamsaver` | 文件下载流式传输 |
| `material-icon-theme` | 文件资源管理器图标（通过 `scripts/build-icons.ts` 预处理） |

## CI/CD

- **`build.yml`** — 由 `v*.*.*` 标签触发。构建并将 `dist/` 部署到 `publish` 分支（通过 GitHub Pages action）。
- **`release-please.yml`** — 自动发布 PR 管理。
- **`release-distribution.yml`** — 手动发布分发工作流。

## 思源插件约定

- **`public/plugin.json`** 是思源使用的插件清单文件。
- **`public/i18n/`** 包含国际化的 JSON 翻译文件。
- CJS 构建输出（`dist/index.js`）必须导出 `onload`、`onunload` 和 `onLayoutReady` 作为思源插件生命周期钩子。Rollup/Vite 将 `siyuan` 视为外部依赖 — 插件运行在思源的 Electron/浏览器环境中，其中 `require("siyuan")` 可解析。
- CSS 入口文件为 `src/styles/plugin.less`。
