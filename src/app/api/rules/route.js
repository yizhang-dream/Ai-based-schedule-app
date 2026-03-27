import { NextResponse } from 'next/server';
import { writeFile, readFile, readdir } from 'fs/promises';
import { join } from 'path';

const RULES_DIR = join(process.cwd(), 'data', 'rule-sets');
const ACTIVE_RULES_FILE = join(process.cwd(), 'data', 'SCHEDULE_RULES.md');

// 默认规则（硬编码，用于恢复）
const DEFAULT_RULES = `# 名称：默认规则

# 日程计划生成规则库

## 输出格式
只输出纯 JSON，不要任何其他文字、代码块标记或说明。

## JSON 格式示例
\`\`\`json
{
  "schedule": [
    {
      "start": "08:00",
      "end": "09:00",
      "task": "早餐时间",
      "location": "餐厅",
      "note": "补充能量",
      "color": "bg-emerald-100 text-emerald-700 border-emerald-200",
      "icon": "Coffee",
      "subtasks": []
    }
  ],
  "tasks": [
    {
      "id": 1,
      "text": "每日运动30分钟",
      "type": "daily",
      "status": "(0/1)",
      "done": false,
      "constraint": "晚上8点前"
    }
  ]
}
\`\`\`

## 必填字段说明
- **schedule** 数组中每项必须包含：
  - \`start\`: 开始时间 (HH:MM 格式)
  - \`end\`: 结束时间 (HH:MM 格式)
  - \`task\`: 任务名称
- 其他字段为可选项

## 时间规则
- 使用 24 小时制，格式 HH:MM
- 如果用户没有指定时间，根据内容推断合理时间
- 例如：吃饭→早中晚餐时间，睡觉→晚上时间

## 颜色映射
- 学习/工作: bg-blue-100 text-blue-700 border-blue-200
- 休息/日常: bg-emerald-100 text-emerald-700 border-emerald-200
- 专注/心流: bg-orange-100 text-orange-700 border-orange-200
- 项目/开发: bg-purple-100 text-purple-700 border-purple-200

## 图标映射
- Sparkles: 综合/亮点
- Zap: 高效/心流
- BookOpen: 学习
- Code: 代码/编程
- Coffee: 休息/用餐
- Clock: 时间相关

## OCR 模式专用规则

### 处理流程
当用户上传原有日程表时，按以下步骤处理：

1. **解析原有日程**：仔细提取 OCR 识别内容中的所有时间、地点、活动信息
2. **整合新需求**：将用户的新需求添加到合适的时间段，可能与原有日程合并或调整
3. **生成完整时间轴**：必须输出完整的 schedule 数组，包含原有日程和新需求的所有项目
4. **时间排序**：按时间顺序（从早到晚）排列所有日程项
5. **只输出 JSON**：不要任何解释文字、代码块标记或说明

### 示例工作流程
- 原有日程：8:00-9:00 语文课
- 用户需求：上午增加30分钟早读
- 输出结果：7:30-8:00 早读，8:00-9:00 语文课（保持原有时间，新需求插入合适位置）

### 重要说明
- **日程项（schedule）**：时间轴上的时间段，如上课、用餐、休息等，不需要打卡
- **任务（tasks）**：需要完成的目标，如"每日运动"、"完成作业"等，需要打卡
- 不要将日程项自动转换为任务`;

function extractName(rules) {
  const match = rules.match(/^# 名称：(.+)$/m);
  return match ? match[1] : '未命名';
}

function addNameToRules(rules, name) {
  if (rules.match(/^# 名称：/m)) {
    return rules.replace(/^# 名称：.+$/m, `# 名称：${name}`);
  }
  return `# 名称：${name}\n\n${rules}`;
}

// 获取所有规则库列表
async function listRuleSets() {
  try {
    const files = await readdir(RULES_DIR);
    const ruleSets = [];
    for (const file of files) {
      if (file.endsWith('.md')) {
        const filePath = join(RULES_DIR, file);
        const content = await readFile(filePath, 'utf-8');
        const name = extractName(content);
        ruleSets.push({
          id: file.replace('.md', ''),
          name,
          file,
          isDefault: file === 'SCHEDULE_RULES.md'
        });
      }
    }

    // 读取当前激活的规则
    let currentName = '默认规则';
    try {
      const activeContent = await readFile(ACTIVE_RULES_FILE, 'utf-8');
      currentName = extractName(activeContent);
    } catch (e) {}

    return { ruleSets, currentName };
  } catch (e) {
    return { ruleSets: [], currentName: '默认规则' };
  }
}

export async function POST(request) {
  try {
    const { rules, name, saveAs } = await request.json();

    if (!rules) {
      return NextResponse.json({ error: '规则内容不能为空' }, { status: 400 });
    }

    // 添加或更新名称
    const rulesWithName = addNameToRules(rules, name);

    if (saveAs) {
      // 另存为新规则库
      const filename = `${saveAs}.md`;
      const filePath = join(RULES_DIR, filename);
      await writeFile(filePath, rulesWithName, 'utf-8');
      return NextResponse.json({
        success: true,
        message: `规则库 "${name}" 已创建`,
        name: extractName(rulesWithName)
      });
    } else {
      // 保存到当前规则
      await writeFile(ACTIVE_RULES_FILE, rulesWithName, 'utf-8');
      return NextResponse.json({
        success: true,
        message: '规则已保存',
        name: extractName(rulesWithName)
      });
    }
  } catch (error) {
    console.error('保存规则错误:', error);
    return NextResponse.json({ error: '保存失败' }, { status: 500 });
  }
}

export async function GET() {
  try {
    // 读取当前激活的规则
    const rules = await readFile(ACTIVE_RULES_FILE, 'utf-8');

    // 获取所有规则库列表
    const { ruleSets, currentName } = await listRuleSets();

    return NextResponse.json({
      rules,
      name: extractName(rules),
      ruleSets,
      currentName
    });
  } catch (error) {
    // 如果文件不存在，返回默认规则
    const defaultRules = `# 名称：默认规则

# 日程计划生成规则库

## 核心规则
1. 只输出 JSON，不要任何其他文字
2. 时间格式：HH:MM - HH:MM`;

    return NextResponse.json({
      rules: defaultRules,
      name: '默认规则',
      ruleSets: [],
      currentName: '默认规则'
    });
  }
}
