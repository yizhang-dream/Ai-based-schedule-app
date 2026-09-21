// iOS 体验对齐 Chrome 网页端（2026-09-08 打开路径评审 P2）回归：
//   1. iOS 键盘适配（lib/keyboardFix.js）：interactiveWidget=resizes-content 是 Chromium 专属，
//      iOS 需 visualViewport 监听（聚焦滚入视野 + --kb-height 变量供弹窗收缩/底栏抬升）
//   2. iOS 聚焦字号守卫（globals.css）：聚焦字号 <16px 时 Safari 强制缩放视口
//   3. ITP 清存储问卷闪回门控（page.js profileGate）
// 组件/样式无渲染测试设施，沿用项目惯例做源码级静态断言（同 test_review_fixes F5）。
// 用法: node test/test_ios_compat.mjs
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEsModule, t, report } from './loadlib.mjs';

const read = (p) => readFileSync(resolve(p), 'utf8');

// ── keyboardFix.js 模块契约 ──
const kf = loadEsModule('./src/lib/keyboardFix.js', ['startKeyboardFix']);
t('keyboardFix 导出 startKeyboardFix', typeof kf.startKeyboardFix === 'function');
t('keyboardFix 幂等（node 环境无 window 直接返回不抛）', (() => {
  try { kf.startKeyboardFix(); kf.startKeyboardFix(); return true; } catch { return false; }
})());

const kfSrc = read('./src/lib/keyboardFix.js');
t('监听 visualViewport（iOS 键盘唯一信号源）', kfSrc.includes('window.visualViewport'));
t('iOS 门槛：UA 判定 + iPadOS 13+ Mac 伪装识别', /iP\(hone\|ad\|od\)/.test(kfSrc) && kfSrc.includes("'MacIntel'") && kfSrc.includes('maxTouchPoints'));
t('非 iOS 直接退出（Android 走 resizes-content 已对齐）', /if \(!isIOS\) return;/.test(kfSrc));
t('维护 --kb-height CSS 变量', kfSrc.includes('--kb-height'));
t('键盘遮挡有阈值防小幅视口抖动', /covered > 120/.test(kfSrc));
t('聚焦元素滚入可视区（scrollIntoView + 降级）', kfSrc.includes("scrollIntoView({ block: 'center', behavior: 'smooth' })") && kfSrc.includes('el.scrollIntoView()'));
t('键盘已开时切换输入框有 focusin 补偿', kfSrc.includes("addEventListener('focusin'"));

// ── 接线与消费方 ──
const swrSrc = read('./src/components/ServiceWorkerRegister.jsx');
t('ServiceWorkerRegister 全局拉起 keyboardFix', swrSrc.includes("import { startKeyboardFix } from '../lib/keyboardFix'") && swrSrc.includes('startKeyboardFix();'));
t('SW 更新条随键盘抬升（bottom 用 --kb-height）', /bottom:\s*'var\(--kb-height, 0px\)'/.test(swrSrc));

const rulesSrc = read('./src/components/RulesEditor.jsx');
t('规则编辑器卡片高度随键盘收缩', rulesSrc.includes("calc(100vh - 2rem - var(--kb-height, 0px))"));
const icsSrc = read('./src/components/IcsImportDialog.jsx');
t('ICS 导入弹窗卡片高度随键盘收缩', icsSrc.includes('calc(85vh - var(--kb-height, 0px))'));

// ── globals.css 聚焦字号守卫（防 iOS 聚焦缩放视口）──
const cssSrc = read('./src/app/globals.css');
t('iOS-only @supports 探测（-webkit-touch-callout）', cssSrc.includes('@supports (-webkit-touch-callout: none)'));
t('可编辑元素字号抬到 16px 起并压过内联样式（!important）', /@supports \(-webkit-touch-callout: none\)[\s\S]{0,200}font-size: max\(16px, 1em\) !important;/.test(cssSrc));

// ── page.js 问卷闪回门控（ITP 清存储兜底）──
const pageSrc = read('./src/app/page.js');
t('profileGate 状态存在', pageSrc.includes('const [profileGate, setProfileGate] = useState(true);'));
t('门控有 1.2s 兜底超时（离线重试不让新用户久等）', /setTimeout\(\(\) => setProfileGate\(false\), 1200\)/.test(pageSrc));
t('首次 pull 落定即释放门控（then + catch 两路）', (pageSrc.match(/setProfileGate\(false\)/g) || []).length >= 4);
t('问卷渲染被门控包裹（Syncing 占位 + profileGate 三元）', pageSrc.includes('Syncing · 正在取回你的安排…') && /profileGate \?/.test(pageSrc) && pageSrc.includes('<HabitOnboarding'));

report();
