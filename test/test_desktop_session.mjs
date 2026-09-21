// 桌面端邮箱登录接力：POST /api/desktop-session e2e
// 前置：本地 standalone 已起（默认 http://127.0.0.1:3100）+ NEXTAUTH_SECRET 已 export
// 用法：node test/test_desktop_session.mjs [BASE]   （TEST_BEARER 由 mint-e2e-token 铸出）
import { decode } from 'next-auth/jwt';

const BASE = process.argv[2] || 'http://127.0.0.1:3100';
const SECRET = process.env.NEXTAUTH_SECRET || '';
const TEST_BEARER = process.env.TEST_BEARER || '';

let passed = 0, failed = 0;
const t = (name, ok) => { ok ? passed++ : failed++; console.log(`${ok ? '✓' : '✗'} ${name}`); };
const j = async (res) => { try { return await res.json(); } catch { return null; } };

// 1. 无凭据 → 401（middleware + 端点双拦）
const noAuth = await fetch(`${BASE}/api/desktop-session`, { method: 'POST' });
t(`无凭据 → 401（实际 ${noAuth.status}）`, noAuth.status === 401);

// 2. 假 bearer → 401
const badAuth = await fetch(`${BASE}/api/desktop-session`, {
  method: 'POST',
  headers: { Authorization: 'Bearer gho_fake_token_000' },
});
t(`假 bearer → 401（实际 ${badAuth.status}）`, badAuth.status === 401);

if (TEST_BEARER && SECRET) {
  // 3. 真实 bearer → 200 { token, cookies }
  const res = await fetch(`${BASE}/api/desktop-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TEST_BEARER}`, 'Content-Type': 'application/json' },
  });
  const data = await j(res);
  t(`真实 bearer → 200（实际 ${res.status}）`, res.status === 200);
  t('返回会话 token', typeof data?.token === 'string' && data.token.length > 40);
  t('返回 secure + 非 secure 两个 cookie 名（兼容 https 站点与本地）',
    Array.isArray(data?.cookies) && data.cookies.some(c => c.name === '__Secure-next-auth.session-token')
    && data.cookies.some(c => c.name === 'next-auth.session-token'));

  // 4. token 可被 NextAuth decode（签名校验由 decode 内部完成，伪签名返回 null）且 sub 为用户 id
  const payload = await decode({ secret: SECRET, token: data.token }).catch(() => null);
  t('token decode 成功（签名正确）且 sub 为非空用户 id',
    !!payload && typeof payload.sub === 'string' && payload.sub.length > 0);
} else {
  console.log('（未提供 TEST_BEARER/NEXTAUTH_SECRET，跳过真实凭据用例）');
}

console.log(`\n结果：${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
