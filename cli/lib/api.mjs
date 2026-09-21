// 日程志远程 API 客户端：CLI / MCP 共用。Bearer 原生 token 双栈鉴权（requireUser 兜底路径）。
// 零依赖（fetch / ReadableStream 原生），node 18+。
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_BASE_URL = 'https://plan.xn--ltr42g543b.cn';

// ── 凭据存储：~/.scheduleai/config.json（token 不进仓库、不进环境变量管理） ──

const credDir = () => path.join(homedir(), '.scheduleai');
const credFile = () => path.join(credDir(), 'config.json');

export function loadCredentials() {
  try {
    const raw = JSON.parse(readFileSync(credFile(), 'utf8'));
    return {
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : null,
      token: typeof raw.token === 'string' ? raw.token : null,
      deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : null,
    };
  } catch {
    return { baseUrl: null, token: null, deviceId: null };
  }
}

export function saveCredentials(patch) {
  mkdirSync(credDir(), { recursive: true });
  const next = { ...loadCredentials(), ...patch };
  const tmp = `${credFile()}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameSync(tmp, credFile());
  return next;
}

/** installation-scoped deviceId（诊断字段，与 Web localStorage device_id 同语义，与账号无关） */
export function deviceId() {
  const cur = loadCredentials();
  if (cur.deviceId) return cur.deviceId;
  const id = crypto.randomUUID();
  try { saveCredentials({ deviceId: id }); } catch { /* 只读环境丢失诊断字段可接受 */ }
  return id;
}

/**
 * 解析生效配置：命令行/env > 凭据文件 > 缺省。
 * env：SCHEDULEAI_URL / SCHEDULEAI_TOKEN（MCP 配置、测试用）。
 */
export function resolveConfig({ url, token } = {}) {
  const stored = loadCredentials();
  const baseUrl = (url || process.env.SCHEDULEAI_URL || stored.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const finalToken = token || process.env.SCHEDULEAI_TOKEN || stored.token || null;
  return { baseUrl, token: finalToken };
}

// ── API 客户端 ──

export class ApiError extends Error {
  constructor(message, { status, body } = {}) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export class ScheduleApi {
  constructor({ baseUrl, token, timeoutMs = 300_000 } = {}) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.timeoutMs = timeoutMs;
  }

  async #request(pathname, { method = 'GET', body, sse = false } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res;
    try {
      res = await fetch(`${this.baseUrl}${pathname}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (e) {
      throw new ApiError(`网络错误：${e?.cause?.code || e?.message || e}`);
    } finally {
      clearTimeout(timer);
    }

    if (res.status === 401) {
      throw new ApiError('未登录或 token 已失效（撤销/换号后需重新 login）', { status: 401 });
    }
    if (sse) {
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let msg = text;
        try { msg = JSON.parse(text)?.error || text; } catch { /* 纯文本 */ }
        throw new ApiError(msg || `HTTP ${res.status}`, { status: res.status });
      }
      return res; // 调用方消费 SSE 流
    }
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
    if (!res.ok) {
      throw new ApiError(json?.error || text || `HTTP ${res.status}`, { status: res.status, body: json });
    }
    return json;
  }

  /** GET /api/sync → { history, habitProfile, tombstones } */
  async getSync() {
    const json = await this.#request('/api/sync');
    return { history: json?.history || [], habitProfile: json?.habitProfile ?? null, tombstones: json?.tombstones || [] };
  }

  /** PUT /api/sync/history（全量上行单条/多条），返回服务端合并后的全部 items */
  async putHistory(items) {
    const json = await this.#request('/api/sync/history', { method: 'PUT', body: { items } });
    return json?.items || [];
  }

  /** DELETE /api/sync/history?id=xxx（写墓碑），返回删除后的 items */
  async deleteHistory(id) {
    const json = await this.#request(`/api/sync/history?id=${encodeURIComponent(String(id))}`, { method: 'DELETE' });
    return json?.items || [];
  }

  /** GET /api/native-auth/tokens → { tokens: [{id, device, masked, lastUsedAt}] } */
  async listTokens() {
    return this.#request('/api/native-auth/tokens');
  }

  /** DELETE /api/native-auth/tokens?id=<tokenId> — 撤销自己名下某台设备 */
  async revokeToken(tokenId) {
    return this.#request(`/api/native-auth/tokens?id=${encodeURIComponent(String(tokenId))}`, { method: 'DELETE' });
  }

  /** POST /api/native-auth/exchange { code } → { token, user } */
  async exchangeCode(code) {
    return this.#request('/api/native-auth/exchange', { method: 'POST', body: { code } });
  }

  /**
   * POST /api/generate（SSE）→ 最终完整 JSON 内容字符串。
   * 协议：data: {text} 增量；data: {done:true, content: 全文}；data: {error}。
   * onDelta(text) 可选回调（CLI 打字机）。
   */
  async generate({ plan, currentSchedule, adjustment, habitProfile, nowLocal, onDelta } = {}) {
    const res = await this.#request('/api/generate', {
      method: 'POST',
      sse: true,
      body: {
        plan,
        ...(currentSchedule ? { currentSchedule } : {}),
        ...(adjustment ? { adjustment } : {}),
        ...(habitProfile ? { habitProfile } : {}),
        nowLocal,
      },
    });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalContent = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const line = frame.split('\n').find(l => l.startsWith('data:'));
        if (!line) continue;
        let evt;
        try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (typeof evt.text === 'string') onDelta?.(evt.text);
        if (evt.error) throw new ApiError(`生成失败：${evt.error}`);
        if (evt.done) finalContent = typeof evt.content === 'string' ? evt.content : finalContent;
      }
    }
    if (finalContent == null) throw new ApiError('生成流异常结束（未收到完成帧）');
    return finalContent;
  }
}
