import { NextResponse } from 'next/server';
import { writeFile, mkdir, readFile } from 'fs/promises';
import { join } from 'path';

const RULES_FILE = join(process.cwd(), 'data', 'SCHEDULE_RULES.md');
const BACKUP_DIR = join(process.cwd(), 'data', 'rule-backups');

function extractName(rules) {
  const match = rules.match(/^# 名称：(.+)$/m);
  return match ? match[1] : null;
}

function addNameToRules(rules, name) {
  if (rules.match(/^# 名称：/m)) {
    return rules.replace(/^# 名称：.+$/m, `# 名称：${name}`);
  }
  return `# 名称：${name}\n\n${rules}`;
}

export async function POST(request) {
  try {
    const { prompt, currentRules, ruleName } = await request.json();

    if (!prompt) {
      return NextResponse.json({ error: '请提供生成需求' }, { status: 400 });
    }

    const apiKey = process.env.ZHIPU_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: '服务器配置错误' }, { status: 500 });
    }

    // 读取当前生效的规则文件作为基础
    let baseRules = currentRules;
    if (!baseRules) {
      try {
        baseRules = await readFile(RULES_FILE, 'utf-8');
      } catch (e) {
        baseRules = '';
      }
    }

    // 备份当前规则
    if (baseRules) {
      try { await mkdir(BACKUP_DIR, { recursive: true }); } catch {}
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await writeFile(join(BACKUP_DIR, `backup-${timestamp}.md`), baseRules, 'utf-8');
    }

    const systemPrompt = `你是一个专业的规则库编写助手。你会收到当前规则库和用户的需求，请基于当前规则库进行修改，生成新的规则库。

要求：
1. 保留当前规则库的所有内容，特别是：
   - 输出格式说明
   - JSON 格式示例
   - 颜色映射
   - 图标映射
   - OCR 模式专用规则
2. 根据用户需求添加或修改相关规则
3. 保持 Markdown 格式
4. 只输出规则内容，不要任何其他说明文字`;

    const userContent = `【当前规则库】
${baseRules || '# 名称：默认规则'}

【用户需求】
${prompt}

请基于当前规则库，根据用户需求生成新的规则库。`;

    const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'glm-4.7',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        temperature: 0.7,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('智谱 API 错误:', errorData);
      return NextResponse.json({ error: 'AI 服务暂时不可用' }, { status: 500 });
    }

    const data = await response.json();
    let content = data.choices?.[0]?.message?.content || '';

    // 清理可能的代码块标记
    content = content.replace(/```markdown\s*/g, '').replace(/```\s*/g, '').trim();

    // 添加规则名称
    const finalRules = ruleName ? addNameToRules(content, ruleName) : content;

    return NextResponse.json({ rules: finalRules });

  } catch (error) {
    console.error('生成规则错误:', error);
    return NextResponse.json({ error: '生成失败，请重试' }, { status: 500 });
  }
}
