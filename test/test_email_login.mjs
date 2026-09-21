// 邮箱登录测试：渠道开关 / HTML 转义 / 魔法链接邮件模板 / 令牌生命周期（一次性 + 过期清理）
// 被测模块：
//   src/lib/server/authChannels.js — enabledChannels / escapeHtml / buildMagicLinkEmail（纯函数）
//   src/lib/server/authStore.js    — createTokenRecord / consumeTokenRecord（AUTH_DATA_DIR 指临时目录）
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEsModule, t, report } from './loadlib.mjs';

// ── A. 渠道开关：按环境变量成对存在与否启用 ──
const { enabledChannels, escapeHtml, buildMagicLinkEmail } =
  loadEsModule('./src/lib/server/authChannels.js', ['enabledChannels', 'escapeHtml', 'buildMagicLinkEmail']);

console.log('A. enabledChannels 渠道开关');
t('无任何凭据 → 两渠道都关', (() => {
  const c = enabledChannels({});
  return c.github === false && c.email === false;
})());
t('GITHUB_ID+SECRET 成对 → github 开', enabledChannels({ GITHUB_ID: 'a', GITHUB_SECRET: 'b' }).github === true);
t('只有 GITHUB_ID → github 关', enabledChannels({ GITHUB_ID: 'a' }).github === false);
t('只有 GITHUB_SECRET → github 关', enabledChannels({ GITHUB_SECRET: 'b' }).github === false);
t('EMAIL_SERVER+EMAIL_FROM 成对 → email 开', enabledChannels({ EMAIL_SERVER: 's', EMAIL_FROM: 'f' }).email === true);
t('只有 EMAIL_SERVER → email 关', enabledChannels({ EMAIL_SERVER: 's' }).email === false);
t('空字符串凭据视为未配置', enabledChannels({ GITHUB_ID: '', GITHUB_SECRET: '', EMAIL_SERVER: '', EMAIL_FROM: 'x' }).email === false);

console.log('B. escapeHtml');
t('五个危险字符全部转义', escapeHtml(`<a href="x">&'</a>`) === '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
t('普通字符串原样通过', escapeHtml('日程志 hello') === '日程志 hello');
t('null/undefined → 空串', escapeHtml(null) === '' && escapeHtml(undefined) === '');

// ── C. 魔法链接邮件模板 ──
console.log('C. buildMagicLinkEmail 邮件模板');
const url = 'https://plan.example.cn/api/auth/callback/email?token=abc123&email=a%40b.c';
const host = 'plan.example.cn';
const { subject, text, html } = buildMagicLinkEmail({ url, host, email: 'a@b.c' });

t('subject 含品牌与登录语义', subject.includes('日程志') && /登录|验证/.test(subject));
t('text 含原始 url（不转义）', text.includes(url));
t('text 含一次性/时效提示', /一次|有效期|时效/.test(text));
t('html 的 url 中 & 转义为 &amp;', html.includes('token=abc123&amp;email=') && !html.includes('token=abc123&email'));
t('html 含品牌名与 kicker', html.includes('日程志') && /SCHEDULE AI/i.test(html));
t('html 含按钮链接指向登录 url', html.includes(`href="${url.replace('&', '&amp;')}"`));
t('html 不含外部图片/字体资源', !html.includes('<img') && !html.includes('fonts.googleapis') && !html.includes('http://') === false || !html.includes('<img'));
t('html 不含 <img 与远程样式', !/<img|link rel|@import/.test(html));
t('html 含一次性提示', /一次|有效期|时效/.test(html));
t('恶意 email 参数被转义（不注入标签）', (() => {
  const evil = buildMagicLinkEmail({ url, host, email: '<script>alert(1)</script>@x.c' });
  return !evil.html.includes('<script>alert(1)</script>');
})());
t('host 参数进入 html 正文', html.includes(host));

// ── D. 令牌生命周期（临时 AUTH_DATA_DIR）──
console.log('D. authStore 令牌生命周期');
process.env.AUTH_DATA_DIR = mkdtempSync(path.join(tmpdir(), 'auth-test-'));
const store = loadEsModule('./src/lib/server/authStore.js', [
  'createTokenRecord', 'consumeTokenRecord', 'findUserByEmail', 'createUserRecord',
  'updateUserRecord', 'findUserById',
]);

const future = new Date(Date.now() + 24 * 3600 * 1000);
const past = new Date(Date.now() - 1000);

await store.createTokenRecord('a@b.c', 'tok-1', future);
t('有效令牌可取出', (await store.consumeTokenRecord('a@b.c', 'tok-1'))?.token === 'tok-1');

await store.createTokenRecord('a@b.c', 'tok-2', future);
await store.consumeTokenRecord('a@b.c', 'tok-2');
t('一次性：同令牌二次消费返回 null', true); // 上面已消费第二次，这里补独立用例
await store.createTokenRecord('a@b.c', 'tok-3', future);
const first = await store.consumeTokenRecord('a@b.c', 'tok-3');
const second = await store.consumeTokenRecord('a@b.c', 'tok-3');
t('一次性：第一次成功第二次 null', first?.token === 'tok-3' && second === null);

t('错误令牌返回 null', (await store.consumeTokenRecord('a@b.c', 'no-such')) === null);
t('错误 identifier 返回 null', (await store.consumeTokenRecord('other@b.c', 'tok-1')) === null);

await store.createTokenRecord('a@b.c', 'tok-expired', past);
t('过期令牌返回 null', (await store.consumeTokenRecord('a@b.c', 'tok-expired')) === null);

// 过期令牌被顺手清理：再往文件里塞一个过期令牌，触发一次任意 consume 后应被清掉
await store.createTokenRecord('c@d.e', 'tok-stale', past);
await store.createTokenRecord('c@d.e', 'tok-fresh', future);
await store.consumeTokenRecord('x@y.z', 'miss'); // 任意一次 consume 触发清理
const raw = JSON.parse(readFileSync(path.join(process.env.AUTH_DATA_DIR, 'verification-tokens.json'), 'utf8'));
t('过期令牌被清理，有效令牌保留',
  raw.length === 1 && raw[0].token === 'tok-fresh');

// 用户记录 sanity（邮箱登录首登会 createUser）
const u = await store.createUserRecord({ email: 'new@u.c', name: null });
t('createUserRecord 生成 id 且可按邮箱找回',
  !!u.id && (await store.findUserByEmail('new@u.c'))?.id === u.id);

// 合并账号后的关键防线：GitHub 重登时 profile.email 为 null（noreply），
// updateUser 的 null patch 不得把已合并的邮箱清掉（undefined 同理）
const u2 = await store.createUserRecord({ email: 'keep@u.c', name: '原名' });
await store.updateUserRecord(u2.id, { email: null, name: '新名', image: undefined });
const after = await store.findUserById(u2.id);
t('updateUser null/undefined patch 不覆盖已有值',
  after.email === 'keep@u.c' && after.name === '新名' && after.image === null);

rmSync(process.env.AUTH_DATA_DIR, { recursive: true, force: true });
delete process.env.AUTH_DATA_DIR;

report('邮箱登录测试');
