import { NextResponse } from 'next/server';
import { writeFile, mkdir, readFile } from 'fs/promises';
import { join } from 'path';
// 与 generate 共用多级卡顿退回链（此处走非流式逐级退回）
import { runTextChain } from '../../../lib/ai-chain';
import { requireUser } from '../../../lib/server/session';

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
    const user = await requireUser();
    if (!user) return NextResponse.json({ error: '未登录或会话已过期' }, { status: 401 });

    const { prompt, currentRules, ruleName } = await request.json();

    if (!prompt) {
      return NextResponse.json({ error: '请提供生成需求' }, { status: 400 });
    }

    // ===== 文本模型：与 generate 共用多级卡顿退回链（AI_* / AI_FALLBACKn_* 环境变量驱动） =====
    if (!process.env.AI_API_KEY && !process.env.MOONSHOT_API_KEY) {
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
      // 加毫秒 + pid 后缀，避免同秒内两次生成（或并发请求）互相覆盖备份
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      await writeFile(join(BACKUP_DIR, `backup-${timestamp}-${process.pid}.md`), baseRules, 'utf-8');
    }

    const systemPrompt = `你是一个专业的规则库编写助手。你会收到当前规则库和用户的需求，请基于当前规则库进行修改，生成新的规则库。

要求：
1. 保留当前规则库的所有内容，特别是：
   - 输出格式说明
   - JSON 格式示例
   - 颜色映射
   - 图标映射
2. 根据用户需求添加或修改相关规则
3. 保持 Markdown 格式
4. 只输出规则内容，不要任何其他说明文字`;

    const userContent = `【当前规则库】
${baseRules || '# 名称：默认规则'}

【用户需求】
${prompt}

请基于当前规则库，根据用户需求生成新的规则库。`;

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userContent }
    ];
    // 规则库是 Markdown 而非 JSON：json=false；输出不长，走非流式逐级退回
    // temperature 用低值（默认 0.3）：规则库是结构化产物，需求相同时应尽量稳定，避免高温导致的飘忽
    const rulesTemp = process.env.AI_RULES_TEMPERATURE !== undefined ? Number(process.env.AI_RULES_TEMPERATURE) : 0.3;
    const result = await runTextChain(messages, { json: false, stream: false, temperature: rulesTemp });
    console.log('规则生成使用模型:', result.usedModel);

    let content = result.content || '';

    // 清理可能的代码块标记和 <think/> 标签
    content = content.replace(/```markdown\s*/g, '').replace(/```\s*/g, '').trim();
    content = content.replace(/<think[\s\S]*?<\/think>/g, '').trim();

    // 添加规则名称
    const finalRules = ruleName ? addNameToRules(content, ruleName) : content;

    return NextResponse.json({ rules: finalRules });

  } catch (error) {
    console.error('生成规则错误:', error);
    return NextResponse.json({ error: '生成失败，请重试' }, { status: 500 });
  }
}
