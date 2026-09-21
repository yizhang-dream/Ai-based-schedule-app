# 日程志 · Schedule AI

> 把一句话、一张图变成结构化日程的 AI 日程应用 —— 日历贴纸、打卡统计、多端同步，Web / Android / 桌面三端可用。

日程志（Schedule AI）由自然语言输入生成结构化日程（概览 + 时间轴 + 任务清单），
支持上传日程表图片自动识别，提供贴纸风格的月/周/日日历、任务打卡与习惯统计，
并可在你自己的服务器上多端同步。**可自部署、自带 AI 网关配置、无任何遥测。**

## 功能

- 🤖 **AI 日程生成**：自然语言 → 结构化日程（概览 + 时间轴 + 任务清单），流式输出
- 🖼️ **图片识别**：上传日程表图片（JPG/PNG），AI 自动识别生成日程；AI 全挂时退回本地离线 OCR
- 📅 **贴纸日历**：月 / 周 / 日视图，任务打卡、习惯统计与周报、ICS 导入导出
- 🎯 **规则库**：AI 生成 / 编辑日程规则，自动备份与恢复
- 🎨 **四套主题**：salt（庭院绿）/ sugar（胭粉）/ vinegar（黑曜）/ zzz（漫画白），各含强调色与专属动效
- 🕘 **历史记录**：本地保存近期日程，可导出 Markdown
- 🔄 **多端同步**：Web / Android / 桌面三端共享同一份日程数据
- 🔐 **账号登录**：GitHub OAuth 或邮箱魔法链接（NextAuth）

## 技术栈

| 端 | 技术 |
|---|---|
| Web | Next.js 14（App Router，`output: 'standalone'`）+ React 18 + Tailwind CSS |
| Android | 原生 Kotlin + Jetpack Compose |
| 桌面 | Electron 薄壳（加载线上站点 / 自部署站点）+ electron-updater 自动更新 |
| AI 链 | 智谱 bigmodel GLM 系列（`GLM-5.3-Flash` 主力，多级卡顿退回链）；视觉链 + 本地 OCR 兜底 |
| 存储 | 文件存储（无数据库），数据落在自部署服务器 |

AI 模型链定义在 `src/lib/ai-chain.js`：文本链最多 7 级、视觉链最多 5 级，
每级先试流式（首字节超 `AI_STALL_MS` 判卡顿），失败退回下一级；视觉全挂退回本地 OCR（tesseract.js，离线）。

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env.local
```

编辑 `.env.local`，至少配置一个 AI 网关与登录渠道。以智谱 bigmodel 为例（见 `AGENTS.md` §4 的当前生效链）：

```bash
# 文本链（第 0 级：主力，coding 订阅端点）
AI_BASE_URL=https://open.bigmodel.cn/api/coding/paas/v4
AI_API_KEY=your_bigmodel_key
AI_MODEL=GLM-5.3-Flash
AI_THINKING=disabled          # coding 端点上真关思考，首字节从 ~50s 降到 ~1s

# 退回链（base/key 缺省继承上一级；不设 MODEL 即跳过）
AI_FALLBACK_MODEL=glm-4.6
AI_FALLBACK_BASE_URL=https://open.bigmodel.cn/api/paas/v4
AI_FALLBACK_API_KEY=your_bigmodel_key
AI_FALLBACK_THINKING=disabled

# 视觉链（图片识别）
AI_VISION_BASE_URL=https://open.bigmodel.cn/api/paas/v4
AI_VISION_API_KEY=your_bigmodel_key
AI_VISION_MODEL=glm-4v-flash
AI_VISION_THINKING=disabled

# 账号登录（NextAuth）
NEXTAUTH_SECRET=generate_a_random_secret
# GITHUB_ID / GITHUB_SECRET       # 或
# EMAIL_SERVER / EMAIL_FROM       # 或
```

完整的变量清单与说明见 [`.env.example`](.env.example)。

### 3. 运行开发服务器

```bash
npm run dev
```

访问 http://localhost:3000

### 4. 测试与自检

```bash
npm run check-fast   # 行数红线 + 组件契约 + 纯逻辑测试套件（36 个）
npm run build        # 生产构建 + 预渲染（漏导入 / 语法错误在这里暴露）
npm test             # 仅纯逻辑测试套件
npm run test:all     # 连需外部环境的套件一并跑（standalone / 真实 API / Electron）
```

## 三端说明

### Web

```bash
npm run build        # next build + scripts/postbuild.js（拷贝 data/ 与 tesseract wasm 进 standalone）
npm start            # 或 node .next/standalone/server.js（生产 standalone）
```

自部署时可参考 [`SERVER-RUNBOOK.md`](SERVER-RUNBOOK.md)（目录、systemd、nginx 反代、部署三步与故障树）。
**注意**：standalone 的 `server.js` 会 `chdir` 到 `.next/standalone`，
用户数据的 `SYNC_DATA_DIR` 须指向构建目录之外的路径（见 `AGENTS.md` §2）。

### Android

原生 Kotlin / Compose 工程位于 `android/`，构建与发版链路见 [`docs/architecture.md`](docs/architecture.md)。

```bash
# 正式签名见 android/keystore.properties（本地文件，不进 git）
bash scripts/release-android.sh "更新说明"   # 需先 export RELEASE_SERVER
```

### 桌面（Electron）

```bash
npm run desktop        # 开发模式启动桌面客户端
npm run desktop:pack   # 打包 NSIS 安装包到 dist-electron/
bash scripts/release-desktop.sh   # 打包 + 上传更新源（需先 export RELEASE_SERVER）
```

桌面客户端是加载站点的薄壳：服务端更新即客户端更新，托盘 + 全局快捷键，自动更新走 electron-updater。
发版脚本的目标服务器与 SSH 密钥通过环境变量注入（`RELEASE_SERVER` / `RELEASE_SSH_KEY`），仓库内不硬编码。

## Code signing policy

Free code signing provided by [SignPath.io](https://signpath.io/), certificate by
[SignPath Foundation](https://signpath.org/).

- **Committers and reviewers**：对本仓库有提交权限的协作者，负责审查并批准代码变更。
- **Approvers**：GitHub 仓库权限组 `yizhang-dream`。
- 隐私说明见 [PRIVACY.md](PRIVACY.md)。

## 隐私

本程序可自部署、默认无遥测，仅在你主动使用并已配置相应服务时才联网
（AI 网关、登录提供方、你自己的同步服务器）。详见 [PRIVACY.md](PRIVACY.md)。

## License

本项目基于 [MIT License](LICENSE) 发布，Copyright (c) 2026 yizhang-dream。
