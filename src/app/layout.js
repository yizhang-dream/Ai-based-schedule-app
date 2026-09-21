import './globals.css'
import ServiceWorkerRegister from '../components/ServiceWorkerRegister'
import AuthProvider from '../components/AuthProvider'
import ThemeInit from '../components/ThemeInit'

export const metadata = {
  title: '日程志 · Schedule AI',
  description: 'AI 日程规划：一句话生成可执行的一天',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '日程志',
  },
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover', // 独立 PWA 下 env(safe-area-inset-*) 才非零：刘海/Home Indicator 不吃内容
  interactiveWidget: 'resizes-content', // 键盘弹出压缩视口而不是盖住输入框
  themeColor: '#5a7a48', // salt 主题 --accent-primary
}

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN" data-theme="salt" suppressHydrationWarning>
      <head>
        {/* 字体不引外链：fonts.googleapis.com 国内被墙，link 是挂起请求 + 回退闪烁的净伤害。
            globals.css 字体栈保留这些族名——本机装有则用，否则直接落系统字体（视觉可接受）。 */}
      </head>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  const theme = localStorage.getItem('theme') || 'salt';
                  const valid = ['salt', 'sugar', 'vinegar', 'zzz'];
                  document.documentElement.setAttribute('data-theme', valid.includes(theme) ? theme : 'salt');
                } catch (e) {}
              })();
            `,
          }}
        />
        <AuthProvider>{children}</AuthProvider>
        <ThemeInit />
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
