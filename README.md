<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/renderer/assets/brand/omnidesk-horizontal-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="src/renderer/assets/brand/omnidesk-horizontal-color.svg" />
    <img alt="OmniDesk" src="src/renderer/assets/brand/omnidesk-horizontal-color.svg" height="56" />
  </picture>

  <p><strong>本地优先的跨平台混合开发工作台</strong></p>
  <p>
    集原生数据库客户端（MySQL / Apache Doris / PostgreSQL / Oracle 12c+ Thin）、轻量 Kafka 查看器与多环境 Cookie 隔离 Web 控制台于一体
  </p>

  <p>
    <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20(arm64%20%7C%20x64)%20%7C%20Windows%20(x64)-0ea5e9?style=flat-square" />
    <img alt="Electron" src="https://img.shields.io/badge/Electron-35-47848f?style=flat-square" />
    <img alt="React" src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" />
    <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square" />
    <img alt="License" src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" />
  </p>
</div>

---

## 简介

**OmniDesk** 是一款面向研发与运维工程师的 **Local-First（本地优先）混合桌面工作台**，基于 **Electron + React 19 + TypeScript + Tailwind CSS** 构建。

日常排障与开发时，往往需要在 Navicat/DBeaver、Kafka 客户端、以及多个不同环境（DEV / TEST / PROD）的浏览器窗口（Apollo、Consul、Grafana、Kafka-UI 等）之间频繁切换，还容易串 Cookie 或误操作生产库。OmniDesk 将这些高频入口统一收口到一个桌面应用中：

- **三进程安全隔离架构**：Renderer（React UI）· Main（SQLite 持久化、系统钥匙串加密、`WebContentsView` 会话隔离）· Worker（独立 Node.js `utilityProcess` 运行所有数据库/Kafka 原生驱动与 SSH 隧道）。
- **环境优先设计**：按 `DEV` / `TEST` / `PROD`（支持自定义）组织目录和连接，以颜色与只读护栏贯穿侧边栏、标签页与状态栏，显著降低跨环境误操作风险。
- **开箱即用、终端零外部依赖**：打包后的桌面安装包内置运行时与纯 JS / WASM 驱动，无需在目标机器额外安装 Node.js、Java、Python 或 Oracle Instant Client（Oracle 12c+ Thin Mode）。

---

## 界面预览

### 1. 深色模式 · 数据库多 SQL 工作台
支持左侧多环境树形目录、Schema 结构浏览、CodeMirror 6 SQL 编辑器（多条 SQL 顺序执行 / 选中 SQL 执行 / 光标当前语句执行）、多结果子标签页与虚拟滚动结果网格。

![OmniDesk 深色模式数据库工作台](docs/screenshots/db-workbench-dark.png)

### 2. 左右分屏 · 生产只读保护 + 原生 Kafka 查看器
支持任意标签页拖拽排序与左右分屏对照排查：左侧为带生产只读护栏（`PROD GUARD · READ-ONLY DEFAULT`）的 Apache Doris 查询窗口，右侧为原生 Kafka 查看器（Topic 列表、消费组 Lag、JSON 消息格式化检视与测试发送）。

![OmniDesk 左右分屏与 Kafka 查看器](docs/screenshots/split-kafka-dark.png)

### 3. 浅色模式 · 跟随系统主题
默认跟随操作系统深浅色模式（支持在设置中手动切换 `System` / `Light` / `Dark`），适配全屏与窗口沉浸式标题栏。

![OmniDesk 浅色模式工作台](docs/screenshots/workbench-light.png)

---

## 核心特性

### 环境与工作区体验
- **多环境目录树**：内置 `DEV` / `TEST` / `PROD` 环境并支持自定义颜色、环境级只读默认策略与代理配置；支持自定义文件夹分组与重命名。
- **多标签与左右分屏**：支持标签页拖拽调整顺序、跨分屏拖放、固定标签、双击标签栏空白处自适应屏幕尺寸，以及 `⌘/Ctrl + K` 全局快速搜索切换。
- **跟随系统主题**：自动同步 macOS / Windows 系统暗黑与明亮模式。

### 原生数据库工作台（MySQL / Apache Doris / PostgreSQL / Oracle 12c+）
- **多 SQL 与选中执行**：
  - `⌘/Ctrl + Enter`：有选中文本时执行选中 SQL（支持选中多条），无选中时按顺序执行全部 SQL。
  - `⇧ + ⌘/Ctrl + Enter`：执行编辑器中的全部 SQL。
  - `⌥/Alt + ⌘/Ctrl + Enter`：仅执行光标所在的当前单条 SQL。
  - 同一连接顺序执行保留 `USE` / `SET` / 临时表会话上下文，遇到错误自动中止并将后续语句标记为 `skipped`，提供汇总表与逐条结果子标签页。
- **双层 Fail-Closed SQL 安全护栏**：基于 AST（`node-sql-parser`）+ 词法兜底分析，生产环境强制拦截无 `WHERE`（含 `WHERE 1=1`）的 `UPDATE`/`DELETE`，写操作需二次确认。
- **方言与存储引擎感知**：自动识别 Apache Doris 表模型（`UNIQUE` / `AGGREGATE` / `DUPLICATE`），对非 Unique 模型禁用行内单行编辑并给出原因提示。
- **高效数据工具**：支持 SSH 跳板机（`ssh2`）与 SOCKS5 代理、SQL 自动补全与格式化、行内主键编辑、结果导出（CSV / JSON / SQL Insert）、执行历史与常用 SQL 片段收藏。

### 原生轻量 Kafka 查看器
- **动态多 Broker SSH 隧道**：通过自定义 `socketFactory` 自动转发 `advertised.listeners` 返回的多 Broker 地址，解决跳板机后 Kafka 无法直连痛点。
- **可观测与调试**：查看 Topic 分区与 Offset、消费组 Lag 计算、按 Key/Value/时间拉取消息并高亮格式化 JSON，支持发送测试消息（生产环境带确认拦截）。

### 多环境隔离 Web 控制台
- **Cookie / SSO 强隔离**：默认按环境隔离 `persist:env-*` 会话分区（同一环境的 Apollo、Grafana、内网平台共享登录态，不同环境彻底隔离），也可按单个连接开启独立隔离（`persist:conn-*`）。
- **防遮挡与资源控制**：弹出模态框或 `⌘/Ctrl + K` 时通过 `capturePage()` 快照层平滑接管，避免原生 `WebContentsView` 遮挡浮层；支持空闲自动休眠、快捷子链接栏、生产顶部红条警告注入、页内搜索（`⌘/Ctrl + F`）及独立 DevTools。

### 本地安全存储与分享备份
- **系统钥匙串加密**：本地配置保存在 `omnidesk.sqlite`，所有密码、SSH 私钥、SASL 凭据均经由 Electron `safeStorage`（macOS Keychain / Windows DPAPI）加密后再落盘，不存明文。
- **双模导入导出**：
  - **脱敏拓扑模板（`.omni-template.json`）**：自动剥离全部密码与私钥，适合团队共享环境与连接清单。
  - **口令加密备份（`.omni-backup.enc`）**：基于 `scrypt + AES-256-GCM` 全量加密导出，用于个人跨设备安全迁移。

---

## 打包与安装指南

### 环境依赖说明

| 使用方式 | 所需依赖 |
| :--- | :--- |
| **直接安装打包产物（`.dmg` / `.exe`）** | **零外部依赖，开箱即用**（无需 Node.js / Java / Python / Oracle Instant Client） |
| **从源码运行或自行打包** | **Node.js >= 20**（推荐 v20 / v22 LTS）与 **pnpm**（`npm i -g pnpm`） |

> **提示**：Oracle 12c 及以上版本默认采用纯 JS Thin Mode，免装客户端；仅当需要连接 **Oracle 11g 及更老版本** 时，才需在宿主机配置 Oracle Instant Client（Thick Mode）。

---

### 1. 获取源码并安装开发依赖

```bash
git clone https://github.com/zysuser1992/OmniDesk.git
cd OmniDesk
pnpm install
```

---

### 2. macOS 打包与安装（Apple Silicon `arm64` & Intel `x64`）

> 打包 macOS 安装包（`.dmg` / `.app`）需在 **macOS** 环境下执行。

#### 方式 A：构建标准 `.dmg` 安装包（推荐）
```bash
pnpm dist:mac
```
打包完成后，产物位于 `dist/` 目录：
- Apple Silicon（M1/M2/M3/M4）：`dist/OmniDesk-0.1.0-arm64.dmg`
- Intel Mac：`dist/OmniDesk-0.1.0-x64.dmg`

**安装步骤**：
1. 双击打开对应芯片架构的 `.dmg` 文件。
2. 将 **OmniDesk** 图标拖入右侧 **Applications（应用程序）** 文件夹。
3. 之后即可像其他原生 Mac 软件一样，从启动台、Spotlight 或 Dock 启动。

#### 方式 B：快速生成本地免安装 `.app`（仅当前架构）
```bash
pnpm pack
```
生成的应用程序位于 `dist/mac-arm64/OmniDesk.app`（或 `dist/mac/OmniDesk.app`），可直接双击运行或拖入 `/Applications`。

#### 未签名本地包的首次打开提示处理
本地直接构建的应用未经过 Apple Developer 证书公证，拷贝到其他 Mac 时系统 Gatekeeper 可能会提示“无法验证开发者”或“已损坏”。可通过以下任一方式放行：
- 在 `/Applications` 中 **右键点击 `OmniDesk.app` → 打开**；或在终端执行：
  ```bash
  xattr -cr /Applications/OmniDesk.app
  ```

---

### 3. Windows 打包与安装（`x64` NSIS 安装向导）

> 建议在 **Windows 10 / 11（64 位）** 机器上（或通过 GitHub Actions `windows-latest`）执行打包。

#### 构建 `.exe` 安装向导
```bash
pnpm dist:win
```
打包完成后，产物位于：
- `dist/OmniDesk-0.1.0-x64.exe`

**安装步骤**：
1. 双击运行 `OmniDesk-0.1.0-x64.exe`。
2. 按 NSIS 安装向导选择安装路径（支持自定义目录），完成后在桌面或开始菜单启动 **OmniDesk**。
3. 如触发 Windows SmartScreen 未知发布者提示，点击 **更多信息 → 仍要运行** 即可。

---

## 本地数据存储位置

所有环境、目录、连接配置、SQL 历史及工作区状态均存储在本地 SQLite 数据库 `omnidesk.sqlite` 中，敏感凭据通过系统钥匙串加密：

- **macOS**：
  - 正式安装版：`~/Library/Application Support/OmniDesk/omnidesk.sqlite`
  - 开发模式（`pnpm dev`）：`~/Library/Application Support/omnidesk/omnidesk.sqlite`
- **Windows**：
  - `%APPDATA%\OmniDesk\omnidesk.sqlite`
- **WebView 独立 Cookie / 会话目录**：位于同一 `userData` 目录下的 `Partitions/` 文件夹。

> **跨设备迁移**：因密码与本机系统钥匙串绑定，请勿直接拷贝 `omnidesk.sqlite` 迁移密码；请使用应用内 **Settings → Import / Export → Encrypted Backup（`.omni-backup.enc`）** 进行加密导出与导入。

---

## 本地开发与常用命令

```bash
pnpm dev          # 启动 Electron + Vite 热重载开发模式
pnpm typecheck    # 运行主进程/Worker 与渲染进程 TypeScript 类型检查
pnpm test         # 运行 Vitest 单元测试
pnpm build        # 类型检查 + 生产构建（输出至 out/）
pnpm pack         # 构建未打包目录产物（快速测试 .app / .exe）
pnpm dist:mac     # 构建 macOS .dmg 安装包（arm64 + x64）
pnpm dist:win     # 构建 Windows NSIS .exe 安装包（x64）
```

---

## 项目结构

```text
OmniDesk/
├── build/                    # 应用图标资源（macOS HIG 规范 icon.png / Windows icon.ico）
├── docs/screenshots/         # README 界面预览截图
├── src/
│   ├── main/                 # Electron 主进程（窗口管理、WebContentsView 隔离、SQLite + safeStorage、Worker 桥接）
│   ├── preload/              # contextBridge 安全 IPC 预加载桥
│   ├── renderer/             # React 19 + Tailwind + Zustand 界面（DB 工作台、Kafka 查看器、WebView 宿主、设置与导入导出）
│   ├── shared/               # 跨进程共享类型、IPC 通道定义、SQL 分割器与 WebView 坐标计算工具
│   └── worker/               # 独立 utilityProcess（MySQL/Doris、PostgreSQL、Oracle Thin、Kafka 驱动、SSH 隧道池、SQL 安全护栏）
├── tests/                    # Vitest 单元测试（SQL 安全护栏、SQL 分割器、导出格式化、加密存储、WebView 边界）
├── electron-builder.yml      # macOS (.dmg) & Windows (NSIS .exe) 打包配置
└── electron.vite.config.ts   # electron-vite 三端构建配置
```

---

## License

[MIT](./package.json)
