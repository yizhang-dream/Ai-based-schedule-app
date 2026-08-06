// NextAuth 配置：GitHub OAuth + 邮箱魔法链接，JWT 会话，JSON 文件 Adapter
//  Provider 按环境变量存在与否启用——缺哪个渠道的凭据，登录页就不显示哪个按钮：
//   GITHUB_ID / GITHUB_SECRET        → GitHub 登录
//   EMAIL_SERVER / EMAIL_FROM        → 邮箱魔法链接（nodemailer SMTP 连接串或 JSON）
//   NEXTAUTH_SECRET                  → 会话签名密钥（必须）
//   NEXTAUTH_URL                     → 生产必须（https://域名），本地 dev 自动推断
import GitHubProvider from 'next-auth/providers/github';
import EmailProvider from 'next-auth/providers/email';
import { createTransport } from 'nodemailer';
import { enabledChannels, buildMagicLinkEmail } from './authChannels';
import {
  findUserById, findUserByEmail, createUserRecord, updateUserRecord,
  findAccount, linkAccountRecord, createTokenRecord, consumeTokenRecord,
} from './authStore';

// 把 JSON 文件存储包装成 NextAuth Adapter（会话走 JWT，无需 session 表）
function jsonAdapter() {
  return {
    createUser: (data) => createUserRecord(data),
    getUser: (id) => findUserById(id),
    getUserByEmail: (email) => findUserByEmail(email),
    getUserByAccount: async ({ provider, providerAccountId }) => {
      const account = await findAccount(provider, providerAccountId);
      if (!account) return null;
      return findUserById(account.userId);
    },
    updateUser: ({ id, ...patch }) => updateUserRecord(id, patch),
    linkAccount: (account) => linkAccountRecord(account),
    createVerificationToken: ({ identifier, token, expires }) =>
      createTokenRecord(identifier, token, expires),
    useVerificationToken: ({ identifier, token }) =>
      consumeTokenRecord(identifier, token),
  };
}

const providers = [];
const channels = enabledChannels(process.env);
if (channels.github) {
  providers.push(GitHubProvider({
    clientId: process.env.GITHUB_ID,
    clientSecret: process.env.GITHUB_SECRET,
    // 国内服务器到 github.com 链路慢（6s+ 常见），默认 3500ms 超时必现 OAuthCallbackError
    httpOptions: { timeout: 15000 },
  }));
}
if (channels.email) {
  providers.push(EmailProvider({
    server: process.env.EMAIL_SERVER,
    from: process.env.EMAIL_FROM,
    // 自研 Salt 风格邮件模板（默认模板是纯文本裸链接，不像样）
    async sendVerificationRequest({ identifier: email, url, provider }) {
      const { host } = new URL(url);
      const { subject, text, html } = buildMagicLinkEmail({ url, host, email });
      const transport = createTransport(provider.server);
      await transport.sendMail({ to: email, from: provider.from, subject, text, html });
    },
  }));
}

export const authOptions = {
  adapter: jsonAdapter(),
  providers,
  session: { strategy: 'jwt' },
  secret: process.env.NEXTAUTH_SECRET,
  pages: { signIn: '/auth/signin' },
  callbacks: {
    // token.sub 即 user.id；写进 session.user.id 供 API 路由分桶用
    async session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub;
      return session;
    },
  },
};
