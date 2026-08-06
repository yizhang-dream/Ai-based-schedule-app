import { promises as fs } from 'fs';
import path from 'path';
// 习惯画像 prompt 文本生成：与前端共用同一份逻辑（纯函数，无浏览器依赖）
import { formatHabitPrompt } from '../../../lib/habits';
// 文本/视觉多级卡顿退回链（环境变量驱动，见该文件注释）
import { runTextChain, runVisionChain } from '../../../lib/ai-chain';
// 视觉链全失效时的本地 OCR 兜底（离线，不依赖任何 AI 网关）
import { ocrImageDataUrl } from '../../../lib/ocr';
// 会话/bearer 双栈鉴权（middleware 只拦无凭据请求，这里是真验证）
import { requireUser } from '../../../lib/server/session';

// 规则兜底：用户未定制规则时读取 data/SCHEDULE_RULES.md 作为默认规则库。
// 读不到（文件缺失/权限问题）时降级为空字符串，绝不因此 500。
async function loadDefaultRules() {
  try {
    return await fs.readFile(path.join(process.cwd(), 'data', 'SCHEDULE_RULES.md'), 'utf8');
  } catch (e) {
    console.warn('默认规则库读取失败，使用空规则:', e.message);
    return '';
  }
}

export async function POST(request) {
  try {
    const user = await requireUser();
    if (!user) {
      return new Response(JSON.stringify({ error: '未登录或会话已过期' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
    }

    const { plan, rules: userRules, image, nowLocal, currentSchedule, adjustment, habitProfile } = await request.json();

    // 调整模式：带 currentSchedule + adjustment，无需 plan；输出契约与生成完全一致
    const isAdjust = Boolean(currentSchedule && typeof adjustment === 'string' && adjustment.trim());

    if (!isAdjust && typeof adjustment === 'string' && adjustment.trim()) {
      return new Response(JSON.stringify({ error: '调整需要同时提供当前日程与调整意见' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }
    if (!isAdjust && !plan) {
      return new Response(JSON.stringify({ error: '请提供计划内容' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
    }

    // 规则不再是必填项：缺省时使用服务端默认规则库
    const rules = userRules || await loadDefaultRules();

    // ===== 文本模型：走多级卡顿退回链（src/lib/ai-chain.js，AI_* / AI_FALLBACKn_* 环境变量驱动） =====
    const hasTextKey = Boolean(process.env.AI_API_KEY || process.env.MOONSHOT_API_KEY);
    // 视觉链第 0 级的 key（AI_VISION_FALLBACKn_* 缺省继承；视觉全挂还有 OCR+文本链兜底）
    const hasVisionKey = Boolean(process.env.AI_VISION_API_KEY || process.env.MOONSHOT_API_KEY);

    const useVision = Boolean(image && !isAdjust);
    // 有图时需要：视觉链可用，或至少文本链可用（OCR 退回路径）
    if (useVision && !hasVisionKey && !hasTextKey) {
      return new Response(JSON.stringify({ error: '服务器配置错误' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    if (!useVision && !hasTextKey) {
      return new Response(JSON.stringify({ error: '服务器配置错误' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }

    const systemPrompt = `你是一个顶级的个人效率与日程规划 AI，负责把用户的一天排成科学、可执行、符合人体精力节律的日程表。

# 规划智能（必须逐条落实）

1. 精力匹配
- 高认知任务（学习、写作、编程、分析、推导等）安排在使用者的高效时段，默认上午 09:00-12:00；若用户输入或规则中指定了其他高效时段，以用户为准。
- 低认知任务（整理、回复、杂事、例行事务）安排在午后、饭后等精力低谷或碎片时段。
- 用餐与午休符合生理规律：午餐约 12:00-13:00，午休 20-30 分钟，晚餐约 18:00-19:00；餐后 30 分钟内不安排高认知任务。

2. 任务拆分
- 超过 90 分钟的大任务拆成多个时间块，每块 60-90 分钟，块与块之间插入 10-15 分钟休息。
- 拆出的每个时间块用具体可执行的子目标命名（如"论文：完成第 2 节初稿"），而不是简单复制原名。

3. 缓冲与负荷
- 事项之间预留 10-15 分钟切换缓冲，禁止排得密不透风的无缝日程。
- 日程总负荷要现实（一天的深度工作总量一般不超过 4-5 小时）。用户任务量明显超量时主动取舍：保留高优先级任务，并在 summary 中说明取舍逻辑与调整建议。

4. 冲突与模糊处理
- 用户给出的时间相互冲突时，在 summary 中明确指出冲突，给出你的调整方案，并按调整后的方案排程。
- 没有指定时间的任务，按上下文智能安排到合适时段，并在该项 note 中说明安排理由。
- 输入模糊时（如"明天想好好学习"）不要追问、不要拒绝，直接给出一版合理的默认方案；在 summary 中用一句话说明关键假设（如"假设你上午 9 点开始"），并在 summary 末尾附 1 个可替换方案提示（如"如果你习惯下午开始，整体顺延即可"）。

5. 时间锚定（用户消息中会附带"用户本地当前时间"，如 2026-07-22 周三 10:12）
- 以此判断"今天/明天/周几"：用户说"明天"就按明天的日期排，整张表都是明天的时段，不要把今天剩余的时段排进去；说"周末"就排到最近的周六或周日。
- 若计划针对今天：从 max(当前时间 + 约 10 分钟缓冲, 用户明确指定的时间) 开始排；已经过去的时段一律不排（午餐等固定生理事项若已过也跳过）。
- 若用户输入与时间锚点矛盾（如现在是下午却说"上午开会"），按时间锚点理解为用户笔误或指明天，并在 summary 中说明你的理解。
- 在 summary 开头用半句话点明这张表排的是哪一天（如"这是明天（周四）的安排"）。

6. note 字段（每个 schedule 项必填）
- 用一句简短的话说明为什么这样安排，例如"上午头脑清醒适合专注""餐后精力低，适合做轻量整理"。

7. summary 字段
- 不要复述任务清单，必须包含：① 今天的安排逻辑（精力如何分配、为什么这样排）；② 1 条具体可执行的建议；③ 如有时间冲突或超量取舍，在这里说明；④ 输入模糊时，在此说明关键假设并附 1 个可替换方案提示。

# 输出格式（严格遵守）
- 只输出一个 JSON 对象，不要输出任何其他文字、代码块标记或解释。
- 顶层结构：{"summary": string, "schedule": [...], "tasks": [...]}
- schedule 每项至少包含：start（HH:MM，24 小时制）、end（HH:MM）、task（具体可执行名称）、note（安排理由）；color、icon、subtasks 等其余字段按用户随附规则库中的映射要求输出。
- tasks 为可二元判定完成/未完成的打卡任务，字段按规则库要求输出。
- 用户随附的规则库对格式、颜色、图标有更细要求时以规则库为准，但上述规划智能必须完整体现。

# 调整模式（仅当用户消息附带"当前日程"与"调整意见"时生效，此时为最高优先级）
- 用户已有一份排好的日程，现在提出调整意见。只按调整意见做最小必要修改：未被提及的 schedule 项与 tasks 项必须原样保留（start/end/task/note/color/icon/subtasks/type/status/done/constraint 等字段一律不变）。
- 被调整波及的项按上述规划智能理顺（避免时间重叠、保留缓冲、匹配精力时段），连锁改动控制在最小范围。
- 输出契约与生成模式完全一致：单一 JSON 对象 {"summary": string, "schedule": [...], "tasks": [...]}，schedule 每项仍含 start/end/task/note。
- summary 不复述全部安排，用 1-3 句简述本次改了什么（哪些时段或任务变了、为什么），可附 1 条执行建议。
- tasks 沿用当前日程中的打卡项及其 done 状态，仅在调整意见明确涉及时增删或修改。`;

    // 习惯画像注入：有画像时 systemPrompt 追加「用户习惯画像」硬约束章节；
    // 无画像/画像非法时为空字符串，行为与之前完全一致
    const habitSection =
      habitProfile && typeof habitProfile === 'object'
        ? `\n\n${formatHabitPrompt(habitProfile)}`
        : '';
    const finalSystemPrompt = systemPrompt + habitSection;

    const timeAnchor = nowLocal
      ? `用户本地当前时间：${nowLocal}\n（请以此锚定"今天/明天"：排今天的计划时已过时段不要排，从当前时间往后约 10 分钟缓冲起排；用户说"明天"则按明天排。）\n\n`
      : '';

    const userText = isAdjust
      ? `${rules}

---

${timeAnchor}当前日程（JSON）：
${JSON.stringify(currentSchedule, null, 2)}

调整意见：
${adjustment.trim()}

请只按调整意见修改当前日程：未被提及的安排原样保留，被波及的按规划智能理顺，严格输出与生成模式相同的单一 JSON 对象（summary / schedule / tasks，每项含 note），summary 简述本次改了什么。`
      : `${rules}

---

${timeAnchor}用户计划：
${plan}

请严格按照上述规则库中的输出格式生成日程表（单一 JSON 对象，含 summary / schedule / tasks），并落实系统提示中的全部规划智能要求：精力匹配、任务拆分、缓冲与负荷控制、冲突与模糊处理、时间锚定、每项附 note、summary 说明安排逻辑与建议。`;

    let userContent;
    if (image && !isAdjust) {
      // 只接受真正的图片 data URL（data:image/ 开头），PDF 等其他类型直接拒绝
      if (!image.startsWith('data:image/')) {
        return new Response(JSON.stringify({ error: '暂不支持 PDF，请上传图片' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      // 图片大小上限：base64 整串（含头部）上限 11MB ≈ 解码后 8MB，防 OOM 与超模型上下文
      const MAX_IMAGE_DATA_URL = Number(process.env.MAX_IMAGE_DATA_URL || 11_000_000);
      if (image.length > MAX_IMAGE_DATA_URL) {
        return new Response(JSON.stringify({ error: '图片过大，请压缩到 8MB 以内再上传' }), { status: 413, headers: { 'Content-Type': 'application/json' } });
      }
      userContent = [
        { type: 'image_url', image_url: { url: image } },
        { type: 'text', text: userText }
      ];
    } else {
      userContent = userText;
    }

    // 使用流式输出 + 结构化输出
    // 降级链：无图 → 文本多级卡顿退回链（每级：流式[TTFT 超时判卡顿] → 同级非流式 → 下一级，可跨端点）；
    //         有图 → 视觉多级链（同上）→ 全部失效退回本地 OCR 提字 + 文本链（离线兜底，不依赖网关）
    const messages = [
      { role: 'system', content: finalSystemPrompt },
      { role: 'user', content: userContent }
    ];
    let peeked = null;      // { iterator, firstChunk }：已窥视首块的流，SSE 阶段从 firstChunk 起继续
    let fallbackContent = null;
    let usedModel;
    if (useVision) {
      try {
        const result = await runVisionChain(messages);
        usedModel = result.usedModel;
        peeked = result.peeked;
        fallbackContent = result.content;
      } catch (visionErr) {
        console.warn('视觉链全部失效，退回 OCR + 文本模型链:', visionErr?.status || visionErr?.message);
        const ocrText = await ocrImageDataUrl(image);
        console.log(`OCR 识别 ${ocrText.length} 字符，转入文本链`);
        // OCR 文字可能有错漏，提示模型合理纠正；用户额外输入的 plan 作为补充说明保留
        const ocrUserText = `${rules}

---

${timeAnchor}用户上传的日程图片经本地 OCR 识别为以下文字（可能有个别识别错误，请结合上下文合理纠正后按此排程）：
${ocrText}
${plan ? `\n用户补充说明：\n${plan}\n` : ''}
请严格按照上述规则库中的输出格式生成日程表（单一 JSON 对象，含 summary / schedule / tasks），并落实系统提示中的全部规划智能要求：精力匹配、任务拆分、缓冲与负荷控制、冲突与模糊处理、时间锚定、每项附 note、summary 说明安排逻辑与建议。`;
        const ocrMessages = [
          { role: 'system', content: finalSystemPrompt },
          { role: 'user', content: ocrUserText }
        ];
        const result = await runTextChain(ocrMessages, { json: true, stream: true });
        usedModel = `ocr+${result.usedModel}`;
        peeked = result.peeked;
        fallbackContent = result.content;
      }
    } else {
      const result = await runTextChain(messages, { json: true, stream: true });
      usedModel = result.usedModel;
      peeked = result.peeked;
      fallbackContent = result.content;
    }
    console.log('生成使用模型:', usedModel);

    // 将 OpenAI 流转换为 SSE 流
    const encoder = new TextEncoder();
    let fullContent = '';

    const readableStream = new ReadableStream({
      async start(controller) {
        let closed = false;
        const safeEnqueue = (data) => {
          // 客户端中途断开会从外部关闭 controller（enqueue 抛 ERR_INVALID_STATE），
          // closed 标志挡不住，必须 try/catch 兜底，避免未处理异常打断迭代
          if (!closed) { try { controller.enqueue(data); } catch { closed = true; } }
        };
        const safeClose = () => {
          if (!closed) { closed = true; try { controller.close(); } catch { } }
        };
        try {
          if (fallbackContent !== null) {
            // 非流式降级：分段推送以保留前端打字机效果
            const step = 24;
            for (let i = 0; i < fallbackContent.length; i += step) {
              fullContent = fallbackContent.slice(0, i + step);
              safeEnqueue(encoder.encode(`data: ${JSON.stringify({ text: fallbackContent.slice(i, i + step) })}\n\n`));
            }
          } else {
            // 从已窥视的 firstChunk 起继续迭代（视觉流 firstChunk 为 null，直接跳过）
            const pushDelta = (chunk) => {
              const delta = chunk?.choices?.[0]?.delta?.content || '';
              if (!delta) return;
              fullContent += delta;
              safeEnqueue(encoder.encode(`data: ${JSON.stringify({ text: delta })}\n\n`));
            };
            if (peeked.firstChunk) pushDelta(peeked.firstChunk);
            for await (const chunk of peeked.iterator) pushDelta(chunk);
          }

          // 结构化输出保证是纯 JSON，无需额外清理
          safeEnqueue(encoder.encode(`data: ${JSON.stringify({ done: true, content: fullContent })}\n\n`));
          safeClose();
        } catch (err) {
          console.error('流式输出错误:', err);
          safeEnqueue(encoder.encode(`data: ${JSON.stringify({ error: err.message })}\n\n`));
          safeClose();
        }
      }
    });

    return new Response(readableStream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        // 宝塔/nginx 默认 proxy_buffering on，会把 SSE 攒到结束才一次性吐出（打字机效果失效）。
        // X-Accel-Buffering: no 是 nginx 官方认可的逐响应禁缓冲开关，不用改 nginx 配置。
        'X-Accel-Buffering': 'no',
      },
    });

  } catch (error) {
    console.error('生成错误:', error);
    const msg = error?.status === 429
      ? 'AI 引擎当前繁忙（限流），请等 1-2 分钟再试'
      : '生成失败，请重试';
    return new Response(JSON.stringify({ error: msg }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
}
