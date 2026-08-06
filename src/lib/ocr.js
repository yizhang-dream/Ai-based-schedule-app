// 本地 OCR 兜底：视觉模型链全部失效时，把图片识别成文字再交给文本模型链。
// 用 tesseract.js + 本地 traineddata（data/ocr/，chi_sim+eng），
// 完全离线、零成本，且独立于任何 AI 网关——视觉全挂大概率是网关故障，OCR 不能再依赖网关。
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const Tesseract = require('tesseract.js');

const OCR_LANG = process.env.OCR_LANG || 'chi_sim+eng';
const OCR_TIMEOUT_MS = Number(process.env.OCR_TIMEOUT_MS || 60000);
const OCR_LANG_PATH = process.env.OCR_LANG_PATH || path.join(process.cwd(), 'data', 'ocr');

// dataUrl: data:image/...;base64,xxxx
// 返回识别出的纯文本；识别为空或超时都会抛错（由调用方决定如何兜底）
// 用显式 createWorker/terminate 而非静态 recognize：超时后能主动 terminate worker，
// 否则超时分支下后台 worker 仍会跑到完成，频繁超时累积占用 CPU/内存
export async function ocrImageDataUrl(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('非法的图片 data URL');
  const buffer = Buffer.from(dataUrl.slice(comma + 1), 'base64');

  // 用 createWorker 显式管理，超时时能 terminate
  const worker = await Tesseract.createWorker(OCR_LANG, 1, {
    langPath: OCR_LANG_PATH,
    cacheMethod: 'none',
    gzip: false,
    logger: () => {},
  });

  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`OCR 超过 ${OCR_TIMEOUT_MS}ms 未完成`)), OCR_TIMEOUT_MS);
  });

  try {
    const result = await Promise.race([
      worker.recognize(buffer),
      timeout,
    ]);
    const text = (result?.data?.text || '').trim();
    if (!text) throw new Error('OCR 未识别出文字');
    return text;
  } finally {
    clearTimeout(timer);
    // 无论成功/失败/超时，都释放 worker（terminate 返回 Promise，best-effort 即可）
    try { await worker.terminate(); } catch { /* 已释放或正在释放，忽略 */ }
  }
}
