# 名称：默认规则

# 日程计划规则库（风格与字段映射层；规划法则与输出契约在系统提示中，冲突时以系统提示为准）

## 字段说明
- **schedule（日程项）**：时间轴时间段，不需要打卡。必填 start(HH:MM)、end(HH:MM)、task(具体可执行名称)、note(为什么这样安排的简短理由，每项必填)；color/icon/subtasks 按下方映射输出
- **tasks（打卡任务）**：需要完成和验收的目标，需要打卡（id/text/type/status/done/constraint）；不要把日程项自动转换成任务。**type 只允许三值**：`schedule`（跟时段走的执行项）/ `daily`（每日打卡）/ `project`（项目子任务）——不要发明其他值（如 study/work）

## JSON 示例（结构参考；内容按用户实际需求生成）
```json
{
  "summary": "两段高认知任务放在 9-12 点精力黄金期，午后低谷处理整理与回复，全天负荷适中。建议：开工前先把手机调至勿扰，守住第一段深度工作。",
  "schedule": [
    {"start": "08:30", "end": "10:00", "task": "深度工作：核心攻坚（第 1 块）", "note": "上午头脑清醒适合专注", "color": "bg-orange-100 text-orange-700 border-orange-200", "icon": "Zap", "subtasks": []},
    {"start": "10:00", "end": "10:15", "task": "缓冲休息", "note": "块间插入恢复休息，避免疲劳累积", "color": "bg-emerald-100 text-emerald-700 border-emerald-200", "icon": "Coffee", "subtasks": []}
  ],
  "tasks": [
    {"id": 1, "text": "完成核心攻坚子任务", "type": "project", "status": "(0/1)", "done": false, "constraint": "上午"}
  ]
}
```

## 颜色映射
- 深度工作: bg-orange-100 text-orange-700 border-orange-200
- 学习/研究: bg-blue-100 text-blue-700 border-blue-200
- 休息/缓冲: bg-emerald-100 text-emerald-700 border-emerald-200
- 项目/开发: bg-purple-100 text-purple-700 border-purple-200
- 运动/健康: bg-green-100 text-green-700 border-green-200

## 图标映射
- Zap: 深度工作/心流
- BookOpen: 学习/阅读
- Code: 代码/编程
- Coffee: 休息/用餐/缓冲
- Sparkles: 综合/亮点
- Dumbbell: 运动/健身

## OCR 模式规则
上传日程表图片时：解析原有日程 → 区分固定/可调整 → 整合新需求 → 按系统契约输出 JSON
