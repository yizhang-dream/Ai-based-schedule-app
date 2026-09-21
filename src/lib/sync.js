// 服务端同步层：localStorage 作为离线缓存，服务端（data/sync/）为单一事实来源
// - 应用加载时 pullFromServer() 拉取合并到 localStorage
// - 本地写入后经注册的钩子 fire-and-forget 推送服务端（失败静默，离线不打扰用户）
// - applyingRemote 标志防止「服务端合并结果写回本地」再次触发 push 造成循环
// - 同一资源同时只有一个 push 在飞；在飞期间的新写入记为 pending，落地后补推一次

import { getScheduleHistory, replaceScheduleHistory, registerHistorySync } from './storage';
import { getHabitProfile, saveHabitProfile, registerHabitSync } from './habits';
import { mergeHistoryItems, pickNewerByUpdatedAt, filterByTombstones } from './syncMerge';
import { getStorageOwner, onStorageOwnerChange } from './userScope';

let applyingRemote = false;
const inflight = { history: false, habits: false };
const pending = { history: false, habits: false };
// 已知删除墓碑：由 pullFromServer() 缓存，供 applyRemoteHistory/push 回写时过滤本地残留
let knownTombstones = [];

// ── 账号切换守卫（2026-09-07 评审 F1/P0）──
// 每个在飞请求记下发出时的 storage owner；响应回来时 owner 已变（切了账号）→ 一律丢弃，
// 绝不把 A 账号的服务端数据合并进 B 的命名空间、也不再补推。owner 变化同时重置全部
// 会话级状态（在飞/待推/删除队列/墓碑缓存），并停止携带旧账号身份的上行。
// serverOwnerId = 服务端在 GET /api/sync 下发的当前用户 id；上行时放 X-Schedule-Owner 头，
// 服务端与它认证到的用户比对，不一致返回 409 —— 兜住「双标签页共享 cookie、切号瞬间
// 旧标签页仍持 A 的数据发出 PUT」这一客户端守卫关不掉的竞态窗口。
let serverOwnerId = null;

/**
 * 重置同步会话状态（账号切换时由 onStorageOwnerChange 触发）：清空墓碑缓存、
 * 在飞/待推标记与待删除队列。旧账号的在飞响应会因 owner 校验失败被丢弃。
 */
export function resetSyncSessionState() {
  applyingRemote = false;
  inflight.history = false;
  inflight.habits = false;
  pending.history = false;
  pending.habits = false;
  pendingDeletions.length = 0;
  knownTombstones = [];
  serverOwnerId = null;
}

const ownerChanged = (atStart) => getStorageOwner() !== atStart;
const ownerHeader = () => (serverOwnerId ? { 'X-Schedule-Owner': serverOwnerId } : {});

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
  // anon 守卫（2026-09-08 打开路径评审 #3）：本站页面全在 middleware 之后，能打开必已登录。
  // 会话未解析（owner 仍 anon）时发出的 GET 带 cookie 会成功返回——全量服务端数据被合并写进
  // anon 命名空间：共享设备换号打开的首帧会串出上一账号的安排（F1 修复的回流口），且每次
  // 已登录打开都多发一次全量拉取。owner 就位后 onStorageOwnerChange 的订阅方（页面层）会重新 pull。
  if (getStorageOwner() === 'anon') return empty;
  const ownerAtStart = getStorageOwner();
  try {
    const res = await fetchWithRetry('/api/sync');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { history: serverHistory = [], habitProfile: serverProfile = null, tombstones = [], userId = null } = await res.json();
    // 等待响应期间切换了账号：这份响应属于旧账号，整个丢弃（防 A 的服务端数据并进 B 的缓存）
    if (ownerChanged(ownerAtStart)) return empty;
    serverOwnerId = typeof userId === 'string' ? userId : null;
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
  // 载荷与属主在发出前定格：切号后旧账号的数据不会误读新命名空间，响应也会被属主校验丢弃
  const ownerAtStart = getStorageOwner();
  const payload = getScheduleHistory();
  (async () => {
    try {
      const res = await fetchWithRetry('/api/sync/history', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...ownerHeader() },
        body: JSON.stringify({ items: payload }),
      });
      if (ownerChanged(ownerAtStart)) return; // 切号：丢弃旧账号的响应
      if (res.status === 409) {
        // 服务端属主断言失败：这份数据不属于当前会话用户，绝不重推（见 serverOwnerId 注释）
        console.warn('[sync] 上行被拒（属主与登录会话不一致，409），已丢弃本次推送');
        return;
      }
      if (res.ok) {
        const { items } = await res.json().catch(() => ({}));
        // 用服务端合并结果更新本地（防多设备交错）
        if (Array.isArray(items)) applyRemoteHistory(items);
      } else {
        console.warn('历史推送服务端失败（HTTP', res.status, '），本地缓存不受影响');
      }
    } catch (e) {
      if (ownerChanged(ownerAtStart)) return;
      console.warn('历史推送服务端失败（离线可用）:', e.message);
    } finally {
      inflight.history = false;
      if (ownerChanged(ownerAtStart)) return; // 切号后不再补推/发删除（resetSyncSessionState 已清队列）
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
  const ownerAtStart = getStorageOwner();
  const payload = getHabitProfile();
  (async () => {
    try {
      const res = await fetchWithRetry('/api/sync/habits', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...ownerHeader() },
        // 契约对齐服务端 PUT /api/sync/habits：读的是 body.habitProfile
      // （此前误写 { profile } —— 未声明变量直接 ReferenceError，画像推送静默全灭）
      body: JSON.stringify({ habitProfile: payload }),
      });
      if (ownerChanged(ownerAtStart)) return;
      if (res.status === 409) {
        console.warn('[sync] 画像上行被拒（属主与登录会话不一致，409），已丢弃本次推送');
        return;
      }
      if (res.ok) {
        const { habitProfile } = await res.json().catch(() => ({}));
        if (habitProfile) applyRemoteProfile(habitProfile);
      } else {
        console.warn('习惯画像推送服务端失败（HTTP', res.status, '），本地缓存不受影响');
      }
    } catch (e) {
      if (ownerChanged(ownerAtStart)) return;
      console.warn('习惯画像推送服务端失败（离线可用）:', e.message);
    } finally {
      inflight.habits = false;
      if (ownerChanged(ownerAtStart)) return;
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
  const ownerAtStart = getStorageOwner();
  (async () => {
    try {
      const res = await fetchWithRetry(`/api/sync/history?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: ownerHeader(),
      });
      if (ownerChanged(ownerAtStart)) return;
      if (res.status === 409) {
        console.warn('[sync] 删除被拒（属主与登录会话不一致，409），已丢弃');
        return;
      }
      if (!res.ok) console.warn('同步删除失败（HTTP', res.status, '）');
    } catch (e) {
      if (ownerChanged(ownerAtStart)) return;
      console.warn('同步删除失败（离线时删除仅作用于本地）:', e.message);
    } finally {
      inflight.history = false;
      if (ownerChanged(ownerAtStart)) return;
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
// 账号切换（F1）：重置在飞/待推/删除队列/墓碑缓存，随后页面层会重读新命名空间并重新 pull
onStorageOwnerChange(() => { resetSyncSessionState(); });
