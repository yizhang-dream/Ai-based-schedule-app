// dev 服务器启动包装器
// Kimi Work 预览会传入 `--host <hostname>`，但 Next.js 14 的 `next dev` 只认 `--hostname`，
// 这里做参数转译后再转发给 next dev，保证两种写法都能正常启动。
const { spawn } = require('node:child_process');
const path = require('node:path');

const args = process.argv.slice(2).map((a) => (a === '--host' ? '--hostname' : a));

const nextBin = path.join(__dirname, '..', 'node_modules', 'next', 'dist', 'bin', 'next');
const child = spawn(process.execPath, [nextBin, 'dev', ...args], {
  stdio: 'inherit',
  windowsHide: true,
});

child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
