# 博客评论外链自动发现和自动发布 Chrome 插件

## 项目目录
D:\zxj\backlinks

## 项目背景
基于哥飞（web.cafe）分享的 SEO 外链策略，开发一个 Chrome 浏览器插件，实现博客评论外链的自动发现和自动发布。

## 核心功能

### 功能一：自动发现
1. 从任意网站出发，用 Semrush/Ahrefs 查其外链列表
2. 插件拦截 Ahrefs/Semrush 页面的 API 请求获取外链数据
3. 逐个分析是否为博客文章，抓取评论列表
4. 从评论中提取其他站长留下的网站链接
5. 用这些网站再去查外链 → 回到第1步，滚雪球式发现
6. 所有数据同步到 Google Sheet

### 功能二：自动发布
- Chrome 插件模拟人类操作
- AI（Gemini 2.0 Flash）读取博客内容，生成相关自然的评论
- 自动填写所有输入框（昵称、邮箱、网站URL、评论内容）
- 支持半自动（人工点提交）和全自动模式
- 结果记录到 Google Sheet（成功/失败、时间戳、URL等）

## 技术要求
- Chrome Manifest V3
- Google Sheets API（OAuth 授权，作为共享数据库）
- Gemini 2.0 Flash API（生成评论内容）
- 拦截 Ahrefs/Semrush 网络请求（chrome.webRequest / declarativeNetRequest）
- 兼容多种博客评论表单（WordPress、Blogger、Ghost 等）
- Popup UI 配置和控制面板
- Background Service Worker 编排任务
- Content Scripts 页面交互

## 设计要点
- 模块化架构，两个功能可独立使用
- 限速和延迟，避免被封
- 错误处理（失败评论、验证码等）
- 数据去重（不重复分析/评论同一URL）
- 进度跟踪和统计面板
- 导出功能

## 成本参考
- Gemini 2.0 Flash：2K请求、10M Token 约 $1.13
- 单条外链成本约 $0.0000624

## 当前状态
详细实现计划已制定（见 PLAN.md），尚未开始编码。下一步从第一阶段开始。
