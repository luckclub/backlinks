# 博客评论外链自动发现与自动发布 Chrome 插件 — 详细实现计划

## 一、项目目录结构

```
D:\zxj\backlinks\
├── manifest.json                      # Chrome MV3 清单文件
├── package.json                       # 依赖管理
├── webpack.config.js                  # 打包配置
├── tsconfig.json                      # TypeScript 配置
├── .gitignore
│
├── src/
│   ├── background/
│   │   ├── index.ts                   # Service Worker 入口
│   │   ├── task-orchestrator.ts       # 任务编排引擎
│   │   ├── rate-limiter.ts            # 限速器
│   │   ├── alarm-manager.ts           # chrome.alarms 定时任务管理
│   │   └── message-router.ts          # 消息路由
│   │
│   ├── content-scripts/
│   │   ├── semrush-extractor.ts       # Semrush 页面数据提取
│   │   ├── similarweb-extractor.ts    # SimilarWeb 页面数据提取
│   │   ├── blog-analyzer.ts           # 博客页面分析
│   │   ├── comment-form-filler.ts     # 评论表单填写
│   │   ├── comment-form-detector.ts   # 表单类型识别
│   │   └── captcha-detector.ts        # 验证码检测
│   │
│   ├── injected/
│   │   ├── semrush-interceptor.ts     # 注入Semrush页面的fetch/XHR拦截脚本
│   │   └── similarweb-interceptor.ts  # 注入SimilarWeb页面的fetch/XHR拦截脚本
│   │
│   ├── popup/
│   │   ├── index.html                 # Popup 入口
│   │   ├── index.ts                   # Popup 入口 JS
│   │   ├── components/
│   │   │   ├── App.ts                 # 主组件
│   │   │   ├── ConfigPanel.ts         # 配置面板（含多网站管理）
│   │   │   ├── DiscoveryPanel.ts      # 发现功能面板
│   │   │   ├── PublishPanel.ts        # 发布功能面板
│   │   │   ├── ProgressTracker.ts     # 进度追踪
│   │   │   ├── StatsPanel.ts          # 统计面板
│   │   │   └── LogViewer.ts           # 日志查看器
│   │   └── styles/
│   │       └── popup.css
│   │
│   ├── services/
│   │   ├── google-sheets.ts           # Google Sheets API 封装
│   │   ├── google-auth.ts             # OAuth2 认证
│   │   ├── gemini-api.ts              # Gemini 2.0 Flash API 封装
│   │   ├── storage.ts                 # chrome.storage 封装
│   │   └── tab-manager.ts             # 标签页管理
│   │
│   ├── models/
│   │   ├── types.ts                   # TypeScript 类型定义
│   │   ├── backlink.ts                # 外链数据模型
│   │   ├── blog-comment.ts            # 博客评论数据模型
│   │   └── task.ts                    # 任务数据模型
│   │
│   └── utils/
│       ├── dedup.ts                   # URL 去重
│       ├── url-utils.ts               # URL 工具函数
│       ├── delay.ts                   # 随机延迟/人类行为模拟
│       ├── logger.ts                  # 统一日志
│       ├── retry.ts                   # 重试机制
│       └── constants.ts               # 全局常量
│
├── assets/
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
│
├── dist/                              # 构建输出
└── tests/
    ├── unit/
    └── fixtures/
```

## 二、manifest.json 配置

```jsonc
{
  "manifest_version": 3,
  "name": "Backlink Discovery & Publisher",
  "version": "1.0.0",
  "description": "自动发现博客评论外链并发布评论",

  "permissions": [
    "activeTab", "tabs", "storage",
    "identity",          // Google OAuth2
    "alarms",            // 定时任务/保活
    "scripting",         // 动态注入 content script
    "webRequest",        // 观察网络请求
    "notifications"
  ],

  "host_permissions": [
    "https://www.semrush.com/*",
    "https://*.similarweb.com/*",
    "https://sheets.googleapis.com/*",
    "https://www.googleapis.com/*",
    "https://generativelanguage.googleapis.com/*",
    "<all_urls>"
  ],

  "background": {
    "service_worker": "dist/background.js",
    "type": "module"
  },

  "content_scripts": [
    {
      "matches": ["https://www.semrush.com/*", "https://*.semrush.com/*"],
      "js": ["dist/content-scripts/semrush-extractor.js"],
      "run_at": "document_idle"
    },
    {
      "matches": ["https://*.similarweb.com/*"],
      "js": ["dist/content-scripts/similarweb-extractor.js"],
      "run_at": "document_idle"
    }
  ],

  "action": {
    "default_popup": "dist/popup/index.html",
    "default_icon": { "16": "assets/icon16.png", "128": "assets/icon128.png" }
  },

  "oauth2": {
    "client_id": "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
    "scopes": ["https://www.googleapis.com/auth/spreadsheets"]
  },

  "web_accessible_resources": [{
    "resources": ["dist/injected/*.js"],
    "matches": ["https://*.semrush.com/*", "https://*.similarweb.com/*"]
  }]
}
```

**关键技术决策**: 使用 page-level 脚本注入 + fetch/XHR monkey-patch 拦截数据，因为 MV3 的 `webRequest.onCompleted` 无法读取响应体(response body)。

**注意**: Semrush/SimilarWeb 可能是中转站（非官方域名），需要在实际使用时确认真实域名并更新 `matches` 规则。拦截逻辑设计为可配置，用户可在配置面板中修改匹配域名。

## 三、核心模块设计

### 3.1 请求拦截（技术难度最高）

**策略**: Content Script 注入 page-level 脚本到 Semrush/SimilarWeb 页面，monkey-patch `window.fetch` 和 `XMLHttpRequest`，捕获外链 API 响应。

```
Semrush/SimilarWeb 页面发出 fetch 请求
    │
    ▼
注入的脚本拦截 → clone response → 解析 JSON
    │
    ▼ (CustomEvent)
Content Script 接收数据
    │
    ▼ (chrome.runtime.sendMessage)
Background Service Worker 处理
```

核心代码思路：
- 注入脚本 monkey-patch `window.fetch`，匹配 backlinks 相关 API 端点
- 使用 `response.clone()` 读取数据，不影响原始请求
- 通过 `CustomEvent` 传递给 Content Script（因为注入脚本和 Content Script 处于不同执行环境）
- Content Script 再通过 `chrome.runtime.sendMessage` 传给 Background
- API 端点匹配模式存储在配置中（可由用户更新），不硬编码

**中转站适配策略**：
- 配置面板提供"数据源域名"设置项，用户填写实际使用的域名
- 拦截脚本使用通用逻辑：拦截所有 fetch/XHR 响应，根据响应数据结构判断是否为外链数据
- 同时支持关键词匹配模式（URL 中包含 backlink、referring 等）

### 3.2 博客分析模块

通过 `chrome.scripting.executeScript()` 动态注入到目标博客页面。

**博客识别策略**（多维度评分）：
1. `<meta name="generator">` — WordPress/Ghost 等会声明
2. DOM 结构特征：`article` 标签、`.post`/`.entry` 类名
3. URL 模式：`/blog/`、`/post/`、日期格式路径
4. RSS/Atom `<link>` 标签

**评论提取**（按平台匹配 CSS 选择器）：
- WordPress: `#comments .comment .comment-author a[href]`
- Blogger: `.comment-block .comment-author a[href]`
- Ghost: `.comment .comment-author a[href]`
- 通用回退: 查找评论区域内的外链

**数据结构**：
```typescript
interface BlogAnalysisResult {
  url: string;
  isBlog: boolean;
  platform: 'wordpress' | 'blogger' | 'ghost' | 'custom' | 'unknown';
  title: string;
  hasCommentForm: boolean;
  commentsOpen: boolean;
  comments: { author: string; authorUrl: string | null; content: string; }[];
  commentFormFields: { type: string; selector: string; required: boolean; }[];
}
```

### 3.3 Google Sheets 集成

**Google Sheets API 是免费的**，不需要付费。免费配额：每分钟 60 次读/写，对本项目完全够用。

**认证**: 使用 `chrome.identity.getAuthToken()` 获取 OAuth2 token，Chrome 扩展专用方式。

**3个工作表**：

**表1 - 发现的外链**（从 Semrush/SimilarWeb 拦截到的原始数据）

| URL | 来源域名 | 锚文本 | 是否博客 | 评论开放 | 评论数 | 有验证码 | 发现时间 | 分析状态 |
|---|---|---|---|---|---|---|---|---|

**表2 - 评论者网站**（滚雪球种子库）

| 网站URL | 来源博客URL | 评论者昵称 | 已查外链 | 发现时间 |
|---|---|---|---|---|

**表3 - 发布记录**（多网站矩阵式跟踪）

表结构为动态列，每新增一个自己的网站就新增一列：

| 目标URL | 平台 | site-a.com | site-b.com | site-c.com | ... |
|---|---|---|---|---|---|
| blog-a.com/post1 | WordPress | ✅ 成功 3/27 | ⏳ 待审核 3/28 | - | |
| blog-b.com/post2 | WordPress | ✅ 成功 3/27 | - | 🔒 验证码 | |
| blog-c.com/post3 | Ghost | 🔒 跳过 | - | - | |

每行 = 一个目标博客，每列 = 我的一个网站，单元格 = 该网站在该博客的发布状态 + 时间。
新增网站时自动在表头添加新列。

**不再需要"待发布队列"表** — 直接从"发布记录"表中筛选状态为 `-`（未发布）的行即可。

使用 `batchUpdate` 批量写入，避免触发 API 配额限制。

### 3.4 多网站管理

用户可以拥有多个网站，每个网站有独立的昵称、邮箱配置。发布时选择用哪些网站发布。

```typescript
interface MySite {
  id: string;              // 唯一标识（UUID）
  domain: string;          // 网站域名，如 "my-site-a.com"
  url: string;             // 完整 URL，如 "https://my-site-a.com"
  nickname: string;        // 评论时使用的昵称
  email: string;           // 评论时使用的邮箱
  description: string;     // 网站描述（帮助 AI 理解上下文，不出现在评论中）
  enabled: boolean;        // 是否启用
  createdAt: string;       // 创建时间
}

// 存储在 chrome.storage.sync 中，跨设备同步
interface AppConfig {
  mySites: MySite[];                    // 我的网站列表
  activeSiteIds: string[];              // 当前选中要发布的网站
  geminiApiKey: string;
  spreadsheetId: string;
  publishMode: 'semi-auto' | 'full-auto';
  rateLimit: {
    minDelayMs: number;
    maxDelayMs: number;
    maxPerHour: number;
  };
  dataSourceDomains: {                  // 数据源域名配置（支持中转站）
    semrush: string[];                  // 如 ["www.semrush.com", "semrush-mirror.xyz"]
    similarweb: string[];
  };
}
```

**Popup 配置面板 — 多网站管理 UI**：

```
┌──────────────────────────────────────┐
│  我的网站                     [+ 添加] │
├──────────────────────────────────────┤
│  ☑ my-site-a.com                     │
│    昵称: Zhang Wei                   │
│    邮箱: zhang@site-a.com            │
│    描述: Web开发技术博客             │
│    [编辑] [删除]                     │
├──────────────────────────────────────┤
│  ☑ my-site-b.com                     │
│    昵称: Wei Z                       │
│    邮箱: wei@site-b.com              │
│    描述: SEO工具评测站               │
│    [编辑] [删除]                     │
├──────────────────────────────────────┤
│  ☐ my-site-c.com（未启用）           │
│    ...                               │
└──────────────────────────────────────┘
```

**发布时的行为**：
- 用户勾选要发布的网站（可多选）
- 对每个目标博客，依次用每个选中的网站发布评论
- 例如：勾选了 site-a 和 site-b，目标博客有 100 个 → 实际发布 200 条评论
- 同一博客的不同网站发布之间间隔更长（避免连续评论被检测）
- 每条评论由 Gemini 独立生成（不会重复）

### 3.5 Gemini 2.0 Flash 评论生成

直接 HTTP fetch 调用，不引入 SDK。

**Prompt 设计要点**：
- 要求评论与文章内容直接相关
- 自动检测语言，使用与文章相同的语言
- 2-4句话，避免套话（"Great article!"）
- 不在评论中直接提及网站链接（链接填在表单的 URL 字段）
- 参考已有评论的风格
- temperature=0.8 增加多样性
- 同一博客的多条评论（不同网站身份）要确保内容和角度不同

### 3.6 评论表单填写

**表单检测**（多平台适配）：
- WordPress: `#commentform` / `#respond`，字段: `#author`, `#email`, `#url`, `#comment`
- 通用启发式：查找含 `textarea` 的 `<form>`，通过 `name/id/placeholder/label` 推断字段类型

**人类行为模拟**：
- 逐字符输入，随机延迟 50-150ms
- 完整事件序列：`keydown → keypress → input → keyup`
- 字段间随机停顿 500-2000ms
- 提交前随机等待 1-3秒

**两种模式**：
- 半自动：填写完毕后高亮提交按钮，等用户手动点击
- 全自动：自动点击提交，检测结果

### 3.7 验证码检测

检测类型：reCAPTCHA v2/v3、hCaptcha、Cloudflare Turnstile、数学验证码。
策略：检测到验证码 → 跳过该页面，标记为 `skipped`。

### 3.8 限速与反检测

- 请求间隔：5-15秒随机（对数正态分布，更像人类）
- 每分钟最多6个博客访问，每小时120个
- Gemini API：每分钟15次
- 同一博客的不同网站身份评论间隔更长（30-60秒）
- 可选工作时间窗口限制

### 3.9 数据去重

- URL 标准化：移除 `www`、尾部斜杠、追踪参数、统一 https
- 本地 `Set` + `chrome.storage.local` 持久化
- 超过 50000 条时自动清理旧条目
- 发布去重：按 (目标URL, 我的网站) 组合去重，同一网站不会在同一博客重复评论

### 3.10 任务编排引擎（Background Service Worker）

**核心职责**: 管理发现队列和发布队列，控制整个工作流。

**发布流程**（多网站支持）：
```
从"发布记录"表读取状态为 - 的条目
    │
    ▼
对每个目标博客:
    ├─ 对每个选中的网站身份:
    │   ├─ 检查该 (博客, 网站) 组合是否已发布 → 跳过
    │   ├─ 打开博客页面
    │   ├─ 提取文章内容 → Gemini 生成评论（独立生成）
    │   ├─ 用该网站的昵称/邮箱/URL 填写表单
    │   ├─ 提交
    │   ├─ 更新 Sheet 对应单元格状态
    │   └─ 等待 30-60秒（同一博客不同身份间间隔更长）
    │
    └─ 下一个博客（等待 5-15秒）
```

**Service Worker 保活策略**:
- `chrome.alarms` 每 4.5 分钟唤醒一次
- 任务状态持久化到 `chrome.storage`
- 重启时自动恢复队列

## 四、数据流全景图

```
用户在 Semrush/SimilarWeb 浏览外链
        │
        ▼
┌──────────────────────────────────────────────┐
│  Content Script (semrush-extractor.ts)        │
│  注入脚本拦截 fetch 响应，提取外链数据        │
└──────────────┬───────────────────────────────┘
               │ sendMessage
               ▼
┌──────────────────────────────────────────────┐
│  Background Service Worker                    │
│                                              │
│  【发现流程】                                │
│  1. 去重过滤                                 │
│  2. 加入发现队列                             │
│  3. 限速控制                                 │
│  4. 打开后台标签页 → 注入 blog-analyzer      │
│  5. 分析结果：是博客? 评论开放?              │
│  6. 提取评论中的网站链接 → 滚雪球            │
│  7. 可评论博客 → 写入发布记录表（状态 -）    │
│  8. 写入 Google Sheets                       │
│                                              │
│  【发布流程】                                │
│  1. 从发布记录表读取未发布的条目              │
│  2. 对每个目标博客 × 每个选中的网站:         │
│     a. 打开博客页面                          │
│     b. 提取文章内容 → Gemini 生成评论        │
│     c. 用对应网站的昵称/邮箱/URL 填写表单    │
│     d. 半自动/全自动提交                     │
│     e. 更新对应单元格状态                    │
│  3. 网站间间隔 30-60s，博客间间隔 5-15s      │
└──────────────────────────────────────────────┘
        ▲
        │ 状态同步
        ▼
┌──────────────────────────────────────────────┐
│  Popup UI                                     │
│  [发现] [发布] [统计] [配置]                 │
│  配置: 多网站管理 + 数据源域名               │
│  发布: 选择网站 → 进度追踪                   │
│  统计: 按网站分组的成功率                    │
└──────────────────────────────────────────────┘
```

## 五、开发阶段规划（9个阶段）

### 第一阶段：基础骨架与配置管理
**依赖**: 无
**目标**: 项目能构建、扩展能加载、Popup 能打开、配置能保存

1. 初始化 `package.json`、`webpack.config.js`（多入口）、`tsconfig.json`
2. 编写 `manifest.json`
3. 实现 `src/models/types.ts` — 所有类型定义（含 MySite 多网站模型）
4. 实现 `src/utils/constants.ts`、`src/services/storage.ts`
5. 实现 `src/background/message-router.ts` + `src/background/index.ts`（空壳）
6. 实现 Popup 基础 UI（HTML + CSS + 标签页切换 + 配置面板 + 多网站管理）
7. **验收**: 扩展能加载，Popup 能打开，能添加/编辑/删除网站，配置能保存

### 第二阶段：Google Sheets 集成
**依赖**: 第一阶段
**目标**: 能授权、能创建 Sheet、能读写数据

1. Google Cloud Console 创建项目，配置 OAuth2 client
2. 实现 `google-auth.ts` + `google-sheets.ts`
3. 配置面板添加 "连接 Google Sheets" 按钮
4. 首次连接时自动创建3个工作表（发现的外链、评论者网站、发布记录）
5. 发布记录表支持动态列：新增网站时自动添加列
6. **验收**: 点击按钮能授权，能读写 Sheet 数据，添加网站时 Sheet 自动新增列

### 第三阶段：Semrush/SimilarWeb 请求拦截
**依赖**: 第一阶段
**目标**: 浏览 Semrush/SimilarWeb 时自动拦截外链数据

1. 实现 `semrush-extractor.ts` + `injected/semrush-interceptor.ts`
2. 手动抓包确认真实 API 端点和响应结构（含中转站）
3. 解析响应，提取 url、domain、anchor_text、type
4. 同理实现 SimilarWeb 版本
5. 配置面板支持自定义数据源域名（适配中转站）
6. 数据通过消息传递给 Background → 写入 Sheets
7. 实现 `dedup.ts`
8. **验收**: 浏览外链页面时，Popup 显示捕获到的数据量

### 第四阶段：博客分析模块
**依赖**: 第一阶段
**目标**: 给定 URL 列表，自动分析并分类

1. 实现 `blog-analyzer.ts`（博客识别 + 评论提取）
2. 实现 `comment-form-detector.ts`
3. 实现 `tab-manager.ts`
4. Background 集成：打开标签页 → 注入 → 分析 → 关闭
5. **验收**: 分析准确率 > 80%

### 第五阶段：任务编排引擎
**依赖**: 第二、三、四阶段
**目标**: 完整的自动发现流程

1. 实现 `task-orchestrator.ts`（核心编排）
2. 实现 `rate-limiter.ts`
3. 实现 `alarm-manager.ts`（Service Worker 保活）
4. 任务队列持久化
5. 完整发现链路：拦截 → 去重 → 队列 → 分析 → 写入
6. 滚雪球逻辑
7. **验收**: 拦截外链后自动完成整个发现流程

### 第六阶段：Gemini AI 评论生成
**依赖**: 第一阶段
**目标**: 生成自然、相关的评论

1. 实现 `gemini-api.ts`
2. Prompt 模板调优
3. 语言检测 + 多样性控制
4. 同一博客多网站身份的评论差异化
5. Token 用量和成本追踪
6. **验收**: 生成的评论自然、与文章相关，同一博客的多条评论角度不同

### 第七阶段：评论自动填写与发布
**依赖**: 第四、五、六阶段
**目标**: 能自动在博客上发表评论

1. 实现 `comment-form-filler.ts`（人类模拟输入）
2. 多平台适配（WordPress 优先）
3. 实现 `captcha-detector.ts`
4. 半自动 + 全自动模式
5. 多网站身份轮换发布
6. 提交结果检测
7. 发布结果写入 Sheets 对应网站列
8. **验收**: 在 WordPress 博客上用多个网站身份成功发表评论

### 第八阶段：统计面板与导出
**依赖**: 第五、七阶段
**目标**: 完善 UI，数据可视化

1. 统计面板：按网站分组的成功率、总量、平台分布、API 成本
2. 实时日志查看
3. 数据导出（CSV/JSON）
4. Chrome 通知

### 第九阶段：测试与优化
**依赖**: 全部
**目标**: 稳定运行

1. 单元测试
2. 端到端测试
3. Service Worker 保活优化
4. 大量 URL 性能优化
5. 更多博客平台适配
6. 边缘情况处理

## 六、关键技术决策

| 决策点 | 选择 | 理由 |
|---|---|---|
| 数据源 | Semrush + SimilarWeb（支持中转站） | 用户实际使用的工具 |
| 请求拦截方式 | Page-level 脚本注入 + fetch/XHR monkey-patch | MV3 的 webRequest 无法读取响应体 |
| UI 框架 | 原生 HTML/CSS/TS | Popup 简单，避免引入框架增加包体积 |
| 数据存储 | chrome.storage.local + Google Sheets | 本地缓存去重，Sheets 持久化共享（免费） |
| 构建工具 | Webpack | 成熟稳定，多入口支持好 |
| 语言 | TypeScript | 类型安全 |
| Gemini 调用 | 直接 HTTP fetch | 无需 SDK，减少依赖 |
| Service Worker 保活 | chrome.alarms 周期唤醒 + 状态持久化 | MV3 SW 会被系统回收 |
| 多网站管理 | 发布记录表动态列 | 支持无限扩展网站数量 |

## 七、注意事项与风险

1. **MV3 Service Worker 生命周期**: 空闲约5分钟后终止，必须用 `chrome.alarms` 保活 + 状态持久化
2. **Semrush/SimilarWeb 页面变化**: API 端点模式用正则配置，不硬编码；支持自定义域名适配中转站
3. **Google Sheets API 配额**: 每分钟60次读/写（免费），必须批量写入
4. **评论表单多样性**: 第一版聚焦 WordPress（占比最大）
5. **chrome.identity 开发模式**: 需在 Google Cloud Console 配置扩展 ID
6. **`<all_urls>` 权限**: 如要上 Chrome Web Store 审核会严格，自用无影响
7. **同一博客多次评论风险**: 同一博客用不同网站身份评论，间隔要足够长（30-60s），且评论内容必须完全不同
8. **发布记录表动态列**: Google Sheets 列数有上限（18,278列），但实际网站数量远达不到
