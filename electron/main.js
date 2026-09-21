// Schedule AI 桌面客户端主进程
// 薄壳架构：加载线上站点（服务端更新即客户端更新，多端同步由站点自身保证），
// 主进程负责：Basic Auth 自动注入、登录引导（无凭据/401 时展示登录页）、
// 系统托盘、全局快捷键唤起、关闭最小化到托盘。
//
// 配置：%APPDATA%/schedule-ai-desktop/client-config.json（不存在时用内置缺省）。
// ⚠️ 凭据不写进源码（会进 git 永久留存）。username/password 来源优先级：
//    1. 环境变量 SCHEDULE_APP_USER / SCHEDULE_APP_PASS
//    2. client-config.json 的 username/password 字段
//    3. 运行时登录页输入（写回 client-config.json）
// 测试覆盖：SCHEDULE_APP_URL / SCHEDULE_APP_USER / SCHEDULE_APP_PASS / SCHEDULE_E2E /
//           SCHEDULE_E2E_RESULT / SCHEDULE_E2E_LOGIN（自动填表登录用 'user:pass'）
const { app, BrowserWindow, Tray, Menu, globalShortcut, nativeImage, session, shell, ipcMain, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

// 单实例锁：scheduleai:// 深链（邮箱登录接力）由第二实例转发 argv 给首实例处理。
// E2E 探针需要独立实例，跳过锁。
const gotTheLock = process.env.SCHEDULE_E2E ? true : app.requestSingleInstanceLock();
if (!gotTheLock) app.quit();

// DEFAULTS 只保留公开信息（站点 URL、快捷键）。凭据见上方说明。
const DEFAULTS = {
  url: 'https://plan.xn--ltr42g543b.cn',
  theme: 'salt',
  username: '',   // 必须由 env / client-config.json / 登录页提供，不内置
  password: '',
  shortcut: 'Control+Shift+K',
};

const cfgPath = () => path.join(app.getPath('userData'), 'client-config.json');

function loadConfig() {
  let fileCfg = {};
  try { fileCfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { }
  return {
    url: process.env.SCHEDULE_APP_URL || fileCfg.url || DEFAULTS.url,
    theme: ['salt', 'sugar', 'vinegar', 'zzz'].includes(fileCfg.theme) ? fileCfg.theme : DEFAULTS.theme,
    username: process.env.SCHEDULE_APP_USER ?? fileCfg.username ?? DEFAULTS.username,
    password: process.env.SCHEDULE_APP_PASS ?? fileCfg.password ?? DEFAULTS.password,
    shortcut: fileCfg.shortcut || DEFAULTS.shortcut,
    skippedVersion: fileCfg.skippedVersion || '', // 用户选择「跳过此版本」的更新版本号
    autoDownload: fileCfg.autoDownload ?? true,    // 设置页开关：发现新版本后是否后台自动下载
  };
}

// 局部写回 client-config.json（保留其他字段），用于持久化 skippedVersion 等运行期选择
function saveConfigPatch(patch) {
  let fileCfg = {};
  try { fileCfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { }
  try { fs.writeFileSync(cfgPath(), JSON.stringify({ ...fileCfg, ...patch }, null, 2)); } catch { }
}

// 当前生效的 Basic Auth token（可变：登录页登录后立即生效，无需重启）。
// webRequest 拦截器只注册一次，闭包读它；无 token 时不注入（站点 401 → 转登录页）。
let authToken = null;

// 自动更新状态（托盘菜单与设置窗口展示用）：idle / checking / available / downloading / ready
let updateState = { status: 'idle', version: null, forced: false };
let updaterRef = null;
let manualCheck = false;     // 本次检查是否手动触发（设置页/托盘「检查更新」）：决定结果反馈方式、是否忽略跳过版本
let updatePromptOpen = false; // 更新确认弹窗去重：4h 轮询期间不叠弹窗
let notifiedVersion = '';    // 已发过系统通知的版本：自动轮询发现同一版本不重复打扰

// 更新状态变更统一入口：刷新托盘菜单 + 推送设置窗口
function setUpdateState(status, version = null, forced = false) {
  updateState = { status, version, forced };
  refreshTrayMenu();
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('schedule-update-status', updateState);
  }
}

// 设置窗口数据（IPC 与 E2E 共用）
function settingsData() {
  return {
    version: app.getVersion(),
    site: new URL(cfg.url).host,
    autoDownload: cfg.autoDownload !== false,
    theme: cfg.theme,
    skippedVersion: cfg.skippedVersion || '',
    update: updateState,
    packaged: app.isPackaged,
  };
}

let win = null;
let tray = null;
let settingsWin = null; // 设置窗口（单例）
let quitting = false;
let cfg = null;

function icon() {
  const p = path.join(__dirname, 'icon.png');
  return nativeImage.createFromPath(p);
}

// 展示内置登录页。reason: first-run / auth-failed / manual（决定提示文案）
function showLogin(reason) {
  if (!win) return;
  win.loadFile(path.join(__dirname, 'login.html'), {
    query: { reason: reason || '', site: new URL(cfg.url).host, theme: cfg.theme || 'salt' },
  });
}

// 清掉旧 Service Worker + Cache Storage：SW 缓存的旧 HTML 引用旧 chunk hash，
// 新 build 无对应 chunk → 404 → 白屏。webContents 还没 loadURL 时 executeJavaScript
// 在 about:blank 上跑，navigator.serviceWorker / caches 均可用，安全清完再加载站点。
// 这是域名迁移/部署更新后老客户端白屏的根治手段（2026-07-25）。
function cleanServiceWorkers(targetWin) {
  if (!targetWin || targetWin.isDestroyed()) return;
  try {
    targetWin.webContents.executeJavaScript(
      `(async () => {
        try {
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map(r => r.unregister()));
          }
          if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map(k => caches.delete(k)));
          }
        } catch (e) {}
      })()`,
      true,
    ).catch(() => {});
  } catch { /* webContents 未就绪，忽略，下次启动再清 */ }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: '日程志 · Schedule AI',
    icon: icon(),
    autoHideMenuBar: true,
    backgroundColor: '#f2f4ee',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:schedule-ai',
    },
  });

  // 关闭 = 最小化到托盘（真正的退出走托盘菜单）
  win.on('close', (e) => {
    if (!quitting && !process.env.SCHEDULE_E2E) {
      e.preventDefault();
      win.hide();
    }
  });

  // 站点返回 401（无凭据 / 凭据失效 / 服务端改密）→ 转登录页
  let lastNavCode = null;
  win.webContents.on('did-navigate', (_e, _url, httpResponseCode) => {
    lastNavCode = httpResponseCode;
    if (httpResponseCode === 401) showLogin(cfg.username ? 'auth-failed' : 'first-run');
  });

  // 外部链接交给系统浏览器，客户端窗口只跑应用本身
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(new URL(cfg.url).origin)) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // 端到端测试钩子：加载结果写入文件后退出。
  // SCHEDULE_E2E_LOGIN='user:pass' 时，登录页加载后自动填表提交，继续走完登录链路。
  if (process.env.SCHEDULE_E2E) {
    const resultPath = process.env.SCHEDULE_E2E_RESULT || path.join(app.getPath('temp'), 'schedule-e2e.json');
    const done = (obj) => { try { fs.writeFileSync(resultPath, JSON.stringify(obj)); } catch { } app.quit(); };
    win.webContents.on('did-finish-load', async () => {
      const current = win.webContents.getURL();
      if (process.env.SCHEDULE_E2E_LOGIN && current.startsWith('file://')) {
        const sep = process.env.SCHEDULE_E2E_LOGIN.indexOf(':');
        const u = process.env.SCHEDULE_E2E_LOGIN.slice(0, sep);
        const p = process.env.SCHEDULE_E2E_LOGIN.slice(sep + 1);
        try {
          await win.webContents.executeJavaScript(
            `document.getElementById('u').value=${JSON.stringify(u)};` +
            `document.getElementById('p').value=${JSON.stringify(p)};` +
            `document.getElementById('f').requestSubmit();`,
          );
        } catch { }
        return; // 等下一次 did-finish-load（站点页）
      }
      // 401 错误页也会触发 did-finish-load：登录流程中第一次无凭据导航必然 401，
      // 此时不能写结果，要等登录后的成功加载（200）才收尾
      if (lastNavCode === 401) return;
      let title = '';
      try { title = await win.webContents.executeJavaScript('document.title'); } catch { }
      done({ ok: true, title, url: current });
    });
    win.webContents.on('did-fail-load', (_e, code, desc) => done({ ok: false, code, desc }));
  }

  // 始终先尝试加载站点：无认证要求的站点（如本地开发）直接可用；
  // 需要认证的站点会回 401，由 did-navigate 钩子自动转登录页
  // 加载前先清掉旧 Service Worker + Cache Storage：SW 缓存的旧 HTML 会引用旧 chunk hash，
  // 新 build 里没有旧 chunk → 404 → 白屏。每次启动清一次，确保拿到最新 HTML+chunk。
  cleanServiceWorkers(win);
  win.loadURL(cfg.url);
}

function createTray() {
  tray = new Tray(icon().resize({ width: 18, height: 18 }));
  tray.setToolTip('日程志 · Schedule AI');
  refreshTrayMenu();
  tray.on('click', () => { win.isVisible() ? win.hide() : (win.show(), win.focus()); });
}

// 设置窗口（单例）：版本信息 / 更新状态 / 检查更新 / 自动下载开关 / 跳过版本管理
function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 420,
    height: 600,
    resizable: false,
    title: '设置 · 日程志',
    icon: icon(),
    autoHideMenuBar: true,
    backgroundColor: '#f2f4ee',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWin.on('closed', () => { settingsWin = null; });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'));
}

// 托盘菜单随更新状态重建（更新就绪时给出「重启更新」入口，发现新版本时给出更新入口）
function refreshTrayMenu() {
  if (!tray) return;
  const items = [
    { label: '打开日程志', click: () => { win.show(); win.focus(); } },
    // 下载 Android 客户端：应用内打开 /download（壳 UA 带 Electron → 只显示 Android 卡片 + 二维码）
    {
      label: '下载 Android 客户端（扫码安装）',
      click: () => { win.show(); win.focus(); win.loadURL(new URL('/download', cfg.url).href); },
    },
    // 账号相关操作（切换账号 / 退出登录 / 日历订阅）全部在应用内网页完成
    // （Web 端 Rail 底部 UserMenu 改完后，桌面端套壳自动获得同样入口）。
    // 托盘不再放账号操作，避免与「退出应用」混淆。
  ];
  if (updateState.status === 'ready') {
    items.push({ type: 'separator' });
    items.push({
      label: `重启更新到 v${updateState.version}`,
      click: () => { quitting = true; updaterRef?.quitAndInstall(); },
    });
  } else if (updateState.status === 'available') {
    items.push({ type: 'separator' });
    items.push({
      label: `发现新版本 v${updateState.version}，点击选择更新…`,
      click: () => promptUpdateAvailable({ version: updateState.version }),
    });
  } else if (updateState.status === 'downloading') {
    items.push({ type: 'separator' });
    items.push({ label: `正在后台下载更新 v${updateState.version}…`, enabled: false });
  } else if (updateState.status === 'checking') {
    items.push({ type: 'separator' });
    items.push({ label: '正在检查更新…', enabled: false });
  }
  items.push({ type: 'separator' });
  items.push({ label: '设置…', click: openSettings });
  items.push({ label: '检查更新…', click: manualCheckForUpdates });
  // 明确写「退出应用」而非「退出」，避免与账号「退出登录」混淆
  items.push({ label: '退出应用', click: () => { quitting = true; app.quit(); } });
  tray.setContextMenu(Menu.buildFromTemplate(items));
}

// checkForUpdates 的统一错误处理：原代码 .catch(() => {}) 吞掉 reject，导致
// 「检查更新」卡在 checking 状态（HTTP 401/网络错误时 Promise reject 被吞，error 事件也不一定触发）。
// 这里捕获 reject，清回 idle 状态；手动检查时给用户明确反馈。
function safeCheckForUpdates() {
  if (!updaterRef) return Promise.resolve();
  return updaterRef.checkForUpdates().catch((err) => {
    setUpdateState('idle');
    if (manualCheck) {
      manualCheck = false;
      dialog.showMessageBox({
        type: 'warning', title: '检查更新', noLink: true,
        message: '检查更新失败',
        detail: String(err?.message || err?.statusCode ? `服务器返回 ${err.statusCode}` : err),
        buttons: ['好'],
      }).catch(() => { });
    }
  });
}

// checking 超时保护：electron-updater 内部异常或网络卡住时，三个回调（available/not-available/error）
// 可能都不触发，state 会永久停在 checking。30s 没结果强制滑回 idle，避免「点检查更新一直没反应」。
let checkingTimer = null;
function startCheckingTimeout() {
  clearTimeout(checkingTimer);
  checkingTimer = setTimeout(() => {
    if (updateState.status === 'checking') {
      setUpdateState('idle');
      if (manualCheck) {
        manualCheck = false;
        dialog.showMessageBox({
          type: 'warning', title: '检查更新', noLink: true,
          message: '检查更新超时',
          detail: '服务器未在 30 秒内响应，请检查网络后重试。',
          buttons: ['好'],
        }).catch(() => { });
      }
    }
  }, 30000);
}
function clearCheckingTimeout() { clearTimeout(checkingTimer); checkingTimer = null; }

// 自动更新：源在 electron-builder.yml 的 publish（服务器 nginx /desktop-updates/）。
// ⚠️ nginx 已为 /desktop-updates/ 关闭 Basic Auth（修复 v1.1.2 客户端「检查更新卡死」的根因：
//    auth_basic off 让 electron-updater 无需凭据即可拉取 latest.yml；之前 401 被
//    checkForUpdates 的 .catch 吞掉，导致状态永远停在 checking）。
// 仅打包版启用；启动时查一次，之后每 4 小时查一次。分级策略：
//   强制更新（latest.yml 带 force: true，发版时 FORCE_UPDATE=1）：跳过一切询问直接后台下载，
//     完成后提示重启安装；不受「自动下载」开关与跳过版本影响（用于安全修复）。
//   普通更新 + 自动下载开（默认）：后台下载，完成后弹「现在重启安装 / 稍后」。
//   普通更新 + 自动下载关：不打扰，托盘标记 + 每个版本只发一次系统通知；
//     从托盘/通知/设置页进入「立即更新 / 稍后提醒 / 跳过此版本」选择弹窗。
// 手动「检查更新」（托盘或设置页）：无论开关与跳过状态都有结果反馈。
function setupAutoUpdater() {
  if (!app.isPackaged || process.env.SCHEDULE_E2E) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  updaterRef = autoUpdater;
  if (authToken) autoUpdater.addAuthHeader(`Basic ${authToken}`);
  autoUpdater.autoDownload = cfg.autoDownload !== false; // 普通更新是否后台自动下载（设置页开关）
  autoUpdater.autoInstallOnAppQuit = true;               // 已下载完成的更新，托盘「退出」时自动安装
  autoUpdater.on('update-available', (info) => {
    clearCheckingTimeout();
    const manual = manualCheck; manualCheck = false;
    const forced = info.force === true;
    // 已跳过的版本：自动轮询静默忽略；强制更新与手动检查不受跳过影响
    if (!forced && !manual && cfg.skippedVersion && cfg.skippedVersion === info.version) return;
    if (forced || cfg.autoDownload !== false) {
      startUpdateDownload(info.version, forced); // 直接后台下载，就绪后再提示重启
      return;
    }
    // 自动下载关闭：托盘标记 + 每版本一次系统通知，不弹模态窗
    setUpdateState('available', info.version);
    if (manual) {
      promptUpdateAvailable(info);
    } else if (notifiedVersion !== info.version) {
      notifiedVersion = info.version;
      try {
        const n = new Notification({ title: '日程志有新版本', body: `v${info.version} 已发布，点击选择是否更新` });
        n.on('click', () => promptUpdateAvailable(info));
        n.show();
      } catch { }
    }
  });
  autoUpdater.on('update-not-available', () => {
    clearCheckingTimeout();
    if (manualCheck) {
      manualCheck = false;
      dialog.showMessageBox({
        type: 'info', title: '检查更新', noLink: true,
        message: `当前已是最新版本 v${app.getVersion()}`,
        buttons: ['好'],
      }).catch(() => { });
    }
    setUpdateState('idle');
  });
  autoUpdater.on('update-downloaded', (info) => {
    clearCheckingTimeout();
    const forced = updateState.forced;
    setUpdateState('ready', info.version, forced);
    dialog.showMessageBox({
      type: 'info', title: forced ? '重要更新已就绪' : '更新已就绪', noLink: true,
      message: `新版本 v${info.version} 已下载完成`,
      detail: forced
        ? '本次为服务端推送的重要更新，重启后完成安装。'
        : '立即重启完成安装，或稍后从托盘菜单「重启更新」。',
      buttons: ['现在重启安装', '稍后'],
      defaultId: 0, cancelId: 1,
    }).then(({ response }) => {
      if (response === 0) { quitting = true; autoUpdater.quitAndInstall(); }
    }).catch(() => { });
  });
  autoUpdater.on('error', (err) => {
    clearCheckingTimeout();
    if (manualCheck) {
      manualCheck = false;
      dialog.showMessageBox({
        type: 'warning', title: '检查更新', noLink: true,
        message: '检查更新失败',
        detail: String(err?.message || err),
        buttons: ['好'],
      }).catch(() => { });
    }
    setUpdateState('idle');
  });
  safeCheckForUpdates();
  setInterval(() => safeCheckForUpdates(), 4 * 60 * 60 * 1000);
}

// 发现新版本后的选择弹窗：立即更新（后台下载）/ 稍后提醒（托盘保留入口）/ 跳过此版本（持久化）
// 触发入口：手动检查、托盘「发现新版本」菜单项、系统通知点击、设置页「更新到 vX…」按钮
function promptUpdateAvailable(info) {
  if (updatePromptOpen) return;
  updatePromptOpen = true;
  dialog.showMessageBox({
    type: 'info', title: '发现新版本', noLink: true,
    message: `发现新版本 v${info.version}（当前 v${app.getVersion()}）`,
    detail: '「立即更新」会在后台下载，下载完成后可再选择是否重启安装。',
    buttons: ['立即更新', '稍后提醒', '跳过此版本'],
    defaultId: 0, cancelId: 1,
  }).then(({ response }) => {
    if (response === 0) {
      startUpdateDownload(info.version, false);
    } else if (response === 2) {
      cfg.skippedVersion = info.version;
      saveConfigPatch({ skippedVersion: info.version });
      setUpdateState('idle');
    }
    // response === 1（稍后提醒）：保持 available 状态，托盘菜单保留更新入口
  }).catch(() => { }).finally(() => { updatePromptOpen = false; });
}

function startUpdateDownload(version, forced) {
  if (!updaterRef) return;
  setUpdateState('downloading', version, forced);
  updaterRef.downloadUpdate().catch(() => setUpdateState('available', version, forced));
}

// 手动「检查更新」入口（托盘菜单与设置页共用）：带超时保护，绝不卡在 checking 状态
function manualCheckForUpdates() {
  if (updateState.status === 'downloading' || updateState.status === 'checking') return;
  // updaterRef 为空说明 electron-updater 没成功加载（打包漏带 / require 失败被 catch 吞）。
  // 不能静默——settings.html 点完「检查更新」已渲染 checking 状态，这里必须给反馈，否则永远卡「正在检查」。
  if (!updaterRef) {
    setUpdateState('idle');
    dialog.showMessageBox({
      type: 'warning', title: '检查更新', noLink: true,
      message: '自动更新组件未加载',
      detail: '客户端内置的更新器缺失，无法检查更新。请到官网下载最新版完整覆盖安装。',
      buttons: ['好'],
    }).catch(() => { });
    return;
  }
  manualCheck = true;
  setUpdateState('checking');
  startCheckingTimeout();   // 30s 兜底：回调都没触发就强制滑回 idle 并提示
  safeCheckForUpdates();    // reject 不再被吞，失败时也会清状态 + 弹反馈
}

// ── scheduleai:// 深链：桌面端邮箱登录接力（2026-09-11）──
// 流程：壳内登录页提交邮箱（callbackUrl=/auth/desktop-handoff）→ 邮件链接在系统浏览器打开验证
// → 浏览器跳 /auth/native-bridge → 302 scheduleai://auth?code=… → 系统唤起本应用
// → 本地用 code 换 bearer → 再用 bearer 换 NextAuth 会话 token（/api/desktop-session）
// → 写进壳的 session cookie → 重新加载站点即登录（用户全程无感，会话不再落在浏览器）。
function scheduleaiUrlFromArgv(argv) {
  for (const a of argv || []) {
    if (typeof a === 'string' && a.startsWith('scheduleai://')) return a;
  }
  return null;
}

async function handleScheduleaiUrl(rawUrl) {
  try {
    const code = new URL(rawUrl).searchParams.get('code');
    if (!code || !win || win.isDestroyed()) return;
    const origin = new URL(cfg.url).origin;
    const ex = await fetch(origin + '/api/native-auth/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, device: 'desktop-handoff' }),
    });
    const exData = await ex.json();
    if (!exData?.token) throw new Error('code 兑换失败');
    const ds = await fetch(origin + '/api/desktop-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${exData.token}` },
    });
    const dsData = await ds.json();
    if (!dsData?.token) throw new Error('会话签发失败');
    const ses = win.webContents.session;
    for (const c of dsData.cookies || []) {
      await ses.cookies.set({
        url: origin,
        name: c.name,
        value: dsData.token,
        secure: !!c.secure,
        httpOnly: !!c.secure,
        sameSite: 'lax',
        expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 365,
      });
    }
    win.show();
    win.focus();
    win.loadURL(origin + '/');
  } catch (e) {
    // 静默失败不崩：用户仍可在壳内重新走一遍邮箱登录
    console.error('[desktop-handoff]', e.message);
  }
}

app.whenReady().then(() => {
  cfg = loadConfig();
  if (cfg.username) authToken = Buffer.from(`${cfg.username}:${cfg.password}`).toString('base64');

  // Basic Auth 自动注入（只对本应用域名，出站请求头级别）。只注册一次，闭包读 authToken，
  // 登录页登录后更新 authToken 即刻生效，无需重启或重注册。
  const origin = new URL(cfg.url).origin;
  session.fromPartition('persist:schedule-ai').webRequest.onBeforeSendHeaders(
    { urls: [`${origin}/*`] },
    (details, cb) => {
      if (authToken) details.requestHeaders['Authorization'] = `Basic ${authToken}`;
      cb({ requestHeaders: details.requestHeaders });
    },
  );

  // 登录页提交：校验 → 保存 client-config.json（保留既有 url/shortcut 等字段）→ 导航站点。
  // 密码错误时站点会再回 401，did-navigate 钩子自动把窗口带回登录页并提示「登录已失效」。
  ipcMain.handle('schedule-login', async (_e, username, password) => {
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim()) {
      return { ok: false, error: '请输入账号与密码' };
    }
    const u = username.trim();
    let fileCfg = {};
    try { fileCfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { }
    try {
      fs.writeFileSync(cfgPath(), JSON.stringify({ ...fileCfg, username: u, password }, null, 2));
    } catch {
      return { ok: false, error: '凭据保存失败（无法写入配置文件）' };
    }
    cfg.username = u;
    cfg.password = password;
    authToken = Buffer.from(`${u}:${password}`).toString('base64');
    updaterRef?.addAuthHeader(`Basic ${authToken}`); // 登录后更新检查请求也要带上新凭据
    win.loadURL(cfg.url);
    return { ok: true };
  });

  // 设置窗口 IPC：版本与偏好读取、自动下载开关、跳过版本管理、手动检查、更新选择弹窗
  ipcMain.handle('schedule-settings-get', () => settingsData());
  ipcMain.handle('schedule-settings-autodownload', (_e, enabled) => {
    cfg.autoDownload = !!enabled;
    saveConfigPatch({ autoDownload: cfg.autoDownload });
    if (updaterRef) updaterRef.autoDownload = cfg.autoDownload;
    return { ok: true };
  });
  ipcMain.handle('schedule-settings-theme', (_e, theme) => {
    if (!['salt', 'sugar', 'vinegar', 'zzz'].includes(theme)) return { ok: false };
    cfg.theme = theme;
    saveConfigPatch({ theme });
    return { ok: true, theme };
  });
  ipcMain.handle('schedule-settings-clear-skip', () => {
    cfg.skippedVersion = '';
    saveConfigPatch({ skippedVersion: '' });
    return { ok: true };
  });
  ipcMain.handle('schedule-settings-check', () => { manualCheckForUpdates(); return { ok: true }; });
  ipcMain.handle('schedule-settings-update-now', (_e, version) => {
    if (updateState.status === 'available' && updateState.version === version) {
      promptUpdateAvailable({ version });
    }
    return { ok: true };
  });

  // E2E 钩子：SCHEDULE_E2E_SETTINGS=1 时只开设置窗口，加载完成后把设置数据写入结果文件
  if (process.env.SCHEDULE_E2E_SETTINGS) {
    openSettings();
    const resultPath = process.env.SCHEDULE_E2E_RESULT || path.join(app.getPath('temp'), 'schedule-e2e.json');
    settingsWin.webContents.on('did-finish-load', () => {
      try { fs.writeFileSync(resultPath, JSON.stringify({ ok: true, settings: settingsData() })); } catch { }
      app.quit();
    });
    return;
  }

  createWindow();
  if (!process.env.SCHEDULE_E2E) {
    createTray();
    globalShortcut.register(cfg.shortcut, () => {
      if (!win) return;
      win.isVisible() && win.isFocused() ? win.hide() : (win.show(), win.focus());
    });
    setupAutoUpdater();
  }

  // scheduleai:// 协议注册 + 深链（邮箱登录接力；安装包 NSIS 也会注册，这里兜底 dev 场景）
  if (!process.env.SCHEDULE_E2E) app.setAsDefaultProtocolClient('scheduleai');
  app.on('second-instance', (_e, argv) => {
    const u = scheduleaiUrlFromArgv(argv);
    if (u) handleScheduleaiUrl(u);
    if (win) { win.show(); win.focus(); }
  });
  // 冷启动即带深链（应用未运行时点邮件链接）：argv 末位是 URL
  const coldUrl = scheduleaiUrlFromArgv(process.argv);
  if (coldUrl) handleScheduleaiUrl(coldUrl);

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin' && quitting) app.quit(); });
