// 进程内 per-file 读改写互斥原语：按绝对路径串行化同文件上的读-改-写区间。
// 背景：全仓写盘已是「临时文件 + rename」原子写，但并发交错仍会丢更新
// （A 读 → B 读 → A 写 → B 写，B 抹掉 A 的独有新条目），本锁补齐互斥这一环。
//
// ⚠️ 架构约束（务必随代码一起理解，另见 AGENTS.md）：
//   本锁只保护【单 Node 进程】内的并发交错。当前部署为 systemd 单进程
//   （无 cluster / PM2 / serverless 多实例），互斥成立。
//   若未来引入多进程写入（cluster / PM2 / 容器多副本 / docker scale），
//   必须先换成真正的跨进程锁（flock / Redis / SQLite 事务），否则本文件的保护全部失效。
//
// 实现说明：队列尾部存「吞掉错误」的 promise，避免单次任务失败（rejected）把队列卡死；
// 队列排空后回收 Map 条目，防止长驻进程键无界增长。本文件保持 CJS 可 require 的形式：
// 测试加载器 loadlib.mjs 会把调用方（rateLimit/nativeAuth/authStore）的 import 转成
// require，相对路径解析到本文件真实源码，ESM 语法会直接炸。
const path = require('path');

const queues = new Map(); // 绝对路径 → 队列尾 promise（永不 reject）

function withFileLock(filePath, fn) {
  const key = path.resolve(String(filePath));
  const tail = queues.get(key) || Promise.resolve();
  // 前任成功或失败都继续执行本任务；本任务的返回值/错误原样交给调用者
  const task = tail.then(fn, fn);
  const nextTail = task.then(() => undefined, () => undefined);
  queues.set(key, nextTail);
  nextTail.then(() => {
    if (queues.get(key) === nextTail) queues.delete(key);
  });
  return task;
}

// 测试与运维观测用：当前挂起的锁队列数
function pendingLockCount() {
  return queues.size;
}

module.exports = { withFileLock, pendingLockCount };
