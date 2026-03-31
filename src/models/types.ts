// Site configuration for multi-site management
export interface MySite {
  id: string;
  name: string;       // 网站名称/品牌名，如 "Bulk Image Generator"
  domain: string;     // 从 URL 自动提取，如 "bulkimagegenerator.app"
  url: string;
  nickname: string;
  email: string;
  description: string;
  enabled: boolean;
  createdAt: string;
}

// AI provider configuration
export type AIProvider = 'gemini' | 'openrouter';

// App configuration stored in chrome.storage.sync
export interface AppConfig {
  mySites: MySite[];
  activeSiteIds: string[];
  aiProvider: AIProvider;
  geminiApiKey: string;
  openrouterApiKey: string;
  openrouterModel: string;
  spreadsheetId: string;
  publishMode: 'semi-auto' | 'full-auto';
  rateLimit: {
    minDelayMs: number;
    maxDelayMs: number;
    maxPerHour: number;
  };
  dataSourceDomains: {
    semrush: string[];
    similarweb: string[];
  };
}

// Blog analysis result
export interface BlogAnalysisResult {
  url: string;
  isBlog: boolean;
  platform: 'wordpress' | 'blogger' | 'ghost' | 'custom' | 'unknown';
  title: string;
  content: string;
  hasCommentForm: boolean;
  commentsOpen: boolean;
  comments: ExtractedComment[];
  commentFormFields: FormFieldInfo[];
}

export interface ExtractedComment {
  author: string;
  authorUrl: string | null;
  content: string;
  date: string | null;
}

export interface FormFieldInfo {
  type: 'name' | 'email' | 'url' | 'comment' | 'submit' | 'unknown';
  selector: string;
  required: boolean;
}

// Detected comment form
export interface DetectedForm {
  formSelector: string;
  platform: 'wordpress' | 'blogger' | 'ghost' | 'disqus' | 'custom';
  fields: {
    name: { selector: string } | null;
    email: { selector: string } | null;
    url: { selector: string } | null;
    comment: { selector: string } | null;
    submit: { selector: string } | null;
  };
  hasCaptcha: boolean;
  captchaType: 'recaptcha_v2' | 'recaptcha_v3' | 'hcaptcha' | 'cloudflare_turnstile' | 'math_captcha' | 'none';
}

// Comment data to fill
export interface CommentData {
  name: string;
  email: string;
  websiteUrl: string;
  commentText: string;
}

// Fill result
export interface FillResult {
  success: boolean;
  errors: string[];
}

// Publish task
export interface PublishTask {
  id: string;
  targetUrl: string;
  siteId: string;
  siteDomain: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped';
  error?: string;
  retries: number;
  maxRetries: number;
}

// Publish config
export interface PublishConfig {
  site: MySite;
  autoSubmit: boolean;
}

// Generated comment from Gemini
export interface GeneratedComment {
  text: string;
  tokensUsed: number;
}

// Captcha info
export interface CaptchaInfo {
  hasCaptcha: boolean;
  type: 'recaptcha_v2' | 'recaptcha_v3' | 'hcaptcha' | 'cloudflare_turnstile' | 'math_captcha' | 'none';
}

// Message types for communication
export type Message =
  | { type: 'START_PUBLISHING'; config: { siteIds: string[]; autoSubmit: boolean } }
  | { type: 'PAUSE_PUBLISHING' }
  | { type: 'RESUME_PUBLISHING' }
  | { type: 'STOP_PUBLISHING' }
  | { type: 'CONFIRM_CONTINUE' }
  | { type: 'SKIP_CONTINUE' }
  | { type: 'GET_STATUS' }
  | { type: 'STATUS_UPDATE'; status: PublishStatus }
  | { type: 'ANALYZE_BLOG'; url: string }
  | { type: 'BLOG_ANALYSIS_RESULT'; result: BlogAnalysisResult }
  | { type: 'FILL_FORM'; form: DetectedForm; data: CommentData; autoSubmit: boolean }
  | { type: 'FILL_RESULT'; result: FillResult & { submitted: boolean } }
  | { type: 'LOG'; level: 'info' | 'warn' | 'error'; message: string; timestamp: string };

export interface PublishStatus {
  isRunning: boolean;
  isPaused: boolean;
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  currentUrl: string | null;
  currentSite: string | null;
  currentStep: string | null;
}

// Google Sheets row for publish record
export interface PublishSheetRow {
  targetUrl: string;
  platform: string;
  [siteDomain: string]: string; // dynamic columns: status per site
}
