import { MySite, PublishStatus, PublishTask } from '../models/types';
import { sheetsService } from '../services/google-sheets';
import { geminiService } from '../services/gemini-api';
import { tabManager } from '../services/tab-manager';
import { getConfig } from '../services/storage';
import { RateLimiter } from './rate-limiter';
import { logger } from '../utils/logger';
import { generateId, delay } from '../utils/delay';

// Blog analysis function to inject into pages
function analyzeBlogPageInjected(): any {
  // Detect platform
  function detectPlatform(): string {
    const gen = document.querySelector('meta[name="generator"]')?.getAttribute('content')?.toLowerCase() || '';
    if (gen.includes('wordpress')) return 'wordpress';
    if (gen.includes('blogger')) return 'blogger';
    if (gen.includes('ghost')) return 'ghost';
    const html = document.documentElement.innerHTML;
    if (html.includes('wp-content') || html.includes('wp-includes')) return 'wordpress';
    return 'unknown';
  }

  function extractTitle(): string {
    const h1 = document.querySelector('article h1, .entry-title, .post-title, h1.title, .gh-title');
    if (h1?.textContent) return h1.textContent.trim();
    const firstH1 = document.querySelector('h1');
    if (firstH1?.textContent) return firstH1.textContent.trim();
    return document.title || '';
  }

  function extractContent(): string {
    const selectors = [
      'article .entry-content', 'article .post-content', '.post-body',
      '.entry-content', '.post-content', '.article-content', '.gh-content',
      'article', '.blog-post', '[role="main"]', 'main',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el?.textContent && el.textContent.trim().length > 200) {
        return el.textContent.trim().substring(0, 5000);
      }
    }
    return document.body.innerText.substring(0, 5000);
  }

  function extractComments(): string[] {
    const comments: string[] = [];
    const commentEls = document.querySelectorAll('.comment-content, .comment-body p, .comment-text');
    commentEls.forEach(el => {
      const text = el.textContent?.trim();
      if (text && text.length > 10) comments.push(text.substring(0, 300));
    });
    return comments.slice(0, 5);
  }

  // Check if login is required to comment
  function detectLoginRequired(): boolean {
    const text = document.body.innerText.toLowerCase();
    const loginPhrases = [
      'must be logged in', 'log in to', 'login to comment', 'sign in to',
      'debes estar conectado', 'connecté pour', 'angemeldet sein',
      '登录后才能', '登录才能', '请先登录', '需要登录',
      'you must be', 'leave a comment', 'inicia sesión',
    ];
    // Check near comment area specifically
    const commentArea = document.querySelector('#respond, .comments-area, .comment-respond, #comments');
    const areaText = (commentArea?.textContent || '').toLowerCase();
    for (const phrase of loginPhrases) {
      if (areaText.includes(phrase)) return true;
    }
    // Also check for login links in comment area
    if (commentArea?.querySelector('a[href*="login"], a[href*="log-in"], a[href*="wp-login"]')) return true;
    return false;
  }

  // Try clicking Reply / Add comment button to expand hidden comment form
  function tryClickReply(): boolean {
    // Standard reply links
    const replySelectors = [
      '.comment-reply-link', 'a.reply', '.reply a',
      'a[onclick*="reply"]', 'button.reply',
      'a[href*="replytocom"]',
    ];
    for (const sel of replySelectors) {
      const btn = document.querySelector(sel) as HTMLElement;
      if (btn) {
        btn.click();
        return true;
      }
    }
    // Look for "Add comment", "Reply", "Post a comment" etc. by text
    const allClickable = document.querySelectorAll('a, button, [role="button"]');
    const triggerPhrases = [
      'add comment', 'add a comment', 'post a comment', 'leave a comment', 'write a comment',
      'reply', 'respond', 'responder', 'répondre', 'antworten',
      '回复', '发表评论', '添加评论', '写评论',
    ];
    for (const el of allClickable) {
      const text = (el.textContent || '').trim().toLowerCase();
      if (triggerPhrases.some(p => text === p || text === p + 's')) {
        (el as HTMLElement).click();
        return true;
      }
    }
    return false;
  }

  function detectForm(): any {
    // Step 0: Blogger-specific — look for Blogger comment elements
    const bloggerComment = document.querySelector('#comment-editor textarea, #comment-form textarea, .blogger-comment-from textarea, textarea[id="comment-body"]');
    if (bloggerComment) {
      const bloggerForm = bloggerComment.closest('form') || bloggerComment.parentElement;
      if (bloggerForm) {
        return {
          formSelector: bloggerForm.id ? `#${bloggerForm.id}` : 'form',
          fields: {
            name: null, email: null, url: null,
            comment: bloggerComment.id ? { selector: `#${bloggerComment.id}` } : { selector: 'textarea' },
            submit: bloggerForm.querySelector('input[type="submit"], button[type="submit"], .comment-form-submit')
              ? { selector: 'input[type="submit"], button[type="submit"]' } : null,
          },
          hasCaptcha: false, captchaType: 'none',
          commentFormat: 'plain' as const,
        };
      }
    }

    // Step 1: Look for explicit comment forms
    const commentFormSelectors = ['#commentform', '#respond form', 'form.comment-form', 'form[id*="comment"]', 'form[class*="comment"]', 'form[action*="comment"]'];
    let form: Element | null = null;
    let formSelector = '';
    for (const sel of commentFormSelectors) {
      form = document.querySelector(sel);
      if (form) { formSelector = sel; break; }
    }

    // Step 2: Fallback — find form with textarea, exclude obvious non-comment forms
    if (!form) {
      const forms = document.querySelectorAll('form');
      for (const f of forms) {
        if (!f.querySelector('textarea')) continue;

        // Exclude: subscribe/newsletter forms (email-only + subscribe button)
        const inputs = f.querySelectorAll('input:not([type="hidden"]):not([type="submit"])');
        const hasOnlyEmail = inputs.length === 1 && (inputs[0] as HTMLInputElement).type === 'email';
        if (hasOnlyEmail) continue;

        // Exclude: search forms
        if (f.getAttribute('role') === 'search' || f.querySelector('input[type="search"]')) continue;
        const action = (f.getAttribute('action') || '').toLowerCase();
        if (action.includes('search') || action.includes('subscribe') || action.includes('newsletter')) continue;

        // Exclude: login/register forms
        if (action.includes('login') || action.includes('register') || action.includes('signup')) continue;

        // Exclude: contact forms (typically have subject field)
        if (f.querySelector('input[name="subject"], input[name*="subject"]')) continue;

        form = f;
        formSelector = 'form';
        break;
      }
    }

    // If no form found, check why
    if (!form) {
      // Check if comments are closed
      const bodyText = document.body.innerText.toLowerCase();
      const closedPhrases = [
        'comments are closed', 'comments have been disabled', 'commenting is closed',
        'comments off', 'comments are turned off', 'comments disabled',
        '评论已关闭', '评论关闭', '已关闭评论',
        'comentarios cerrados', 'les commentaires sont fermés', 'kommentare geschlossen',
        'コメントは受け付けていません', '댓글이 닫혀',
      ];
      if (closedPhrases.some(p => bodyText.includes(p))) {
        return { commentsClosed: true };
      }
      if (detectLoginRequired()) {
        return { loginRequired: true };
      }
      return { hasReplyButton: tryClickReply() };
    }

    function findInput(ids: string[], names: string[], types: string[]): string | null {
      for (const id of ids) { if (form!.querySelector(`#${id}`)) return `#${id}`; }
      for (const n of names) { if (form!.querySelector(`input[name="${n}"]`)) return `input[name="${n}"]`; }
      for (const t of types) { if (form!.querySelector(`input[type="${t}"]`)) return `input[type="${t}"]`; }
      return null;
    }

    const nameField = findInput(['author', 'name'], ['author', 'name', 'author_name'], []);
    const emailField = findInput(['email', 'mail'], ['email', 'mail', 'author_email'], ['email']);
    const urlField = findInput(['url', 'website'], ['url', 'website', 'site'], ['url']);

    let commentField: string | null = null;
    if (form.querySelector('#comment')) commentField = '#comment';
    else if (form.querySelector('textarea[name="comment"]')) commentField = 'textarea[name="comment"]';
    else if (form.querySelector('textarea')) commentField = 'textarea';

    let submitField: string | null = null;
    if (form.querySelector('#submit')) submitField = '#submit';
    else if (form.querySelector('input[type="submit"]')) submitField = 'input[type="submit"]';
    else if (form.querySelector('button[type="submit"]')) submitField = 'button[type="submit"]';
    else if (form.querySelector('button')) submitField = 'button';

    // Captcha detection
    let hasCaptcha = false;
    let captchaType = 'none';
    if (document.querySelector('.g-recaptcha, iframe[src*="recaptcha"]')) { hasCaptcha = true; captchaType = 'recaptcha_v2'; }
    else if (document.querySelector('.h-captcha, iframe[src*="hcaptcha"]')) { hasCaptcha = true; captchaType = 'hcaptcha'; }
    else if (document.querySelector('.cf-turnstile, iframe[src*="challenges.cloudflare.com"]')) { hasCaptcha = true; captchaType = 'cloudflare_turnstile'; }

    // Detect what link format the comment box supports
    let commentFormat: 'html' | 'markdown' | 'plain' = 'plain';

    // Check for "allowed HTML tags" notice (WordPress standard)
    const pageText = document.body.innerText.toLowerCase();
    const pageHtml = document.body.innerHTML.toLowerCase();
    if (pageHtml.includes('allowed_html') || pageHtml.includes('allowedtags')
        || pageText.includes('<a href') || pageText.includes('you may use')
        || pageText.includes('html tags') || pageText.includes('可以使用')) {
      commentFormat = 'html';
    }

    // WordPress typically allows <a> in comments
    const platform = detectPlatform();
    if (platform === 'wordpress') {
      commentFormat = 'html';
    }

    // Check for Markdown indicators (Ghost, Discourse, etc.)
    if (platform === 'ghost' || pageHtml.includes('markdown') || pageHtml.includes('data-markdown')
        || form.querySelector('.md-editor, .markdown-editor, [data-markdown]')) {
      commentFormat = 'markdown';
    }

    // Check existing comments for <a> tags (proof HTML is rendered)
    const existingCommentHtml = document.querySelector('.comment-content a, .comment-body a');
    if (existingCommentHtml) {
      commentFormat = 'html';
    }

    return {
      formSelector,
      fields: {
        name: nameField ? { selector: nameField } : null,
        email: emailField ? { selector: emailField } : null,
        url: urlField ? { selector: urlField } : null,
        comment: commentField ? { selector: commentField } : null,
        submit: submitField ? { selector: submitField } : null,
      },
      hasCaptcha,
      captchaType,
      commentFormat,
    };
  }

  return {
    url: window.location.href,
    title: extractTitle(),
    content: extractContent(),
    comments: extractComments(),
    platform: detectPlatform(),
    formInfo: detectForm(),
  };
}

// Form filler function to inject into pages
function fillFormInjected(params: {
  formSelector: string;
  fields: any;
  data: { name: string; email: string; websiteUrl: string; commentText: string };
  autoSubmit: boolean;
}): Promise<{ success: boolean; submitted: boolean; errors: string[] }> {
  return new Promise(async (resolve) => {
    const result = { success: true, submitted: false, errors: [] as string[] };

    // Safety timeout: resolve after 20s no matter what
    const safetyTimer = setTimeout(() => {
      result.errors.push('Timeout');
      resolve(result);
    }, 20000);

    function done() {
      clearTimeout(safetyTimer);
      resolve(result);
    }

    function sleep(ms: number): Promise<void> {
      return new Promise(r => setTimeout(r, ms));
    }

    async function typeText(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
      el.focus();
      el.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));

      for (const char of text) {
        el.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
        el.value += char;
        el.dispatchEvent(new InputEvent('input', { data: char, inputType: 'insertText', bubbles: true }));
        el.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
        await sleep(5 + Math.random() * 20);
      }
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }

    const form = document.querySelector(params.formSelector) || document.querySelector('form');
    if (!form) {
      result.success = false; result.errors.push('Form not found'); done();
      return;
    }

    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    await sleep(800 + Math.random() * 1200);

    // Fill each field
    const fieldOrder: [any, string][] = [
      [params.fields.name, params.data.name],
      [params.fields.email, params.data.email],
      [params.fields.url, params.data.websiteUrl],
      [params.fields.comment, params.data.commentText],
    ];

    for (const [field, value] of fieldOrder) {
      if (field && value) {
        const el = form.querySelector(field.selector) as HTMLInputElement;
        if (el) {
          await typeText(el, value);
          await sleep(100 + Math.random() * 200);
        }
      }
    }

    // Submit
    if (params.fields.submit) {
      const submitEl = form.querySelector(params.fields.submit.selector) as HTMLElement;
      if (submitEl) {
        if (params.autoSubmit) {
          await sleep(1000 + Math.random() * 2000);
          submitEl.click();
          result.submitted = true;
        } else {
          submitEl.style.outline = '3px solid #ff4444';
          submitEl.style.boxShadow = '0 0 15px rgba(255,68,68,0.6)';
          submitEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const hint = document.createElement('div');
          hint.textContent = '表单已填写完毕，请检查后手动点击提交';
          hint.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#ff4444;color:white;padding:12px 24px;border-radius:8px;z-index:999999;font-size:16px;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
          document.body.appendChild(hint);
          setTimeout(() => hint.remove(), 10000);
        }
      }
    }

    done();
  });
}

export class TaskOrchestrator {
  private rateLimiter: RateLimiter;
  private isRunning: boolean = false;
  private isPaused: boolean = false;
  private pendingConfirm: { rowIndex: number; siteCol: string; tabId: number; submitSelector: string | null; formSelector: string; submitted: boolean } | null = null;
  private status: PublishStatus = {
    isRunning: false,
    isPaused: false,
    total: 0,
    completed: 0,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    currentUrl: null,
    currentSite: null,
    currentStep: null,
  };

  constructor() {
    this.rateLimiter = new RateLimiter();
  }

  getStatus(): PublishStatus {
    return { ...this.status };
  }

  async startPublishing(siteIds: string[], autoSubmit: boolean): Promise<void> {
    if (this.isRunning) {
      logger.warn('Publishing already in progress');
      return;
    }

    const config = await getConfig();
    const sites = config.mySites.filter(s => siteIds.includes(s.id) && s.enabled);

    if (sites.length === 0) {
      logger.error('No active sites selected');
      return;
    }

    // Update rate limiter config
    this.rateLimiter.updateConfig(config.rateLimit);

    // Set up sheets service
    if (!config.spreadsheetId) {
      logger.error('No Google Sheet ID configured');
      return;
    }
    sheetsService.setSpreadsheetId(config.spreadsheetId);

    // Set up AI provider
    const aiKey = config.aiProvider === 'openrouter' ? config.openrouterApiKey : config.geminiApiKey;
    if (!aiKey) {
      logger.error(`No API key configured for ${config.aiProvider}`);
      return;
    }
    geminiService.configure({
      provider: config.aiProvider,
      apiKey: aiKey,
      openrouterModel: config.openrouterModel,
    });

    this.isRunning = true;
    this.isPaused = false;
    this.status = {
      isRunning: true,
      isPaused: false,
      total: 0,
      completed: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      currentUrl: null,
      currentSite: null,
      currentStep: null,
    };

    this.broadcastStatus();
    logger.info(`Starting publish for ${sites.length} site(s)`);

    try {
      // Ensure site columns exist in publish records
      await sheetsService.ensureAllSiteColumns();

      // Process each site
      for (const site of sites) {
        if (!this.isRunning) break;

        const siteCol = site.name || site.domain; // Column header in publish records
        logger.info(`Processing site: ${siteCol}`);
        const targets = await sheetsService.getUnpublishedTargets(siteCol);
        this.status.total += targets.length;
        this.broadcastStatus();

        for (const target of targets) {
          if (!this.isRunning) break;

          // Wait while paused
          while (this.isPaused && this.isRunning) {
            await delay(1000);
          }
          if (!this.isRunning) break;

          await this.publishToTarget(target, site, autoSubmit, siteCol);
          this.status.completed++;
          this.broadcastStatus();
        }
      }
    } catch (err: any) {
      logger.error(`Publishing error: ${err.message}`);
    } finally {
      this.isRunning = false;
      this.status.isRunning = false;
      this.status.currentUrl = null;
      this.status.currentSite = null;
      this.status.currentStep = null;
      this.broadcastStatus();
      logger.info(`Publishing finished. Success: ${this.status.succeeded}, Failed: ${this.status.failed}, Skipped: ${this.status.skipped}`);
    }
  }

  private async publishToTarget(
    target: { url: string; platform: string; rowIndex: number },
    site: MySite,
    autoSubmit: boolean,
    siteCol: string
  ): Promise<void> {
    this.status.currentUrl = target.url;
    this.status.currentSite = siteCol;
    this.broadcastStatus();

    let tabId: number | undefined;

    try {
      // Step 1: Open page
      this.status.currentStep = 'Opening page...';
      this.broadcastStatus();
      logger.info(`Opening: ${target.url}`);

      const tab = await tabManager.openTab(target.url, true); // Always show the new tab
      tabId = tab.id;
      if (!tabId) throw new Error('Failed to create tab');

      await tabManager.waitForLoad(tabId, 60000); // 60s timeout for heavy pages
      await delay(1500);

      // Step 2: Analyze page
      this.status.currentStep = 'Analyzing blog...';
      this.broadcastStatus();

      const analysis = await tabManager.executeInTab(tabId, analyzeBlogPageInjected);

      if (!analysis) {
        logger.warn(`Failed to analyze page (script blocked?): ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 无法分析');
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Write detected platform back to sheet
      if (analysis.platform && analysis.platform !== 'unknown' && !target.platform) {
        try {
          await sheetsService.updatePlatform(target.rowIndex, analysis.platform);
        } catch (e) { /* non-critical */ }
      }

      if (!analysis.formInfo) {
        logger.warn(`No comment form found: ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 无表单');
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Comments closed
      if (analysis.formInfo.commentsClosed) {
        logger.warn(`Comments closed: ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 评论已关闭');
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Login required
      if (analysis.formInfo.loginRequired) {
        logger.warn(`Login required: ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 需要登录');
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Reply/Add comment button was clicked, wait for form to appear, then re-analyze
      if (analysis.formInfo.hasReplyButton) {
        logger.info(`Clicked Reply/Add comment, waiting for form: ${target.url}`);
        await delay(3000); // Blogger etc. can be slow to expand
        const analysis2 = await tabManager.executeInTab(tabId, analyzeBlogPageInjected);
        if (!analysis2?.formInfo || analysis2.formInfo.loginRequired || analysis2.formInfo.hasReplyButton) {
          logger.warn(`Still no form after Reply click: ${target.url}`);
          await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 无表单');
          this.status.skipped++;
          if (tabId) await tabManager.closeTab(tabId);
          return;
        }
        // Use the new analysis with the expanded form
        Object.assign(analysis, analysis2);
      }

      if (analysis.formInfo.hasCaptcha) {
        logger.warn(`Captcha detected (${analysis.formInfo.captchaType}): ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⛔ 验证码');
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Step 3: Test form fillability BEFORE calling AI (save tokens)
      this.status.currentStep = 'Testing form...';
      this.broadcastStatus();

      const testResult = await tabManager.executeInTab(tabId, (formSel: string, fields: any): { ok: boolean; reason: string } => {
        const form = document.querySelector(formSel) || document.querySelector('form');
        if (!form) return { ok: false, reason: '表单消失' };
        // Check comment textarea exists and is writable
        if (fields.comment) {
          const textarea = form.querySelector(fields.comment.selector) as HTMLTextAreaElement;
          if (!textarea) return { ok: false, reason: '评论框不存在' };
          if (textarea.disabled || textarea.readOnly) return { ok: false, reason: '评论框禁用' };
        } else {
          return { ok: false, reason: '无评论字段' };
        }
        return { ok: true, reason: '' };
      }, [analysis.formInfo.formSelector, analysis.formInfo.fields]);

      if (!testResult?.ok) {
        const reason = testResult?.reason || '表单不可用';
        logger.warn(`Form not fillable (${reason}): ${target.url}`);
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, `⛔ ${reason}`);
        this.status.skipped++;
        if (tabId) await tabManager.closeTab(tabId);
        return;
      }

      // Step 4: Generate comment (only after confirming form works)
      this.status.currentStep = 'Generating comment...';
      this.broadcastStatus();
      logger.info('Generating comment...');

      const comment = await geminiService.generateComment({
        blogTitle: analysis.title,
        blogContent: analysis.content,
        existingComments: analysis.comments,
        siteDescription: site.description,
        siteUrl: site.url,
        siteName: site.name || site.domain,
        commentFormat: analysis.formInfo.commentFormat || 'html',
      });

      logger.info(`Comment generated (${comment.tokensUsed} tokens): ${comment.text.substring(0, 80)}...`);

      // Step 5: Fill form
      this.status.currentStep = 'Filling form...';
      this.broadcastStatus();

      const fillResult = await tabManager.executeInTab(tabId, fillFormInjected, [{
        formSelector: analysis.formInfo.formSelector,
        fields: analysis.formInfo.fields,
        data: {
          name: site.nickname,
          email: site.email,
          websiteUrl: site.url,
          commentText: comment.text,
        },
        autoSubmit,
      }]);

      // Step 5: Record result
      if (fillResult.submitted) {
        // Full-auto: already submitted
        const now = new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, `✅ 已发布 ${now}`);
        this.status.succeeded++;
        logger.info(`✅ Published to ${target.url}`);
        await delay(2000);
        if (tabId) await tabManager.closeTab(tabId);
      } else if (!autoSubmit) {
        // Semi-auto: pause and wait for user to review + click "确认继续"
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '⏳ 待确认');
        this.pendingConfirm = {
          rowIndex: target.rowIndex,
          siteCol,
          tabId: tabId!,
          submitSelector: analysis.formInfo.fields.submit?.selector || null,
          formSelector: analysis.formInfo.formSelector,
          submitted: false,
        };
        this.isPaused = true;
        this.status.isPaused = true;
        this.status.currentStep = '等待人工确认...';
        this.broadcastStatus();
        logger.info(`⏳ Form filled, waiting for confirm: ${target.url}`);
        // publishToTarget returns here; the main loop's while(isPaused) will block
        // until user clicks "确认继续" which calls confirmAndContinue()
      } else {
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, '❌ 发布失败');
        this.status.failed++;
        logger.error(`Failed to fill form: ${target.url} - ${fillResult.errors.join(', ')}`);
        if (tabId) await tabManager.closeTab(tabId);
      }

      await this.rateLimiter.waitForSlot();

    } catch (err: any) {
      logger.error(`Error publishing to ${target.url}: ${err.message}`);
      // Keep status short to fit in sheet cell
      const shortMsg = err.message?.substring(0, 15) || '未知错误';
      try {
        await sheetsService.updatePublishStatus(target.rowIndex, siteCol, `❌ ${shortMsg}`);
      } catch {}
      this.status.failed++;

      if (tabId) {
        await tabManager.closeTab(tabId).catch(() => {});
      }
    }
  }

  // "提交": click submit → mark ✅ → close tab → next
  async confirmAndContinue(): Promise<void> {
    if (!this.pendingConfirm) {
      this.isPaused = false;
      this.status.isPaused = false;
      this.broadcastStatus();
      return;
    }

    const { rowIndex, siteCol, tabId } = this.pendingConfirm;

    try {

    // Try to click submit
    let clicked = false;
    try {
      clicked = await tabManager.executeInTab(tabId, (): boolean => {
        // Strategy 1: find submit by common comment form selectors
        const selectors = [
          '#submit', '#commentform input[type="submit"]', '#commentform button[type="submit"]',
          'form.comment-form input[type="submit"]', 'form.comment-form button[type="submit"]',
          '#respond input[type="submit"]', '#respond button[type="submit"]',
          'form[action*="comment"] input[type="submit"]',
          '.form-submit input[type="submit"]', '.form-submit button',
        ];
        for (const sel of selectors) {
          const btn = document.querySelector(sel) as HTMLElement;
          if (btn) { btn.click(); return true; }
        }
        // Strategy 2: find any visible submit button near comment area
        const allSubmits = document.querySelectorAll('input[type="submit"], button[type="submit"]');
        for (const btn of allSubmits) {
          const el = btn as HTMLElement;
          if (el.offsetParent !== null) { el.click(); return true; }
        }
        // Strategy 3: programmatic form submit
        const form = document.querySelector('#commentform, form.comment-form, form[action*="comment"]') as HTMLFormElement;
        if (form) { try { form.submit(); return true; } catch {} }
        return false;
      });
    } catch {}

    if (!clicked) {
      // Show hint on page
      try {
        await tabManager.executeInTab(tabId, () => {
          const hint = document.createElement('div');
          hint.textContent = '⚠️ 自动提交失败，请手动点击页面上的提交按钮，然后点继续';
          hint.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#ff4444;color:white;padding:12px 24px;border-radius:8px;z-index:999999;font-size:16px;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
          document.body.appendChild(hint);
          setTimeout(() => hint.remove(), 15000);
        });
      } catch {}
      logger.warn('Auto-submit failed, please submit manually then click 继续');
      // Don't block — user can use "继续" to move on
      return;
    }

    // Submitted OK → mark ✅ → close tab → next
    await delay(2000);
    const now = new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
    try { await sheetsService.updatePublishStatus(rowIndex, siteCol, `✅ 已发布 ${now}`); } catch {}
    this.status.succeeded++;
    try { await tabManager.closeTab(tabId); } catch {}
    this.pendingConfirm = null;
    logger.info(`✅ Submitted: row ${rowIndex}`);

    this.isPaused = false;
    this.status.isPaused = false;
    this.broadcastStatus();

    } catch (err: any) {
      // Any error → force reset state so we don't get stuck
      logger.error(`confirmAndContinue error: ${err.message}`);
      this.pendingConfirm = null;
      this.isPaused = false;
      this.status.isPaused = false;
      this.broadcastStatus();
    }
  }

  // "继续": skip current → close tab → next
  async skipAndContinue(): Promise<void> {
    if (this.pendingConfirm) {
      const { rowIndex, siteCol, tabId } = this.pendingConfirm;
      try {
        await sheetsService.updatePublishStatus(rowIndex, siteCol, '⏭ 跳过');
      } catch {}
      this.status.skipped++;
      try { await tabManager.closeTab(tabId); } catch {}
      this.pendingConfirm = null;
      logger.info(`⏭ Skipped: row ${rowIndex}`);
    }
    this.isPaused = false;
    this.status.isPaused = false;
    this.broadcastStatus();
  }

  pause(): void {
    this.isPaused = true;
    this.status.isPaused = true;
    this.broadcastStatus();
    logger.info('Publishing paused');
  }

  resume(): void {
    this.isPaused = false;
    this.status.isPaused = false;
    this.broadcastStatus();
    logger.info('Publishing resumed');
  }

  stop(): void {
    this.isRunning = false;
    this.isPaused = false;
    this.status.isRunning = false;
    this.status.isPaused = false;
    this.pendingConfirm = null;
    this.broadcastStatus();
    logger.info('Publishing stopped');
  }

  private broadcastStatus(): void {
    chrome.runtime.sendMessage({
      type: 'STATUS_UPDATE',
      status: this.getStatus(),
    }).catch(() => {}); // Popup may not be open
  }
}
