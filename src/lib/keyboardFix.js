// iOS 键盘适配（2026-09-08 打开路径评审 P2 #4）：viewport meta 的
// interactiveWidget: 'resizes-content' 是 Chromium/Android 专属，iOS WebKit 忽略——
// 键盘弹出是「覆盖 + 平移 visual viewport」，布局视口不变，聚焦输入框的下半段和
// 底部固定元素会被键盘盖住（standalone PWA 里尤其明显）。
// 仅 iOS 生效（Android 走 resizes-content 已与 Chrome 一致），做两件事：
// 1. 键盘弹出/聚焦切换时，把聚焦的可编辑元素滚到可视区中部（scrollIntoView 会链式
//    处理弹窗内部滚动容器；block:'center' 保证落点在键盘上方）；
// 2. 维护根节点 CSS 变量 --kb-height = 键盘遮挡高度，消费方：
//    - RulesEditor / IcsImportDialog 卡片 maxHeight 减去它 → 键盘弹出时卡片收缩、
//      内部滚动区接管，聚焦元素可滚入可视区；
//    - SW 更新条 bottom 抬升，不被键盘盖住。
// 模块级单例幂等（同 startReminderEngine 的全局启动模式，由 ServiceWorkerRegister 拉起）。
let started = false;

export function startKeyboardFix() {
  if (started || typeof window === 'undefined' || !window.visualViewport) return;
  const ua = navigator.userAgent || '';
  // iPadOS 13+ 伪装 Mac（platform=MacIntel），用多点触控识别
  const isIOS = /iP(hone|ad|od)/.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return;
  started = true;

  const vv = window.visualViewport;
  const isEditable = (el) => !!el && (
    el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
  );
  let kbHeight = 0;

  const revealActive = () => {
    const el = document.activeElement;
    if (!isEditable(el)) return;
    // 等 iOS 完成自身的聚焦滚动后再校正；弹窗内部滚动容器由 scrollIntoView 链式处理
    setTimeout(() => {
      try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      catch (e) { try { el.scrollIntoView(); } catch (e2) { /* ignore */ } }
    }, 80);
  };

  vv.addEventListener('resize', () => {
    const covered = Math.max(0, window.innerHeight - vv.height);
    // 阈值：只把明显的键盘遮挡算数（工具栏收起等小幅视口变化不触发布局抖动）
    kbHeight = covered > 120 ? covered : 0;
    document.documentElement.style.setProperty(
      '--kb-height', kbHeight > 0 ? `${Math.round(kbHeight)}px` : '0px'
    );
    if (kbHeight > 0) revealActive();
  });
  // 键盘已开时在输入框间切换：resize 不再触发，focusin 补一次校正
  window.addEventListener('focusin', () => { if (kbHeight > 0) revealActive(); });
}
