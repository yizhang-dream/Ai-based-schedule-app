// 登录渠道开关与邮箱魔法链接邮件模板（纯函数，node 测试可直测）
// 渠道按环境变量成对存在启用——只有一半是配置错误，视为未配置（防半残按钮）：
//   GITHUB_ID + GITHUB_SECRET → GitHub 登录
//   EMAIL_SERVER + EMAIL_FROM → 邮箱魔法链接
export function enabledChannels(env) {
  return {
    github: !!(env.GITHUB_ID && env.GITHUB_SECRET),
    email: !!(env.EMAIL_SERVER && env.EMAIL_FROM),
  };
}

export function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 魔法链接邮件：Salt「Sage Garden」风格，邮件客户端兼容约束——
// 表格布局 + 全内联样式 + 系统字体栈，不引外部图片/字体/CSS（会被客户端剥离或进垃圾箱）
export function buildMagicLinkEmail({ url, host, email }) {
  const safeUrl = escapeHtml(url);
  const safeHost = escapeHtml(host);
  const safeEmail = escapeHtml(email);

  const subject = '日程志 · 登录验证链接';

  const text = [
    '日程志 · 登录验证',
    '',
    `你正在登录 ${email || ''}（${host || ''}）。`,
    '点击链接完成登录（24 小时内有效，仅可使用一次）：',
    url,
    '',
    '若非本人操作，请忽略本邮件。',
  ].join('\n');

  const html = `<body style="margin:0;padding:0;background:#f2f4ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f2f4ee;padding:32px 16px;">
  <tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;background:#ffffff;border:1px solid #c8d0bc;border-radius:12px;">
      <tr><td style="padding:32px 32px 4px;text-align:center;">
        <p style="margin:0 0 8px;font-family:'Courier New',monospace;font-size:10px;letter-spacing:2px;color:#5a7a48;">SCHEDULE AI · 登录验证</p>
        <h1 style="margin:0;font-family:Georgia,'Songti SC','STSong',serif;font-size:26px;font-weight:bold;color:#2a3224;">日程志</h1>
      </td></tr>
      <tr><td style="padding:16px 32px 0;">
        <p style="margin:0;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:14px;line-height:1.7;color:#4e5a44;">
          你正在登录 <b style="color:#2a3224;">${safeEmail}</b>（${safeHost}）。点击下面的按钮完成登录：
        </p>
      </td></tr>
      <tr><td align="center" style="padding:20px 32px 24px;">
        <a href="${safeUrl}" style="display:inline-block;background:#5a7a48;color:#ffffff;text-decoration:none;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;font-weight:bold;letter-spacing:1px;padding:12px 36px;border-radius:8px;">登录日程志</a>
      </td></tr>
      <tr><td style="padding:0 32px 28px;border-top:1px solid #edf0e8;">
        <p style="margin:16px 0 6px;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;color:#8a9680;">按钮无效时，复制链接到浏览器打开：</p>
        <p style="margin:0 0 12px;font-family:'Courier New',monospace;font-size:11px;line-height:1.6;word-break:break-all;color:#5a7a48;">${safeUrl}</p>
        <p style="margin:0;font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;font-size:12px;line-height:1.7;color:#8a9680;">
          链接 24 小时内有效，仅可使用一次。<br>若非本人操作，请忽略本邮件——链接不会泄露你的账号。
        </p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>`;

  return { subject, text, html };
}
