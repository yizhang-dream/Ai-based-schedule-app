// 预加载脚本：只暴露最小的桌面能力标识、登录桥与设置桥，不开 node 权限
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scheduleDesktop', {
  isDesktop: true,
  platform: process.platform,
  // 登录页专用：提交凭据 → 主进程保存并注入 Basic Auth 后导航到站点
  login: (username, password) => ipcRenderer.invoke('schedule-login', username, password),
  // 设置窗口专用：版本信息 / 更新偏好 / 手动检查 / 状态推送
  settings: {
    get: () => ipcRenderer.invoke('schedule-settings-get'),
    setAutoDownload: (enabled) => ipcRenderer.invoke('schedule-settings-autodownload', !!enabled),
    setTheme: (theme) => ipcRenderer.invoke('schedule-settings-theme', theme),
    clearSkip: () => ipcRenderer.invoke('schedule-settings-clear-skip'),
    checkUpdate: () => ipcRenderer.invoke('schedule-settings-check'),
    promptUpdate: (version) => ipcRenderer.invoke('schedule-settings-update-now', version),
    onUpdateStatus: (cb) => ipcRenderer.on('schedule-update-status', (_e, s) => cb(s)),
  },
});
