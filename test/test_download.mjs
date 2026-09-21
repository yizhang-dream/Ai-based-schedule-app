// 下载页测试：latest.yml 解析 / 字节格式化 / 下载 href 构造（纯函数）
// 被测模块：src/lib/downloadFeed.js
import { loadEsModule, t, report } from './loadlib.mjs';

const { parseLatestYml, formatBytes, buildDownloadHref } = loadEsModule(
  './src/lib/downloadFeed.js',
  ['parseLatestYml', 'formatBytes', 'buildDownloadHref'],
);

console.log('A. parseLatestYml');
const YML = `version: 1.1.6
files:
  - url: Schedule AI Setup 1.1.6.exe
    sha512: abc==
    size: 96872448
path: Schedule AI Setup 1.1.6.exe
sha512: abc==
releaseDate: '2026-07-25T12:34:56.000Z'
`;
const meta = parseLatestYml(YML);
t('version 解析', meta.version === '1.1.6');
t('path 解析（含空格文件名）', meta.path === 'Schedule AI Setup 1.1.6.exe');
t('releaseDate 去引号', meta.releaseDate === '2026-07-25T12:34:56.000Z');
t('size 取 files 首项', meta.size === 96872448);
t('无 force 字段 → false', meta.force === false);
t('force: true 解析', parseLatestYml(YML + 'force: true\n').force === true);
t('null 入参 → null', parseLatestYml(null) === null);
t('缺 version → null', parseLatestYml('path: x.exe\n') === null);
t('缺 path → null', parseLatestYml('version: 1.0.0\n') === null);

console.log('B. formatBytes');
t('MB 一位小数', formatBytes(96872448) === '92.4 MB');
t('KB', formatBytes(51200) === '50.0 KB');
t('非法 → 空串', formatBytes(null) === '' && formatBytes(-1) === '');

console.log('C. buildDownloadHref');
t('空格转义', buildDownloadHref('Schedule AI Setup 1.1.6.exe') === '/desktop-updates/Schedule%20AI%20Setup%201.1.6.exe');
t('普通文件名原样', buildDownloadHref('app-1.0.exe') === '/desktop-updates/app-1.0.exe');

report('下载页纯函数');
