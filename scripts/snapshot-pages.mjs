// 页面渲染金样本：`npm run snapshot:pages` / `--check`
//
// 为什么需要它：对 JSX 重构，`next build` 只保证「编译过」，契约检查只保证「prop 名对」，
// 两者都看不出「渲染出来的 DOM 变了没有」。而 build 会把静态页**真正渲染**成 HTML
// （calendar.html 里是真的月视图网格，含 30 个 data-day），这就是一份零依赖的行为金样本。
//
// 用法：
//   npm run build && npm run snapshot:pages            # 存金样本（拆之前）
//   npm run build && npm run snapshot:pages -- --check # 比对（拆之后），有差异即非零退出
//
// 归一化：抹掉每次构建都变的构建产物指纹（chunk hash / buildId / sw 版本），
// 只保留「渲染出来的结构」。注意它覆盖的是**初始渲染**（无数据的空日历等），
// 事件回调与有数据分支不在其中——那部分仍需真机验证。

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(repoRoot, 'test/fixtures/page-snapshots');

// 静态预渲染产物 → 样本名
const PAGES = {
  'calendar.html': '.next/server/app/calendar.html',
  'index.html': '.next/server/app/index.html',
  'signin.html': '.next/server/app/auth/signin.html',
  'download.html': '.next/server/app/download.html',
};

function normalize(html) {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '<script/>')   // 内联脚本/数据流每次构建都变
    .replace(/<!-- -->/g, '')                                       // React SSR 的文本分段标记，无结构语义
    // ⚠️ 预渲染 HTML 里嵌着「构建当天」的日期（刊头「2026年9月16日 · 周三 · 今天」、网格的
    //    data-day）。不剥掉的话，这张网过了午夜就天天误报。代价是比对不到「具体是哪天」，
    //    但结构与文案仍全量比对——对重构门禁这是正确的取舍。
    .replace(/\d{4}年\d{1,2}月\d{1,2}日(\s*·\s*周[一二三四五六日])?/g, 'DATE')
    .replace(/\d{1,2}月\d{1,2}日(\s*·?\s*周[一二三四五六日])?/g, 'DATE')
    .replace(/\d{4}-\d{2}-\d{2}/g, 'DATE')
    .replace(/\/_next\/static\/[^"'\s)]+/g, '/_next/static/HASH')  // chunk hash
    .replace(/\/_next\/static\/chunks\/[\w.-]+/g, '/_next/static/chunks/HASH')
    .replace(/"buildId":"[^"]*"/g, '"buildId":"X"')
    .replace(/sw\.js\?v=[\w]+/g, 'sw.js?v=X')
    .replace(/\bnonce="[^"]*"/g, 'nonce="X"')
    .trim();
}

const check = process.argv.includes('--check');
if (!check) mkdirSync(OUT, { recursive: true });

let bad = 0, ok = 0, missing = 0;
for (const [name, rel] of Object.entries(PAGES)) {
  const src = path.join(repoRoot, rel);
  if (!existsSync(src)) { console.log(`  · ${name} 跳过（${rel} 不存在，先 npm run build）`); missing++; continue; }
  const now = normalize(readFileSync(src, 'utf8'));
  const snap = path.join(OUT, name);
  if (check) {
    if (!existsSync(snap)) { console.log(`  ? ${name} 无金样本（先跑不带 --check 的）`); missing++; continue; }
    const before = readFileSync(snap, 'utf8');
    if (before === now) { console.log(`  ✓ ${name} 渲染结构未变`); ok++; }
    else {
      bad++;
      console.log(`  ✗ ${name} 渲染结构有差异（${before.length} → ${now.length} 字符）`);
      // SSR HTML 是单行压缩的，按行 diff 没有意义 → 定位首个差异的字符偏移，打印上下文窗口
      const w = 70;
      let i = 0;
      while (i < Math.min(before.length, now.length) && before[i] === now[i]) i++;
      const ctx = (s) => s.slice(Math.max(0, i - w), i + w).replace(/\s+/g, ' ');
      console.log(`      首个差异 @${i}：\n        - …${ctx(before)}…\n        + …${ctx(now)}…`);
    }
  } else {
    writeFileSync(snap, now);
    console.log(`  · ${name} 已存金样本（${now.length} 字符）`);
  }
}

console.log(check
  ? `\n渲染金样本：${ok} 一致 / ${bad} 有差异 / ${missing} 跳过`
  : `\n金样本已写入 test/fixtures/page-snapshots/`);
process.exit(bad ? 1 : 0);
