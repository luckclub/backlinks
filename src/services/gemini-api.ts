import { GEMINI_API_URL, OPENROUTER_API_URL } from '../utils/constants';
import { GeneratedComment, AIProvider } from '../models/types';

export class GeminiService {
  private apiKey: string = '';
  private provider: AIProvider = 'openrouter';
  private openrouterModel: string = 'google/gemini-2.5-flash-lite-preview-09-2025';

  configure(opts: { provider: AIProvider; apiKey: string; openrouterModel?: string }): void {
    this.provider = opts.provider;
    this.apiKey = opts.apiKey;
    if (opts.openrouterModel) this.openrouterModel = opts.openrouterModel;
  }

  // Keep backward compat
  setApiKey(key: string): void {
    this.apiKey = key;
  }

  async generateComment(params: {
    blogContent: string;
    blogTitle: string;
    existingComments: string[];
    siteDescription: string;
    siteUrl: string;
    siteName: string;
    commentFormat: 'html' | 'markdown' | 'plain';
  }): Promise<GeneratedComment> {
    if (!this.apiKey) throw new Error('API key not set');

    const prompt = this.buildPrompt(params);

    if (this.provider === 'openrouter') {
      return this.callOpenRouter(prompt);
    } else {
      return this.callGeminiDirect(prompt);
    }
  }

  private async callOpenRouter(prompt: string): Promise<GeneratedComment> {
    const response = await fetch(OPENROUTER_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
        'HTTP-Referer': 'chrome-extension://backlink-publisher',
      },
      body: JSON.stringify({
        model: this.openrouterModel,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.8,
        max_tokens: 500,
        top_p: 0.9,
        provider: {
          order: ['google-vertex', 'google-ai-studio'],
          allow_fallbacks: true,
        },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenRouter error ${response.status}: ${error}`);
    }

    const data = await response.json();
    const text = data.choices?.[0]?.message?.content || '';
    const tokensUsed = data.usage?.total_tokens || 0;

    if (!text) throw new Error('OpenRouter returned empty response');

    return { text: text.trim(), tokensUsed };
  }

  private async callGeminiDirect(prompt: string): Promise<GeneratedComment> {
    const response = await fetch(`${GEMINI_API_URL}?key=${this.apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.8,
          maxOutputTokens: 500,
          topP: 0.9,
        },
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Gemini API error ${response.status}: ${error}`);
    }

    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const tokensUsed = data.usageMetadata?.totalTokenCount || 0;

    if (!text) throw new Error('Gemini returned empty response');

    return { text: text.trim(), tokensUsed };
  }

  private buildPrompt(params: {
    blogContent: string;
    blogTitle: string;
    existingComments: string[];
    siteDescription: string;
    siteUrl: string;
    siteName: string;
    commentFormat: 'html' | 'markdown' | 'plain';
  }): string {
    let linkFormat: string;
    if (params.commentFormat === 'html') {
      linkFormat = `<a href="${params.siteUrl}">锚文本</a>`;
    } else if (params.commentFormat === 'markdown') {
      linkFormat = `[锚文本](${params.siteUrl})`;
    } else {
      linkFormat = params.siteUrl;
    }

    return `写一条博客评论，带上我网站的外链。

我的网站：
- 名称：${params.siteName}
- 链接：${params.siteUrl}
- 介绍：${params.siteDescription}

博客标题：${params.blogTitle}
博客内容摘要：${params.blogContent.slice(0, 2000)}

要求：
1. 语言：跟博客文章一致（英文博客写英文，德文写德文，以此类推）
2. 对文章内容一句话带过即可，重点推荐我的网站
3. 评论中必须包含一个链接，格式：${linkFormat}
4. 锚文本每次随机变化，可以是：网站名称（${params.siteName}）、功能关键词、场景描述等，不要每次一样
5. 长短随机，有时一两句有时一段话，像真人
6. 禁止套话开头（"Great post"、"好文章"、"Thanks for sharing"）
7. 语气自然随意

直接输出评论，不要引号、前缀或解释。`;
  }

  async testConnection(): Promise<boolean> {
    if (!this.apiKey) return false;

    try {
      if (this.provider === 'openrouter') {
        const response = await fetch(OPENROUTER_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({
            model: this.openrouterModel,
            messages: [{ role: 'user', content: 'Say "OK" in one word.' }],
            max_tokens: 10,
          }),
        });
        return response.ok;
      } else {
        const response = await fetch(`${GEMINI_API_URL}?key=${this.apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Say "OK" in one word.' }] }],
            generationConfig: { maxOutputTokens: 10 },
          }),
        });
        return response.ok;
      }
    } catch {
      return false;
    }
  }
}

export const geminiService = new GeminiService();
