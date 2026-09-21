// 公开下载页：/download —— 网页端提供 Windows 桌面端 + Android 双端安装包；
// Electron 壳内（UA 含 Electron）只显示 Android 卡片 + 二维码（桌面端不需要自己的安装包）
// middleware 已放行（新用户/老客户端迁移场景需要未登录可达；安装包源 /desktop-updates/ 本就免鉴权）
import { promises as fs } from 'fs';
import path from 'path';
import { headers as nextHeaders } from 'next/headers';
import { parseLatestYml, formatBytes, buildDownloadHref } from '../../lib/downloadFeed';

export const dynamic = 'force-dynamic';

// 服务器：/opt/schedule-ai/desktop-updates（由 SYNC_DATA_DIR=/opt/schedule-ai/data/sync 推导上上级）；
// 本地 dev 通常无此目录 → 页面显示「暂无安装包」
const UPDATES_DIR = process.env.DESKTOP_UPDATES_DIR
  || (process.env.SYNC_DATA_DIR
    ? path.join(path.dirname(path.dirname(process.env.SYNC_DATA_DIR)), 'desktop-updates')
    : path.join(process.cwd(), 'desktop-updates'));

async function readLatestMeta() {
  try {
    return parseLatestYml(await fs.readFile(path.join(UPDATES_DIR, 'latest.yml'), 'utf8'));
  } catch {
    return null;
  }
}

// Android：正式包（scheduleai.apk + latest-android.json，应用内自更新）优先；
// 缺失时回退调试包（scheduleai-debug.apk）
const ANDROID_APK = 'scheduleai.apk';
const ANDROID_DEBUG_APK = 'scheduleai-debug.apk';
async function readAndroidMeta() {
  try {
    const feed = JSON.parse(await fs.readFile(path.join(UPDATES_DIR, 'latest-android.json'), 'utf8'));
    const size = (await fs.stat(path.join(UPDATES_DIR, ANDROID_APK))).size;
    return { version: feed.versionName || null, notes: feed.notes || null, size, file: ANDROID_APK, release: true };
  } catch { /* 落到调试包 */ }
  try {
    const size = (await fs.stat(path.join(UPDATES_DIR, ANDROID_DEBUG_APK))).size;
    return { version: null, notes: null, size, file: ANDROID_DEBUG_APK, release: false };
  } catch {
    return null;
  }
}

const card = {
  background: 'var(--bg-card)', border: '1px solid var(--border-color)',
  borderRadius: '1rem', padding: '1.5rem', boxShadow: 'var(--shadow-card)',
  marginBottom: '1rem',
};
const kicker = {
  fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.14em',
  textTransform: 'uppercase', color: 'var(--accent-primary)', margin: '0 0 0.375rem',
};
const cardTitle = {
  fontFamily: 'var(--font-display)', fontSize: '1.25rem', fontWeight: 700,
  color: 'var(--text-primary)', margin: '0 0 0.75rem',
};
const muted = { color: 'var(--text-muted)', fontSize: '0.75rem', lineHeight: 1.7, margin: 0 };
// 主要跳转按钮（渐变主按钮 / 描边次按钮共用结构）
const jumpButton = {
  display: 'block', textAlign: 'center', textDecoration: 'none',
  borderRadius: '0.625rem', padding: '0.75rem 1rem',
  fontSize: '0.9375rem', fontWeight: 600,
};

export default async function DownloadPage() {
  const meta = await readLatestMeta();
  const apk = await readAndroidMeta();
  // 桌面端（Electron 壳）：只给 Android 安装包 + 二维码（自己的安装包对自己无意义，不给 Windows 链接）；
  // 网页/移动端：双端都展示
  const ua = nextHeaders().get('user-agent') || '';
  const desktop = /Electron/i.test(ua);

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--bg-primary)', padding: '1.5rem',
    }}>
      <div style={{ width: '100%', maxWidth: '26rem' }}>
        <div className="animate-fade-in-up" style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <p style={kicker}>Schedule AI · 下载</p>
          <h1 className="page-title" style={{
            fontFamily: 'var(--font-display)', fontSize: '2rem', fontWeight: 700,
            color: 'var(--text-primary)', margin: 0, letterSpacing: '-0.01em', lineHeight: 1.2,
          }}>日程志 · 各端安装</h1>
        </div>

        {/* Windows 桌面端（网页端展示；Electron 壳内隐藏 —— 壳已是最新版） */}
        {!desktop && (
        <div className="animate-fade-in-up stagger-1" style={card}>
          <div className="st-accent" style={{
            height: '3px', background: 'var(--accent-gradient)',
            borderRadius: '2px', marginBottom: '1rem',
          }} />
          <p style={kicker}>Windows 桌面端</p>
          <h2 style={cardTitle}>{meta ? `v${meta.version}` : '暂无安装包'}</h2>
          {meta ? (
            <>
              <p style={{ ...muted, marginBottom: '1rem' }}>
                {formatBytes(meta.size)}{meta.releaseDate ? ` · 发布于 ${meta.releaseDate.slice(0, 10)}` : ''}
                　·　安装一次后自动升级
              </p>
              <a href={buildDownloadHref(meta.path)} style={{
                ...jumpButton,
                background: 'var(--accent-gradient)', color: 'var(--text-inverse)', marginBottom: '0.875rem',
              }}>
                下载安装包（.exe）
              </a>
              <p style={muted}>
                未做代码签名：SmartScreen 提示「未知发布者」属预期，点「更多信息 → 仍要运行」即可。
                托盘常驻，Ctrl+Shift+K 全局唤起。
              </p>
            </>
          ) : (
            <p style={muted}>安装包元数据不可用，请稍后再来或直接使用网页版。</p>
          )}
        </div>
        )}

        {/* Android */}
        <div className={`animate-fade-in-up ${desktop ? 'stagger-1' : 'stagger-2'}`} style={card}>
          <p style={kicker}>Android</p>
          <h2 style={cardTitle}>{apk ? `原生 App${apk.version ? ` · v${apk.version}` : ' · 体验版'}` : '原生 App 开发中'}</h2>
          {apk ? (
            <>
              <p style={{ ...muted, marginBottom: '1rem' }}>
                {formatBytes(apk.size)} · {apk.release
                  ? '正式签名，支持应用内一键更新'
                  : '调试签名（安装时允许「未知来源」）'}
                　·　登录、今日日程、打卡双向同步{apk.notes ? `　·　${apk.notes}` : ''}
              </p>
              {/* 二维码：手机扫码直接下载（生成自 public/qr-android-apk.svg，QR 内容为 APK 直链） */}
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '0.875rem' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/qr-android-apk.svg" alt="安卓安装包二维码"
                  width={184} height={184}
                  style={{ display: 'block', width: '11.5rem', height: '11.5rem',
                    background: '#fff', padding: '0.5rem', borderRadius: '0.5rem',
                    border: '1px solid var(--border-color)' }}
                />
              </div>
              <a href={buildDownloadHref(apk.file)} style={{
                ...jumpButton,
                background: 'var(--bg-card)', color: 'var(--text-primary)',
                border: '1px solid var(--border-color)', marginBottom: '0.875rem',
              }}>
                下载安装包（.apk）
              </a>
              <p style={muted}>
                {apk.release
                  ? '手机扫码或点上方按钮即可安装。装过 v0.3.0 调试包的手机请先卸载再装（签名更换只此一次），之后更新在 App 内一键完成。'
                  : '手机可登录账号使用，日程与打卡自动同步。'}
              </p>
            </>
          ) : (
            <p style={muted}>
              Kotlin 原生客户端（含桌面小组件）已在路上。当前建议：网页版添加到主屏幕使用。
            </p>
          )}
        </div>

        {/* Agent 接入（MCP / 命令行）：让用户的 AI Agent 直接控制日程；Electron 壳内不显示 */}
        {!desktop && (
        <div className={`animate-fade-in-up stagger-3`} style={card}>
          <p style={kicker}>Agent 接入 · MCP / 命令行</p>
          <h2 style={cardTitle}>让 AI 助手直接管理你的日程</h2>
          <p style={{ ...muted, marginBottom: '0.875rem' }}>
            把日程志接进 ZCode、Claude 等 Agent：查日程、打卡、加任务、AI 生成安排，
            数据与网页 / App 实时同步。
          </p>
          <pre style={{
            background: 'var(--bg-card)', color: 'var(--text-primary)',
            border: '1px solid var(--border-color)', borderRadius: '0.625rem',
            padding: '0.875rem 1rem', fontSize: '0.75rem', lineHeight: 1.8,
            overflowX: 'auto', margin: '0 0 0.875rem', fontFamily: 'var(--font-mono)',
          }}>{`# 安装并登录（浏览器点一下授权）
npm install -g scheduleai-cli
scheduleai login
scheduleai day        # 看今天的安排

# Agent 的 MCP 配置（ZCode / Claude 通用）
{
  "mcpServers": {
    "scheduleai": {
      "command": "npx",
      "args": ["-y", "-p", "scheduleai-cli", "scheduleai-mcp"]
    }
  }
}`}</pre>
          <p style={muted}>
            token 只存本机 ~/.scheduleai/；网页版账号菜单可随时撤销设备登录。
          </p>
        </div>
        )}

        {/* 跳转按钮：直接进网页版 */}
        <div className={`animate-fade-in-up ${desktop ? 'stagger-2' : 'stagger-3'}`} style={{ marginTop: '0.5rem' }}>
          <a href="/" style={{
            ...jumpButton,
            background: 'var(--bg-card)', color: 'var(--accent-primary)',
            border: '1px solid var(--accent-primary)',
          }}>
            跳转网页版，立即使用 →
          </a>
          <p style={{ ...muted, textAlign: 'center', marginTop: '0.75rem' }}>
            不想装客户端？网页版登录后数据自动同步；但提醒仅页面打开时送达、不支持断网离线打开，也没有桌面小组件。
          </p>
        </div>
      </div>
    </div>
  );
}
