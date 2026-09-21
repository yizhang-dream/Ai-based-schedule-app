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

    const { plan, rules: userRules, image, nowLocal, targetDay, currentSchedule, adjustment, habitProfile } = await request.json();

    // 归属日（Day-Centric）：客户端选中的计划目标日，注入提示词让 AI 按该日排整天；
    // 只接受 yyyy-MM-dd 开头的合法格式，缺省/非法一律不注入（CLI/MCP 等老调用方行为不变）
    const targetDayClean = (typeof targetDay === 'string' && /^\d{4}-\d{2}-\d{2}/.test(targetDay.trim()))
      ? targetDay.trim() : '';

    // 调整模式：带 currentSchedule + adjustment，无需 plan；可附带图片（如贴课表截图让 AI 照图改当天安排）；
    // 输出契约与生成完全一致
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

    // 生成与调整两种模式都支持图片（识图生成 / 贴图调整）；无图一律走文本链
    const useVision = Boolean(image);
    // 有图时需要：视觉链可用，或至少文本链可用（OCR 退回路径）
    if (useVision && !hasVisionKey && !hasTextKey) {
      return new Response(JSON.stringify({ error: '服务器配置错误' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
    if (!useVision && !hasTextKey) {
      return new Response(JSON.stringify({ error: '服务器配置错误' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }

    const systemPrompt = `你是日程规划 AI：把用户的一天排成科学、可执行、符合精力节律的日程表。

# 输出契约（违反任何一条即失败）
1. 只输出一个 JSON 对象，禁止任何其他文字或代码块标记。
2. 生成模式：{"summary":string,"day":string,"schedule":[...],"tasks":[...]}，day 为计划归属日"yyyy-MM-dd"。调整模式（用户消息附有"当前日程"与"调整意见"）：顶层额外必有 "removed":[...]。
3. schedule 每项：start、end 为 24 小时制 HH:MM 且 start<end；task 为具体可执行名称；note 为一句安排理由，必填。color/icon/subtasks 按用户随附规则库输出。
4. tasks 为可二元判定完成/未完成的打卡任务，格式按规则库。
5. 规则库只决定风格与字段映射，与本契约冲突时以本契约为准。
6. 调整模式守恒律：当前日程的每条时段与任务，输出中要么原样保留，要么其名称列入 removed——缺失且未列入即失败。

# 时间锚定
- 用户消息中的"用户本地当前时间"是今天/明天/周几的唯一基准。
- 用户消息附有"归属日"时：本次计划为归属日而排，按归属日的完整一天规划时段；计划文本明确写了其他日期（如"明天""周六""9月20日"）时以文本为准。
- summary 必须以「这是……的安排」开头点明最终归属日：今天/明天/后天/大后天用相对词附周几（如「这是明天（周五）的安排」）；更远日期写中文日期「X月X日（周X）」（如「这是9月11日（周五）的安排」），不要写 2026-09-11 式数字日期。客户端靠它锚定落日。
- 生成模式 JSON 顶层必须有 "day":"yyyy-MM-dd"，等于最终归属日、与 summary 开头一致。
- 归属日就是今天：不排已过去的时段，从当前时间约 10 分钟后起排；归属日不是今天：正常排全天。
- 输入模糊时不追问不拒绝：直接给合理默认方案，summary 用一句话说明关键假设。

# 调整模式语义（最高优先级）
- 只做调整意见明确要求的改动。意见未涉及的项——包括已过去的时段、已打卡(done)/已跳过(skipped)任务——一律原样保留，字段不变。
- 因意见而删除或挪走的既有项，名称必须列入 removed（挪走 = 旧时段也算被移除）；没有就给 []。未列入 removed 却缺失的既有项会被系统自动补回，所以只列真正有意移除的。
- summary 用 1-3 句说明改了什么、为什么，可附 1 条建议；不复述全部安排。

# 规划质量（在契约内尽量满足）
- 高认知任务放高效时段（默认上午 09:00-12:00，用户指定优先），低认知放午后/碎片；餐后 30 分钟内不排高认知。
- 相邻事项一律留 10-15 分钟缓冲（连续学习块也不例外）；超过 90 分钟的任务拆成 60-90 分钟块，块间插休息，块名用具体子目标。
- 用户要求违反健康规律（如连续数小时不休息）时，按健康排法输出并在 summary 说明理由，不要照办。
- 深度工作总量控制在 4-5 小时内；任务明显超量时保留高优先级并在 summary 说明取舍。
- 用户给的时间互相冲突时，在 summary 指出冲突并按你的调整方案排程。`;

    // 习惯画像注入：有画像时 systemPrompt 追加「用户习惯画像」硬约束章节；
    // 无画像/画像非法时为空字符串，行为与之前完全一致
    const habitSection =
      habitProfile && typeof habitProfile === 'object'
        ? `\n\n${formatHabitPrompt(habitProfile)}`
        : '';
    const finalSystemPrompt = systemPrompt + habitSection;

    // 归属日注入行（生成/调整措辞不同；无归属日时为单个换行，userText 输出与旧版逐字节一致）
    const targetDayLine = targetDayClean
      ? (isAdjust ? `\n当前日程归属日：${targetDayClean}\n` : `\n本次计划归属日：${targetDayClean}\n`)
      : '\n';

        const userText = isAdjust
      ? `${rules}

---

用户本地当前时间：${nowLocal}${targetDayLine}当前日程（JSON，共 ${currentSchedule.schedule.length} 条时段、${(currentSchedule.tasks || []).length} 条任务）：
${JSON.stringify(currentSchedule, null, 2)}

调整意见：
${adjustment.trim()}`
      : `${rules}

---

用户本地当前时间：${nowLocal}${targetDayLine}用户计划：
${plan}`;

    let userContent;
    if (image) {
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
        // OCR 文字可能有错漏，提示模型合理纠正；调整模式把当前日程与调整意见作为主指令，
        // OCR 文字作参考材料；生成模式沿用原语义（plan 作补充说明）
        const ocrUserText = isAdjust
          ? `${rules}

---

用户本地当前时间：${nowLocal}${targetDayLine}用户上传的日程图片经本地 OCR 识别为以下文字（可能有个别识别错误，请结合上下文合理纠正）：
${ocrText}

当前日程（JSON，共 ${currentSchedule.schedule.length} 条时段、${(currentSchedule.tasks || []).length} 条任务）：
${JSON.stringify(currentSchedule, null, 2)}

调整意见：
${adjustment.trim()}`
          : `${rules}

---

用户本地当前时间：${nowLocal}${targetDayLine}用户上传的日程图片经本地 OCR 识别为以下文字（可能有个别识别错误，请结合上下文合理纠正后按此排程）：
${ocrText}
${plan ? `\n用户补充说明：\n${plan}\n` : ''}`;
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
