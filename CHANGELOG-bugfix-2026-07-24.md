# Bug 修复记录 · 2026-07-24

> 本次对照 `AGENTS.md` 的项目脉络，做了多轮审计修复：
> - **第一轮**：10 个 bug / 不合理处（见下方各 Fix）
> - **第二轮**：5 处网络稳健性改进（见「网络稳健性增强」）
> - **第三轮（验收修复）**：第二轮 streaming.js 协议回归（`text/done/error` 三帧）+ `partialContent` 改带真实流式累计 + 7 个真实模块用例
> - **第四轮**：standalone chdir 数据丢失事故根修 + 桌面端登录引导
> - **第五轮**：PWA「更新推送」6 处修复 + 1 处遗漏的致命问题（standalone 缺 `.next/static`）
> - **第六轮**：Win 端「检查更新卡死」双 bug 修复（nginx 401 + main.js 吞错）
> - **第八轮**：Win 端「检查更新卡死」真正的根因——electron-updater 没进 asar 包（前两轮治标，本轮治本）
> - **第九轮**：域名迁移 www→plan + NextAuth(GitHub) 启用 + 白屏连环排查（proxy_cache 全局缓存是真凶）
>
> 全部修改已通过现有单元测试 + 新增的针对性用例验证：
> `test_pure.mjs`(45) + `test_sync.mjs`(36) + `test_habits.mjs`(46) + `test_net.mjs`(13) + `test/test_chain.mjs`(5) + `test/test_vision_chain.mjs`(5) = **150 通过，0 失败**。
> PWA 修复额外验证：postbuild 构建后处理实测通过（`.next/static` + `public/` 拷贝、sw.js 版本号注入 `d2a89f3`）、maskable 图标 analyze_image 复检安全区合规。
>
> ⚠️ 涉及一次**必须人工跟进**的安全动作，见末尾「上线前必须做的事」。

---

## 🔴 严重

### Fix #1 — 跨端「删除」失效：引入删除墓碑（tombstone）

**问题**：`mergeHistoryItems`（`src/lib/syncMerge.js`）只懂「按 id 合并、取 updatedAt 较新者」，没有删除的概念。
- 设备 A 删 X → 服务端 `DELETE` 移除 X
- 设备 B 仍持有 X → 下次本地写入触发 `pushHistory()` 全量 PUT（仍含 X）
- 服务端 PUT 合并把 X 加回来 → A 下次 pull 又拉回 X

**结果**：任何删除都会被还持有该条目的设备在下次推送时复活，多端场景下删除几乎无效。

**修复**：新增 `data/sync/deleted-ids.json` 墓碑文件，记录每个被删 id 的删除时刻。
- `filterByTombstones(items, tombstones)`（`src/lib/syncMerge.js`）：墓碑 `deletedAt` 晚于（或等于）条目 `updatedAt` → 视为已删，丢弃；墓碑早于条目 `updatedAt` → 条目更新（删除后被重新编辑「复活」）→ 保留。
- `DELETE /api/sync/history`（`src/app/api/sync/history/route.js`）：删除时写墓碑，墓碑保留最近 100 条（覆盖 30 条历史的全部 id 足够）。
- `PUT /api/sync/history`：合并前先用墓碑过滤上行条目与服务端现有条目。
- `GET /api/sync`：返回 `tombstones` 字段，让客户端 pull 时也能过滤本地残留。
- `pullFromServer` / `applyRemoteHistory`（`src/lib/sync.js`）：拉取时缓存墓碑，合并本地缓存前先剔除已被多端删除的条目。

**新增测试**：`test_sync.mjs` 的 `■ filterByTombstones` 段落，7 个用例覆盖丢弃 / 复活 / 时刻相等 / 空 / 同 id 取最新墓碑等分支。

### Fix #2 — Basic Auth 明文密码从源码移除

**问题**：`electron/main.js` 的 `DEFAULTS.password` 内置了网站真实密码 `zr8sUtVtp72X`，提交进了 git，永久留存。

**修复**：`DEFAULTS` 只保留公开信息（站点 URL、快捷键），`username`/`password` 置空。
- 凭据必须由 `SCHEDULE_APP_USER` / `SCHEDULE_APP_PASS` 环境变量或 `%APPDATA%/schedule-ai-desktop/client-config.json` 提供。
- 两者都缺时，进程不注入 Basic Auth（站点返回 401，但不泄露任何凭据）。原 `if (cfg.username)` 守卫天然支持这一行为。

> ⚠️ **git 历史里的旧密码无法靠改代码抹掉**。见末尾「上线前必须做的事」。

### Fix #4 — postbuild 拷贝 data/ 时排除用户数据

**问题**：`scripts/postbuild.js` 用 `fs.cpSync(dataSrc, ..., {recursive:true})` 无差别拷贝整个 `data/`，
包括 `data/sync/`（线上用户同步数据）和 `data/rule-backups/`（用户规则备份）。

当前 systemd 以仓库根为 cwd 时无害（应用读仓库根的 `data/sync`），但这是颗脚枪：
- 哪天有人把服务 cwd 改成 `.next/standalone`，`next build` 会清 `.next` 再拷一份构建时刻快照 → **每次部署重置用户数据**
- 每次构建白白复制可能很大的用户数据，拖慢部署

**修复**：`cpSync` 加 `filter`，排除 `sync` 与 `rule-backups` 子目录（与 `AGENTS.md` 部署 tar 的 `--exclude` 清单对称）。拷贝结束打印跳过项数量便于核对。

---

## 🟠 中等

### Fix #3 — 删除 / 推送的并发竞态（单设备也能触发）

**问题**：`deleteOnServer` 绕过了 `pushHistory` 的 inflight/pending 队列。
- 一次 `pushHistory()` 已在飞，请求体在 `sync.js:90` 快照了含 X 的本地数据
- 此时删 X → `deleteOnServer(X)` 发出独立 DELETE
- 时序若是 DELETE 先到、PUT 后到 → 服务端先移除 X，随后携带 X 的在飞 PUT 经合并又加回 X

**修复**（`src/lib/sync.js`）：删除与推送共用 `inflight.history` 队列。
- `pendingDeletions` 数组暂存删除 id，`flushDeletions()` 在 inflight 空闲时逐个发出。
- `pushHistory` 的 `finally` 优先消费积压删除（`flushDeletions`），删除落地后再补一次 `pushHistory` 拿删除后的最新快照。
- 顺序保证：在飞的 PUT 一定先于 DELETE 落地（DELETE 在 PUT 之后发出），墓碑兜底双保险。

### Fix #6 — 习惯画像 prompt 序号断号

**问题**：`formatHabitPrompt`（`src/lib/habits.js`）序号硬编码 `1,2,3,4,5,6`，午睡项 `if (nap)` 跳过后，
不午睡用户拿到的 prompt 是 `1, 2, 4, 5, 6`。虽不影响功能，但这文本直接喂模型，序号跳跃偶尔让模型混乱。

**修复**：序号改用动态计数器 `idx++`，跳过午睡后运动/娱乐/目标自动顺延为 `3,4,5`。

**新增测试**：`test_habits.mjs` `不午睡时序号连续（无跳号 1,2,4,5,6）`，断言序号是连续的 `1,2,3,4,5`。

### Fix #7 — OCR 超时后 tesseract worker 不清理

**问题**：`src/lib/ocr.js` 用静态 `Tesseract.recognize` + `Promise.race(timeout)`。
超时后 recognize 仍在后台跑到完成，内部 worker 线程持续占 CPU/内存；兜底路径频繁超时时会累积。

**修复**：改用显式 `createWorker(lang, 1, options)` / `worker.recognize(buffer)` / `worker.terminate()`。
`finally` 块里无论成功 / 失败 / 超时都 `await worker.terminate()` 释放 worker。`createWorker` 签名对齐 tesseract.js v7（与库内 `Tesseract.recognize` 实现一致）。

**验证**：`test/test_vision_chain.mjs` 的 `OCR 冒烟` 用例（识别出「写项目周报」/「健身」，120 字符）在新实现下通过。

### Fix #11 — 上传图片无大小限制

**问题**：`src/app/api/generate/route.js` 接受任意大 `data:image/...` base64 直接进内存并转给视觉模型，可能 OOM 或超模型上下文。

**修复**：`image.startsWith('data:image/')` 之后加 `MAX_IMAGE_DATA_URL` 上限检查（默认 11_000_000 ≈ 解码后 8MB，可通过 `MAX_IMAGE_DATA_URL` 环境变量调），超限返回 413。

### Fix #12 — temperature 不可配置，规则生成飘忽

**问题**：`src/lib/ai-chain.js` 流式 / 非流式请求都硬编码 `temperature: 1`。
规则库生成（`generate-rules`）是结构化产物，同需求应稳定输出，高温会让结果飘忽。

**修复**：
- `openStreamWithPeek` / `createOnceWithTimeout` / `runTextChain` / `runVisionChain` 增加可选 `temperature` 参数，默认 `1`（日程生成保持自然变化）。
- `generate-rules/route.js` 传 `temperature`，默认 `0.3`（可由 `AI_RULES_TEMPERATURE` 环境变量覆盖）。

---

## 🟡 轻微

### Fix #8 — generate-rules 备份文件名秒级冲突

**问题**：`src/app/api/generate-rules/route.js` 备份名 `backup-${timestamp}.md`，timestamp 精确到秒，同秒内两次生成（或并发请求）互相覆盖备份。

**修复**：timestamp 不再 `slice(0,19)`（保留毫秒），并追加 `process.pid` 后缀，彻底避免冲突。`list-backups` 的正则 `/backup-(.+)\.md/` 兼容新格式。

### Fix #9 — normalizeHHMM 不补零分钟、不校验

**问题**：`src/lib/editing.js` 的 `normalizeHHMM` 直接 `${m}`，`7:5` 产出 `'07:5'`（注释却写「7:5 不合法」），越界值也不挡。

**修复**：用正则严格匹配 `^(\d{1,2}):(\d{1,2})$`，分钟也 `padStart(2,'0')`，小时 `>23` 或分钟 `>59` 返回 `null`。
- 调用方 `ScheduleTemplate.jsx` 改为 `normalizeHHMM(x) || x` 兜底（实际 `saveEdit` 前已有 `validateScheduleRows` 拦截非法时间，此处纯防御）。

**新增测试**：`test_pure.mjs` 4 个用例（分钟补零、真非法 `9:60` 返回 null、越界 `24:00`、合法整点 `0:0`→`00:00`）。

### Fix #10 — 习惯学习 toHHMM 可能产出 24:00

**问题**：`src/lib/habits.js` 的 `toHHMM` 对 `round5(med)` 直接格式化，晚餐中位 23:5x 时 round5 = 1440 → `'24:00'`，
而 `editing.js` 的 `TIME_RE` 只认 `00:00-23:59`，后续校验会报错。

**修复**：`toHHMM` clamp 到 `[0,1439]`，1440 → `23:59`。

**新增测试**：`test_habits.mjs` `晚餐中位越界 clamp（不产出 24:00，且为合法 HH:MM）`。

---

## 附带改动（非 bugfix，补记于 2026-07-24 验收）

本次工作区还混入了一个新功能，未写入原改动清单，验收时补记于此：

**新主题「Zenless / ZZZ」**（`src/app/globals.css` + `src/app/layout.js` + `src/lib/constants.js`）：
- 新增 `[data-theme="zzz"]` 全套 CSS 变量与样式（近黑底 + 荧光黄绿 `#c8f31d` + 热橙/电光蓝、硬边切角、偏移硬阴影、半调网点背景）
- `layout.js` 加载 Archivo Black 字体，`valid` 主题白名单加入 `zzz`
- `constants.js` 的 `THEMES` 注册 `zzz: Zenless`
- ⚠️ 注意：`.zzz [style*="border-radius"] { border-radius: 2px !important }` 会强制压平该主题下所有内联圆角
- 未配套测试用例；与 bugfix 分为独立 commit 提交

---

## 改动文件清单

| 文件 | 改动 |
|---|---|
| `src/lib/syncMerge.js` | 新增 `filterByTombstones`；`mergeHistoryItems` 不变 |
| `src/lib/sync.js` | 墓碑缓存 / pull 过滤 / 删除并入 inflight 队列（Fix #1 #3） |
| `src/app/api/sync/route.js` | GET 返回 `tombstones` 并按墓碑过滤 history |
| `src/app/api/sync/history/route.js` | DELETE 写墓碑、PUT 合并前过滤、保留最近 100 墓碑 |
| `src/lib/ai-chain.js` | `temperature` 可配置参数贯通流式/非流式/文本/视觉链 |
| `src/app/api/generate/route.js` | 图片大小上限 413 |
| `src/app/api/generate-rules/route.js` | 备份名加毫秒+pid；规则生成用低 temperature |
| `src/lib/ocr.js` | `createWorker`/`terminate` 显式管理 worker |
| `src/lib/habits.js` | formatHabitPrompt 序号动态化；toHHMM clamp |
| `src/lib/editing.js` | normalizeHHMM 严格校验 + 补零 + null |
| `src/components/ScheduleTemplate.jsx` | normalizeHHMM 调用加 null 兜底 |
| `electron/main.js` | 移除硬编码凭据，DEFAULTS 只留公开字段 |
| `scripts/postbuild.js` | data/ 拷贝排除 sync / rule-backups |
| `test_pure.mjs` | +4 用例（normalizeHHMM） |
| `test_sync.mjs` | +7 用例（filterByTombstones） |
| `test_habits.mjs` | +2 用例（序号连续 / toHHMM clamp） |
| `test_net.mjs` | **新增**：6 用例（fetchWithRetry 重试策略） |

---

## 网络稳健性增强（第二轮 · 针对「网络有一点不稳定」）

> 项目痛点：弱网 + 单台腾讯云 CVM + 跨端点模型网关（opencode.ai Go / Zen），网络抖动是最大的非功能性问题。
> 第二轮审计聚焦「抖动 → 用户可见失败」的链路，共 5 处加固。

### Net #1 — 流式中断后挽救已生成内容（最大体感改进）

**问题**：`streamSchedule`（`src/lib/streaming.js`）用 `reader.read()` 循环读 SSE。
- 网络断开时 `reader.read()` reject → 直接抛错，**已收到的 `finalContent`（可能已经生成了一大半日程）全部丢弃**
- 首字节已到、上游中途静默（模型开始输出后卡住）时，客户端**永久挂起**，没有任何读取活动检测

**修复**：
- 新增 `StreamInterruptError`，带 `partialContent` 字段。网络断开 / 读取超时时把已收内容挂到错误上抛出。
- 新增读取活动检测：单次 `reader.read()` 超过 `NEXT_PUBLIC_STREAM_READ_TIMEOUT_MS`（默认 60s）无新数据 → 判定上游静默卡死，主动中止。
- `finally` 里 `reader.releaseLock()`，确保任何退出路径（正常 / 异常 / 超时）都释放底层连接，不泄漏。
- `page.js` 的 `handleGenerate` / `handleAdjust` 捕获 `StreamInterruptError`：若 `partialContent` 能解析成可用的日程（有 summary 或 taskData），**保存为部分结果**，提示「网络中断，已为你保留已生成部分」，而不是丢掉全部。

### Net #2 — 同步层指数退避重试

**问题**：`pullFromServer` / `pushHistory` / `pushHabitProfile` / `deleteOnServer`（`src/lib/sync.js`）全是单次 `fetch`。
一次丢包、一次 nginx 短暂 502、一次 DNS 抖动 → 同步直接失败，push 是 fire-and-forget 默默丢，pull 是静默离线。

**修复**：新增 `fetchWithRetry(url, opts, retries)`：
- **网络错误**（TypeError / ECONNRESET，无 status）：重试
- **429 / 5xx**：重试（退避更长）
- **4xx（除 429）**：立即放弃，不浪费重试次数（请求本身有问题）
- 指数退避：`base * 2^attempt`，封顶 `max`。默认 `SYNC_RETRY=3`、`SYNC_RETRY_BASE_MS=800`、`SYNC_RETRY_MAX_MS=8000`。
- 四个同步入口（pull/push/delete/habits）全部替换为 `fetchWithRetry`。

**新增测试**：`test_net.mjs`，6 用例覆盖网络错误重试、429 重试、5xx 重试、4xx 不重试、重试用尽抛错、持续 5xx 返回最后响应。

### Net #3 — AI 链同级瞬时重试（避免一次限流耗尽整条回退链）

**问题**：`runTextChain` / `runVisionChain`（`src/lib/ai-chain.js`）任何错误都立即退回下一级。
一次 429 限流、一次 502 → **整条 7 级回退链被跑废**，而实际只需等几百毫秒重试同级就能恢复。

**修复**：新增 `withTransientRetry(label, fn)` 包裹每级尝试：
- **429 / 5xx / 网络错误**：指数退避**同级重试**（`AI_CHAIN_RETRY=2`，`AI_CHAIN_RETRY_BASE_MS=800`，封顶 `AI_CHAIN_RETRY_MAX_MS=6000`）
- **stall（卡顿）**：按原逻辑退回下一级，不在同级死磕（端点已无响应）
- **4xx**：原样抛，退回下一级（请求本身有问题）
- `runTextChain` / `runVisionChain` 的流式与非流式尝试均用 `withTransientRetry` 包裹。

### Net #4 — 原子写失败后清理临时文件

**问题**：`writeJsonAtomic`（`src/lib/server/syncFiles.js`）写 `${name}.pid.ts.tmp` 再 rename。
- 写 `tmp` 时出错（磁盘抖动 / 磁盘满）→ tmp 残留，弱网高并发场景下堆积垃圾文件
- 上次进程崩溃残留的孤儿 tmp 不会被清理

**修复**：
- `writeJsonAtomic` 包 `try/catch`，失败时 `fs.unlink(tmp)` 清理本次 tmp。
- 模块加载时跑一次 `cleanupStaleTmp()`：扫描 `data/sync/*.tmp`，清理上次崩溃残留的孤儿（best-effort，失败不影响启动；只跑一次）。

### Net #5 — 网络恢复自动重连拉取

**问题**：首次 `pullFromServer` 失败后（弱网下常见），用户即便网络已恢复也不会自动补拉，
直到手动刷新或下次写入才触发同步——离线期间的多端变更无法及时同步。

**修复**：`page.js` 新增 `useEffect`，监听浏览器 `online` 事件：
- 网络恢复时自动 `pullFromServer()`，合并本地缓存与服务端。
- 离线期间的本地写入（历史 / 习惯）由各 sync hook 在 pull 触发后顺带补发。
- 组件卸载时 `removeEventListener`，无泄漏。

---

### 网络修复改动文件清单

| 文件 | 改动 |
|---|---|
| `src/lib/streaming.js` | `StreamInterruptError` + 读取活动检测超时 + reader 释放 + 部分内容挽救 |
| `src/app/page.js` | handleGenerate/handleAdjust 捕获 StreamInterruptError 挽救部分内容；online 事件重连 |
| `src/lib/sync.js` | `fetchWithRetry`（指数退避），四个同步入口替换 |
| `src/lib/ai-chain.js` | `withTransientRetry`（429/5xx/网络错误同级重试），isTransient/sleep 工具 |
| `src/lib/server/syncFiles.js` | writeJsonAtomic 失败清理 tmp；启动清理孤儿 tmp |
| `test_net.mjs` | **新增**：6 用例（fetchWithRetry 重试策略） |

### 网络相关新增环境变量（均可选）

| 变量 | 默认 | 作用 |
|---|---|---|
| `NEXT_PUBLIC_STREAM_READ_TIMEOUT_MS` | 60000 | SSE 单次读取活动检测超时（上游静默判定） |
| `SYNC_RETRY` | 3 | 同步请求最大重试次数 |
| `SYNC_RETRY_BASE_MS` | 800 | 同步重试基础退避（ms） |
| `SYNC_RETRY_MAX_MS` | 8000 | 同步重试退避封顶（ms） |
| `AI_CHAIN_RETRY` | 2 | AI 链每级最大同级重试次数 |
| `AI_CHAIN_RETRY_BASE_MS` | 800 | AI 链同级重试基础退避（ms） |
| `AI_CHAIN_RETRY_MAX_MS` | 6000 | AI 链同级重试退避封顶（ms） |

### 调参建议（针对当前弱网）

- 若同步仍频繁失败：调高 `SYNC_RETRY`（如 5）、`SYNC_RETRY_MAX_MS`（如 15000），给网络更多恢复时间。
- 若 AI 生成常被限流：调高 `AI_CHAIN_RETRY`（如 3），让同级多等几次再退回。
- 若弱网下流式总在 60s 处被判静默中断：适当调高 `NEXT_PUBLIC_STREAM_READ_TIMEOUT_MS`（如 90000）；但注意太高会让上游真卡死时用户等太久。

---

## 第四轮（2026-07-25）：同步数据丢失事故根修

**现象**：Electron 桌面端/另一窗口打开发现历史记录为空，服务端 `data/sync` 全空。

**根因（按严重度）**：

1. 🔴 **standalone `process.chdir` 脚枪引爆**（Fix #4 预警成真）：Next standalone 的
   `server.js` 启动时 `process.chdir(__dirname)`，应用内 `process.cwd()` 永远是 `.next/standalone`，
   `syncFiles.js` 的相对路径 `data/sync` 落在构建区 → **每次 `next build` 清空全部用户同步数据**。
   7-24 下午用户推送的数据在当晚部署时即被抹掉。
   **修复**：`syncFiles.js` 支持 `SYNC_DATA_DIR` 环境变量，服务器 `.env.local` 设
   `SYNC_DATA_DIR=/opt/schedule-ai/data/sync`（构建区之外，tar 已排除）。
   已验证：重建 + 重启后数据存活。
2. 🔴 **`pushHabits` 契约 bug**（第二轮抗扰动改动引入）：请求体误写 `JSON.stringify({ profile })`，
   `profile` 未声明 → ReferenceError 被静默 catch → 习惯画像推送全灭。
   修复为 `{ habitProfile: getHabitProfile() }`（对齐服务端契约）。
3. 🟠 **墓碑 id 存 `Number(id)`**：非数字 id（字符串 id）得 NaN → JSON 序列化为 `null`，墓碑作废。
   修复为存原始字符串（`filterByTombstones` 本来就按 `String()` 比较）。
4. 🟡 `pullFromServer` 死代码（重复的 `if (!res.ok)`）删除。

**附带运维变更**：systemd unit 改为 `WorkingDirectory=/opt/schedule-ai` +
`ExecStart=node .next/standalone/server.js`（原 unit 备份于 `schedule-ai.service.bak-20260725`）；
AGENTS.md 已补 standalone chdir 怪癖与 `SYNC_DATA_DIR` 说明。

**数据恢复说明**：服务端历史已被构建清掉无法找回，但浏览器 localStorage 仍持有本地副本——
下次打开网页时 `pullFromServer` 发现本地多于服务端会自动回推收敛（已验证该路径）。

---

## 第五轮（2026-07-25）：桌面端登录引导

**问题**：浏览器端有 nginx Basic Auth 原生弹窗可登录，Electron 客户端无凭据时只能对着
nginx 的 401 裸页面，没有任何登录入口（Fix #2 移除内置凭据后的遗留体验缺口）。

**方案**：
- 新增内置登录页 `electron/login.html`（沿用 Salt 主题：纸感底 + 鼠尾草绿 + Crimson Pro 标题）
- `main.js`：`did-navigate` 检测 401 → 自动转登录页（无凭据=first-run / 有凭据=auth-failed 提示失效）；
  `schedule-login` IPC 校验并保存 `client-config.json` 后导航站点；webRequest 拦截器改为注册一次、
  闭包读可变 `authToken`，登录即刻生效无需重启；托盘菜单加「重新登录…」（改密码场景）
- `test_electron.mjs` 新增场景 3（无凭据→登录页→填表→站点打开），三场景全过；
  顺带修复测试 harness `process.exit` 吞异常栈的问题

**注意**：e2e 钩子的 `did-finish-load` 必须跳过 401 错误页（否则登录流程在第一次 401 时就提前收尾）。

---

## 第六轮（2026-07-25）：PWA「更新推送」修复

> 用户新增了 PWA（`ServiceWorkerRegister.jsx` + `public/sw.js` + `manifest.webmanifest` + 图标）做「更新推送」，
> 但实测基本不工作。审计后发现 **5 个声明全部查证属实**（其中 maskable 那条理由有误但结论正确），
> **外加 1 个更严重的遗漏**（standalone 缺 `.next/static`，主站 JS/CSS 全 404，靠老用户浏览器缓存撑着）。
> 本轮全部修复并实测验证。

### PWA #0（最关键 / 遗漏的致命问题）— postbuild 补拷 `.next/static`

**问题**：Next.js `output: 'standalone'` 的 `.next/standalone/` **不含 `.next/static`**（官方要求手动拷），
`scripts/postbuild.js` 之前只拷了 `data/` + tesseract wasm，没拷 static。
- 线上所有 JS chunk / CSS 全部 404
- 现在没炸只是因为 chunk 哈希不变 + 老用户浏览器缓存命中；一旦有人硬刷新 / 换设备 / 清缓存，或某次构建改了 chunk 哈希 → **无样式、JS 完全不执行的死页面**
- nginx 也没有 alias 兜底

**修复**（`scripts/postbuild.js`）：
- 拷 `.next/static/` → `.next/standalone/.next/static/`
- 末尾加**冗余校验**：若 `.next/static` 源存在但拷贝目标不存在 → `process.exit(1)` fail-fast，避免上线死页
- 已实测：构建后 `.next/standalone/.next/static/` 含 `chunks/css/development`

### PWA #1 — standalone 补拷 `public/`（PWA 注册 404）

**问题**：standalone 同样不含 `public/`，线上 `/sw.js`、`/manifest.webmanifest`、`/icons/*.png` **全 404**，
`ServiceWorkerRegister` 的 `register('/sw.js')` → 404 → `.catch()` 静默吞掉 → **PWA 安装 / 离线 / 更新提示全失效**。

**修复**（`scripts/postbuild.js`）：拷 `public/` → `.next/standalone/public/`（含 sw.js / manifest / icons）。
末尾同样冗余校验 `public/sw.js` 是否就位。

### PWA #2 — sw.js 版本号构建时注入（git hash 优先，回退时间戳）

**问题**：`public/sw.js` 的 `VERSION = 'v1'` 写死。每次部署 sw 字节变化浏览器能感知，但 cache 名恒为 `pages-v1`/`static-v1`，
`activate` 不清理 → 新旧 chunk 混在一个 cache 里 → **偶发「HTML 新版 / JS 旧版」错配白屏**。且没有任何代码告诉用户「有新版本」。

**修复**（`scripts/postbuild.js`）：
- 源 `sw.js` 用占位 `const VERSION = '__SW_VERSION__'`
- postbuild 时**正则精确替换赋值字面量**（`/(const\s+VERSION\s*=\s*['"])__SW_VERSION__(['"])/` → `$1<hash>$2`），
  不动注释里的同名占位（修复了第一版 `String.replace` 误命中注释的问题）
- 版本来源：`git rev-parse --short HEAD`（当前 `d2a89f3`）；非 git 仓库 / 取不到时回退 `Date.now()` 时间戳
- 已实测：standalone 的 sw.js 显示 `const VERSION = 'd2a89f3'`，源文件占位保留可重复注入

### PWA #3 — sw.js 离线回退不再静默换首页

**问题**：`sw.js` 离线回退链是 `caches.match(request) || caches.match('/')`——用户在深页离线会被**静默替换成首页**，URL 却还显示深页。

**修复**（`public/sw.js`）：回退链改为 `该页缓存 → 首页外壳 → 明确的 503 离线占位页`，不再静默换首页；连首页都没缓存时返回一个简单「当前离线」HTML，而不是浏览器默认 DNS 错误页。

### PWA #4 — sw.js cache 命名跟版本走 + 清旧缓存

**问题**：旧实现 `KEEP_CACHES = [pages-v1, static-v1]` 写死，activate 永远不清这两个 → 见 PWA #2 的错配问题。

**修复**（`public/sw.js`）：
- cache 名 = `pages-${VERSION}` / `static-${VERSION}`
- activate 清理逻辑改为「保留以 `pages-`/`static-` 开头**且**以 `-${VERSION}` 结尾的，其余全删」→ 旧版本缓存确定性清掉
- `install` 时 `skipWaiting()`（配合 PWA #5 的更新提示，用户确认后刷新生效）
- 新增 `message` 监听 `SKIP_WAITING`（更新提示条「立即更新」按钮触发）

### PWA #5 — 真正的「更新推送」UI（controllerchange 提示条）

**问题**：`ServiceWorkerRegister.jsx` 只 `register()` + `.catch()` 吞错，**完全没有更新提示**——用户必须手动硬刷新才拿到新版。所谓「更新推送」根本不存在。

**修复**（`src/components/ServiceWorkerRegister.jsx` 重写）：
- 监听 `registration.waiting`（页面打开前已发现新版）+ `updatefound` → `statechange` → `installed`（运行中发现新版）→ 弹底部提示条
- 提示条：「🆕 发现新版本，已就绪」+「立即更新」+「稍后」
- 「立即更新」→ `waiting.postMessage('SKIP_WAITING')` → 新 sw 顶替 → `controllerchange` → `window.location.reload()` 拿最新资源
- 「稍后」仅关提示条，浏览器下次访问会再次进入更新流程（不强制打扰）
- 提示条用 `--accent-primary` 主题色 + `role="alert"` + `aria-live="polite"`，无障碍友好
- 组件卸载时 `removeEventListener('controllerchange')`，无泄漏

### PWA #6 — maskable 图标安全区修正

**问题**：`icon-maskable-512.png` 尺寸是 512×512（报告说「可能不是 512」有误），但主体（绿色竖条 / 「VOL.1」/「志」/「NO.1」）**偏左贴边**，
左侧绿条落在 maskable 安全区（中心 80% 圆）之外 → 圆形启动器（部分安卓）会裁掉绿条。
`analyze_image` 复检确认了裁切方向。

**修复**：用 pngjs 把现有 `icon-512.png`（设计正确）**缩到 78% 居中**贴到 512 画布，背景填主题色 `#f2f4ee`（`--bg-primary`）。
近邻采样 + alpha 合成，保留原图设计不糊边。`analyze_image` 复检：所有重要内容均在中心 ~78%，外圈只剩纯背景色，圆形启动器不会裁切。
（pngjs 临时 `npm install --no-save` 后已 `npm uninstall`，不进依赖。）

### PWA 修复改动文件清单

| 文件 | 改动 |
|---|---|
| `scripts/postbuild.js` | 补拷 `.next/static` + `public/`；注入 sw.js 版本号（git hash）；冗余校验 fail-fast |
| `public/sw.js` | 版本化 cache + 清旧缓存；离线回退不换首页；SKIP_WAITING 消息 |
| `src/components/ServiceWorkerRegister.jsx` | controllerchange 更新提示条 UI（立即更新 / 稍后） |
| `public/icons/icon-maskable-512.png` | 重做：源 icon-512 缩到 78% 居中，安全区合规 |

### PWA 修复验证

- **单元测试**：150 通过 / 0 失败（与此前一致，PWA 改动不影响逻辑测试）
- **postbuild 实测**：`.next/standalone/.next/static/`（chunks/css/development）+ `public/`（icons/manifest.webmanifest/sw.js）就位；sw.js 版本号注入为 `d2a89f3`；源 `public/sw.js` 占位保留
- **maskable 图标**：`analyze_image` 复检安全区合规（所有内容在中心 ~78%，外圈纯背景）
- **待线上验证**：部署后访问 `/sw.js`（应 200 + 含 `VERSION = '<hash>'`）、`/manifest.webmanifest`（200）、`/icons/icon-maskable-512.png`（200）；PWA 安装后图标在圆形启动器无裁切；新部署后老用户看到「🆕 发现新版本」提示条

---

## 第七轮（2026-07-25）：Win 端「检查更新」卡死修复

> 用户反馈：Electron 客户端点击「检查更新」后一直转圈（状态停在 `checking`），没有任何反馈。
> 诊断后发现是**两个独立 bug 叠加**——nginx 鉴权挡死更新源 + main.js 吞错。

### 根因诊断（已逐层确认，非推测）

**Bug #A（根因）：`/desktop-updates/` 被 Basic Auth 挡死 → 401**

nginx 配置里 `location ^~ /desktop-updates/` **继承了外层 `location /` 的 `auth_basic`**，
electron-updater 拉取 `latest.yml` 时收到 401。实测 `https://www.xn--ltr42g543b.cn/desktop-updates/latest.yml` → **401 Authorization Required**。

`main.js` 里虽有 `autoUpdater.addAuthHeader(\`Basic ${authToken}\`)`（commit 8b1276f/v1.1.2 加入），
但：① 未登录客户端 `authToken=null` 不注入 header；② electron-updater 6.8.9 对 401 的处理路径
（`GenericProvider.getLatestVersion` → `httpRequest` → response.statusCode≥400 → `reject(createHttpError)`）
只 catch 404 和 ECONNREFUSED，**401 直接重新抛出**，进入 promise reject 路径。

**Bug #B（卡死的直接原因）：`main.js` 吞掉 reject，状态永远停在 `checking`**

`setupAutoUpdater` 和 `manualCheckForUpdates` 都是：
```js
autoUpdater.checkForUpdates().catch(() => { });   // ← 吞掉 reject
```
401 导致的 promise reject 被静默吞掉，既不进 `error` 事件回调（promise reject 与事件 emit 是两条路径，
reject 不保证触发 `error` 事件），也不清 `checking` 状态。`setUpdateState('checking')` 设上后再无回调清它，
**UI 永久停在「正在检查更新…」**。

### 修复

**#A — nginx `/desktop-updates/` 关闭 Basic Auth**（服务器侧，已生效）

```nginx
location ^~ /desktop-updates/ {
    auth_basic off;                              # ← 新增：覆盖外层继承
    alias /opt/schedule-ai/desktop-updates/;
    autoindex off;
    add_header Cache-Control "no-store";
}
```
- 备份：`www.xn--ltr42g543b.cn.conf.bak-desktopupdate-202607251714`
- 实测：`https://www.xn--ltr42g543b.cn/desktop-updates/latest.yml` 现返回 **200**（无 auth），exe range 请求 **206**
- 取舍：`/desktop-updates/` 变成「知道 URL 即可下载 .exe」。对当前应用可接受（.exe 本就要分发给用户、latest.yml 只含文件 hash 无敏感信息）。如需更严，后续可改用难猜子路径当 token，但要同步改 `electron-builder.yml` publish url + 重打 .exe，且会让老客户端找不到新路径（死锁），故暂不做。

**#B — `electron/main.js` 不再吞错 + 30s 超时兜底**（客户端侧，需随下次发版生效）

- 新增 `safeCheckForUpdates()`：捕获 reject → 清回 `idle` + 手动检查时弹「检查更新失败」反馈。
  替换原 `autoUpdater.checkForUpdates().catch(() => {})`（自动轮询）与 `manualCheckForUpdates` 内的两处。
- 新增 `startCheckingTimeout()` / `clearCheckingTimeout()`：手动检查时启动 30s 超时，
  到点强制 `setUpdateState('idle')` + 提示「服务器未在 30 秒内响应」。**杜绝任何意外下的永久卡 checking**。
- 四个回调（`update-available` / `update-not-available` / `update-downloaded` / `error`）开头都 `clearCheckingTimeout()`，正常流程不受影响。

### 验证

- ✅ nginx 修复后外网 `latest.yml` 200（无 auth），内容合法（version 1.1.2 + files/sha512/path/size/releaseDate）
- ✅ exe range 下载 206；blockmap 404（electron-builder 未生成，非致命——fallback 全量下载）
- ✅ `node --check electron/main.js` 通过；`test/test_electron.mjs` 4 场景全过（场景4 设置窗口的 `update.status` 字段存在）
- ⏳ **需用户验证**：装着 v1.1.2 的客户端，重启后点「检查更新」，应不再卡 checking（因已是最新会提示「当前已是最新版本 v1.1.2」，或若 latest.yml 升到更高版本则提示新版本）

### 改动文件清单

| 文件/对象 | 改动 |
|---|---|
| 服务器 nginx 配置 | `location /desktop-updates/` 加 `auth_basic off`（已 reload 生效） |
| `electron/main.js` | `safeCheckForUpdates`（不吞错）+ checking 30s 超时兜底；四回调清超时；注释更新 |

### 重要说明：客户端何时生效

- **nginx 修复立即生效**——装着 v1.1.2 的老客户端**重启后**就能正常检查更新了（401 已消除，即便 v1.1.2 还用着旧的吞错逻辑，它拉 latest.yml 不再失败，会正常走到 `update-not-available`）
- **main.js 的超时保护**要等下次发版（v1.1.3+）才会进入客户端。在那之前，万一未来再出现网络故障，老客户端仍可能短暂卡顿（但有 nginx 修复后概率极低）

### 附带发现（已修，2026-07-25）

- ✅ **`desktop-updates/` 堆积 3 个旧版 exe**（1.1.0 / 1.1.1，共 ~190MB）已清理，目录从 285M → 95M，只留 1.1.2 + latest.yml。
- ✅ **`.blockmap` 漏传根因已查清并修复**：
  - 根因不是 electron-builder 配置问题（NSIS 默认就会生成 `.exe.blockmap`，本地 `dist-electron/` 三个版本的 blockmap 都在），
    而是 `scripts/release-desktop.sh` 的 scp **只传了 latest.yml + exe，漏传 blockmap**——每次发版都漏。
  - 已补传 1.1.2.blockmap 到服务器，外网验证 `https://.../desktop-updates/...1.1.2.exe.blockmap` 返回 **200**（104948 字节）。
    electron-updater 现在可走增量更新（blockmap diff），不必每次全量下载 ~95MB。
  - `scripts/release-desktop.sh` 已修复：scp 增加 blockmap 文件 + 打包后校验 blockmap 是否生成（缺失则 fail-fast 中止发布，避免再漏）。
  - `AGENTS.md` 第 55-58 行同步更新（原文只写「latest.yml/exe」、且误写「继承站点 Basic Auth」，已改为「latest.yml/exe/exe.blockmap」「已 auth_basic off」）。

---

## 第八轮（2026-07-25）：Win 端「检查更新卡死」真正的根因

> 第七轮修了 nginx 401 + main.js 吞错，**但用户反馈仍然卡在「正在检查更新…」**。
> 深挖后发现根因比前两层都深：**electron-updater 根本没进客户端 asar 包**。

### 决定性证据

nginx 访问日志显示：客户端 17:33 启动后发了 `GET /`、`GET /api/sync`、`GET /sw.js`、`PUT /api/sync/habits`，
**但完全没有 `GET /desktop-updates/latest.yml` 的请求** —— electron-updater 从未发出检查更新请求。

错误日志里的两次 desktop-updates 访问，都是排查时的手动 curl，不是客户端发的。

### 三层 Bug 完整因果链

```
① electron-builder.yml 的 files 写了 "!**/node_modules/**"
   → 打包时把整个 node_modules 排除
   → electron-updater（装在根 node_modules，electron/ 下没有）整个依赖树没进 asar
② 客户端 main.js: require('electron-updater') 抛错
   → try { ... } catch { return; } 静默吞掉
   → setupAutoUpdater 直接 return，updaterRef 永远是 null，从不发请求
③ settings.html 点「检查更新」→ renderStatus({status:'checking'})
   → IPC → manualCheckForUpdates() → if (!updaterRef) return（旧代码这里就 return 了）
   → 但 settings.html 已经渲染了 checking，没人清 → 永远显示「正在检查更新…」
```

验证 asar 内容（修复前）：`asar list app.asar` 只有 8 个文件（icon/login/main/package/preload/settings），
**没有 node_modules，没有 electron-updater**。

### 修复

**#A — `electron-builder.yml` files 配置重构**（根因）

- 删除 `!**/node_modules/**`（它排除了 electron-updater 整个依赖树）
- 改为精确排除无用文件：文档（CHANGELOG/README）、测试目录、类型文件、IDE 缓存
- 同时在 `electron/` 下独立 `npm install electron-updater@6.8.9`，让 electron 目录成为自包含的 Electron app
  （electron-builder 默认会打包 app 目录 package.json 的 `dependencies` 树，共 ~2.9MB / 16 个包）
- 验证：v1.1.3 的 asar 现含 `node_modules/electron-updater/out/AppUpdater.js` + 全部依赖
  （argparse/builder-util-runtime/debug/fs-extra/js-yaml/lazy-val/lodash/ms/sax/semver/tiny-typed-emitter/universalify）

**#B — `electron/main.js` 防御性兜底**（即便将来更新器又没装上，也不再卡 UI）

`manualCheckForUpdates` 在 `updaterRef` 为 null 时：弹「自动更新组件未加载，请到官网下载最新版覆盖安装」，
并 `setUpdateState('idle')` 清状态 —— 而不是像旧代码那样静默 return 留下永远的 checking。

**#C — `electron/settings.html` 客户端兜底**

点「检查更新」await IPC 后，主动再 `settings.get()` 拉一次真实状态重新渲染 —— 兜住任何主进程没发
`schedule-update-status` 事件的边缘情况，绝不让 UI 永久停在 checking。

### 发布 v1.1.3（已上线）

- bump `electron/package.json` version → `1.1.3`
- 重新打包：asar 含完整 electron-updater 依赖树，exe 99.87MB（比 1.1.2 大 ~330KB，即依赖树增量）
- 发布到服务器：`latest.yml`（指向 1.1.3）+ `1.1.3.exe` + `1.1.3.exe.blockmap`
- 外网验证全绿：`latest.yml` 200（version 1.1.3）/ `1.1.3.exe` 206 / `1.1.3.blockmap` 200
- 保留服务器上的 1.1.2 作为增量更新基线（1.1.2→1.1.3 用 blockmap diff）

### 用户验证步骤

装着 v1.1.2 的客户端**重启后会收到 v1.1.3 的更新提示**（因为 1.1.2 的 asar 里其实也有 electron-updater？
—— 不，1.1.2 同样是缺 electron-updater 的坏包，所以 1.1.2 客户端**无法自动检查更新**）。

因此 v1.1.2 用户需**手动下载 v1.1.3 安装包覆盖安装一次**：
- 下载：`https://www.xn--ltr42g543b.cn/desktop-updates/Schedule AI Setup 1.1.3.exe`（需 Basic Auth 凭据）
- 覆盖安装后，v1.1.3 客户端的 asar 含完整更新器，**之后就能正常自动检查 / 更新了**
- 验证：打开设置页点「检查更新」，应显示「当前已是最新版本 v1.1.3」（不会再卡 checking）

> 这是「坏包无法自我修复」的典型困境 —— 缺更新器的旧客户端只能靠手动下载一次新包来修复。
> v1.1.3 起客户端才真正具备自动更新能力。建议把 1.1.3 安装包通过现有分发渠道（官网/网盘）推给所有老用户。

### 改动文件清单

| 文件 | 改动 |
|---|---|
| `electron-builder.yml` | files 删除 `!**/node_modules/**`，改精确排除无用文件；publish 注释更新 |
| `electron/package.json` | version 1.1.2 → 1.1.3 |
| `electron/node_modules/` | 新增 electron-updater@6.8.9 + 全部依赖（独立 node_modules） |
| `electron/main.js` | manualCheckForUpdates：updaterRef 为空时弹框 + 清状态（不再静默卡 checking） |
| `electron/settings.html` | 检查更新 await 后主动重拉状态兜底 |

---

## 第九轮（2026-07-25/26）：域名迁移 plan + NextAuth 启用 + 白屏连环排查

> 本轮做了三件大事，期间出现**连环白屏事故**，根因层层叠加（SW 缓存 / nginx 内存缓存 / NextAuth 配置缺失 / proxy_cache 全局缓存），
> 排查过程极为曲折。记录完整因果链，避免下次踩同样的坑。

### A. 域名迁移 www → plan

**动机**：站点从 `www.离命塔.cn` 迁回 `plan.离命塔.cn`（用户主域名）。

**执行**（按依赖顺序，避免死锁）：
1. **plan SSL 证书**：`certbot certonly --webroot -w /www/wwwroot/plan.xn--ltr42g543b.cn -d plan.xn--ltr42g543b.cn`，有效期 2026-10-23，自动续期已设
2. **plan nginx 配置**：基于 www 的成熟配置重写（443 HTTPS + 反代 3002 + desktop-updates alias + 80→443 跳转），备份原配置为 `.bak-migrate-*`
3. **全链路验证**：HTTP 301 跳 HTTPS / HTTPS 200 / 更新源 200 / PWA 资源 200
4. **代码主域名改 plan**：`electron/main.js:19`、`electron-builder.yml` publish url
5. **v1.1.5 发布**到 plan 更新源（exe 91.5MB，含 locales 优化省 8MB）
6. **下线 docker 旧容器**（schedule-ai，3001 端口）：`docker stop schedule-ai && docker rm schedule-ai`

⚠️ **www 暂保留**（仍指向 3002，供 ≤v1.1.4 老客户端升级用）——老客户端硬编码 www，需手动下载 v1.1.5 覆盖安装一次后才能从 plan 自动更新。**www 下线待所有客户端升到 v1.1.5 后再做。**

### B. NextAuth（GitHub OAuth）启用 + Basic Auth 撤除

站点之前是「nginx Basic Auth 单层保护」。本轮启用 NextAuth（应用层 GitHub 登录），并撤掉 nginx Basic Auth。

**配置**（服务器 `/opt/schedule-ai/.env.local`）：
- `NEXTAUTH_SECRET` = `openssl rand -base64 32` 生成的 32 字节密钥（必须，会话签名）
- `NEXTAUTH_URL` = `https://plan.xn--ltr42g543b.cn`（生产必须）
- `GITHUB_ID` / `GITHUB_SECRET` = GitHub App 的 Client ID/Secret

**GitHub App 配置**（⚠️ callback URL 容易填错，见 D 节）：
- Homepage URL: `https://plan.xn--ltr42g543b.cn`
- **Callback URL: `https://plan.xn--ltr42g543b.cn/api/auth/callback/github`**（注意是 `callback/github`，不是 `github/callback`！）

**撤 Basic Auth 的安全前提**（已实测）：`src/middleware.js` 的白名单只放行登录流程 + 静态资源 + desktop-updates，其余全部要求会话。
撤 Basic Auth 后，应用 API（`/api/sync` 等）未登录全返回 **401**，数据不裸奔。

### C. 白屏连环事故：四层根因逐个击破

迁移 + 启用 NextAuth 后，**桌面端持续白屏**。排查极曲折，根因有四层（按发现顺序）：

#### C1. NextAuth 配置不完整（`NEXTAUTH_SECRET` 空）
- middleware 把所有请求 307 跳 `/auth/signin`，但 `NEXTAUTH_SECRET` 空 → 登录流程无法完成
- 修复：补全 secret + URL（见 B 节）

#### C2. Service Worker 缓存旧首页 HTML
- 旧 SW 缓存了引用**旧 chunk hash** 的首页 HTML
- 新 build 里没有旧 chunk → 404 → JS 加载失败 → 白屏
- 修复：重写 `public/sw.js` —— 导航改 **network-only**（不再缓存 HTML），activate 时**无条件清所有缓存**
- 客户端侧根治：`electron/main.js` 启动时 `cleanServiceWorkers(win)` 主动 unregister SW + 清 Cache Storage（随下次发版生效）

#### C3. ⭐ 真正的根因：宝塔全局 `proxy_cache cache_one` 缓存了 plan 的 HTML
**这是最隐蔽的一层，也是白屏的主因。**

- `/www/server/nginx/conf/proxy.conf`（被 nginx.conf `include`）里有 **`proxy_cache cache_one;`** —— **全局生效**，对所有站点
- plan 的 nginx 配置**没有** `proxy_cache off` → plan 的 HTML 被 nginx 缓存进 `/www/server/nginx/proxy_cache_dir`（全局缓存目录）
- 部署新版后，nginx 持续从 cache_one 返回**旧 HTML**（引用旧 chunk hash）→ 旧 chunk 404 → 白屏
- **www 配置早就有 `proxy_cache off` 并注释了这个问题**（第 56 行："宝塔全局 proxy_cache cache_one 会缓存 HTML 导致部署后引用旧 chunk 死页"），但 **plan 配置漏了这行**！

**为什么排查这么久**（血的教训）：
- `nginx -t` 通过（语法没错，proxy_cache 不是语法错）
- plan 配置里**没有** `proxy_cache` 指令（我以为是没缓存）
- 缓存在**全局目录** `/www/server/nginx/proxy_cache_dir`，不是我清的 plan 专属目录 `/www/wwwroot/plan.../proxy_cache_dir`
- `nginx -s reload` **不清内存缓存**，`rm -rf` 磁盘缓存目录也不清内存里已加载的缓存对象
- **只有完整 `restart` 才清内存 cache zone**

**修复**：
- `plan_nginx.conf` 的 `location ^~ /` 加 **`proxy_cache off`**（对齐 www，根治）
- `src/app/page.js` 加 **`export const dynamic = 'force-dynamic'`**（双保险，即使缓存命中也动态渲染）
- 清全局 cache_one 目录 + **用宝塔 init.d 方式重启 nginx**（见下面运维教训）

**验证**：模拟桌面端 UA 请求 `/` → **307 跳登录页**（不再是 200 旧 HTML），无 `x-nextjs-cache` 头。

#### C4. `systemctl restart nginx` 在宝塔机器上启动失败
- `systemctl restart nginx` 后 nginx 状态 `active` 但 **443 没监听**（init.d 脚本和 systemd 混合管理的冲突）
- 必须用宝塔方式：**`/etc/init.d/nginx restart`** 才能干净启动
- 或者 `pkill -9 nginx && systemctl start nginx`

### D. GitHub OAuth callback 路径填错

启用 NextAuth 后点「GitHub 登录」，GitHub 报：
```
The redirect_uri is not associated with this application.
```

**根因**：NextAuth 实际发送给 GitHub 的 redirect_uri 是 `/api/auth/callback/github`（**callback 在前**），
但 GitHub App 里填的是 `/api/auth/github/callback`（**github 在前**）。两者顺序不同，GitHub 严格匹配 → 拒绝。

**取证方法**（关键，下次别瞎猜）：
```bash
# 模拟点 GitHub 登录，看 NextAuth 实际发给 GitHub 的 redirect_uri
CSRF=$(curl -sk -c c.txt https://plan.xn--ltr42g543b.cn/api/auth/csrf | jq -r .csrfToken)
curl -sk -b c.txt -X POST -d "csrfToken=$CSRF&callbackUrl=/&json=true" \
  https://plan.xn--ltr42g543b.cn/api/auth/signin/github | jq -r .url
# 输出的 URL 里 redirect_uri= 参数就是 GitHub App 该填的精确路径
```

**修复**：GitHub App 的 Callback URL 改成 `/api/auth/callback/github`（即时生效，无需重启）。

### 本轮关键运维教训（务必记进 AGENTS.md）

1. **改站点代码后必须做两件事**：`systemctl restart schedule-ai`（应用）**+** 清 nginx 缓存 + 重启 nginx。
   光重启应用不够，proxy_cache 会持续返回旧 HTML。
2. **nginx 重启用宝塔方式**：`/etc/init.d/nginx restart`，不要用 `systemctl restart nginx`（宝塔机器上后者启动有问题）。
3. **每个反代到应用的站点，`location /` 必须加 `proxy_cache off`**（因为 proxy.conf 的全局 cache_one 会缓存 HTML）。
4. **NextAuth callback 路径**：`/api/auth/callback/{provider}`（callback 在前），不是 `/api/auth/{provider}/callback`。
5. **Next.js 静态页 + 鉴权**：需要鉴权的页面加 `export const dynamic = 'force-dynamic'`，否则静态预渲染 HTML 不走 middleware。
6. **Service Worker 不要缓存 HTML**：只缓存 `_next/static`（哈希命名安全），导航请求 network-only，避免 HTML/chunk 错版白屏。

### 本轮改动文件清单

| 文件/对象 | 改动 |
|---|---|
| 服务器 nginx `plan.xn--ltr42g543b.cn.conf` | 全新配置：443+HTTPS+反代3002+desktop-updates+`proxy_cache off`；Basic Auth 已撤 |
| 服务器 nginx `plan` 证书 | Let's Encrypt 新申请（有效期 2026-10-23） |
| 服务器 `.env.local` | `NEXTAUTH_SECRET` / `NEXTAUTH_URL` / `GITHUB_ID` / `GITHUB_SECRET` 全部配齐 |
| `src/app/page.js` | 加 `export const dynamic = 'force-dynamic'`（双保险防静态 HTML 缓存） |
| `public/sw.js` | 重写：导航 network-only + activate 无条件清所有缓存（防 HTML/chunk 错版） |
| `electron/main.js` | 主域名 www→plan；`cleanServiceWorkers()` 启动时清 SW+Cache（防白屏） |
| `electron-builder.yml` | publish url www→plan |
| `electron/package.json` | bump 1.1.4→1.1.5 |
| `electron/settings.html` | 测试标记更新 |
| docker 容器 `schedule-ai` | stop + rm（3001 旧容器下线） |
| GitHub App | 创建 + Callback URL 修正为 `/api/auth/callback/github` |

### 待办（本轮遗留）

- [ ] www 域名下线（待所有客户端升到 v1.1.5+ 后）
- [ ] v1.1.6 发版（含 main.js 自动清 SW 逻辑，根治老客户端白屏）
- [ ] GitHub 登录端到端验证（用户改完 callback URL 后实测授权流程）

---



## 部署提示

1. **首次部署**：服务端会自动创建 `data/sync/deleted-ids.json`（PUT/DELETE 时按需写），无需手工初始化。
2. **向后兼容**：旧的、未带墓碑的客户端请求依然正常——服务端把空墓碑视为「无删除」，合并行为退化为原样。
3. **环境变量（新增，均可选）**：
   - `MAX_IMAGE_DATA_URL`（默认 11000000）— 图片 data URL 字节上限
   - `AI_RULES_TEMPERATURE`（默认 0.3）— 规则库生成 temperature
   - `OCR_LANG_PATH`（默认 `data/ocr`）— OCR traineddata 路径
   - 网络相关 7 项见上方「网络相关新增环境变量」表

---

## ⚠️ 上线前必须做的事（人工跟进，代码无法替代）

### 1. 立即修改线上站点 Basic Auth 密码

旧密码 `zr8sUtVtp72X` 已在 git 历史中暴露（本次修复只移除了源码里的明文，历史 commit 仍含）。

1. 在宝塔 nginx 面板或 `/www/server/panel/vhost/nginx/` 下，修改 Basic Auth 的 `zyz` 账号密码
2. 把新密码写入 `%APPDATA%/schedule-ai-desktop/client-config.json`：
   ```json
   { "username": "zyz", "password": "<新密码>" }
   ```
3. （可选但推荐）`git filter-repo` 或 `git rebase -i` 重写历史抹掉旧 commit；或者更简单地，把仓库 history 整体重置后重新初始化

### 2. 验证桌面客户端首次启动流程

`electron/main.js` 不再内置凭据。未配置 `client-config.json` 与环境变量时，客户端加载站点会吃 401。
建议在分发安装包前，确认 `client-config.json` 已就位，或考虑加一个「首次启动弹框输入凭据」的引导（本次未实现，留作后续）。

### 3. 部署后冒烟

```bash
# 服务器
journalctl -u schedule-ai --since "2 min ago" | grep -aE "生成使用模型|chain|vision-chain|同步"
# 本机
node test/test_e2e_chain.mjs https://www.xn--ltr42g543b.cn   # 文本链
node test/test_e2e_image.mjs https://www.xn--ltr42g543b.cn   # 视觉链
```

### 4. PWA 资源就位验证（第六轮修复后必须做一次）

本轮修复了 standalone 缺 `.next/static` + `public/` 的致命问题，部署后务必确认线上资源可达：

```bash
# 以下三个应返回 200（修复前全 404）
curl -sI https://www.xn--ltr42g543b.cn/sw.js | head -1
curl -sI https://www.xn--ltr42g543b.cn/manifest.webmanifest | head -1
curl -sI https://www.xn--ltr42g543b.cn/icons/icon-maskable-512.png | head -1
# sw.js 版本号应已注入（不再是 __SW_VERSION__ 占位）
curl -s https://www.xn--ltr42g543b.cn/sw.js | grep "VERSION ="
# 任意一个 JS chunk 应 200（修复前全 404，靠浏览器缓存撑着）
curl -sI https://www.xn--ltr42g543b.cn/_next/static/chunks/main-app-*.js | head -1
```

确认后，在浏览器硬刷新一次（Ctrl+Shift+R），打开 DevTools → Application → Service Workers，应看到 sw 已注册且状态 activated；
再部署一次小改动，老用户页面底部应出现「🆕 发现新版本，已就绪」提示条。
