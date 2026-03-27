# Schedule App - AI 日程计划生成器

基于 AI 的日程计划生成与展示应用，支持 OCR 识别日程表。

## 功能特性

- 🤖 **AI 日程生成** - 根据自然语言描述自动生成结构化日程表
- 📷 **OCR 识别** - 上传日程表截图，AI 识别并转换为可编辑的日程
- 📚 **规则库管理** - 创建和切换多个规则库，自定义 AI 生成格式
- ✅ **任务追踪** - 右侧面板显示任务，支持打卡状态保存
- 🎨 **多主题** - 5 种主题（Light, Dark, Salt, Sugar, Vinegar），其中有三种主题参考了思源的主题插件"写味"的风格
- 💾 **数据持久化** - localStorage 保存日程历史和任务状态

## 技术栈

- Next.js 14
- React
- Tailwind CSS
- Lucide Icons
- 智谱 AI (GLM-4.7, GLM-4V-Flash)

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env.local
```

编辑 `.env.local`，填入你的智谱 AI API Key：

```
ZHIPU_API_KEY=your_api_key_here
```

获取 API Key: https://open.bigmodel.cn/

### 3. 运行开发服务器

```bash
npm run dev
```

访问 http://localhost:3000

## 使用方法

### 普通生成
1. 在输入框中输入你的计划
2. 点击"生成日程表"按钮

### OCR 识别
1. 点击"OCR识别"按钮
2. 上传日程表截图（JPG/PNG，最大10MB）
3. 确认识别内容（可编辑）
4. 输入新需求（可选）
5. 生成新日程

### 规则管理
- 点击"规则设置"查看和编辑当前规则
- 点击规则库名称可切换已保存的规则库
- 点击"另存为新规则库"创建新的规则库
- 点击"恢复默认"恢复原始默认规则

## 部署

### 构建

```bash
npm run build
```

### 启动生产服务器

```bash
npm start
```

## 项目结构

```
├── src/
│   ├── app/
│   │   ├── page.js          # 主页面
│   │   ├── layout.js        # 布局
│   │   ├── globals.css      # 全局样式和主题
│   │   └── api/
│   │       ├── generate/        # 日程生成 API
│   │       ├── ocr/             # OCR 识别 API
│   │       ├── generate-from-ocr/  # OCR+需求生成
│   │       ├── generate-rules/     # AI 生成规则
│   │       └── rules/            # 规则管理 API
│   ├── components/
│   │   ├── ScheduleTemplate.jsx  # 日程展示组件
│   │   └── ImageUpload.jsx       # 图片上传组件
│   └── lib/
│       └── storage.js         # localStorage 工具
├── data/
│   └── SCHEDULE_RULES.md      # 默认规则文件
└── package.json
```

## 注意事项

- 所有数据（日程历史、任务状态、规则库）存储在浏览器 localStorage 中
- 换设备或清除浏览器数据会丢失个人数据
- 规则库为每个用户独立，不会跨设备同步
