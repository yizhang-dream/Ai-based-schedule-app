// 四主题对比度回归（2026-09-03 Evolution Run Task 7）：
// --text-muted / --text-secondary 必须在各自主题的两个真实背景（bg-primary / bg-card）上
// 达到 WCAG AA（普通文本 ≥ 4.5）。muted 承载 kicker / 时间 / mono 标签等小字号——
// 小字号没有 AA Large 豁免，一律按 4.5 卡。解析 globals.css 真值，改坏即红。
// 2026-09-20 V4 补测：--text-inverse × --accent-gradient 两个端点的真实组合——
// 刊头 kicker（0.625rem 小字）/ 图标 / 主标题与渐变底按钮共用这对组合，
// 绑定阈值取最严的 4.5（小字无豁免；大字 3.0 / 图形 3.0 自动被覆盖）。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');

const lum = (hex) => {
  const c = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const THEMES = ['salt', 'sugar', 'vinegar', 'zzz'];
const vars = {};
for (const theme of THEMES) {
  const block = css.match(new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`));
  assert.ok(block, `${theme} 主题块存在`);
  vars[theme] = {};
  for (const m of block[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    vars[theme][m[1]] = m[2];
  }
  // --accent-gradient 是 linear-gradient(...) 值，上面只抓纯 hex，单独解析两端点
  const g = block[1].match(/--accent-gradient:\s*linear-gradient\(135deg,\s*(#[0-9a-fA-F]{6})\s+0%,\s*(#[0-9a-fA-F]{6})\s+100%\)/);
  assert.ok(g, `${theme} 的 --accent-gradient 端点可解析`);
  vars[theme]['accent-gradient-ends'] = [g[1], g[2]];
}

let failed = 0;
const t = (name, cond) => {
  if (cond) console.log(`  ✓ ${name}`);
  else { console.error(`  ✗ ${name}`); failed++; }
};

console.log('■ 主题对比度 AA（≥4.5）');
for (const theme of THEMES) {
  const v = vars[theme];
  for (const token of ['text-muted', 'text-secondary']) {
    for (const bg of ['bg-primary', 'bg-card']) {
      const r = contrast(v[token], v[bg]);
      t(`${theme}.${token} on ${bg} = ${r.toFixed(2)}`, r >= 4.5);
    }
  }
}

console.log('■ 强调底真实组合：--text-inverse × --accent-gradient 端点（≥4.5）');
for (const theme of THEMES) {
  const v = vars[theme];
  v['accent-gradient-ends'].forEach((end, i) => {
    const r = contrast(v['text-inverse'], end);
    t(`${theme}.text-inverse on gradient[${i}] ${end} = ${r.toFixed(2)}`, r >= 4.5);
  });
}

console.log(failed === 0 ? '\n全部通过' : `\n${failed} 项失败`);
process.exit(failed > 0 ? 1 : 0);
