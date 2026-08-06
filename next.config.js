/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  experimental: {
    // tesseract.js 走运行时 require（worker 线程 + .traineddata 文件），不参与 webpack 打包；
    // standalone 输出会通过 nft 追踪把它连 node_modules 一起带上
    serverComponentsExternalPackages: ['tesseract.js'],
  },
}

module.exports = nextConfig
