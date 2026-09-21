"use client";
// 会话上下文：useSession 全站可用
import { useEffect } from 'react';
import { SessionProvider, useSession } from 'next-auth/react';
import { setStorageOwner } from '../lib/userScope';

// 本地缓存属主跟随会话（2026-09-07 评审 F1/P0）：session.user.id 解析出来即切换
// 命名空间（storage/habits/撤销快照全部隔离）；登出或换号时 sync.js 的监听会重置
// 在飞同步状态。必须挂在 SessionProvider 内部才能 useSession。
function StorageOwnerWatcher() {
  const { data: session, status } = useSession();
  const uid = session?.user?.id || null;
  useEffect(() => {
    if (status === 'loading') return; // 会话未解析前不动属主（保持 anon 空命名空间，不读旧全局缓存）
    setStorageOwner(uid);
  }, [status, uid]);
  return null;
}

export default function AuthProvider({ children }) {
  return (
    <SessionProvider>
      <StorageOwnerWatcher />
      {children}
    </SessionProvider>
  );
}
