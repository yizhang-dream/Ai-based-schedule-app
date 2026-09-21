// 测试加载器：把 ESM 源文件转成 CJS 后 require（项目 package.json 非 module 类型）
// 在 test_pure.mjs 的 loadLib 基础上补 import → require 转换，支持三种形态：
//   import x from 'mod'            → const x = require('mod')
//   import * as x from 'mod'       → const x = require('mod')
//   import { a, b as c } from 'mod' → const { a, b: c } = require('mod')
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);

// 相对路径的本地源依赖（export.js → dayState.js，2026-09-03 日期工具收敛）也需 CJS 转换：
// 预生成 `<name>.__dep__.cjs` 并把 require 改写指向它。
// dep 自身的相对 import 也必须转掉——§21 只补了 test_pure 等三处 loader，漏了本文件，
// 导致 test_reminders_engine 挂 SyntaxError（export.__dep__.cjs 里残留 dayState 的 import）。
function rewriteLocalDeps(code, baseDir, depTmps) {
  const rewrite = (rel) => {
    let raw;
    try { raw = readFileSync(resolve(baseDir, rel + '.js'), 'utf8'); } catch { return null; }
    if (!/^export /m.test(raw)) return null; // 非 ESM 源文件，交由原生 require
    const names = [...raw.matchAll(/^export\s+(?:async\s+)?(?:function|const|class)\s+(\w+)/gm)].map(x => x[1]);
    raw = raw.replace(/^import\s+\{([^}]+)\}\s+from\s+'(\.\/[\w-]+)';?/gm, (_m2, n2, rel2) => {
      const t2 = rewrite(rel2);
      return t2 ? `const { ${n2.trim()} } = require('${t2}');` : _m2;
    });
    const depTmp = resolve(baseDir, rel.replace(/^\.\//, '') + '.__dep__.cjs');
    writeFileSync(depTmp, raw.replace(/^export /gm, '') + `\nmodule.exports = { ${names.join(', ')} };`);
    depTmps.push(depTmp);
    return `./${rel.replace(/^\.\//, '')}.__dep__.cjs`;
  };
  // 目标文件自身的相对 import 也在此改写为 require（单层依赖，dep 不再含未处理的 import）
  code = code.replace(/import\s+\{([^}]+)\}\s+from\s+'(\.\/[\w-]+)';?/g, (m, names_, rel) => {
    const target = rewrite(rel);
    return target ? `const { ${names_.trim()} } = require('${target}');` : m;
  });
  return code.replace(/require\('(\.\/[\w-]+)'\)/g, (m, rel) => {
    const target = rewrite(rel);
    return target ? `require('${target}')` : m;
  });
}

export function loadEsModule(path, names, { stripExports = true } = {}) {
  let code = readFileSync(path, 'utf8');
  code = code
    .replace(/^import\s+\*\s+as\s+(\w+)\s+from\s+('[^']+'|"[^"]+");?$/gm, 'const $1 = require($2);')
    .replace(/^import\s+\{([^}]+)\}\s+from\s+('[^']+'|"[^"]+");?$/gm, (_m, names_, mod) => {
      const parts = names_.split(',').map(s => s.trim()).filter(Boolean)
        .map(s => s.includes(' as ') ? s.replace(/\s+as\s+/, ': ') : s);
      return `const { ${parts.join(', ')} } = require(${mod});`;
    })
    .replace(/^import\s+(\w+)\s+from\s+('[^']+'|"[^"]+");?$/gm, 'const $1 = require($2);');
  if (stripExports) code = code.replace(/^export /gm, '');
  code += `\nmodule.exports = { ${names.join(', ')} };`;
  // 转绝对路径：createRequire 锚在本文件（test/ 目录），相对路径会解析错
  const abs = resolve(path);
  const tmp = abs.replace(/\.js$/, '.__test__.cjs');
  const depTmps = [];
  code = rewriteLocalDeps(code, resolve(abs, '..'), depTmps);
  writeFileSync(tmp, code);
  try {
    return require(tmp);
  } finally {
    unlinkSync(tmp);
    for (const d of depTmps) { try { unlinkSync(d); } catch {} }
  }
}

let passed = 0, failed = 0;
export const t = (name, cond) => {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name}`); }
};
export function report(label) {
  console.log(`\n${label}：${passed} 通过，${failed} 失败`);
  if (failed > 0) process.exit(1);
}
