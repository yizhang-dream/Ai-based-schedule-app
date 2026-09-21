// 桌面客户端端到端测试（主进程级）
// 场景 1：加载本地 standalone 站点，验证窗口加载成功且拿到页面标题
// 场景 2：指向一个强制 Basic Auth 的本地回声服务器，验证主进程自动注入 Authorization 头
// 用法: node test/test_electron.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const ELECTRON_EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const RESULT_DIR = fs.mkdtempSync(path.join(process.env.TEMP || '/tmp', 'sched-e2e-'));

function waitForServer(url, timeoutMs = 15000) {
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => fetch(url).then(() => resolve()).catch(() => {
      if (Date.now() - t0 > timeoutMs) reject(new Error(`服务未就绪: ${url}`));
      else setTimeout(tick, 400);
    });
    tick();
  });
}

function runElectron(env, resultFile, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const child = spawn(ELECTRON_EXE, [path.join(ROOT, 'electron', 'main.js')], {
      env: {
        ...process.env, ...env,
        SCHEDULE_E2E: '1',
        SCHEDULE_E2E_RESULT: resultFile,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', d => { stderr += d; });
    const kill = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`electron 超时。stderr 尾部: ${stderr.slice(-400)}`)); }, timeoutMs);
    child.on('exit', () => {
      clearTimeout(kill);
      try { resolve(JSON.parse(fs.readFileSync(resultFile, 'utf8'))); }
      catch (e) { reject(new Error(`无结果文件: ${e.message}; stderr 尾部: ${stderr.slice(-400)}`)); }
    });
  });
}

const children = [];
try {  // ===== 场景 1：加载真实站点（本地 standalone，无认证） =====
  const web = spawn('node', [path.join(ROOT, '.next', 'standalone', 'server.js')], {
    env: { ...process.env, PORT: '3100', HOSTNAME: '127.0.0.1' },
    stdio: 'ignore',
  });
  children.push(web);
  await waitForServer('http://127.0.0.1:3100/');
  const r1 = await runElectron({ SCHEDULE_APP_URL: 'http://127.0.0.1:3100', SCHEDULE_APP_USER: '', SCHEDULE_APP_PASS: '' }, path.join(RESULT_DIR, 'r1.json'));
  assert.strictEqual(r1.ok, true, `场景1加载失败: ${JSON.stringify(r1)}`);
  // NextAuth 全站门槛后，未登录会 307 到 /auth/signin（设计行为）；
  // 且跳转 URL 的 host 可能是 localhost 或 127.0.0.1，两者都算成功加载站点
  assert.ok(
    /^https?:\/\/(127\.0\.0\.1|localhost):3100(\/|$)/.test(r1.url),
    `场景1 URL 异常: ${r1.url}`
  );
  console.log(`✓ 场景1：客户端成功加载站点（标题: ${r1.title || '(空)'}）`);

  // ===== 场景 2：Basic Auth 自动注入 =====
  const expectedUser = 'tester';
  const expectedPass = 's3cret';
  const expectedToken = 'Basic ' + Buffer.from(`${expectedUser}:${expectedPass}`).toString('base64');
  let seenAuth = null;
  const authServer = http.createServer((req, res) => {
    seenAuth = req.headers.authorization || null;
    if (seenAuth !== expectedToken) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="test"' });
      res.end('unauthorized');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<html><head><title>AuthOK</title></head><body>ok</body></html>');
  });
  await new Promise(r => authServer.listen(0, '127.0.0.1', r));
  const authPort = authServer.address().port;
  const r2 = await runElectron({
    SCHEDULE_APP_URL: `http://127.0.0.1:${authPort}`,
    SCHEDULE_APP_USER: expectedUser,
    SCHEDULE_APP_PASS: expectedPass,
  }, path.join(RESULT_DIR, 'r2.json'));
  assert.strictEqual(r2.ok, true, `场景2加载失败（认证应已注入）: ${JSON.stringify(r2)}`);
  assert.strictEqual(seenAuth, expectedToken, `服务端收到的 Authorization 头不符: ${seenAuth}`);
  console.log('✓ 场景2：Basic Auth 已自动注入，401 站点直接打开');

  // ===== 场景 3：无凭据 → 登录页引导 → 填表登录 → 站点打开 =====
  // 复用场景 2 的 authServer：初始无凭据应吃 401 → 自动转登录页 →
  // SCHEDULE_E2E_LOGIN 自动填表提交 → 主进程保存凭据并更新 token → 导航站点成功。
  seenAuth = null;
  const r3 = await runElectron({
    SCHEDULE_APP_URL: `http://127.0.0.1:${authPort}`,
    SCHEDULE_APP_USER: '',
    SCHEDULE_APP_PASS: '',
    SCHEDULE_E2E_LOGIN: `${expectedUser}:${expectedPass}`,
  }, path.join(RESULT_DIR, 'r3.json'));
  assert.strictEqual(r3.ok, true, `场景3登录流程失败: ${JSON.stringify(r3)}`);
  assert.strictEqual(seenAuth, expectedToken, `登录后服务端收到的 Authorization 头不符: ${seenAuth}`);
  assert.ok(r3.url.startsWith(`http://127.0.0.1:${authPort}`), `场景3最终未到达站点: ${r3.url}`);
  console.log('✓ 场景3：无凭据自动转登录页，填表登录后站点打开');
  authServer.close();

  // ===== 场景 4：设置窗口加载 + 设置数据桥（SCHEDULE_E2E_SETTINGS 模式） =====
  const r4 = await runElectron({ SCHEDULE_E2E_SETTINGS: '1' }, path.join(RESULT_DIR, 'r4.json'));
  assert.strictEqual(r4.ok, true, `场景4设置窗口加载失败: ${JSON.stringify(r4)}`);
  assert.ok(r4.settings?.version, `场景4缺少版本号: ${JSON.stringify(r4.settings)}`);
  assert.strictEqual(r4.settings?.autoDownload, true, `场景4 autoDownload 缺省应为 true: ${JSON.stringify(r4.settings)}`);
  assert.strictEqual(typeof r4.settings?.update?.status, 'string', `场景4缺少更新状态: ${JSON.stringify(r4.settings)}`);
  console.log(`✓ 场景4：设置窗口加载成功（版本 v${r4.settings.version}，autoDownload 缺省开）`);

  console.log('\n桌面客户端端到端测试通过');
} catch (e) {
  // 先打印再退：finally 里的 process.exit 会吞掉未报告异常的堆栈
  console.error('\n✗ 测试失败:', e?.message || e);
  process.exitCode = 1;
} finally {
  for (const c of children) { try { c.kill(); } catch { } }
  process.exit(process.exitCode || 0);
}
