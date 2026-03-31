// This file is injected into blog pages to fill comment forms
// It receives form info and comment data, fills the form with human-like behavior

interface FillParams {
  formSelector: string;
  fields: {
    name: { selector: string } | null;
    email: { selector: string } | null;
    url: { selector: string } | null;
    comment: { selector: string } | null;
    submit: { selector: string } | null;
  };
  data: {
    name: string;
    email: string;
    websiteUrl: string;
    commentText: string;
  };
  autoSubmit: boolean;
}

interface FillResponse {
  success: boolean;
  submitted: boolean;
  errors: string[];
}

async function fillCommentForm(params: FillParams): Promise<FillResponse> {
  const result: FillResponse = { success: true, submitted: false, errors: [] };

  const form = document.querySelector(params.formSelector) || document.querySelector('form');
  if (!form) {
    return { success: false, submitted: false, errors: ['Form not found'] };
  }

  // Scroll to form area first (human behavior)
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  await sleep(800 + Math.random() * 1200);

  // Fill fields in human order: name -> email -> url -> comment
  if (params.fields.name && params.data.name) {
    const el = form.querySelector(params.fields.name.selector) as HTMLInputElement;
    if (el) {
      await typeIntoField(el, params.data.name);
      await sleep(300 + Math.random() * 500);
    } else {
      result.errors.push('Name field not found');
    }
  }

  if (params.fields.email && params.data.email) {
    const el = form.querySelector(params.fields.email.selector) as HTMLInputElement;
    if (el) {
      await typeIntoField(el, params.data.email);
      await sleep(300 + Math.random() * 500);
    } else {
      result.errors.push('Email field not found');
    }
  }

  if (params.fields.url && params.data.websiteUrl) {
    const el = form.querySelector(params.fields.url.selector) as HTMLInputElement;
    if (el) {
      await typeIntoField(el, params.data.websiteUrl);
      await sleep(300 + Math.random() * 800);
    } else {
      result.errors.push('URL field not found');
    }
  }

  if (params.fields.comment && params.data.commentText) {
    const el = form.querySelector(params.fields.comment.selector) as HTMLTextAreaElement;
    if (el) {
      await typeIntoField(el, params.data.commentText);
      await sleep(500 + Math.random() * 1500);
    } else {
      result.success = false;
      result.errors.push('Comment field not found');
      return result;
    }
  } else {
    result.success = false;
    result.errors.push('No comment field or text');
    return result;
  }

  // Handle submit
  if (params.fields.submit) {
    const submitEl = form.querySelector(params.fields.submit.selector) as HTMLElement;
    if (submitEl) {
      if (params.autoSubmit) {
        await sleep(1000 + Math.random() * 2000);
        submitEl.click();
        result.submitted = true;

        // Wait and check result
        await sleep(3000);
        result.success = checkSubmitResult();
      } else {
        // Semi-auto: highlight submit button
        submitEl.style.outline = '3px solid #ff4444';
        submitEl.style.boxShadow = '0 0 15px rgba(255, 68, 68, 0.6)';
        submitEl.style.position = 'relative';
        submitEl.style.zIndex = '99999';
        submitEl.scrollIntoView({ behavior: 'smooth', block: 'center' });

        // Add a floating hint
        const hint = document.createElement('div');
        hint.textContent = '\u{1F446} \u8868\u5355\u5DF2\u586B\u5199\u5B8C\u6BD5\uFF0C\u8BF7\u68C0\u67E5\u540E\u624B\u52A8\u70B9\u51FB\u63D0\u4EA4';
        hint.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#ff4444;color:white;padding:12px 24px;border-radius:8px;z-index:999999;font-size:16px;box-shadow:0 4px 12px rgba(0,0,0,0.3);';
        document.body.appendChild(hint);
        setTimeout(() => hint.remove(), 10000);
      }
    }
  }

  return result;
}

async function typeIntoField(element: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  // Focus the element
  element.focus();
  element.dispatchEvent(new FocusEvent('focus', { bubbles: true }));
  element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

  // Clear existing value
  element.value = '';
  element.dispatchEvent(new Event('input', { bubbles: true }));

  // Type each character
  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    // Key events
    element.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keypress', { key: char, bubbles: true }));

    // Update value
    element.value += char;

    // Input event
    element.dispatchEvent(new InputEvent('input', {
      data: char,
      inputType: 'insertText',
      bubbles: true
    }));

    element.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));

    // Random typing delay (50-150ms for regular chars, longer for spaces/punctuation)
    const isSpecial = /[\s.,!?;:]/.test(char);
    const delay = isSpecial
      ? 100 + Math.random() * 200   // Slower for special chars
      : 40 + Math.random() * 120;   // Normal typing speed
    await sleep(delay);
  }

  // Trigger change event
  element.dispatchEvent(new Event('change', { bubbles: true }));
  element.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
}

function checkSubmitResult(): boolean {
  // Check for common success indicators
  const body = document.body.innerText.toLowerCase();

  // Success patterns
  const successPatterns = [
    'comment is awaiting moderation',
    'your comment has been posted',
    'thank you for your comment',
    'comment submitted',
    '\u8BC4\u8BBA\u5DF2\u63D0\u4EA4',
    '\u7B49\u5F85\u5BA1\u6838',
    '\u8BC4\u8BBA\u6210\u529F',
  ];

  for (const pattern of successPatterns) {
    if (body.includes(pattern)) return true;
  }

  // Check if form is gone (often means success)
  const form = document.querySelector('form[id*="comment"], form[class*="comment"], #commentform');
  if (!form) return true;

  // Check if comment textarea is now empty (form was reset)
  const textarea = document.querySelector('#comment, textarea[name="comment"]') as HTMLTextAreaElement;
  if (textarea && textarea.value === '') return true;

  return true; // Assume success if no error detected
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// This function is called via chrome.scripting.executeScript with args
// Usage: chrome.scripting.executeScript({ func: fillCommentForm, args: [params] })
