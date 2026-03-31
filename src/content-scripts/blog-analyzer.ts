// This file is injected into blog pages via chrome.scripting.executeScript
// It analyzes the page and returns results to the background script

interface AnalysisResult {
  url: string;
  isBlog: boolean;
  platform: 'wordpress' | 'blogger' | 'ghost' | 'custom' | 'unknown';
  title: string;
  content: string;
  hasCommentForm: boolean;
  commentsOpen: boolean;
  comments: { author: string; authorUrl: string | null; content: string; date: string | null }[];
  formInfo: {
    formSelector: string;
    platform: string;
    fields: {
      name: { selector: string } | null;
      email: { selector: string } | null;
      url: { selector: string } | null;
      comment: { selector: string } | null;
      submit: { selector: string } | null;
    };
    hasCaptcha: boolean;
    captchaType: string;
  } | null;
}

function analyzeBlogPage(): AnalysisResult {
  const result: AnalysisResult = {
    url: window.location.href,
    isBlog: false,
    platform: 'unknown',
    title: document.title || '',
    content: '',
    hasCommentForm: false,
    commentsOpen: false,
    comments: [],
    formInfo: null,
  };

  // Detect platform
  result.platform = detectPlatform();

  // Check if blog
  result.isBlog = checkIsBlog(result.platform);

  // Extract main content
  result.content = extractMainContent();
  result.title = extractTitle();

  // Extract comments
  result.comments = extractComments(result.platform);

  // Detect comment form
  const formInfo = detectCommentForm(result.platform);
  if (formInfo) {
    result.hasCommentForm = true;
    result.commentsOpen = true;
    result.formInfo = formInfo;
  }

  return result;
}

function detectPlatform(): AnalysisResult['platform'] {
  // Check meta generator
  const generator = document.querySelector('meta[name="generator"]')?.getAttribute('content')?.toLowerCase() || '';
  if (generator.includes('wordpress')) return 'wordpress';
  if (generator.includes('blogger')) return 'blogger';
  if (generator.includes('ghost')) return 'ghost';

  // Check DOM clues
  if (document.querySelector('#wpadminbar, .wp-block-post-content, body.wordpress')) return 'wordpress';
  if (document.querySelector('.blogspot, .blogger-post')) return 'blogger';
  if (document.querySelector('.gh-content, .ghost-content')) return 'ghost';

  // Check script/link references
  const html = document.documentElement.innerHTML;
  if (html.includes('wp-content') || html.includes('wp-includes')) return 'wordpress';
  if (html.includes('blogger.com') || html.includes('blogspot.com')) return 'blogger';
  if (html.includes('ghost.org') || html.includes('ghost.io')) return 'ghost';

  // Check for any comment form (generic blog)
  if (document.querySelector('form[id*="comment"], form[class*="comment"], #respond')) return 'custom';

  return 'unknown';
}

function checkIsBlog(platform: string): boolean {
  if (platform !== 'unknown') return true;

  let score = 0;

  // Check for article tag
  if (document.querySelector('article')) score += 2;

  // Check for common blog class names
  if (document.querySelector('.post, .entry, .blog-post, .article-content')) score += 2;

  // Check for comment section
  if (document.querySelector('#comments, .comments, .comment-section')) score += 2;

  // Check URL patterns
  const path = window.location.pathname;
  if (/\/blog\/|\/post\/|\/article\/|\/\d{4}\/\d{2}\//.test(path)) score += 2;

  // Check for RSS link
  if (document.querySelector('link[type="application/rss+xml"], link[type="application/atom+xml"]')) score += 1;

  // Check for date/time elements near content
  if (document.querySelector('article time, .post-date, .entry-date, .published')) score += 1;

  return score >= 3;
}

function extractTitle(): string {
  // Try structured elements first
  const h1 = document.querySelector('article h1, .entry-title, .post-title, h1.title, .gh-title');
  if (h1?.textContent) return h1.textContent.trim();

  // Fall back to first h1
  const firstH1 = document.querySelector('h1');
  if (firstH1?.textContent) return firstH1.textContent.trim();

  return document.title || '';
}

function extractMainContent(): string {
  // Try specific content containers
  const selectors = [
    'article .entry-content',
    'article .post-content',
    '.post-body',
    '.entry-content',
    '.post-content',
    '.article-content',
    '.gh-content',
    'article',
    '.blog-post',
    '[role="main"]',
    'main',
  ];

  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el?.textContent && el.textContent.trim().length > 200) {
      return el.textContent.trim().substring(0, 5000);
    }
  }

  // Fallback: body text
  return document.body.innerText.substring(0, 5000);
}

function extractComments(platform: string): AnalysisResult['comments'] {
  const comments: AnalysisResult['comments'] = [];

  const platformSelectors: Record<string, { item: string; author: string; authorLink: string; body: string; date: string }> = {
    wordpress: {
      item: '.comment, .comment-body, li[id^="comment-"]',
      author: '.comment-author .fn, .comment-author-name',
      authorLink: '.comment-author .fn a, .comment-author a, .comment-author-name a',
      body: '.comment-content, .comment-text, .comment-body p',
      date: '.comment-date, .comment-metadata time',
    },
    blogger: {
      item: '.comment-block, .blogger-comment',
      author: '.comment-author, .blogger-comment-author',
      authorLink: '.comment-author a, .blogger-comment-author a',
      body: '.comment-body, .blogger-comment-body',
      date: '.comment-timestamp, .datetime',
    },
    ghost: {
      item: '.comment, .gh-comment',
      author: '.comment-author, .gh-comment-author',
      authorLink: '.comment-author a, .gh-comment-author a',
      body: '.comment-content, .gh-comment-content',
      date: '.comment-date, time',
    },
    custom: {
      item: '.comment, [class*="comment"]',
      author: '[class*="author"], [class*="name"]',
      authorLink: '[class*="author"] a, [class*="name"] a',
      body: '[class*="comment-content"], [class*="comment-text"], [class*="comment-body"]',
      date: '[class*="date"], time',
    },
    unknown: {
      item: '.comment, [class*="comment"]',
      author: '[class*="author"], [class*="name"]',
      authorLink: '[class*="author"] a, [class*="name"] a',
      body: '[class*="comment-content"], [class*="comment-text"], [class*="comment-body"]',
      date: '[class*="date"], time',
    },
  };

  const selectors = platformSelectors[platform] || platformSelectors.unknown;

  const commentEls = document.querySelectorAll(selectors.item);
  commentEls.forEach(el => {
    const authorEl = el.querySelector(selectors.author);
    const authorLinkEl = el.querySelector(selectors.authorLink);
    const bodyEl = el.querySelector(selectors.body);
    const dateEl = el.querySelector(selectors.date);

    const author = authorEl?.textContent?.trim() || '';
    let authorUrl = authorLinkEl?.getAttribute('href') || null;

    // Filter out internal links and empty anchors
    if (authorUrl) {
      try {
        const parsed = new URL(authorUrl, window.location.origin);
        // Skip internal anchors, javascript: links, and same-domain links
        if (authorUrl.startsWith('#') || authorUrl.startsWith('javascript:') || parsed.hostname === window.location.hostname) {
          authorUrl = null;
        }
      } catch {
        authorUrl = null;
      }
    }

    const content = bodyEl?.textContent?.trim() || '';
    const date = dateEl?.textContent?.trim() || null;

    if (author || content) {
      comments.push({ author, authorUrl, content: content.substring(0, 500), date });
    }
  });

  return comments;
}

function detectCommentForm(platform: string): AnalysisResult['formInfo'] {
  // Try platform-specific selectors first
  const formSelectors: Record<string, string[]> = {
    wordpress: ['#commentform', '#respond form', 'form.comment-form'],
    blogger: ['.comment-form form', '#comment-editor'],
    ghost: ['.comment-form form', '.gh-comment-form'],
    custom: ['form[id*="comment"]', 'form[class*="comment"]', 'form[action*="comment"]'],
    unknown: ['form[id*="comment"]', 'form[class*="comment"]', 'form[action*="comment"]', '#respond form'],
  };

  const selectors = formSelectors[platform] || formSelectors.unknown;
  let form: Element | null = null;
  let formSelector = '';

  for (const sel of selectors) {
    form = document.querySelector(sel);
    if (form) {
      formSelector = sel;
      break;
    }
  }

  // Fallback: find any form with a textarea
  if (!form) {
    const forms = document.querySelectorAll('form');
    for (const f of forms) {
      if (f.querySelector('textarea')) {
        form = f;
        formSelector = 'form';
        break;
      }
    }
  }

  if (!form) return null;

  // Detect fields
  const fields = {
    name: findField(form, 'name'),
    email: findField(form, 'email'),
    url: findField(form, 'url'),
    comment: findCommentField(form),
    submit: findSubmitButton(form),
  };

  // Must have at least a comment field
  if (!fields.comment) return null;

  // Detect captcha
  const captchaInfo = detectCaptcha(form);

  return {
    formSelector,
    platform,
    fields,
    hasCaptcha: captchaInfo.hasCaptcha,
    captchaType: captchaInfo.type,
  };
}

function findField(form: Element, fieldType: 'name' | 'email' | 'url'): { selector: string } | null {
  const patterns: Record<string, { ids: string[]; names: string[]; placeholders: RegExp }> = {
    name: {
      ids: ['author', 'name', 'comment-author', 'author-name'],
      names: ['author', 'name', 'author_name', 'comment_author'],
      placeholders: /name|姓名|昵称|称呼|author/i,
    },
    email: {
      ids: ['email', 'mail', 'comment-email', 'author-email'],
      names: ['email', 'mail', 'author_email', 'comment_email'],
      placeholders: /email|邮箱|e-mail|mail/i,
    },
    url: {
      ids: ['url', 'website', 'site', 'comment-url', 'author-url'],
      names: ['url', 'website', 'site', 'author_url'],
      placeholders: /url|website|网站|站点|site|homepage/i,
    },
  };

  const p = patterns[fieldType];

  // Try by id
  for (const id of p.ids) {
    const el = form.querySelector(`#${id}`);
    if (el) return { selector: `#${id}` };
  }

  // Try by name attribute
  for (const name of p.names) {
    const el = form.querySelector(`input[name="${name}"]`);
    if (el) return { selector: `input[name="${name}"]` };
  }

  // Try by type attribute (for email)
  if (fieldType === 'email') {
    const el = form.querySelector('input[type="email"]');
    if (el) return { selector: 'input[type="email"]' };
  }

  if (fieldType === 'url') {
    const el = form.querySelector('input[type="url"]');
    if (el) return { selector: 'input[type="url"]' };
  }

  // Try by placeholder
  const inputs = form.querySelectorAll('input[type="text"], input:not([type])');
  for (const input of inputs) {
    const placeholder = input.getAttribute('placeholder') || '';
    const label = findLabelForInput(input);
    if (p.placeholders.test(placeholder) || p.placeholders.test(label)) {
      const selector = buildSelector(input);
      if (selector) return { selector };
    }
  }

  return null;
}

function findCommentField(form: Element): { selector: string } | null {
  // Try specific IDs
  const ids = ['comment', 'message', 'comment-text', 'comment-content'];
  for (const id of ids) {
    const el = form.querySelector(`#${id}`);
    if (el) return { selector: `#${id}` };
  }

  // Try by name
  const names = ['comment', 'message', 'content', 'comment_content'];
  for (const name of names) {
    const el = form.querySelector(`textarea[name="${name}"]`);
    if (el) return { selector: `textarea[name="${name}"]` };
  }

  // Fallback: first textarea in form
  const textarea = form.querySelector('textarea');
  if (textarea) {
    const selector = buildSelector(textarea);
    if (selector) return { selector };
    return { selector: 'textarea' };
  }

  return null;
}

function findSubmitButton(form: Element): { selector: string } | null {
  // Try submit input
  const submit = form.querySelector('input[type="submit"]');
  if (submit) {
    const selector = buildSelector(submit);
    return { selector: selector || 'input[type="submit"]' };
  }

  // Try button[type="submit"]
  const btn = form.querySelector('button[type="submit"]');
  if (btn) {
    const selector = buildSelector(btn);
    return { selector: selector || 'button[type="submit"]' };
  }

  // Try any button in form
  const anyBtn = form.querySelector('button');
  if (anyBtn) {
    const selector = buildSelector(anyBtn);
    return { selector: selector || 'button' };
  }

  return null;
}

function buildSelector(el: Element): string | null {
  if (el.id) return `#${el.id}`;

  const name = el.getAttribute('name');
  const tag = el.tagName.toLowerCase();
  if (name) return `${tag}[name="${name}"]`;

  const className = el.className;
  if (typeof className === 'string' && className.trim()) {
    const cls = className.trim().split(/\s+/)[0];
    return `${tag}.${cls}`;
  }

  return null;
}

function findLabelForInput(input: Element): string {
  const id = input.id;
  if (id) {
    const label = document.querySelector(`label[for="${id}"]`);
    if (label) return label.textContent || '';
  }

  // Check parent label
  const parentLabel = input.closest('label');
  if (parentLabel) return parentLabel.textContent || '';

  return '';
}

function detectCaptcha(form: Element): { hasCaptcha: boolean; type: string } {
  const root = form.parentElement || document;

  // reCAPTCHA v2
  if (root.querySelector('.g-recaptcha, iframe[src*="recaptcha"]')) {
    return { hasCaptcha: true, type: 'recaptcha_v2' };
  }

  // reCAPTCHA v3
  if (document.querySelector('script[src*="recaptcha/api.js?render"]')) {
    return { hasCaptcha: true, type: 'recaptcha_v3' };
  }

  // hCaptcha
  if (root.querySelector('.h-captcha, iframe[src*="hcaptcha"]')) {
    return { hasCaptcha: true, type: 'hcaptcha' };
  }

  // Cloudflare Turnstile
  if (root.querySelector('.cf-turnstile, iframe[src*="challenges.cloudflare.com"]')) {
    return { hasCaptcha: true, type: 'cloudflare_turnstile' };
  }

  // Math captcha
  const labels = root.querySelectorAll('label, span, p');
  for (const label of labels) {
    if (/\d+\s*[+\-×÷xX*]\s*\d+\s*=/.test(label.textContent || '')) {
      return { hasCaptcha: true, type: 'math_captcha' };
    }
  }

  return { hasCaptcha: false, type: 'none' };
}

// Export the main function for use with chrome.scripting.executeScript
// When this file is injected, it runs analyzeBlogPage() and returns the result
(() => {
  return analyzeBlogPage();
})();
