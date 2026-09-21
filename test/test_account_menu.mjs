// 账号菜单测试：用户显示名 / 头像首字母（UserMenu 下拉与 /auth/switch 页共用的纯函数）
// 被测模块：src/lib/account.js — getUserDisplayName / getUserInitial
import { loadEsModule, t, report } from './loadlib.mjs';

const { getUserDisplayName, getUserInitial } =
  loadEsModule('./src/lib/account.js', ['getUserDisplayName', 'getUserInitial']);

console.log('A. getUserDisplayName');
t('有 name 用 name', getUserDisplayName({ name: '张三', email: 'a@b.c' }) === '张三');
t('无 name 回退 email', getUserDisplayName({ name: null, email: 'a@b.c' }) === 'a@b.c');
t('空字符串 name 视为无', getUserDisplayName({ name: '', email: 'a@b.c' }) === 'a@b.c');
t('name/email 都无 → 占位', getUserDisplayName({}) === '未命名用户');
t('user 为 null → 占位', getUserDisplayName(null) === '未命名用户');

console.log('B. getUserInitial');
t('英文 name 取首字母大写', getUserInitial({ name: 'zhang' }) === 'Z');
t('中文 name 取首字', getUserInitial({ name: '张三' }) === '张');
t('无 name 用 email 首字母大写', getUserInitial({ email: 'abc@x.com' }) === 'A');
t('name 优先于 email', getUserInitial({ name: 'bob', email: 'abc@x.com' }) === 'B');
t('空 user → ?', getUserInitial({}) === '?' && getUserInitial(null) === '?');
t('前导空白不影响取字', getUserInitial({ name: '  alice' }) === 'A');

report('账号菜单测试');
