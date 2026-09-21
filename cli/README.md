# scheduleai-cli · 日程志命令行 + MCP server

让 AI Agent（ZCode / Claude Code / Cursor 等支持 MCP 的工具）直接查看和管理你的
[日程志](https://plan.xn--ltr42g543b.cn)：查任意一天的安排、打卡、跳过、加任务、AI 生成/调整整天的计划。
数据与网页版 / Android / 桌面端实时同步（同一个账号、同一份数据）。

零依赖，Node 18+。

## 安装与登录

```bash
npm install -g scheduleai-cli
scheduleai login        # 浏览器打开日程志登录页 → 登录后把页面上的 code 粘贴回终端
scheduleai day          # 立刻试试：看今天的安排
```

`login` 会把长期 token 存到 `~/.scheduleai/config.json`（只读本机）。想撤销某台设备，
到网页版账号菜单里移除对应设备即可，即刻失效。

## MCP：接入你的 Agent

**ZCode**（`~/.zcode/cli/config.json` → `mcp.servers`）：

```json
"scheduleai": {
  "type": "stdio",
  "command": "npx",
  "args": ["-y", "-p", "scheduleai-cli", "scheduleai-mcp"]
}
```

**Claude Code / 通用 JSON 配置**（`claude_desktop_config.json` 或项目 `.mcp.json`）：

```json
{
  "mcpServers": {
    "scheduleai": {
      "command": "npx",
      "args": ["-y", "-p", "scheduleai-cli", "scheduleai-mcp"]
    }
  }
}
```

重启 Agent 后可用工具：

| 工具 | 说明 |
|---|---|
| `get_day` | 查看某天的时段表 + 打卡任务（缺省今天） |
| `list_days` | 哪些天有安排、各自状态 |
| `get_stats` | 完成率 / 连续天数 / 周报四桶（计划·完成·跳过·错过） |
| `toggle_task` | 打卡 / 取消打卡 / 跳过 / 取消跳过 |
| `add_task` | 加任务（可带时间，空天自动建记录） |
| `generate_plan` | AI 生成一整天安排（目标日已有内容会先请求确认，不会静默覆盖） |
| `adjust_day` | AI 在保留现有安排的基础上按意见调整 |

## 命令行速查

```bash
scheduleai day [今天|明天|昨天|yyyy-MM-dd]        # 看某天安排
scheduleai done <任务文本> [--date x]             # 打卡（undo/skip/unskip 同理）
scheduleai add <文本> [--date x] [--at HH:MM] [--dur 分]
scheduleai gen "上午写论文下午健身" [--date x]     # AI 生成某天安排（覆盖需 --yes）
scheduleai gen --adjust "把健身挪到晚上"           # AI 调整现有安排
scheduleai stats [天数]                           # 打卡统计 + 周报
scheduleai whoami / logout
```

全局可用 `--json` 拿机器可读输出；`--url` / `--token`（或环境变量 `SCHEDULEAI_URL` /
`SCHEDULEAI_TOKEN`）可覆盖配置。

## 安全说明

- token 只存本机 `~/.scheduleai/config.json`，等价于你的账号凭据，请勿分享。
- 网页版账号菜单可随时查看/撤销已登录的设备（CLI/MCP 的 token 在那里显示为一台设备）。
- AI 生成消耗服务端 AI 额度，与网页版共享同一配额。
