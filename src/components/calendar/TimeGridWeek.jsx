import React, { useState, useEffect, useRef } from 'react';
import { ClipboardPaste, Trash2 } from 'lucide-react';
import { WEEK_CN, PX_PER_HOUR, SNAP_MIN, RESIZE_HOT_PX, CROSSAXIS_ESCAPE, DRAG_THRESHOLD_PX, LONG_PRESS_MS, LONG_PRESS_CANCEL_PX, dayHeadStyle, stickerActBtn, startOfWeek, addDays, sameDay } from './shared';
import { DragGhost } from './DragGhost';
import { StickerChip } from './StickerChip';
import { useChipDrag } from './useChipDrag';
import { dayString } from '../../lib/export';
import { stickersOfRecord, minToHHMM, resizeSlotEdge, countSlotConflicts, findNextFreeSlot } from '../../lib/editing';

// ── 周视图：Google Calendar 式时间轴网格 ──
// 列 = 天；时段贴纸纵向位置 = 开始时间、高度 = 时长；拖动贴纸：纵向改时间（15 分钟吸附）、横向跨列改天；
// 落点即锁定时间点（时间不变原则的反向操作：拖到哪就是哪）。任务（无时间概念）在列顶任务栏跨天拖拽/复制。
export function TimeGridWeek({ anchor, byDay, selectedDay, onSelectDay, onMoveSticker, onCopySticker, onDeleteSticker, hasClipboard, onPasteToDay }) {
  const today = new Date();
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const start = startOfWeek(anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const dayKeys = days.map(dayString);

  const gridRef = useRef(null);
  const colRefs = useRef([]);
  // 贴纸小片 pointer 拖拽（任务栏）：overKey 同时供任务栏/时间列/块拖拽落点高亮共用
  const chipDrag = useChipDrag({ onMoveSticker });
  // 拖拽态：mode 'move'（整体拖动）/ 'resize'（上下缘拖拽改时长）。
  // move：sticker / fromKey / dur(时长分钟) / grab(按点相对块顶的分钟偏移) / toKey / startMin(预览开始) /
  //   mapAxisStart(激活时冻结的轴起点，防预览撑轴后指针↔分钟映射漂移)；
  // resize：edge('top'|'bottom') + mapAxisStart(同上)；
  // 两种模式都显式带 endMin 预览（move 时 = startMin + dur）。
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  // W4：move 模式 pointerdown 只记 pending（含 grab 原料），过阈值/长按才激活——
  // 触摸在贴纸上起手的滚动意图不再被劫持成拖拽、轻微抖动不再真 commit；resize 保持按下即激活
  const movePendingRef = useRef(null);
  const moveTimerRef = useRef(null);
  const suppressClickRef = useRef(false); // 拖完吞掉合成 click（mouse down/up 同元素必出 click）
  const clearMovePending = () => {
    if (moveTimerRef.current) { clearTimeout(moveTimerRef.current); moveTimerRef.current = null; }
    movePendingRef.current = null;
  };
  useEffect(() => () => { if (moveTimerRef.current) clearTimeout(moveTimerRef.current); }, []);
  // 点选的贴纸（触屏等价路径：点一下时段块/任务贴纸显现删除钮 + resize 手柄）——V3 评审
  const [selectedSticker, setSelectedSticker] = useState(null);
  const toggleSticker = (key) => setSelectedSticker(k => (k === key ? null : key));
  // 拖拽落点冲突三选（2026-09-10 裁定）：move/copy 落点与目标天既有时段重叠时先弹面板，
  // 不写入（旧流程先写再 toast，用户只能再拖）。顺延=找下一个空档 / 仍然放入=带重叠 toast 落库 / 取消=不写。
  // pendingDrop 结构 = 拖拽态 d + { conflicts, freeStart }；ghost 预览复用 drag state（ghost:true 半透明不可交互）。
  const [pendingDrop, setPendingDropState] = useState(null);
  const pendingDropRef = useRef(null);
  const panelRef = useRef(null);
  const setPendingDrop = (pd) => { pendingDropRef.current = pd; setPendingDropState(pd); };
  const slotsOfDay = (dayKey) => {
    const rec = byDay.get(dayKey);
    return (rec ? stickersOfRecord(rec) : []).filter(st => st.kind === 'slot' && st.startMin != null && st.endMin != null);
  };

  // 轴范围：覆盖本周全部时段，上下各留 1 小时，钳制 0:00-24:00
  let axisStart = 6 * 60;
  let axisEnd = 23 * 60;
  const weekSlots = [];
  for (const key of dayKeys) {
    const rec = byDay.get(key);
    for (const st of (rec ? stickersOfRecord(rec) : [])) {
      if (st.kind === 'slot' && st.startMin != null && st.endMin != null) weekSlots.push(st);
    }
  }
  if (weekSlots.length) {
    axisStart = Math.max(0, Math.min(axisStart, Math.floor(Math.min(...weekSlots.map(s => s.startMin)) / 60) * 60 - 60));
    axisEnd = Math.min(24 * 60, Math.ceil(Math.max(...weekSlots.map(s => s.endMin)) / 60) * 60 + 60);
  }
  // 拖拽预览时时间轴自动扩展（floor/ceil 到整点；硬底 0:00 硬顶 24:00）。
  // W4 起 move 也扩展：startMin 钳制放宽到 [0, 1440-dur] 后块可拖到轴外，预览轴跟随，
  // 指针映射用激活时冻结的 mapAxisStart（见 clientYToMin 调用点），不随轴漂移。
  // 刻度/列高/时刻线全部从 axisStart/axisEnd 派生，自动跟随。
  if (drag && (drag.mode === 'resize' || drag.mode === 'move')) {
    axisStart = Math.max(0, Math.min(axisStart, Math.floor(Math.min(drag.startMin, drag.endMin) / 60) * 60));
    axisEnd = Math.min(24 * 60, Math.max(axisEnd, Math.ceil(Math.max(drag.startMin, drag.endMin) / 60) * 60));
  }
  const pxPerMin = PX_PER_HOUR / 60;
  const axisHeight = (axisEnd - axisStart) * pxPerMin;
  const hours = [];
  for (let m = axisStart; m < axisEnd; m += 60) hours.push(m);

  // clientY → 内容分钟数（统一映射入口）。必须加 grid.scrollTop：网格是 maxHeight:70vh +
  // overflowY:auto 的滚动容器，getBoundingClientRect().top 只是容器视口原点，内容原点 =
  // 视口原点 + 已滚过的 scrollTop。漏加则滚动后指针分钟值偏移 scrollTop/pxPerMin
  // （100px ≈ 125 分钟）——move 拖拽因 grab 偏移两次同向抵消只表现块与指针脱节，
  // resize 是绝对映射会直接落到错的时间（2026-09-10 验收打回修复）。
  const clientYToMin = (clientY, base = axisStart) => {
    const g = gridRef.current;
    return (clientY - g.getBoundingClientRect().top + g.scrollTop) / pxPerMin + base;
  };

  // resize 热区判定（仅鼠标/笔）：指针分钟距块顶/底 ≤ HOT_PX px 当量（钳 块渲染高/3）取更近一缘
  const resizeEdgeAt = (e, st) => {
    if (st?.kind !== 'slot' || st.startMin == null || st.endMin == null) return null;
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return null;
    const hot = Math.min(RESIZE_HOT_PX, Math.max(18, (st.endMin - st.startMin) * pxPerMin) / 3);
    const pointerMin = clientYToMin(e.clientY);
    const dTop = (pointerMin - st.startMin) * pxPerMin;
    const dBottom = (st.endMin - pointerMin) * pxPerMin;
    if (dTop <= hot && dTop <= dBottom) return 'top';
    if (dBottom <= hot) return 'bottom';
    return null;
  };

  // 统一提交：move / resize 共用（resize 也走 onMoveSticker 同日改写链路，
  // ownership 漏斗/冲突 toast/PUT 上行全部复用；copy 只在 move 模式可能为真）
  const commit = (d) => {
    const changed = d.toKey !== d.fromKey || d.startMin !== d.sticker.startMin || d.endMin !== d.sticker.endMin;
    setSelectedSticker(null); // 拖完收起操作钮，避免拖拽结束的 click 误选中
    suppressClickRef.current = true;
    if (!changed) return;
    onMoveSticker(d.fromKey, { ...d.sticker, startMin: d.startMin, endMin: d.endMin }, d.toKey, d.startMin, d.copy ? 'copy' : 'move');
  };

  // move 激活（W4）：pending 过阈值/长按后进入拖拽态。grab/映射轴都在按下时冻结
  // （激活前无预览、轴不会变），激活后映射一律走 mapAxisStart，防预览撑轴后漂移。
  const activateMove = (p, e) => {
    clearMovePending();
    const grab = p.pointerMin - p.sticker.startMin; // 按点在块内的偏移（保持手感，块不跳）
    const d = {
      sticker: p.sticker, fromKey: p.fromKey, toKey: p.fromKey, mode: 'move',
      dur: p.dur, grab, mapAxisStart: p.mapAxisStart,
      startMin: p.sticker.startMin, endMin: p.sticker.endMin,
      copy: !!(e.altKey || e.ctrlKey),
      pointerId: p.pointerId, // window 级监听按 pointerId 路由（W5）
    };
    dragRef.current = d;
    setDrag(d);
    // touch 跳过显式 capture（与 useChipDrag 同一对齐：触屏有隐式捕获，手势中再显式
    // capture 在部分内核会招 pointercancel；mouse/pen 保持防滑出丢事件）
    if (p.pointerType !== 'touch') { try { p.sourceEl.setPointerCapture?.(p.pointerId); } catch { /* 旧内核忽略 */ } }
    if (p.pointerType === 'touch') navigator.vibrate?.(10); // 长按激活的触觉确认（与贴纸小片同一语言）
  };

  const onBlockPointerDown = (e, st, dayKey) => {
    if (pendingDropRef.current) return; // 三选面板打开期间禁用新拖拽（面板层已拦，双保险）
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    suppressClickRef.current = false;
    // resize 分叉：① 按在选中态手柄上（触屏路径，dataset 读缘别）；② 鼠标/笔落在上下缘热区。
    // resize 保持按下即激活（改时长是精确操作，无需防误触——W4 只给 move 加阈值）
    const handle = e.target?.closest?.('[data-resize-handle]');
    let edge = handle ? handle.dataset.resizeHandle : null;
    if (!edge) edge = resizeEdgeAt(e, st);
    if (edge) {
      // 上缘拖=改开始（结束锚定）、下缘拖=改结束（开始锚定）；边缘跟指针走，无需 grab 偏移。
      // 不与 Alt/Ctrl 复制组合。mapAxisStart 冻结按下时的轴起点：resize 预览会撑轴，
      // 若映射跟着轴走，轴每扩 1 小时指针分钟值就漂 60 分钟（边缘被推离指针）。
      const d = { sticker: st, fromKey: dayKey, toKey: dayKey, mode: 'resize', edge, mapAxisStart: axisStart, startMin: st.startMin, endMin: st.endMin, copy: false, startClientX: e.clientX, lockMove: true, pointerId: e.pointerId };
      dragRef.current = d;
      setDrag(d);
      if (e.pointerType !== 'touch') { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 旧内核忽略 */ } }
      return;
    }
    // move：只记 pending（含 grab 原料），过阈值/长按才激活。pointerdown 即捕获（mouse/pen）：
    // 快速拖动时 move 事件持续流向块，阈值判定不会因指针滑出块而丢；touch 有隐式捕获，
    // 且部分内核手势中显式 capture 会招 pointercancel——事件推进已由 window 监听接管，跳过
    const pending = {
      sticker: st, fromKey: dayKey, dur: st.endMin - st.startMin,
      pointerMin: clientYToMin(e.clientY), mapAxisStart: axisStart,
      pointerId: e.pointerId, pointerType: e.pointerType,
      startX: e.clientX, startY: e.clientY, sourceEl: e.currentTarget,
    };
    movePendingRef.current = pending;
    if (e.pointerType !== 'touch') { try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* 旧内核忽略 */ } }
    if (e.pointerType === 'touch') {
      moveTimerRef.current = setTimeout(() => {
        moveTimerRef.current = null;
        if (movePendingRef.current === pending) activateMove(pending, { altKey: false, ctrlKey: false });
      }, LONG_PRESS_MS);
    }
  };

  // ── W5 修复（触屏长按拿起后放下无效）：拖拽推进/提交从块元素迁 window 级 ──
  // 根因：跨列拖拽时源块被渲染层卸载（下方 toKey !== dayKey return null），元素卸载后
  // setPointerCapture 丢失、React 元素处理器失效，后续 pointermove/up 全部失联，手势即死。
  // window 级监听不依赖任何块元素存活；drag 态与 move pending 都记 pointerId，按 id 路由，
  // 第二根手指/无关指针的事件一律忽略。块上只保留 onPointerDown（分叉启动）与 hover 光标。

  // 拖拽推进（dragRef 活动时由 window pointermove 路由调用）：resize 上下缘 + 横向逃生阀、
  // copy Alt/Ctrl 全程采样、move 15min 吸附与 [0,1440-dur] 钳制、colRefs 列 hit-test、
  // 轴随预览扩展（映射用激活时冻结的 mapAxisStart）、网格上下缘 <48px 自动滚动。
  // 逻辑自原元素级 onBlockPointerMove 原样迁入（W5），语义不变
  const dragPointerMove = (e) => {
    let d = dragRef.current;
    if (d.mode === 'resize') {
      // 横向逃生阀：resize 拖拽中横向位移超阈值 → 切回整体 move（跨天）。
      // 旧版任意位置按下列成 move，resize 热区吞掉了抓边缘横向拖的用户——横向位移主导时
      // 用户在意图跨天，应放行 move 而非继续改时长。切回后横向分支天然处理 toKey/startMin。
      if (d.lockMove) {
        if (Math.abs(e.clientX - d.startClientX) <= CROSSAXIS_ESCAPE) {
          // 横向未超阈值：纯 resize（主方向纵向），继续改时长
          const targetMin = clientYToMin(e.clientY, d.mapAxisStart);
          const next = resizeSlotEdge(d.sticker, d.edge, targetMin);
          if (next.startMin !== d.startMin || next.endMin !== d.endMin) {
            const nd = { ...d, startMin: next.startMin, endMin: next.endMin };
            dragRef.current = nd;
            setDrag(nd);
          }
          return;
        }
        // 横向超阈值 → 切回 move；lockTime 锁定 startMin（跨天只改天，时间不漂移）。
        // mapAxisStart 沿用 resize 冻结的轴，切回后映射不得漂移
        const nd = {
          sticker: d.sticker, fromKey: d.fromKey, toKey: d.fromKey,
          mode: 'move', dur: d.endMin - d.startMin,
          grab: clientYToMin(e.clientY, d.mapAxisStart) - d.startMin,
          mapAxisStart: d.mapAxisStart,
          startMin: d.startMin, endMin: d.endMin, copy: false, lockMove: false, lockTime: true,
          pointerId: d.pointerId,
        };
        dragRef.current = nd;
        setDrag(nd);
        d = nd;
        // 落到 move 分支继续
      } else {
        // 已切到 move，落到下方 move 分支
      }
    } else if (d.lockMove) {
      return;
    }
    // Alt/Ctrl 全程采样（W4）：每次 move 重算 copy，预览浮层实时显「复制」徽标
    const copy = !!(e.altKey || e.ctrlKey);
    if (copy !== d.copy) {
      const nd = { ...d, copy };
      dragRef.current = nd;
      setDrag(nd);
      d = nd;
    }
    // 横向逃生阀切来的 move 锁定 startMin（跨天只改天，时间不漂移）；普通 move 才重算。
    // 轴钳制放宽（W4）：[0, 1440-dur]，可拖到轴外时间——预览轴随 startMin/endMin 自动扩展（上方
    // axis 计算处），指针映射用激活时冻结的 mapAxisStart，轴扩展不引起映射漂移（同 resize 模式）
    const startMin = d.lockTime ? d.startMin
      : Math.max(0, Math.min(24 * 60 - d.dur, Math.round((clientYToMin(e.clientY, d.mapAxisStart) - d.grab) / SNAP_MIN) * SNAP_MIN));
    let toKey = d.toKey;
    for (let i = 0; i < colRefs.current.length; i++) {
      const el = colRefs.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right) { toKey = dayKeys[i]; break; }
    }
    chipDrag.setOverKey(toKey); // 落点列高亮（setOverKey 已幂等，无需读闭包 state 自行比较）
    // 拖拽中边缘自动滚动（W4）：指针近可视区上/下缘按事件步进 scrollTop；
    // clientYToMin 已含 scrollTop 修正，跟随公式不变（滚动后下一事件按新原点自然映射）
    const g = gridRef.current;
    if (g) {
      const r = g.getBoundingClientRect();
      if (e.clientY < r.top + 48) g.scrollTop -= 14;
      else if (e.clientY > r.bottom - 48) g.scrollTop += 14;
    }
    if (startMin !== d.startMin || toKey !== d.toKey) {
      const nd = { ...d, startMin, toKey, endMin: startMin + d.dur };
      dragRef.current = nd;
      setDrag(nd);
    }
  };

  // 拖拽提交（dragRef 活动时由 window pointerup 路由调用）：changed 判定 + 冲突三选 setPendingDrop。
  // 逻辑自原元素级 onBlockPointerUp 原样迁入（W5），语义不变
  const dragPointerUp = () => {
    const d = dragRef.current;
    dragRef.current = null;
    clearMovePending(); // 未激活的 pending 一并清（纯点击：click 事件照常走点选）
    if (!d) { setDrag(null); return; }
    chipDrag.setOverKey(null); // 落点高亮清空
    suppressClickRef.current = true; // 激活过的拖拽一律吞掉 up 后的合成 click
    if (d.mode === 'resize') { setDrag(null); commit(d); return; } // resize 所见即所得，保持直接提交 + 重叠 toast
    const changed = d.toKey !== d.fromKey || d.startMin !== d.sticker.startMin || d.endMin !== d.sticker.endMin;
    if (!changed) { setDrag(null); setSelectedSticker(null); return; }
    // 落点三选（仅 move/copy）：与目标天既有时段重叠 → 暂存不写入，弹面板。
    // 排除规则：同日 move 排除被拖贴纸自身（原位改写）；同日 copy 不排除（复制落在源上重叠是真实的）；
    // 跨天目标天本就没有该贴纸，排除无意义传 null。
    const excludeSelf = d.toKey === d.fromKey && !d.copy ? d.sticker.id : null;
    const targetSlots = slotsOfDay(d.toKey);
    const conflicts = countSlotConflicts({ startMin: d.startMin, endMin: d.endMin }, targetSlots, excludeSelf);
    if (conflicts === 0) { setDrag(null); commit(d); return; } // 无冲突快路径，行为不变
    const freeStart = findNextFreeSlot(targetSlots, d.endMin - d.startMin, d.startMin);
    setDrag({ ...d, ghost: true }); // 预览浮层半透明渲染在预览落点，等用户三选
    setPendingDrop({ sticker: d.sticker, fromKey: d.fromKey, toKey: d.toKey, startMin: d.startMin, endMin: d.endMin, copy: d.copy, conflicts, freeStart });
  };

  // W4：系统打断（来电/手势竞争/滚动接管）——清 dragRef/drag/overKey/长按定时器，绝不残留半拖状态
  const dragPointerCancel = () => {
    dragRef.current = null;
    clearMovePending();
    chipDrag.setOverKey(null);
    setDrag(null);
  };

  // 块上保留的 onPointerMove 只做 hover 光标（非拖动态，直改 DOM 免整树重渲染）；
  // 拖拽推进/阈值判定全部走 window 级监听（W5）
  const onBlockPointerMove = (e, st) => {
    if (dragRef.current || movePendingRef.current) return; // 拖拽/待激活中：window 监听负责
    if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && e.currentTarget?.style) {
      e.currentTarget.style.cursor = resizeEdgeAt(e, st) ? 'ns-resize' : 'grab';
    }
  };

  // window 级路由：pointerId 匹配 drag → 拖拽推进/提交；匹配 pending → 阈值/长按取消；都不匹配忽略
  const onWindowPointerMove = (e) => {
    const d = dragRef.current;
    if (d) {
      if (e.pointerId !== d.pointerId) return;
      dragPointerMove(e);
      return;
    }
    const p = movePendingRef.current;
    if (!p || e.pointerId !== p.pointerId) return;
    const dist = Math.hypot(e.clientX - p.startX, e.clientY - p.startY);
    if (p.pointerType === 'touch') {
      if (dist > LONG_PRESS_CANCEL_PX) clearMovePending(); // 长按前移动 = 滚动/误触意图，取消
      return;
    }
    if (dist >= DRAG_THRESHOLD_PX) activateMove(p, e); // mouse/pen：位移过阈值激活
  };
  const onWindowPointerUp = (e) => {
    const d = dragRef.current;
    if (d) {
      if (e.pointerId === d.pointerId) dragPointerUp();
      return;
    }
    const p = movePendingRef.current;
    if (p && e.pointerId === p.pointerId) clearMovePending(); // 未激活松手 = 纯点击，click 照常走点选
  };
  const onWindowPointerCancel = (e) => {
    const d = dragRef.current;
    if (d) {
      if (e.pointerId === d.pointerId) dragPointerCancel();
      return;
    }
    const p = movePendingRef.current;
    if (p && e.pointerId === p.pointerId) clearMovePending();
  };

  // 注册即挂 window（W5）：无依赖数组 = 每次渲染重挂，闭包恒最新（dayKeys/byDay/回调吃当前渲染值），
  // 卸载时成对清理。监听不依赖任何块元素存活——跨列拖拽源块卸载后手势照常推进/提交
  useEffect(() => {
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  });

  // 三选面板：Escape / 面板外 pointerdown = 取消（window capture 阶段拦下——
  // stopPropagation 使底下块收不到事件，那次按下只做取消、不会误启动新拖拽）
  useEffect(() => {
    if (!pendingDrop) return;
    const cancel = () => { setPendingDrop(null); setDrag(null); };
    const onWinDown = (e) => {
      if (panelRef.current?.contains(e.target)) return; // 面板内交给按钮
      e.stopPropagation();
      cancel();
    };
    const onKey = (e) => { if (e.key === 'Escape') cancel(); };
    window.addEventListener('pointerdown', onWinDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onWinDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pendingDrop]);

  const taskLaneStyle = {
    minHeight: '3.25rem', maxHeight: '5.5rem', overflowY: 'auto',
    border: '1px dashed var(--border-color)', borderRadius: '0 0 0.5rem 0.5rem',
    padding: '0.25rem', display: 'flex', flexDirection: 'column', gap: '0.125rem', minWidth: 0,
  };

  return (
    <div style={{ minWidth: 0, overflowX: 'auto' }}>
      <div style={{ minWidth: '46rem' }}>
      {/* 表头：日期 + 任务粘贴按钮 */}
      <div style={{ display: 'grid', gridTemplateColumns: `2.75rem repeat(7, minmax(6rem, 1fr))` }}>
        <div />
        {days.map((d, i) => {
          const isSel = sameDay(d, selectedDay);
          const isToday = sameDay(d, today);
          const dayKey = dayKeys[i];
          return (
            <div key={dayKey} style={{ textAlign: 'center', padding: '0.25rem 0.125rem' }}>
              <button
                onClick={() => onSelectDay(d)}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', gap: 0, width: '100%', padding: '0.125rem',
                  color: isToday ? 'var(--accent-primary)' : 'var(--text-primary)',
                  fontWeight: isToday || isSel ? 700 : 500,
                }}
              >
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.875rem' }}>{d.getDate()}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.5625rem', letterSpacing: '0.1em', color: isToday ? 'var(--accent-primary)' : 'var(--text-muted)' }}>{WEEK_CN[i]}</span>
              </button>
              {hasClipboard && (
                <button
                  onClick={(e) => { e.stopPropagation(); onPasteToDay(dayKey); }}
                  title={`粘贴到 ${WEEK_CN[i]}`}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-primary)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: '0.1875rem', borderRadius: '0.375rem' }}
                >
                  <ClipboardPaste style={{ width: '0.8125rem', height: '0.8125rem' }} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* 任务栏（无时间概念的打卡任务）：跨天拖拽（pointer，触屏长按）/ 复制粘贴 */}
      <div style={{ display: 'grid', gridTemplateColumns: `2.75rem repeat(7, minmax(6rem, 1fr))`, gap: '0 0.25rem', marginBottom: '0.375rem' }}>
        <div style={dayHeadStyle}>任务</div>
        {days.map((d, i) => {
          const dayKey = dayKeys[i];
          const rec = byDay.get(dayKey);
          const tasks = (rec ? stickersOfRecord(rec) : []).filter(st => st.kind === 'task');
          const isOver = chipDrag.overKey === dayKey;
          return (
            <div
              key={dayKey}
              data-day={dayKey}
              style={{ ...taskLaneStyle, borderColor: isOver ? 'var(--accent-primary)' : 'var(--border-color)', background: isOver ? 'var(--accent-soft)' : 'transparent' }}
              onClick={() => onSelectDay(d)}
            >
              {tasks.map(st => {
                const sKey = `${dayKey}:${st.kind}:${st.id}`;
                return <StickerChip key={`${st.kind}-${st.id}`} st={st} onCopy={onCopySticker} onDelete={onDeleteSticker} fromKey={dayKey}
                  selected={selectedSticker === sKey}
                  chipProps={chipDrag.chipProps(st, dayKey, () => toggleSticker(sKey))} />;
              })}
            </div>
          );
        })}
      </div>

      {/* 时间轴网格 */}
      <div
        ref={gridRef}
        style={{
          display: 'grid', gridTemplateColumns: `2.75rem repeat(7, minmax(6rem, 1fr))`, gap: '0 0.25rem',
          maxHeight: '70vh', overflowY: 'auto', border: '1px solid var(--border-color)', borderRadius: '0.75rem',
          background: 'var(--bg-card)', position: 'relative',
        }}
      >
        {/* 时刻刻度列 */}
        <div style={{ position: 'relative' }}>
          {hours.map(m => (
            <div key={m} style={{
              height: PX_PER_HOUR, fontFamily: 'var(--font-mono)', fontSize: '0.5625rem',
              color: 'var(--text-muted)', textAlign: 'right', paddingRight: '0.25rem',
              transform: 'translateY(-0.3rem)', borderTop: '1px solid var(--border-color)',
            }}>{minToHHMM(m)}</div>
          ))}
        </div>
        {/* 7 天列 */}
        {days.map((d, i) => {
          const dayKey = dayKeys[i];
          const isToday = sameDay(d, today);
          const isOver = chipDrag.overKey === dayKey; // 落点高亮（任务栏 chip 拖拽 + 块 move 拖拽共用）
          const rec = byDay.get(dayKey);
          const slots = (rec ? stickersOfRecord(rec) : []).filter(st => st.kind === 'slot' && st.startMin != null);
          return (
            <div
              key={dayKey}
              ref={(el) => { colRefs.current[i] = el; }}
              data-day={dayKey}
              style={{
                position: 'relative', height: axisHeight,
                borderLeft: i === 0 ? 'none' : '1px solid var(--border-color)',
                background: isOver ? 'var(--accent-soft)' : isToday ? 'var(--bg-secondary)' : 'transparent',
                cursor: 'pointer',
              }}
              onClick={() => onSelectDay(d)}
            >
              {/* 小时线 */}
              {hours.map(m => (
                <div key={m} style={{
                  position: 'absolute', top: (m - axisStart) * pxPerMin, left: 0, right: 0,
                  borderTop: '1px solid var(--border-color)', opacity: 0.55, pointerEvents: 'none',
                }} />
              ))}
              {/* 当前时刻线（仅今天列） */}
              {isToday && nowMin >= axisStart && nowMin <= axisEnd && (
                <div style={{
                  position: 'absolute', top: (nowMin - axisStart) * pxPerMin, left: 0, right: 0,
                  borderTop: '2px solid var(--accent-primary)', pointerEvents: 'none', opacity: 0.8,
                }} />
              )}
              {/* 时段贴纸块：位置=开始时间，高度=时长；拖动=改时间/改天，上下缘拖动=改时长。
                  W5：拖拽预览由网格级浮层独占渲染（下方）——本块拖拽中按原位静态渲染（同列不双影、
                  不跟随），拖离本列（drag.toKey !== dayKey）时本块照旧卸载（预览不依赖任何块存活） */}
              {slots.map(st => {
                // 按 kind+id 判同一贴纸（不能 === st 对象：setDrag 重渲染后 stickersOfRecord
                // 重建对象，恒不等）
                const isDragging = drag && drag.fromKey === dayKey
                  && drag.sticker.kind === st.kind && String(drag.sticker.id) === String(st.id);
                if (isDragging && drag && drag.toKey !== dayKey) return null; // 拖走后原列不渲染
                const top = (st.startMin - axisStart) * pxPerMin;
                const height = Math.max(18, (st.endMin - st.startMin) * pxPerMin);
                const sKey = `${dayKey}:${st.kind}:${st.id}`;
                return (
                  <div
                    key={`${st.kind}-${st.id}`}
                    data-sticker="1"
                    data-selected={selectedSticker === sKey ? '1' : undefined}
                    onPointerDown={(e) => onBlockPointerDown(e, st, dayKey)}
                    onPointerMove={(e) => onBlockPointerMove(e, st)}
                    onPointerLeave={(e) => {
                      // hover 光标残留清理：离开块/热区复位整体拖动手势光标（仅鼠标/笔；拖动中不动）
                      if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && e.currentTarget?.style && !dragRef.current) {
                        e.currentTarget.style.cursor = 'grab';
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressClickRef.current) { suppressClickRef.current = false; return; } // 拖拽后的合成 click 不当点选
                      toggleSticker(sKey);
                    }}
                    title={`${st.time} ${st.title}（拖动改时间/改天 · 触屏长按拖动 · 上下缘拖动改时长 · 点选显现删除）`}
                    style={{
                      position: 'absolute', top, left: '0.125rem', right: '0.125rem', height,
                      background: 'var(--accent-soft)',
                      border: `1px solid ${selectedSticker === sKey ? 'var(--accent-primary)' : 'var(--accent-soft-border)'}`,
                      borderLeft: `3px solid var(--accent-primary)`,
                      borderRadius: '0.375rem', padding: '0.0625rem 0.25rem', overflow: 'hidden',
                      cursor: 'grab', touchAction: 'none', userSelect: 'none', zIndex: 1,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.125rem' }}>
                    <span style={{
                      flex: 1, minWidth: 0, fontSize: '0.5625rem', lineHeight: 1.25,
                      color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                      {st.title}
                    </span>
                    {onDeleteSticker && !isDragging && (
                      <button
                        className="sticker-act"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); onDeleteSticker(dayKey, st); }}
                        title="删除"
                        style={{ ...stickerActBtn, width: '1.25rem', height: '1.25rem', margin: '-0.125rem', borderRadius: '0.25rem', position: 'relative', zIndex: 3 }}
                      >
                        <Trash2 style={{ width: '0.75rem', height: '0.75rem' }} />
                      </button>
                    )}
                  </div>
                  {/* 选中态上下缘手柄（触屏路径）：12px 命中高度 + 2px 视觉条；吸块顶/块底
                      （块 overflow:hidden，不能负偏移溢出）；zIndex 低于删除钮（3）避免挡点击 */}
                  {!isDragging && selectedSticker === sKey && st.endMin != null && ['top', 'bottom'].map(edge => (
                    <div
                      key={edge}
                      data-resize-handle={edge}
                      title={edge === 'top' ? '拖动调整开始时间' : '拖动调整结束时间'}
                      style={{
                        position: 'absolute', left: 0, right: 0, [edge]: 0,
                        height: '0.75rem', cursor: 'ns-resize', touchAction: 'none',
                        display: 'flex', alignItems: edge === 'top' ? 'flex-start' : 'flex-end',
                      }}
                    >
                      <div style={{ width: '100%', height: '2px', background: 'var(--accent-primary)', opacity: 0.9, borderRadius: '1px' }} />
                    </div>
                  ))}
                  </div>
                );
              })}
            </div>
          );
        })}
        {/* W5 拖拽预览浮层：源块跨列即被卸载，跟随指针的预览改由网格级浮层独占渲染
            （不依赖任何块存活；同列拖拽时源块按原位静态渲染，浮层负责移动中的那一份）。
            定位 = 目标列 offsetLeft/offsetWidth + (startMin-轴起点)*pxPerMin，与块同套坐标 */}
        {drag && (() => {
          const colEl = colRefs.current[dayKeys.indexOf(drag.toKey)];
          if (!colEl) return null; // 列引用缺失/越界：兜底不渲染
          return (
            <div
              style={{
                position: 'absolute',
                left: colEl.offsetLeft + 2, width: colEl.offsetWidth - 4,
                top: (drag.startMin - axisStart) * pxPerMin,
                height: Math.max(18, (drag.endMin - drag.startMin) * pxPerMin),
                zIndex: 5, pointerEvents: 'none',
                background: 'var(--accent-soft)',
                border: '1px solid var(--accent-soft-border)',
                borderLeft: '3px solid var(--accent-primary)',
                borderRadius: '0.375rem', padding: '0.0625rem 0.25rem', overflow: 'hidden',
                opacity: drag.ghost ? 0.55 : undefined, // 冲突三选挂起：半透明预览落点，不可交互
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.125rem' }}>
                {/* 复制徽标（W4）：Alt/Ctrl 拖拽全程采样，copy 态实时可感知 */}
                {drag.mode === 'move' && drag.copy && (
                  <span style={{
                    flexShrink: 0, background: 'var(--accent-primary)', color: 'var(--bg-card)',
                    borderRadius: '0.25rem', padding: '0 0.25rem', fontSize: '0.5rem', fontWeight: 700, lineHeight: 1.5,
                  }}>复制</span>
                )}
                <span style={{
                  flex: 1, minWidth: 0, fontSize: '0.5625rem', lineHeight: 1.25,
                  color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                }}>
                  {drag.mode === 'resize'
                    ? `${minToHHMM(drag.startMin)}–${minToHHMM(drag.endMin)} · `
                    : `${minToHHMM(drag.startMin)} · `}{drag.sticker.title}
                </span>
              </div>
            </div>
          );
        })()}
        {/* 拖拽落点冲突三选面板（2026-09-10）：定位在网格容器坐标系（与块同套 top 公式），
            贴落点块旁，水平/垂直钳制在轴内；zIndex 高于拖动块（5） */}
        {pendingDrop && (() => {
          const dur = pendingDrop.endMin - pendingDrop.startMin;
          const gridEl = gridRef.current;
          const colEl = colRefs.current[dayKeys.indexOf(pendingDrop.toKey)];
          const gridRect = gridEl?.getBoundingClientRect();
          const colRect = colEl?.getBoundingClientRect();
          const PANEL_W = 200;
          const PANEL_H = 172; // 估算高（顺延禁用时含说明行），仅用于钳制
          let left = colRect && gridRect ? colRect.left - gridRect.left + 8 : 8;
          left = Math.max(6, Math.min(left, (gridRect?.width || 400) - PANEL_W - 6));
          const blockTop = (pendingDrop.startMin - axisStart) * pxPerMin;
          let top = blockTop + Math.max(18, dur * pxPerMin) + 6; // 默认贴块下缘
          if (top + PANEL_H > axisHeight) top = blockTop - PANEL_H - 6; // 放不下移到块上方
          top = Math.max(2, Math.min(top, Math.max(2, axisHeight - PANEL_H)));
          const btn = (primary) => ({
            border: primary ? 'none' : '1px solid var(--border-color)',
            background: primary ? 'var(--accent-primary)' : 'transparent',
            color: primary ? 'var(--bg-card)' : 'var(--text-secondary)',
            borderRadius: '0.375rem', padding: '0.3125rem 0.5rem', cursor: 'pointer',
            fontSize: '0.625rem', lineHeight: 1.3, textAlign: 'left', width: '100%',
          });
          const close = () => { setPendingDrop(null); setDrag(null); };
          return (
            <div
              ref={panelRef}
              data-drop-panel="1"
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                position: 'absolute', top, left, width: PANEL_W, zIndex: 20,
                background: 'var(--bg-card)', border: '1px solid var(--accent-primary)', borderRadius: '0.5rem',
                padding: '0.5rem', boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
                display: 'flex', flexDirection: 'column', gap: '0.375rem',
              }}
            >
              <div style={{ fontSize: '0.6875rem', fontWeight: 700, color: 'var(--text-primary)' }}>与既有时段重叠</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', color: 'var(--text-muted)' }}>
                {minToHHMM(pendingDrop.startMin)}–{minToHHMM(pendingDrop.endMin)} · 重叠 {pendingDrop.conflicts} 处
              </div>
              {pendingDrop.freeStart != null ? (
                <button
                  onClick={() => {
                    const fs = pendingDrop.freeStart;
                    close();
                    onMoveSticker(pendingDrop.fromKey, { ...pendingDrop.sticker, startMin: fs, endMin: fs + dur }, pendingDrop.toKey, fs, pendingDrop.copy ? 'copy' : 'move');
                  }}
                  style={{ ...btn(true), fontFamily: 'var(--font-mono)' }}
                >
                  顺延到 {minToHHMM(pendingDrop.freeStart)}–{minToHHMM(pendingDrop.freeStart + dur)}
                </button>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <button disabled style={{ ...btn(true), cursor: 'not-allowed', opacity: 0.5 }}>顺延</button>
                  <span style={{ fontSize: '0.5625rem', color: 'var(--text-muted)' }}>当天已无可容纳同时长的空档</span>
                </div>
              )}
              <button onClick={() => { const pd = pendingDrop; close(); commit(pd); }} style={btn(false)}>仍然放入（保留重叠并提示）</button>
              <button onClick={close} style={btn(false)}>取消</button>
            </div>
          );
        })()}
      </div>
      <p style={{ fontFamily: 'var(--font-mono)', fontSize: '0.625rem', letterSpacing: '0.12em', color: 'var(--text-muted)', margin: '0.75rem 0 0', textTransform: 'uppercase' }}>
        拖动 = 移动 · 按住 Alt 拖动 = 复制 · 触屏长按贴纸拖动 · 上下缘拖动 = 改时长 · 重叠时可选顺延 · 点选贴纸后 × 删除 · 点击日期进入日视图
      </p>
      <DragGhost drag={chipDrag.drag} pos={chipDrag.ghost} />
      </div>
    </div>
  );
}

/**
 * 日历网格（月/周视图共用）+ 贴纸式内容上墙（2026-09-04 终裁；2026-09-05 周视图升级时间轴网格）：
 * 月视图格子显示当天的小内容（贴纸 ≤3）；周视图 = 时间轴网格（列=天，位置=时间，高度=时长），
 * 时段贴纸拖动纵向改时间、横向跨列改天；任务在列顶任务栏跨天拖拽；复制/粘贴全视图可用。
 * props: { history, view, anchor, selectedDay, onSelectDay, onMoveSticker, onCopySticker, onDeleteSticker, onPasteToDay, hasClipboard }
 */
