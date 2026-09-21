import React, { useState, useEffect, useRef } from 'react';
import { DRAG_THRESHOLD_PX, LONG_PRESS_MS, LONG_PRESS_CANCEL_PX } from './shared';

// 贴纸小片的 pointer 拖拽 hook（W3：HTML5 DnD 触屏浏览器完全不触发，手机上月视图/任务栏
// 「移动到别的天」无路径）。落点 = document.elementFromPoint 最近 [data-day]，复用 overKey 高亮。
export function useChipDrag({ onMoveSticker }) {
  const [drag, setDrag] = useState(null);   // 激活后的拖拽态 { sticker, fromKey, copy }
  const dragRef = useRef(null);
  const pendingRef = useRef(null);          // pointerdown 原料（未过阈值不进拖拽态）
  const timerRef = useRef(null);
  const [ghost, setGhost] = useState(null); // 指针视口坐标（ghost 跟随）
  const [overKey, setOverKeyState] = useState(null);
  const overRef = useRef(null);
  const suppressClickRef = useRef(false);   // 拖完吞掉合成 click（mouse down/up 同元素必出 click）

  const clearPending = () => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    pendingRef.current = null;
  };
  // 幂等：overRef 判等后再 setState——外部调用处若读闭包 state 自行比较会吃到旧值（渲染滞后），
  // 统一收进来，调用处直接 setOverKey(k) 即可
  const setOverKey = (k) => {
    if (overRef.current === k) return;
    overRef.current = k;
    setOverKeyState(k);
  };
  const reset = () => {
    clearPending();
    dragRef.current = null;
    setOverKey(null);
    setDrag(null);
    setGhost(null);
  };
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []); // 卸载清定时器

  const activate = (p, e) => {
    const d = { sticker: p.sticker, fromKey: p.fromKey, copy: !!(e.altKey || e.ctrlKey), pointerId: p.pointerId };
    clearPending();
    dragRef.current = d;
    setDrag(d);
    setGhost({ x: p.lastX, y: p.lastY });
    // touch 跳过显式捕获：触屏自带隐式捕获（down 目标元素），iOS 对手势中再显式 capture
    // 可能发 pointercancel 掐死手势；mouse/pen 无隐式捕获，保持显式
    if (p.pointerType !== 'touch') { try { p.sourceEl.setPointerCapture?.(p.pointerId); } catch { /* 旧内核忽略 */ } }
    if (p.pointerType === 'touch') navigator.vibrate?.(10); // 长按激活的触觉确认
  };

  const onChipPointerDown = (e, st, fromKey) => {
    if (!onMoveSticker) return; // 无移动能力的调用方（日视图迷你月历）：贴纸纯点选，不进拖拽
    if (e.pointerType === 'mouse' && e.button !== 0) return; // 仅左键（操作钮另有 stopPropagation 拦截）
    suppressClickRef.current = false;
    const p = {
      sticker: st, fromKey, pointerId: e.pointerId, pointerType: e.pointerType,
      startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY,
      sourceEl: e.currentTarget,
    };
    pendingRef.current = p;
    // touch 跳过显式捕获（隐式捕获已覆盖；理由同 activate）——mouse/pen 保持
    if (e.pointerType !== 'touch') { try { e.currentTarget.setPointerCapture?.(p.pointerId); } catch { /* 旧内核忽略 */ } }
    if (e.pointerType === 'touch') {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (pendingRef.current === p) activate(p, { altKey: false, ctrlKey: false });
      }, LONG_PRESS_MS);
    }
  };

  const onChipPointerMove = (e) => {
    if (!pendingRef.current && !dragRef.current) return;
    // pointerId 路由：只跟随发起手势的指针，第二根手指/无关指针的事件不串线
    if (pendingRef.current && e.pointerId !== pendingRef.current.pointerId) return;
    if (!pendingRef.current && dragRef.current && e.pointerId !== dragRef.current.pointerId) return;
    const p = pendingRef.current;
    if (p) {
      p.lastX = e.clientX; p.lastY = e.clientY;
      const dist = Math.hypot(e.clientX - p.startX, e.clientY - p.startY);
      if (p.pointerType === 'touch') {
        if (dist > LONG_PRESS_CANCEL_PX) clearPending(); // 长按前移动 = 滚动意图，取消
        return;
      }
      if (dist < DRAG_THRESHOLD_PX) return;
      activate(p, e); // mouse/pen：位移过阈值即拖拽
    }
    const d = dragRef.current;
    if (!d) return;
    // Alt/Ctrl 全程采样：每次 move 重读修饰键，拖拽中随时切移动/复制
    const copy = !!(e.altKey || e.ctrlKey);
    setGhost({ x: e.clientX, y: e.clientY });
    if (copy !== d.copy) { const nd = { ...d, copy }; dragRef.current = nd; setDrag(nd); }
    const el = document.elementFromPoint?.(e.clientX, e.clientY);
    const key = el?.closest?.('[data-day]')?.getAttribute('data-day') || null;
    if (key !== overRef.current) setOverKey(key);
  };

  const onChipPointerUp = (e) => {
    const active = pendingRef.current || dragRef.current;
    if (active && e.pointerId !== active.pointerId) return; // 非发起指针的 up 不路由
    const d = dragRef.current;
    const target = overRef.current;
    if (!d) { reset(); return; } // 未激活（没过阈值/长按）：还原成普通点选
    reset();
    suppressClickRef.current = true; // 激活过的拖拽一律吞掉后续合成 click
    if (!target || target === d.fromKey) return; // 无落点/落回原天：静默取消
    onMoveSticker(d.fromKey, d.sticker, target, null, d.copy ? 'copy' : 'move');
  };

  const onChipPointerCancel = (e) => {
    const active = pendingRef.current || dragRef.current;
    if (active && e.pointerId !== active.pointerId) return; // 非发起指针的 cancel 不路由
    reset(); // 系统打断（来电/手势竞争）：一律静默清理
  };

  // 贴纸 props 工厂：onClick 首行检查 suppress（拖拽后的合成 click 不当点选）
  const chipProps = (st, fromKey, onToggleSelect) => ({
    onPointerDown: (e) => onChipPointerDown(e, st, fromKey),
    onPointerMove: onChipPointerMove,
    onPointerUp: onChipPointerUp,
    onPointerCancel: onChipPointerCancel,
    onClick: (e) => {
      e.stopPropagation();
      if (suppressClickRef.current) { suppressClickRef.current = false; return; }
      onToggleSelect?.();
    },
  });

  return { drag, ghost, overKey, setOverKey, chipProps };
}
