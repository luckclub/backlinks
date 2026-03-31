export const DEFAULT_CONFIG: import('../models/types').AppConfig = {
  mySites: [],
  activeSiteIds: [],
  aiProvider: 'openrouter',
  geminiApiKey: '',
  openrouterApiKey: '',
  openrouterModel: 'qwen/qwen-turbo',
  spreadsheetId: '',
  publishMode: 'semi-auto',
  rateLimit: {
    minDelayMs: 10000,
    maxDelayMs: 30000,
    maxPerHour: 120,
  },
  dataSourceDomains: {
    semrush: ['www.semrush.com'],
    similarweb: ['www.similarweb.com'],
  },
};

export const STORAGE_KEYS = {
  CONFIG: 'app_config',
  PUBLISH_QUEUE: 'publish_queue',
  PUBLISH_STATUS: 'publish_status',
  PROCESSED_URLS: 'processed_urls',
  LOGS: 'logs',
} as const;

export const SHEET_NAMES = {
  DISCOVERED_BACKLINKS: '发现的外链',
  COMMENTER_SITES: '评论者网站',
  PUBLISH_RECORDS: '发布记录',
  MY_SITES: '我的网站',
} as const;

export const GEMINI_API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
export const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const ALARM_NAMES = {
  KEEP_ALIVE: 'keep_alive',
  PROCESS_QUEUE: 'process_queue',
} as const;
