// 组件契约检查：JSX 里传给组件的属性名，必须在该组件的解构参数里出现。
//
// 为什么需要它：`next build` 能查语法与 import，但 JS 不做 prop 校验——
// 把组件外提到新文件时，prop 名手滑（onSelectDay → onselectDay）构建照样过，bug 直接上线。
// 本脚本就是为「纯搬运式拆分」兜底的那一层。
//
// 用法：
//   node test/test_component_contract.mjs            # 检查；与基线比对，只挡新增
//   node test/test_component_contract.mjs --baseline # 把当前不匹配记为基线（首次接管用）
//
// 基线存 .component-contract-baseline.json：既有问题不阻塞，新增问题才报错（棘轮语义）。

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const p = (rel) => path.join(repoRoot, rel);
const BASELINE = p('.component-contract-baseline.json');

// ---- 扫描范围：src 下含 JSX 的文件 ----
function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, acc);
    else if (/\.(jsx|js)$/.test(e.name)) acc.push(full);
  }
  return acc;
}

const files = walk(p('src'));

// ---- 提取某文件里组件的解构参数名 ----
// 支持：function X({a, b}) / const X = ({a, b}) => / function X(props) → null（无法比对，跳过）
function declaredProps(text, name) {
  const pats = [
    new RegExp(`function\\s+${name}\\s*\\(\\s*\\{([^}]*)\\}`, 's'),
    new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*\\(\\s*\\{([^}]*)\\}`, 's'),
    new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*function\\s*\\(\\s*\\{([^}]*)\\}`, 's'),
  ];
  for (const re of pats) {
    const m = text.match(re);
    if (m) {
      if (m[1].includes('...')) return null;   // rest 参数（...props）→ 任意 prop 都合法，不比对
      return new Set(m[1].split(',').map(s => s.split(/[=:]/)[0].trim()).filter(Boolean));
    }
  }
  // 显式 props 形参（无法静态比对）与没匹配到 → null
  return null;
}

// ---- 取 JSX 开始标签的属性名（花括号感知：只认 depth 0，跳过 {...spread}）----
function jsxAttrs(text, from) {
  let i = from, depth = 0, quote = null, out = '', spread = false;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }   // 引号内容不是属性名
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{' || c === '}') {
      if (c === '{' && text[i + 1] === '.' && text[i + 2] === '.') spread = true;
      depth += c === '{' ? 1 : -1;
      continue;                                  // 花括号内容不参与属性名采集
    }
    if (depth === 0 && (c === '>' || (c === '/' && text[i + 1] === '>'))) break;
    if (depth === 0) out += c;
  }
  const attrs = new Set();
  for (const m of out.matchAll(/(?:^|\s)([A-Za-z_$][\w$]*)\s*(?==|\s|$)/g)) attrs.add(m[1]);
  return { attrs, spread, end: i };
}

// ---- 建立「组件名 → 声明的 props」索引（含跨文件 import 解析）----
const fileText = new Map(files.map(f => [f, readFileSync(f, 'utf8')]));
const cache = new Map();
function propsOf(file, name) {
  const key = `${file}::${name}`;
  if (cache.has(key)) return cache.get(key);
  const text = fileText.get(file);
  let res = declaredProps(text, name);
  if (res === null) {
    // 本文件 import 进来的 → 去源文件找
    const re = new RegExp(`import\\s+(?:${name}|\\{[^}]*\\b${name}\\b[^}]*\\})\\s+from\\s+'([^']+)'`);
    const m = text.match(re);
    if (m && m[1].startsWith('.')) {
      for (const ext of ['', '.jsx', '.js', '/index.jsx', '/index.js']) {
        const target = path.resolve(path.dirname(file), m[1] + ext);
        if (fileText.has(target)) { res = declaredProps(fileText.get(target), name); break; }
      }
    }
  }
  cache.set(key, res);
  return res;
}

// ---- 找所有 JSX 用法并比对 ----
const problems = [];
for (const file of files) {
  const text = fileText.get(file);
  if (!text.includes('<')) continue;
  for (const m of text.matchAll(/<([A-Z][\w$.]*)/g)) {
    const raw = m[1];
    if (raw.includes('.')) continue;                    // 成员表达式（如 React.Fragment、Icons.X）
    const { attrs, spread } = jsxAttrs(text, m.index + raw.length + 1);
    if (spread) continue;                               // 有 {...} 展开，静态比对不可靠
    const declared = propsOf(file, raw);
    if (!declared) continue;                            // 找不到声明（HOC/动态）→ 跳过
    const line = text.slice(0, m.index).split('\n').length;
    for (const a of attrs) {
      if (a === 'key' || a === 'ref') continue;   // React 内置，不进 props
      if (!declared.has(a)) {
        problems.push({
          file: path.relative(repoRoot, file).replace(/\\/g, '/'),
          line, component: raw, attr: a,
          key: `${path.relative(repoRoot, file).replace(/\\/g, '/')}:${raw}:${a}`,
        });
      }
    }
  }
}

problems.sort((a, b) => a.key.localeCompare(b.key));

if (process.argv.includes('--baseline')) {
  writeFileSync(BASELINE, JSON.stringify(problems.map(x => x.key), null, 2) + '\n');
  console.log(`已记录基线 ${problems.length} 项 → ${path.basename(BASELINE)}`);
  process.exit(0);
}

const known = existsSync(BASELINE) ? new Set(JSON.parse(readFileSync(BASELINE, 'utf8'))) : new Set();
const fresh = problems.filter(x => !known.has(x.key));
const fixed = [...known].filter(k => !problems.some(x => x.key === k));

for (const x of fresh) console.error(`  ✗ ${x.file}:${x.line}  <${x.component} ${x.attr}=…> 该组件未声明此 prop`);
if (fixed.length) console.log(`  （基线的 ${fixed.length} 项已消失，可下调基线：node test/test_component_contract.mjs --baseline）`);
console.log(`\n组件契约：扫描 ${files.length} 个文件，既有 ${problems.length - fresh.length} 项、新增 ${fresh.length} 项`);
process.exit(fresh.length ? 1 : 0);
