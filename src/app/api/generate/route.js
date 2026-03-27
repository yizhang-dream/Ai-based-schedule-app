import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const { plan, rules: userRules } = await request.json();

    if (!plan) {
      return NextResponse.json({ error: '请提供计划内容' }, { status: 400 });
    }

    if (!userRules) {
      return NextResponse.json({ error: '请提供规则' }, { status: 400 });
    }

    // 从环境变量获取 API Key
    const apiKey = process.env.ZHIPU_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: '服务器配置错误' }, { status: 500 });
    }

    // 构建提示词
    const prompt = `${userRules}

---

用户计划：
${plan}

请严格按照上述规则中的 JSON 格式生成日程表。只输出 JSON，不要任何其他文字。`;

    // 调用智谱 AI API
    const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'glm-4.7',
        messages: [
          {
            role: 'system',
            content: '你是一个专业的日程计划助手。请根据用户输入的计划和提供的规则，生成符合格式的 JSON 日程表。只输出 JSON，不要任何其他文字或代码块标记。'
          },
          {
            role: 'user',
            content: prompt
          }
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

    // 清理内容：移除可能的代码块标记
    content = content.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

    let parsedData;
    try {
      parsedData = JSON.parse(content);
    } catch (e) {
      console.error('JSON 解析失败:', content);
      return NextResponse.json({ error: 'AI 返回格式错误，请重试' }, { status: 500 });
    }

    return NextResponse.json(parsedData);

  } catch (error) {
    console.error('生成错误:', error);
    return NextResponse.json({ error: '生成失败，请重试' }, { status: 500 });
  }
}
