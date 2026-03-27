import { NextResponse } from 'next/server';

export async function POST(request) {
  try {
    const { image } = await request.json();

    if (!image) {
      return NextResponse.json({ error: '请提供图片' }, { status: 400 });
    }

    const apiKey = process.env.ZHIPU_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: '服务器配置错误' }, { status: 500 });
    }

    // 确保 image 包含 data URL 前缀
    // 如果没有前缀，假设是 JPEG 格式（最常见的上传格式）
    const imageUrl = image.startsWith('data:') ? image : `data:image/jpeg;base64,${image}`;

    // 调试信息
    console.log('OCR 请求 - 图片 URL 长度:', imageUrl.length);
    console.log('OCR 请求 - 图片格式:', imageUrl.split(';')[0]?.split(':')[1] || 'unknown');
    console.log('OCR 请求 - URL 前缀:', imageUrl.substring(0, 50) + '...');
    console.log('OCR 请求 - Base64 长度:', (imageUrl.split(',')[1]?.length || 0) / 1024, 'KB');

    // 尝试使用 glm-4v-flash 模型（更稳定的视觉模型）
    const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'glm-4v-flash',
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: {
                  url: imageUrl
                }
              },
              {
                type: 'text',
                text: '请识别这张图片中的所有文字内容，保持原有的格式和结构。如果是表格或课程表，请用清晰的格式输出所有内容，包括时间、地点、课程名称等信息。'
              }
            ]
          }
        ],
        temperature: 0.3,
      }),
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('GLM-4V-Flash 错误:', JSON.stringify(errorData, null, 2));
      const errorMsg = errorData?.error?.message || errorData?.message || 'OCR 识别失败';
      return NextResponse.json({ error: errorMsg }, { status: 500 });
    }

    const data = await response.json();
    const content = data.choices?.[0]?.message?.content || '';

    console.log('OCR 识别成功，内容长度:', content.length);

    return NextResponse.json({ text: content });

  } catch (error) {
    console.error('OCR 错误:', error);
    return NextResponse.json({ error: 'OCR 处理失败' }, { status: 500 });
  }
}
