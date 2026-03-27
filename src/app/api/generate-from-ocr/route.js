import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const { ocrText, userPrompt, rules: userRules } = await request.json();

    if (!ocrText) {
      return NextResponse.json({ error: '请提供 OCR 识别内容' }, { status: 400 });
    }

    if (!userRules) {
      return NextResponse.json({ error: '请提供规则' }, { status: 400 });
    }

    const apiKey = process.env.ZHIPU_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: '服务器配置错误' }, { status: 500 });
    }

    const systemPrompt = `你是一个专业的日程计划助手。请根据用户提供的原有日程内容（来自 OCR 识别）和新需求，生成符合规则的 JSON 日程表。

${userRules}`;

    const userContent = `【原有日程内容】
${ocrText}

【用户的新需求】
${userPrompt || '无特殊需求，请将原有日程转换为 JSON 格式'}

请严格按照上述规则生成完整的 JSON 日程表。`;

    // 调用 GLM-4.7 模型（高质量）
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
      console.error('GLM-4.7 错误:', errorData);
      return NextResponse.json({ error: '日程生成失败' }, { status: 500 });
    }

    const data = await response.json();
    let content = data.choices?.[0]?.message?.content || '';

    console.log('GLM-4.7 原始响应长度:', content.length);
    console.log('GLM-4.7 响应前200字符:', content.substring(0, 200));

    // 清理可能的代码块标记
    content = content.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

    let parsedData;
    try {
      parsedData = JSON.parse(content);
      console.log('解析成功 - schedule 数量:', parsedData.schedule?.length || 0);
      console.log('解析成功 - tasks 数量:', parsedData.tasks?.length || 0);
    } catch (e) {
      console.error('JSON 解析失败:', content.substring(0, 500));
      return NextResponse.json({ error: 'AI 返回格式错误，请重试' }, { status: 500 });
    }

    return NextResponse.json(parsedData);

  } catch (error) {
    console.error('生成错误:', error);
    return NextResponse.json({ error: '生成失败，请重试' }, { status: 500 });
  }
}
