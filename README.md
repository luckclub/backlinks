# Backlink Publisher - Chrome Extension

博客评论外链自动发布工具。自动发现可评论的博客页面，AI 生成自然评论并带上你的网站外链。

## 功能

### 自动发布
- 从 Google Sheet 读取目标博客 URL
- AI 生成自然评论（支持多语言，跟随文章语言）
- 评论中自动嵌入你的网站锚链接（HTML/Markdown/纯文本自适应）
- 锚文本随机变化（网站名称/功能关键词/场景描述）
- 模拟人类打字填写表单
- 支持全自动（自动提交）和半自动（人工审核）模式
- 发布结果记录到 Google Sheet

### 智能识别
- 自动检测博客平台（WordPress/Blogger/Ghost）
- 检测评论已关闭、需要登录、验证码等情况并跳过
- 点击 Reply/Add comment 按钮展开隐藏表单
- 排除非评论表单（订阅/搜索/联系/登录）
- 先测试表单可用性再调 AI，避免浪费 token

### 多站点管理
- 支持多个自有网站，每个站点独立配置昵称/邮箱/描述
- Google Sheet 作为共享数据库，跨设备同步
- 每个站点在发布记录中有独立状态列

## 安装

### 1. 克隆项目
```bash
git clone <repo-url>
cd backlinks
npm install
```

### 2. 配置
复制配置模板：
```bash
cp config.example.json config.json
```

编辑 `config.json`，填入：
- `openrouterApiKey` — 从 [openrouter.ai/keys](https://openrouter.ai/keys) 获取
- `openrouterModel` — 推荐 `qwen/qwen-turbo`（$0.03/M tokens）
- `spreadsheetId` — Google Sheet URL 中 `/d/` 和 `/edit` 之间的部分
- `googleClientId` — Google Cloud Console OAuth 2.0 客户端 ID

### 3. Google Cloud 配置
1. 创建 [Google Cloud 项目](https://console.cloud.google.com/)
2. 启用 Google Sheets API
3. 创建 OAuth 2.0 客户端 ID（Chrome 扩展类型）
4. OAuth 同意屏幕添加测试用户（你的 Gmail）
5. 将客户端 ID 填入 `config.json`

### 4. 构建
```bash
npm run build
```

### 5. 安装扩展
1. Chrome 打开 `chrome://extensions/`
2. 开启「开发者模式」
3. 点击「加载已解压的扩展程序」
4. 选择 `dist/` 目录

## 使用流程

### 准备
1. 点击扩展图标打开侧边栏
2. 配置页：连接 Google Sheets → 初始化表格 → 测试 AI 连接
3. 添加你的网站（名称、URL、昵称、邮箱、描述）
4. 在「发布记录」Sheet 中添加目标博客 URL（或用导入功能）

### 发布
1. 发布页：勾选要发布的网站
2. 选择模式（默认全自动）
3. 点击「开始发布」

### 全自动流程
```
打开页面 → 分析 → 测试表单 → AI 生成评论 → 填写 → 自动提交 → 下一个
```

### 半自动流程
```
打开页面 → 分析 → 测试表单 → AI 生成评论 → 填写 → 等待
  ├─ 点「提交」→ 自动点提交按钮 → 下一个
  └─ 点「继续」→ 跳过当前 → 下一个
```

## Sheet 状态标记

| 状态 | 含义 |
|------|------|
| （空） | 未处理 |
| ✅ 已发布 3/31 | 发布成功 |
| ⏳ 待确认 | 半自动等待确认中 |
| ⛔ 无表单 | 页面没有评论表单 |
| ⛔ 评论已关闭 | 评论功能关闭 |
| ⛔ 需要登录 | 需要登录才能评论 |
| ⛔ 验证码 | 有 CAPTCHA |
| ⛔ 无法分析 | 脚本注入失败 |
| ⏭ 跳过 | 手动跳过 |
| ❌ 发布失败 | 填写/提交失败 |

## 推荐模型

| 模型 | 价格 (输入/M tokens) | 特点 |
|------|---------------------|------|
| `openai/gpt-oss-20b` | $0.03 | 便宜 |
| `qwen/qwen-turbo` | $0.03 | 便宜，多语言好（推荐） |
| `deepseek/deepseek-chat` | $0.07 | 质量最高 |

## 技术栈
- Chrome Extension Manifest V3
- TypeScript + Webpack
- Google Sheets API（OAuth 2.0）
- OpenRouter API（AI 评论生成）
- Side Panel UI

## 项目结构
```
src/
├── background/          # Service Worker
│   ├── index.ts         # 入口，消息路由
│   ├── task-orchestrator.ts  # 发布编排核心
│   ├── alarm-manager.ts # Keep-alive
│   └── rate-limiter.ts  # 速率控制
├── services/
│   ├── google-sheets.ts # Sheet 读写
│   ├── google-auth.ts   # OAuth 认证
│   ├── gemini-api.ts    # AI 评论生成
│   ├── storage.ts       # 配置存储
│   └── tab-manager.ts   # 标签页管理
├── popup/               # 侧边栏 UI
│   ├── index.html
│   ├── index.ts
│   └── styles/
├── models/types.ts      # 类型定义
└── utils/               # 工具函数
config.json              # 敏感配置（gitignored）
config.example.json      # 配置模板
```
