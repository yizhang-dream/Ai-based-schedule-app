// 从流式返回的原始 JSON 文本中增量提取 summary 字段，用于"打字机"式预览。
// JSON 尚未闭合时也能工作：匹配 "summary": " 之后的内容，容忍未完成的结尾。
export function extractPartialSummary(raw) {
  if (!raw) return '';
  const match = raw.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)/);
  if (!match) return '';
  let s = match[1];
  // 截掉末尾不完整的转义序列（\uXXXX 半成品或孤立反斜杠），避免解析失败
  s = s.replace(/\\u[0-9a-fA-F]{0,3}$/, '').replace(/\\$/, '');
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    // 兜底：手工处理常见转义
    return s.replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  }
}

/**
 * 流中断错误：带 partialContent，调用方可读取已生成的部分内容给用户兜底。
 * page.js 据此给出"网络中断，已为你保留已生成部分"而不是直接报错丢失全部。
 */
export class StreamInterruptError extends Error {
  constructor(message, partialContent) {
    super(message);
    this.name = 'StreamInterruptError';
    this.partialContent = partialContent || '';
  }
}

/**
 * 共用的 SSE 流式请求读取器（生成 / 调整同一条管线）。
 * @param {object} payload POST /api/generate 的请求体
 * @param {(text: string) => void} [onText] 每个增量文本片段的回调（打字机预览用）
 * @returns {Promise<string>} 最终的完整 JSON 文本（由 done 帧给出）
 *
 * 网络不稳健性处理：
 * - 读取活动检测：单次 reader.read() 超过 STREAM_READ_TIMEOUT_MS（默认 60s）无新数据，
 *   判定上游静默卡死（首字节已到但中途断流），主动中止读取，避免客户端永久挂起。
 * - 流中断挽救：网络断开（reader.read() reject）或读取超时时，若已收到部分内容（finalContent 非空），
 *   把部分内容挂到 error.partialContent 上抛出，调用方可据此给用户"网络中断，已为你保留已生成部分"。
 */
export async function streamSchedule(payload, onText) {
  const STREAM_READ_TIMEOUT_MS = Number(process.env.NEXT_PUBLIC_STREAM_READ_TIMEOUT_MS || 60000);
  const controller = new AbortController();
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: controller.signal,
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || '请求失败');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let finalContent = '';   // done 帧给出的完整 JSON（成功路径的返回值）
  let streamedText = '';   // text 帧累计的已流式内容（中断时作为 partialContent 挽救）
  let lineBuffer = ''; // 跨 chunk 的行缓冲，防止 data: 行被 TCP 分包切断

  // SSE 协议（与 api/generate/route.js 对齐，改动需两边同步）：
  //   data: {"text": "<增量>"}            —— 每个内容增量，喂打字机预览并累计
  //   data: {"done": true, "content": "<完整 JSON>"} —— 成功收尾，以它为准
  //   data: {"error": "<消息>"}           —— 服务端错误，必须抛出
  const handleLine = (line) => {
    if (!line.startsWith('data: ')) return;
    try {
      const parsed = JSON.parse(line.slice(6));
      if (parsed.error) throw new Error(parsed.error);
      if (parsed.done) { finalContent = parsed.content; }
      else if (parsed.text) {
        streamedText += parsed.text;
        onText?.(parsed.text);
      }
    } catch (e) {
      if (e.message !== 'Unexpected end of JSON input') throw e;
    }
  };

  // 读取活动检测：每次成功 read() 后重置计时器，超时即认为上游静默卡死。
  // 用 race 实现：read() resolve 时 clearTimeout，超时则抛 StreamInterruptError（带已收内容）。
  let readTimer = null;
  const clearReadTimer = () => { if (readTimer) { clearTimeout(readTimer); readTimer = null; } };
  const abortUpstream = () => {
    // 中断路径主动断开底层连接：reader.cancel + fetch abort，避免请求在后台继续跑。
    // cancel() 是 Promise（已 error 的流上会 reject），同步 try/catch 接不住，必须挂 .catch
    try { reader.cancel()?.catch(() => { }); } catch { }
    try { controller.abort(); } catch { }
  };
  const readWithTimeout = () => Promise.race([
    reader.read(),
    new Promise((_, reject) => {
      readTimer = setTimeout(
        () => reject(new StreamInterruptError(`流读取超过 ${STREAM_READ_TIMEOUT_MS}ms 无新数据（上游静默）`, streamedText)),
        STREAM_READ_TIMEOUT_MS,
      );
    }),
  ]);

  try {
    while (true) {
      let done, value;
      try {
        ({ done, value } = await readWithTimeout());
      } catch (e) {
        // 网络断开 / 读取超时：统一包装成 StreamInterruptError，把已流式收到的部分内容带上
        abortUpstream();
        if (e instanceof StreamInterruptError) throw e;
        throw new StreamInterruptError(e?.message || '流读取中断', streamedText);
      } finally {
        clearReadTimer();
      }
      if (done) break;

      lineBuffer += decoder.decode(value, { stream: true });
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop(); // 末尾不完整部分留到下一个 chunk

      for (const line of lines) {
        handleLine(line);
      }
    }

    // 流结束后处理缓冲区的剩余内容
    lineBuffer += decoder.decode();
    if (lineBuffer) {
      handleLine(lineBuffer);
    }

    return finalContent;
  } finally {
    // 任何退出路径都释放 reader（含正常 done / 异常 / 超时），避免底层连接泄漏
    clearReadTimer();
    try { reader.releaseLock(); } catch { /* 已释放或已取消，忽略 */ }
  }
}
