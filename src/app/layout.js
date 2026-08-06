import './globals.css'
import ServiceWorkerRegister from '../components/ServiceWorkerRegister'
import AuthProvider from '../components/AuthProvider'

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
  themeColor: '#5a7a48', // salt 主题 --accent-primary
}

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <link
          href="https://fonts.googleapis.com/css2?family=Crimson+Pro:ital,wght@0,400;0,600;0,700;1,400&family=DM+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400&family=JetBrains+Mono:wght@400;500&family=Archivo+Black&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                const theme = localStorage.getItem('theme') || 'salt';
                const valid = ['salt', 'sugar', 'vinegar', 'zzz'];
                document.documentElement.setAttribute('data-theme', valid.includes(theme) ? theme : 'salt');
              })();
            `,
          }}
        />
        <AuthProvider>{children}</AuthProvider>
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
