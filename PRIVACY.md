# 隐私政策 · Privacy Policy

_最后更新 / Last updated: 2026-09-22_

## 摘要（中文）

日程志 Schedule AI 是一个**可自部署、自带 AI 网关配置**的日程应用。本仓库是客户端源码，
**不包含任何服务器、不收集任何遥测**。程序默认不向任何网络系统传输信息，
仅在你（用户，或安装/运行本程序的人）明确配置并主动触发功能时才联网。

> **This program will not transfer any information to other networked systems unless
> specifically requested by the user or the person installing or operating it.**

## 数据流向（如实说明）

程序只在你主动使用相应功能、且已配置对应服务时才发送数据：

1. **AI 日程生成 / 图片识别**
   - 你输入的日程文本，以及上传的日程图片，会发送到**你自己在 `.env.local` 中配置的 AI 网关**
     （当前推荐配置为智谱 bigmodel / Zhipu GLM 系列模型）进行生成或识别。
   - 这些请求直接由你的部署实例发往该网关，网关的日志与留存策略取决于你选择的厂商，
     本项目不介入、不二次转发。若不配置 AI key，相关功能不可用，但程序不会调用任何第三方。
   - 图片识别在 AI 网关全部失败时可退回**本地 OCR**（tesseract.js，完全离线，图片不出本机）。

2. **账号登录**
   - 登录支持 GitHub OAuth 或邮箱魔法链接两种方式，二者都只在**你的部署实例与所选身份提供方之间**发生：
     - GitHub OAuth：与 GitHub 交换登录凭据。
     - 邮箱魔法链接：通过你配置的 SMTP（如 QQ 邮箱）**仅发送**一封含登录链接的邮件，不读取你的邮箱。
   - 会话信息由你自部署服务器上的 NextAuth 管理。

3. **数据同步与存储**
   - 日程、规则、打卡等数据同步存储在**你自部署的服务器**上（文件存储）。
   - 本仓库不含任何服务器端数据、不含任何第三方云存储。数据从未经过本项目作者的服务器。

4. **本程序不做的**
   - 不含任何分析、埋点、崩溃上报或遥测 SDK。
   - 不访问与上述功能无关的网络资源。
   - 桌面客户端仅在你的配置下检查软件更新（指向你自己的更新源）。

## English Summary

Schedule AI is a **self-hosted** schedule app with a **bring-your-own AI gateway**. This repository
contains only the client source code — **no server, no telemetry**.

This program will not transfer any information to other networked systems unless specifically
requested by the user or the person installing or operating it. When you actively use a feature and
have configured the corresponding service, data flows as follows:

- **AI generation / image recognition**: the schedule text you enter and the image you upload are
  sent to the AI gateway **you configure** in `.env.local` (currently Zhipu bigmodel GLM models).
  A local, fully offline OCR (tesseract.js) fallback is used if all AI gateways fail.
- **Sign-in**: GitHub OAuth or email magic-link. Email uses your own SMTP server (e.g. QQ Mail) to
  **send only** a login link; your mailbox is never read.
- **Sync & storage**: all schedule data is stored on **your own self-hosted server**. No data passes
  through the project author's servers, and no third-party cloud storage is involved.
- **Not collected**: no analytics, tracking, crash reporting, or telemetry of any kind.

## 联系方式 / Contact

如有隐私相关问题，请在本仓库提交 issue。 / For privacy questions, open an issue in this repository.
