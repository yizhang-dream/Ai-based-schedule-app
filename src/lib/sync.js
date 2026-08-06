// 服务端同步层：localStorage 作为离线缓存，服务端（data/sync/）为单一事实来源
// - 应用加载时 pullFromServer() 拉取合并到 localStorage
// - 本地写入后经注册的钩子 fire-and-forget 推送服务端（失败静默，离线不打扰用户）
// - applyingRemote 标志防止「服务端合并结果写回本地」再次触发 push 造成循环
// - 同一资源同时只有一个 push 在飞；在飞期间的新写入记为 pending，落地后补推一次

import { getScheduleHistory, replaceScheduleHistory, registerHistorySync } from './storage';
import { getHabitProfile, saveHabitProfile, registerHabitSync } from './habits';
import { mergeHistoryItems, pickNewerByUpdatedAt, filterByTombstones } from './syncMerge';

let applyingRemote = false;
const inflight = { history: false, habits: false };
const pending = { history: false, habits: false };
// 已知删除墓碑：由 pullFromServer() 缓存，供 applyRemoteHistory/push 回写时过滤本地残留
let knownTombstones = [];

/**
 * 带指数退避重试的 fetch（仅对网络错误 / 5xx / 429 重试；4xx 立即放弃——请求本身有问题）。
 * 网络不稳是本项目最大的非功能痛点（弱网 + 单 CVM + 跨端点模型网关），单次抖动不应直接失败：
 * - 网络错误（TypeError: Failed to fetch / ECONNRESET 等）：重试
 * - 429 Too Many Requests：重试（退避更长）
 * - 5xx：重试（服务端临时故障）
 * - 4xx（除 429）：立即放弃，不浪费重试次数
 * 重试次数与基础间隔由环境变量 SYNC_RETRY / SYNC_RETRY_BASE_MS 调，默认 3 次、800ms 起、上限 8s。
 */
const SYNC_RETRY = Number(process.env.SYNC_RETRY || 3);
const SYNC_RETRY_BASE_MS = Number(process.env.SYNC_RETRY_BASE_MS || 800);
const SYNC_RETRY_MAX_MS = Number(process.env.SYNC_RETRY_MAX_MS || 8000);

function isRetryableError(err, status) {
  if (status && status >= 400 && status < 500 && status !== 429) return false; // 4xx（除 429）不重试
  if (status && status >= 500) return true;                                     // 5xx 重试
  if (status === 429) return true;                                              // 限流重试
  // fetch 本身抛错（断网 / DNS / 连接重置 / 超时）：重试。openai/whatwg-fetch 的网络错误多为 TypeError。
  if (!status) return true;
  return false;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function fetchWithRetry(url, opts = {}, retries = SYNC_RETRY) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, opts);
      // 4xx/5xx 不抛 fetch 错误，由调用方按 res.ok 判断；这里只在可重试状态码时主动重试，
      // 否则原样返回 res，让调用方处理错误体
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          const backoff = Math.min(SYNC_RETRY_BASE_MS * Math.pow(2, attempt), SYNC_RETRY_MAX_MS);
          console.warn(`[sync] HTTP ${res.status}，${backoff}ms 后重试 (${attempt + 1}/${retries})`);
          await sleep(backoff);
          continue;
        }
      }
      return res;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) {
        const backoff = Math.min(SYNC_RETRY_BASE_MS * Math.pow(2, attempt), SYNC_RETRY_MAX_MS);
        console.warn(`[sync] 请求失败（${e?.message || e}），${backoff}ms 后重试 (${attempt + 1}/${retries})`);
        await sleep(backoff);
        continue;
      }
    }
  }
  // 重试用尽：抛最后一次错误，调用方 catch 后按 fire-and-forget 处理（本地缓存照常可用）
  throw lastErr || new Error('请求重试用尽');
}

/** 把合并结果写回本地缓存（不触发 push）。合并时也用已知墓碑挡掉本地持有的已删条目 */
function applyRemoteHistory(items) {
  const local = filterByTombstones(getScheduleHistory(), knownTombstones);
  const merged = mergeHistoryItems(local, items);
  if (JSON.stringify(merged) === JSON.stringify(local)) return false;
  applyingRemote = true;
  try { replaceScheduleHistory(merged); } finally { applyingRemote = false; }
  return true;
}

function applyRemoteProfile(profile) {
  if (!profile) return false;
  const local = getHabitProfile();
  const winner = pickNewerByUpdatedAt(local, profile);
  if (winner === local) return false; // 本地更新或相等，不写回
  applyingRemote = true;
  try { saveHabitProfile(winner); } finally { applyingRemote = false; }
  return true;
}

/**
 * 启动时拉取：服务端 history / habitProfile 与本地按 updatedAt 合并写回 localStorage；
 * 若合并结果比服务端多（本地离线期间的独有条目），回推一次让两端收敛。
 * @returns {Promise<{merged: boolean, historyChanged: boolean, profileChanged: boolean}>}
 */
export async function pullFromServer() {
  const empty = { merged: false, historyChanged: false, profileChanged: false };
  if (typeof fetch === 'undefined') return empty;
  try {
    const res = await fetchWithRetry('/api/sync');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { history: serverHistory = [], habitProfile: serverProfile = null, tombstones = [] } = await res.json();
    // 缓存墓碑，供 applyRemoteHistory（push 回写）继续挡掉本地残留的已删条目
    if (Array.isArray(tombstones)) knownTombstones = tombstones;

    // 多端删除收敛：本地仍持有的、已被其它设备删除的条目（墓碑晚于其 updatedAt）先剔除，再合并
    const localHistoryRaw = getScheduleHistory();
    const localHistory = filterByTombstones(localHistoryRaw, tombstones);
    const mergedHistory = mergeHistoryItems(localHistory, serverHistory);
    const historyChanged = JSON.stringify(mergedHistory) !== JSON.stringify(localHistory);
    if (historyChanged) {
      applyingRemote = true;
      try { replaceScheduleHistory(mergedHistory); } finally { applyingRemote = false; }
    }

    const localProfile = getHabitProfile();
    const mergedProfile = pickNewerByUpdatedAt(localProfile, serverProfile);
    const profileChanged = mergedProfile !== localProfile && mergedProfile !== null;
    if (profileChanged) {
      applyingRemote = true;
      try { saveHabitProfile(mergedProfile); } finally { applyingRemote = false; }
    }

    // 服务端缺本地独有条目时回推收敛（新设备空本地场景 merged===server，不会误推）
    if (JSON.stringify(mergedHistory) !== JSON.stringify(serverHistory)) pushHistory();
    if (serverProfile !== null && JSON.stringify(mergedProfile) !== JSON.stringify(serverProfile)) pushHabits();
    if (serverProfile === null && mergedProfile !== null) pushHabits();

    return { merged: historyChanged || profileChanged, historyChanged, profileChanged };
  } catch (e) {
    console.warn('同步拉取失败（离线可用）:', e.message);
    return empty;
  }
}

/** 本地历史写入后推送服务端（fire-and-forget；同一时刻只飞一个，冲突排队补推） */
export function pushHistory() {
  if (typeof fetch === 'undefined') return;
  if (inflight.history) { pending.history = true; return; }
  inflight.history = true;
  (async () => {
    try {
      const res = await fetchWithRetry('/api/sync/history', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: getScheduleHistory() }),
      });
      if (res.ok) {
        const { items } = await res.json().catch(() => ({}));
        // 用服务端合并结果更新本地（防多设备交错）
        if (Array.isArray(items)) applyRemoteHistory(items);
      } else {
        console.warn('历史推送服务端失败（HTTP', res.status, '），本地缓存不受影响');
      }
    } catch (e) {
      console.warn('历史推送服务端失败（离线可用）:', e.message);
    } finally {
      inflight.history = false;
      // 删除与推送共用 inflight 队列：push 落地后若有积压删除，先发删除（flushDeletions 消费 pendingDeletions），
      // 避免「在飞的 PUT 携带 X → DELETE 先到 → PUT 后到复活 X」。flushDeletions 结束后会再补一次 push。
      if (pendingDeletions.length > 0) { flushDeletions(); return; }
      if (pending.history) { pending.history = false; pushHistory(); }
    }
  })();
}

/** 本地画像写入后推送服务端（fire-and-forget） */
export function pushHabits() {
  if (typeof fetch === 'undefined') return;
  if (inflight.habits) { pending.habits = true; return; }
  inflight.habits = true;
  (async () => {
    try {
      const res = await fetchWithRetry('/api/sync/habits', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        // 契约对齐服务端 PUT /api/sync/habits：读的是 body.habitProfile
      // （此前误写 { profile } —— 未声明变量直接 ReferenceError，画像推送静默全灭）
      body: JSON.stringify({ habitProfile: getHabitProfile() }),
      });
      if (res.ok) {
        const { habitProfile } = await res.json().catch(() => ({}));
        if (habitProfile) applyRemoteProfile(habitProfile);
      } else {
        console.warn('习惯画像推送服务端失败（HTTP', res.status, '），本地缓存不受影响');
      }
    } catch (e) {
      console.warn('习惯画像推送服务端失败（离线可用）:', e.message);
    } finally {
      inflight.habits = false;
      if (pending.habits) { pending.habits = false; pushHabits(); }
    }
  })();
}

// 待删除 id 队列：删除与推送共用 inflight.history，保证「在飞的 PUT → DELETE」不乱序。
// 删除在 push 进行中被记为 pendingDeletions，push 落地后逐个补发；
// 删除结束后再补一次 push，让服务端拿到删除后的最新快照。
const pendingDeletions = [];

function flushDeletions() {
  if (typeof fetch === 'undefined' || inflight.history) return;
  const id = pendingDeletions.shift();
  if (id === undefined) return;
  inflight.history = true;
  (async () => {
    try {
      const res = await fetchWithRetry(`/api/sync/history?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) console.warn('同步删除失败（HTTP', res.status, '）');
    } catch (e) {
      console.warn('同步删除失败（离线时删除仅作用于本地）:', e.message);
    } finally {
      inflight.history = false;
      // 删除后服务端 history.json 已不含 X，但墓碑生效前补推一次最稳妥，
      // 让持有旧快照的本设备把当前（无 X）状态同步上去
      pushHistory();
    }
  })();
}

/** 同步删除指定历史条目（fire-and-forget；与推送共用 inflight 队列防乱序） */
export function deleteOnServer(id) {
  if (typeof fetch === 'undefined') return;
  pendingDeletions.push(id);
  flushDeletions();
}

// 模块加载即注册到本地写入钩子（page.js import 本模块后生效）：
// 本地写入触发 push/delete；applyingRemote 期间（服务端结果写回）不触发，避免循环
registerHistorySync({
  onChange: () => { if (!applyingRemote) pushHistory(); },
  onDelete: (id) => { if (!applyingRemote) deleteOnServer(id); },
});
registerHabitSync(() => { if (!applyingRemote) pushHabits(); });
