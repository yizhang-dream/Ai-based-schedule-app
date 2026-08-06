# Schedule AI — AI 日程计划生成器

基于 AI 的日程计划生成与展示应用，支持 Web、Android、Windows 桌面三端。

## 下载安装

| 平台 | 获取方式 |
|---|---|
| 🌐 在线版 | https://plan.xn--ltr42g543b.cn （账号登录后使用） |
| 🤖 Android | [scheduleai.apk（v1.4.2）](https://github.com/yizhang-dream/Ai-based-schedule-app/releases/latest/download/scheduleai.apk) |
| 🖥️ Windows | [Schedule-AI-Setup-1.1.8.exe](https://github.com/yizhang-dream/Ai-based-schedule-app/releases/latest/download/Schedule-AI-Setup-1.1.8.exe) |

> 本仓库发布 Web 端源码与 Android / Windows 安装包；Android 与 Electron 源码不在此公开仓库。

## 功能

- 🤖 AI 流式生成结构化日程表（含自然语言概览 + 时间轴 + 任务清单，支持指定日期 / 自动识别“明天”等说法）
- 🖼️ 图片识别：上传日程表图片（JPG/PNG），AI 自动识别生成；视觉链失效时自动退回本地离线 OCR
- 📅 日历视图：月 / 周 / 日，按日增删改，支持提醒
- ✅ 任务打卡与统计、日程冲突检测
- 🎯 自定义规则库：AI 生成 / 编辑日程规则，自动备份与恢复
- 🎨 四套主题（Salt / Sugar / Vinegar / ZZZ），每套含多种强调色与专属动效
- 🔐 账号登录（GitHub OAuth / 邮箱魔法链接）+ Web / Android / 桌面多端同步
- 🕘 历史记录：本地保存最近 365 条日程，可导出 Markdown

## 技术栈

- Next.js 14（App Router）
- React
- Tailwind CSS
- Lucide Icons
- 多 AI 提供商（OpenAI 兼容接口），当前生产配置：
  - 主模型：DeepSeek `deepseek-v4-pro`（关闭思考模式加速）
  - 备选模型：DeepSeek `deepseek-v4-flash`
  - 视觉模型（图片识别）：Moonshot `moonshot-v1-8k-vision-preview` 兜底
  - 缺省（零配置）行为：Kimi (Moonshot AI) `kimi-k3`（文本 + 视觉统一模型）

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env.local
```

编辑 `.env.local`。文本模型走**多级卡顿退回链**（`src/lib/ai-chain.js`），全部留空时缺省使用 Kimi (Moonshot AI) `kimi-k3`：

```bash
# 第 0 级：主模型（OpenCode Go 配置示例）
AI_BASE_URL=https://opencode.ai/zen/go/v1
AI_API_KEY=your_opencode_key
AI_MODEL=deepseek-v4-pro

# 卡顿/超时控制：首字节超过 AI_STALL_MS 判定卡顿退回下一级
AI_STALL_MS=30000

# DeepSeek 系关闭思考模式（Go 网关上不关会迟迟不出内容）
AI_THINKING=disabled

# 退回链各级：base/key 缺省继承上一级；不设 MODEL 即跳过
AI_FALLBACK_MODEL=deepseek-v4-flash      # 第 1 级
AI_FALLBACK2_MODEL=mimo-v2.5-pro         # 第 2 级（独立厂商）
AI_FALLBACK3_MODEL=kimi-k3               # 第 3 级
AI_FALLBACK4_BASE_URL=https://opencode.ai/zen/v1   # 第 4 级切免费端点
AI_FALLBACK4_MODEL=mimo-v2.5-free
AI_FALLBACK5_MODEL=deepseek-v4-flash-free          # 第 5 级

# 视觉模型链（多模态输入；缺省 = Moonshot 视觉单级）
AI_VISION_BASE_URL=https://opencode.ai/zen/go/v1
AI_VISION_API_KEY=your_opencode_key
AI_VISION_MODEL=grok-4.5
AI_VISION_FALLBACK_MODEL=kimi-k2.5
AI_VISION_FALLBACK2_MODEL=qwen3.7-plus
AI_VISION_FALLBACK3_MODEL=kimi-k3
# 视觉链全部失效后自动退回本地 OCR（tesseract.js + data/ocr/ 中文模型，完全离线零成本）+ 文本模型链

# 旧版兼容变量（保留可作为视觉模型缺省 Key）
MOONSHOT_API_KEY=your_moonshot_key
```

链行为：每级先试流式（TTFT 超时判卡顿），失败试同级非流式（限 `AI_ONCE_MS`，默认 120s），再失败退回下一级，最多支持 7 级（主 + 6 级备选）。`AI_FALLBACKn_THINKING=disabled` 可为深层级单独开启思考关闭。

### 3. 运行开发服务器

```bash
npm run dev
```

访问 http://localhost:3000

## 使用方法

1. 在输入框中输入你的计划，例如：

   ```
   我今天的计划：
   上午 9-11 点在图书馆写代码
   下午 2-5 点上课，数据结构课
   晚上 7-9 点复习英语
   ```

2. 点击“生成日程表”按钮

3. AI 会自动生成结构化的日程表展示

## 项目结构

```
├── src/
│   ├── app/
│   │   ├── page.js                  # 主页面（输入、流式渲染、日历、历史、主题）
│   │   ├── layout.js                # 布局与主题初始化
│   │   ├── globals.css              # 全局样式与主题变量
│   │   ├── auth/                    # 登录（signin / switch / native-bridge）
│   │   ├── calendar/                # 日历视图
│   │   ├── download/                # 安装包下载页
│   │   └── api/                     # 生成、同步、认证等 API 路由
│   ├── components/                  # 共享组件
│   ├── lib/                         # AI 模型链、存储、同步、认证等核心逻辑
│   └── middleware.js                # 全站会话保护
├── public/                          # PWA、图标、二维码
├── data/
│   ├── SCHEDULE_RULES.md            # 兜底规则模板
│   └── ocr/                         # 离线 OCR 模型（tesseract.js）
└── scripts/                         # 开发 / 构建辅助脚本
```

## 部署

### 构建

```bash
npm run build
```

### 启动生产服务器

```bash
npm start
```

## Windows 桌面客户端

Windows 桌面端是加载在线站的 Electron 薄壳（系统托盘 + Ctrl+Shift+K，自动更新跟随服务端发版），
安装包见上方「下载安装」；其源码不在此公开仓库。