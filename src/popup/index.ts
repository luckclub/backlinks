import './styles/popup.css';
import { AppConfig, MySite, PublishStatus, Message } from '../models/types';
import { getConfig, saveConfig } from '../services/storage';
import { DEFAULT_CONFIG, STORAGE_KEYS } from '../utils/constants';
import { generateId } from '../utils/delay';
import { sheetsService } from '../services/google-sheets';
import { getAuthToken } from '../services/google-auth';

// ========== State ==========
let config: AppConfig;
let status: PublishStatus | null = null;

// ========== Init ==========
document.addEventListener('DOMContentLoaded', async () => {
  config = await getConfig();
  // Migrate: rate limit defaults + switch free models to deepseek-chat
  let migrated = false;
  if (config.rateLimit.minDelayMs === 5000 && config.rateLimit.maxDelayMs === 15000) {
    config.rateLimit.minDelayMs = 10000;
    config.rateLimit.maxDelayMs = 30000;
    migrated = true;
  }
  const outdatedModels = [':free', 'qwen2.5-coder', 'gpt-oss-20b', 'gemini-2.5-flash-lite'];
  if (outdatedModels.some(m => (config.openrouterModel || '').includes(m))) {
    config.openrouterModel = 'qwen/qwen-turbo';
    migrated = true;
  }
  if (migrated) await saveConfig(config);
  await loadFileConfig();
  await syncSitesFromSheet();
  initTabs();
  initConfigPanel();
  initPublishPanel();
  initLogsPanel();
  initModal();
  loadLogs();
  listenForMessages();
  refreshStatus();
});

// Load defaults from config.json (shipped with extension)
async function loadFileConfig(): Promise<void> {
  try {
    const url = chrome.runtime.getURL('config.json');
    const res = await fetch(url);
    if (!res.ok) return;
    const fileConfig = await res.json();

    let changed = false;
    if (fileConfig.openrouterApiKey && !config.openrouterApiKey) {
      config.openrouterApiKey = fileConfig.openrouterApiKey;
      changed = true;
    }
    if (fileConfig.openrouterModel && !config.openrouterModel) {
      config.openrouterModel = fileConfig.openrouterModel;
      changed = true;
    }
    if (fileConfig.spreadsheetId && !config.spreadsheetId) {
      config.spreadsheetId = fileConfig.spreadsheetId;
      changed = true;
    }
    if (changed) await saveConfig(config);
  } catch {
    // config.json not found, skip
  }
}

// ========== Tab Navigation ==========
function initTabs(): void {
  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      const panelId = `panel-${tab.getAttribute('data-tab')}`;
      document.getElementById(panelId)?.classList.add('active');
    });
  });
}

// ========== Config Panel ==========
function initConfigPanel(): void {
  // Load saved values
  (document.getElementById('config-sheet-id') as HTMLInputElement).value = config.spreadsheetId || '';
  (document.getElementById('config-gemini-key') as HTMLInputElement).value = config.geminiApiKey || '';
  (document.getElementById('config-openrouter-key') as HTMLInputElement).value = config.openrouterApiKey || '';

  // Model select
  const modelSelect = document.getElementById('config-openrouter-model') as HTMLSelectElement;
  const modelCustom = document.getElementById('config-openrouter-model-custom') as HTMLInputElement;
  const savedModel = config.openrouterModel || 'nvidia/nemotron-3-super-120b-a12b:free';

  // Check if saved model is in the select options
  const optionExists = Array.from(modelSelect.options).some(opt => opt.value === savedModel);
  if (optionExists) {
    modelSelect.value = savedModel;
  } else {
    modelSelect.value = 'custom';
    modelCustom.value = savedModel;
    modelCustom.style.display = '';
  }

  modelSelect.addEventListener('change', () => {
    if (modelSelect.value === 'custom') {
      modelCustom.style.display = '';
      modelCustom.focus();
    } else {
      modelCustom.style.display = 'none';
    }
  });
  (document.getElementById('config-min-delay') as HTMLInputElement).value = String(config.rateLimit.minDelayMs / 1000);
  (document.getElementById('config-max-delay') as HTMLInputElement).value = String(config.rateLimit.maxDelayMs / 1000);
  (document.getElementById('config-max-per-hour') as HTMLInputElement).value = String(config.rateLimit.maxPerHour);

  // AI provider toggle
  const providerRadios = document.querySelectorAll('input[name="ai-provider"]') as NodeListOf<HTMLInputElement>;
  providerRadios.forEach(radio => {
    if (radio.value === (config.aiProvider || 'openrouter')) radio.checked = true;
    radio.addEventListener('change', () => {
      const isOpenRouter = radio.value === 'openrouter';
      document.getElementById('openrouter-config')!.style.display = isOpenRouter ? '' : 'none';
      document.getElementById('gemini-config')!.style.display = isOpenRouter ? 'none' : '';
    });
  });
  // Set initial visibility
  const isOpenRouter = (config.aiProvider || 'openrouter') === 'openrouter';
  document.getElementById('openrouter-config')!.style.display = isOpenRouter ? '' : 'none';
  document.getElementById('gemini-config')!.style.display = isOpenRouter ? 'none' : '';

  renderSitesList();

  // Connect Sheets
  document.getElementById('btn-connect-sheets')?.addEventListener('click', async () => {
    const badge = document.getElementById('sheets-status')!;
    try {
      badge.textContent = '连接中...';
      badge.className = 'status-badge';
      // Trigger OAuth
      const token = await new Promise<string>((resolve, reject) => {
        chrome.identity.getAuthToken({ interactive: true }, (token) => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(token || '');
        });
      });
      if (token) {
        badge.textContent = '已连接';
        badge.className = 'status-badge success';
      }
    } catch (err: any) {
      badge.textContent = '连接失败';
      badge.className = 'status-badge error';
    }
  });

  // Init Sheets
  document.getElementById('btn-init-sheets')?.addEventListener('click', async () => {
    const badge = document.getElementById('sheets-status')!;
    const sheetId = (document.getElementById('config-sheet-id') as HTMLInputElement).value.trim();
    if (!sheetId) {
      badge.textContent = '请输入 Sheet ID';
      badge.className = 'status-badge error';
      return;
    }
    try {
      badge.textContent = '初始化中...';
      badge.className = 'status-badge';
      await getAuthToken(true);
      sheetsService.setSpreadsheetId(sheetId);
      await sheetsService.initSheets();
      await sheetsService.formatSheets();
      badge.textContent = '初始化并格式化完成';
      badge.className = 'status-badge success';
    } catch (err: any) {
      badge.textContent = err.message || '初始化失败';
      badge.className = 'status-badge error';
    }
  });

  // Format Sheets
  document.getElementById('btn-format-sheets')?.addEventListener('click', async () => {
    const badge = document.getElementById('sheets-status')!;
    const sheetId = (document.getElementById('config-sheet-id') as HTMLInputElement).value.trim();
    if (!sheetId) {
      badge.textContent = '请输入 Sheet ID';
      badge.className = 'status-badge error';
      return;
    }
    try {
      badge.textContent = '格式化中...';
      badge.className = 'status-badge';
      await getAuthToken(false);
      sheetsService.setSpreadsheetId(sheetId);
      await sheetsService.formatSheets();
      badge.textContent = '格式化完成';
      badge.className = 'status-badge success';
    } catch (err: any) {
      badge.textContent = err.message || '格式化失败';
      badge.className = 'status-badge error';
    }
  });

  // Test AI connection
  document.getElementById('btn-test-ai')?.addEventListener('click', async () => {
    const badge = document.getElementById('ai-status')!;
    const provider = (document.querySelector('input[name="ai-provider"]:checked') as HTMLInputElement)?.value || 'openrouter';

    try {
      badge.textContent = '测试中...';
      badge.className = 'status-badge';

      let res: Response;
      if (provider === 'openrouter') {
        const key = (document.getElementById('config-openrouter-key') as HTMLInputElement).value.trim();
        const modelSel = (document.getElementById('config-openrouter-model') as HTMLSelectElement).value;
        const modelCustomVal = (document.getElementById('config-openrouter-model-custom') as HTMLInputElement).value.trim();
        const model = modelSel === 'custom' ? modelCustomVal : modelSel;
        if (!key) { badge.textContent = '请输入 API Key'; badge.className = 'status-badge error'; return; }
        res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
          body: JSON.stringify({
            model: model || 'nvidia/nemotron-3-super-120b-a12b:free',
            messages: [{ role: 'user', content: 'Say "OK" in one word.' }],
            max_tokens: 10,
            provider: {
              order: ['google-vertex', 'google-ai-studio'],
              allow_fallbacks: true,
            },
          }),
        });
      } else {
        const key = (document.getElementById('config-gemini-key') as HTMLInputElement).value.trim();
        if (!key) { badge.textContent = '请输入 API Key'; badge.className = 'status-badge error'; return; }
        res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Say "OK" in one word.' }] }],
              generationConfig: { maxOutputTokens: 10 },
            }),
          }
        );
      }

      if (res.ok) {
        badge.textContent = '连接成功';
        badge.className = 'status-badge success';
      } else {
        const err = await res.text();
        // Extract short error message from JSON response
        let shortErr = `错误 ${res.status}`;
        try {
          const parsed = JSON.parse(err);
          shortErr = parsed.error?.message?.substring(0, 60) || shortErr;
        } catch {}
        badge.textContent = shortErr;
        badge.className = 'status-badge error';
        console.error('AI test error:', res.status, err);
      }
    } catch (e: any) {
      badge.textContent = `连接失败: ${e.message?.substring(0, 40)}`;
      badge.className = 'status-badge error';
      console.error('AI test exception:', e);
    }
  });

  // Save Config
  document.getElementById('btn-save-config')?.addEventListener('click', async () => {
    config.spreadsheetId = (document.getElementById('config-sheet-id') as HTMLInputElement).value.trim();
    config.aiProvider = ((document.querySelector('input[name="ai-provider"]:checked') as HTMLInputElement)?.value || 'openrouter') as any;
    config.geminiApiKey = (document.getElementById('config-gemini-key') as HTMLInputElement).value.trim();
    config.openrouterApiKey = (document.getElementById('config-openrouter-key') as HTMLInputElement).value.trim();
    const modelSel = (document.getElementById('config-openrouter-model') as HTMLSelectElement).value;
    const modelCustomVal = (document.getElementById('config-openrouter-model-custom') as HTMLInputElement).value.trim();
    config.openrouterModel = modelSel === 'custom' ? modelCustomVal : modelSel;
    config.rateLimit.minDelayMs = Number((document.getElementById('config-min-delay') as HTMLInputElement).value) * 1000;
    config.rateLimit.maxDelayMs = Number((document.getElementById('config-max-delay') as HTMLInputElement).value) * 1000;
    config.rateLimit.maxPerHour = Number((document.getElementById('config-max-per-hour') as HTMLInputElement).value);

    await saveConfig(config);
    const btn = document.getElementById('btn-save-config')!;
    btn.textContent = '已保存';
    btn.style.background = 'var(--accent)';
    setTimeout(() => { btn.textContent = '保存配置'; btn.style.background = ''; }, 2000);
  });

  // Add Site
  document.getElementById('btn-add-site')?.addEventListener('click', () => openSiteModal());

  // Sync sites from Sheet
  document.getElementById('btn-sync-sites')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-sync-sites')!;
    btn.textContent = '同步中...';
    try {
      await syncSitesFromSheet();
      renderSitesList();
      renderSiteCheckboxes();
      btn.textContent = '同步完成';
      setTimeout(() => { btn.textContent = '从 Sheet 同步'; }, 2000);
    } catch (e) {
      btn.textContent = '同步失败';
      setTimeout(() => { btn.textContent = '从 Sheet 同步'; }, 2000);
    }
  });
}

// ===== Sync sites from Google Sheets =====
async function syncSitesFromSheet(): Promise<void> {
  if (!config.spreadsheetId) return;
  try {
    await getAuthToken(false);
    sheetsService.setSpreadsheetId(config.spreadsheetId);
    const sheetSites = await sheetsService.getSites();

    // Convert sheet rows to MySite objects, use domain as stable ID
    config.mySites = sheetSites.filter(s => s.domain || s.url).map((s, i) => ({
      id: s.domain || s.url,
      name: s.name,
      domain: s.domain,
      url: s.url,
      nickname: s.nickname,
      email: s.email,
      description: s.description,
      enabled: s.enabled,
      createdAt: '',
      _rowIndex: i + 2,
    } as MySite & { _rowIndex: number }));

    await saveConfig(config);

    // Ensure all site columns exist in "发布记录"
    const added = await sheetsService.ensureAllSiteColumns();
    if (added) await sheetsService.formatSheets();
  } catch (e) {
    console.warn('Failed to sync sites from sheet:', e);
  }
}

function renderSitesList(): void {
  const container = document.getElementById('sites-list')!;
  if (config.mySites.length === 0) {
    container.innerHTML = '<p class="hint">还没有添加网站，可在此添加或在 Google Sheet "我的网站" 表中直接编辑</p>';
    return;
  }

  container.innerHTML = config.mySites.map((site, idx) => `
    <div class="site-card" data-id="${site.id}" data-row="${idx + 2}">
      <div class="site-header">
        <span class="domain">${site.name || site.domain}</span>
        <div class="site-actions">
          <button class="btn-edit" data-id="${site.id}" data-row="${idx + 2}">编辑</button>
          <button class="btn-delete" data-id="${site.id}" data-row="${idx + 2}">删除</button>
        </div>
      </div>
      <div class="details">
        昵称: ${site.nickname} | 邮箱: ${site.email}${!site.enabled ? ' | <span style="color:var(--danger)">已禁用</span>' : ''}
      </div>
    </div>
  `).join('');

  // Bind events
  container.querySelectorAll('.btn-edit').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-id')!;
      const site = config.mySites.find(s => s.id === id);
      if (site) openSiteModal(site, Number(btn.getAttribute('data-row')));
    });
  });

  container.querySelectorAll('.btn-delete').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id')!;
      const rowIndex = Number(btn.getAttribute('data-row'));
      if (confirm('确定删除这个网站？')) {
        // Delete from sheet
        try {
          if (config.spreadsheetId) {
            sheetsService.setSpreadsheetId(config.spreadsheetId);
            await sheetsService.deleteSite(rowIndex);
          }
        } catch (e) { console.warn('Failed to delete from sheet:', e); }
        // Delete from local
        config.mySites = config.mySites.filter(s => s.id !== id);
        config.activeSiteIds = config.activeSiteIds.filter(sid => sid !== id);
        await saveConfig(config);
        renderSitesList();
        renderSiteCheckboxes();
      }
    });
  });
}

// ========== Site Modal ==========
let editingRowIndex: number = 0;

function initModal(): void {
  document.getElementById('btn-cancel-site')?.addEventListener('click', closeSiteModal);
  document.getElementById('btn-save-site')?.addEventListener('click', saveSite);
}

function openSiteModal(site?: MySite, rowIndex?: number): void {
  const modal = document.getElementById('site-modal')!;
  const title = document.getElementById('modal-title')!;
  editingRowIndex = rowIndex || 0;

  if (site) {
    title.textContent = '编辑网站';
    (document.getElementById('site-edit-id') as HTMLInputElement).value = site.id;
    (document.getElementById('site-name') as HTMLInputElement).value = site.name || site.domain;
    (document.getElementById('site-url') as HTMLInputElement).value = site.url;
    (document.getElementById('site-nickname') as HTMLInputElement).value = site.nickname;
    (document.getElementById('site-email') as HTMLInputElement).value = site.email;
    (document.getElementById('site-description') as HTMLTextAreaElement).value = site.description;
  } else {
    title.textContent = '添加网站';
    (document.getElementById('site-edit-id') as HTMLInputElement).value = '';
    (document.getElementById('site-name') as HTMLInputElement).value = '';
    (document.getElementById('site-url') as HTMLInputElement).value = '';
    (document.getElementById('site-nickname') as HTMLInputElement).value = '';
    (document.getElementById('site-email') as HTMLInputElement).value = '';
    (document.getElementById('site-description') as HTMLTextAreaElement).value = '';
  }

  modal.style.display = 'flex';
}

function closeSiteModal(): void {
  document.getElementById('site-modal')!.style.display = 'none';
  editingRowIndex = 0;
}

async function saveSite(): Promise<void> {
  const editId = (document.getElementById('site-edit-id') as HTMLInputElement).value;
  const name = (document.getElementById('site-name') as HTMLInputElement).value.trim();
  const url = (document.getElementById('site-url') as HTMLInputElement).value.trim();
  const nickname = (document.getElementById('site-nickname') as HTMLInputElement).value.trim();
  const email = (document.getElementById('site-email') as HTMLInputElement).value.trim();
  const description = (document.getElementById('site-description') as HTMLTextAreaElement).value.trim();

  if (!name || !url || !nickname || !email) {
    alert('请填写所有必填字段');
    return;
  }

  // Auto-extract domain from URL
  let domain: string;
  try {
    domain = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    alert('URL 格式不正确');
    return;
  }

  const siteData = { name, domain, url, nickname, email, description };

  // Sync to Google Sheet
  if (config.spreadsheetId) {
    try {
      sheetsService.setSpreadsheetId(config.spreadsheetId);
      if (editId && editingRowIndex > 0) {
        await sheetsService.updateSite(editingRowIndex, { ...siteData, enabled: true });
      } else {
        await sheetsService.addSite(siteData);
      }
    } catch (e: any) {
      // If "我的网站" sheet doesn't exist, auto-create it and retry
      if (e.message?.includes('Unable to parse range') || e.message?.includes('400')) {
        try {
          await sheetsService.initSheets();
          if (editId && editingRowIndex > 0) {
            await sheetsService.updateSite(editingRowIndex, { ...siteData, enabled: true });
          } else {
            await sheetsService.addSite(siteData);
          }
        } catch (retryErr: any) {
          alert(`同步到 Google Sheet 失败: ${retryErr.message}`);
        }
      } else {
        alert(`同步到 Google Sheet 失败: ${e.message}`);
      }
    }
  }

  // Create site column in "发布记录"
  try {
    if (config.spreadsheetId) {
      await sheetsService.addSiteColumn(name);
    }
  } catch (e) {
    console.warn('Failed to create site column:', e);
  }

  // Update local config
  if (editId) {
    const idx = config.mySites.findIndex(s => s.id === editId);
    if (idx !== -1) {
      config.mySites[idx] = { ...config.mySites[idx], ...siteData };
    }
  } else {
    config.mySites.push({
      id: domain, // use domain as ID
      ...siteData,
      enabled: true,
      createdAt: new Date().toISOString(),
    });
  }

  await saveConfig(config);
  renderSitesList();
  renderSiteCheckboxes();
  closeSiteModal();
}

// ========== Import Backlinks ==========
async function importBacklinks(): Promise<void> {
  const input = (document.getElementById('import-source') as HTMLInputElement).value.trim();
  const badge = document.getElementById('import-status')!;

  if (!input) {
    badge.textContent = '请输入来源 Sheet URL 或 ID';
    badge.className = 'status-badge error';
    return;
  }

  if (!config.spreadsheetId) {
    badge.textContent = '请先在配置页设置目标 Sheet ID';
    badge.className = 'status-badge error';
    return;
  }

  // Parse Sheet ID and gid from URL or raw ID
  let sourceSheetId: string;
  let gid: number | undefined;

  const urlMatch = input.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) {
    sourceSheetId = urlMatch[1];
    const gidMatch = input.match(/gid=(\d+)/);
    if (gidMatch) gid = Number(gidMatch[1]);
  } else {
    sourceSheetId = input;
  }

  badge.textContent = '导入中...';
  badge.className = 'status-badge';

  try {
    await getAuthToken(false);
    sheetsService.setSpreadsheetId(config.spreadsheetId);
    const result = await sheetsService.importUrlsFromSheet(sourceSheetId, gid);
    // Auto-format after import
    await sheetsService.formatSheets();

    badge.textContent = `导入 ${result.imported} 条，跳过 ${result.skipped} 条重复`;
    badge.className = 'status-badge success';
  } catch (e: any) {
    badge.textContent = e.message || '导入失败';
    badge.className = 'status-badge error';
  }
}

// ========== Publish Panel ==========
function initPublishPanel(): void {
  renderSiteCheckboxes();

  // Import backlinks
  document.getElementById('btn-import')?.addEventListener('click', importBacklinks);

  document.getElementById('btn-start')?.addEventListener('click', startPublishing);
  document.getElementById('btn-confirm')?.addEventListener('click', () => sendMessage({ type: 'CONFIRM_CONTINUE' }));
  document.getElementById('btn-skip')?.addEventListener('click', () => sendMessage({ type: 'SKIP_CONTINUE' }));
  document.getElementById('btn-pause')?.addEventListener('click', () => sendMessage({ type: 'PAUSE_PUBLISHING' }));
  document.getElementById('btn-resume')?.addEventListener('click', () => sendMessage({ type: 'RESUME_PUBLISHING' }));
  document.getElementById('btn-stop')?.addEventListener('click', () => sendMessage({ type: 'STOP_PUBLISHING' }));
}

function renderSiteCheckboxes(): void {
  const container = document.getElementById('site-checkboxes')!;
  if (config.mySites.length === 0) {
    container.innerHTML = '<p class="hint">请先在配置页添加网站</p>';
    return;
  }

  container.innerHTML = config.mySites.filter(s => s.enabled).map(site => `
    <label class="site-checkbox">
      <input type="checkbox" value="${site.id}" ${config.activeSiteIds.includes(site.id) ? 'checked' : ''}>
      <span class="domain">${site.name || site.domain}</span>
      <span class="nickname">(${site.nickname})</span>
    </label>
  `).join('');
}

async function startPublishing(): Promise<void> {
  const checkboxes = document.querySelectorAll('#site-checkboxes input:checked') as NodeListOf<HTMLInputElement>;
  const siteIds = Array.from(checkboxes).map(cb => cb.value);

  if (siteIds.length === 0) {
    alert('请至少选择一个网站');
    return;
  }

  // Save active sites
  config.activeSiteIds = siteIds;
  await saveConfig(config);

  const autoSubmit = (document.getElementById('auto-submit-toggle') as HTMLInputElement).checked;

  sendMessage({
    type: 'START_PUBLISHING',
    config: { siteIds, autoSubmit },
  });
}

function updatePublishUI(status: PublishStatus): void {
  const dot = document.querySelector('.dot')!;
  const statusText = document.getElementById('status-text')!;
  const progressSection = document.getElementById('publish-progress')!;

  const isWaitingConfirm = status.isPaused && status.currentStep === '等待人工确认...';

  if (status.isRunning) {
    dot.className = isWaitingConfirm ? 'dot paused' : status.isPaused ? 'dot paused' : 'dot running';
    statusText.textContent = isWaitingConfirm ? '等待确认' : status.isPaused ? '已暂停' : '运行中';
    progressSection.style.display = 'block';

    // Progress
    const pct = status.total > 0 ? Math.round((status.completed / status.total) * 100) : 0;
    document.getElementById('progress-fill')!.style.width = `${pct}%`;
    document.getElementById('progress-count')!.textContent = `${status.completed}/${status.total}`;
    document.getElementById('stat-success')!.textContent = String(status.succeeded);
    document.getElementById('stat-failed')!.textContent = String(status.failed);
    document.getElementById('stat-skipped')!.textContent = String(status.skipped);

    // Current task
    const taskEl = document.getElementById('current-task')!;
    if (status.currentUrl) {
      taskEl.textContent = `${status.currentStep || ''} ${status.currentUrl}`;
    }

    // Buttons
    document.getElementById('btn-start')!.style.display = 'none';
    document.getElementById('btn-confirm')!.style.display = isWaitingConfirm ? '' : 'none';
    document.getElementById('btn-skip')!.style.display = isWaitingConfirm ? '' : 'none';
    document.getElementById('btn-pause')!.style.display = (status.isPaused || isWaitingConfirm) ? 'none' : '';
    document.getElementById('btn-resume')!.style.display = (status.isPaused && !isWaitingConfirm) ? '' : 'none';
    document.getElementById('btn-stop')!.style.display = '';
  } else {
    dot.className = 'dot stopped';
    statusText.textContent = status.total > 0 ? '已完成' : '已停止';

    document.getElementById('btn-start')!.style.display = '';
    document.getElementById('btn-confirm')!.style.display = 'none';
    document.getElementById('btn-skip')!.style.display = 'none';
    document.getElementById('btn-pause')!.style.display = 'none';
    document.getElementById('btn-resume')!.style.display = 'none';
    document.getElementById('btn-stop')!.style.display = 'none';

    if (status.total === 0) {
      progressSection.style.display = 'none';
    }
  }
}

// ========== Logs Panel ==========
function initLogsPanel(): void {
  document.getElementById('btn-clear-logs')?.addEventListener('click', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.LOGS]: [] });
    document.getElementById('log-container')!.innerHTML = '';
  });
}

async function loadLogs(): Promise<void> {
  const data = await chrome.storage.local.get(STORAGE_KEYS.LOGS);
  const logs = data[STORAGE_KEYS.LOGS] || [];
  const container = document.getElementById('log-container')!;

  container.innerHTML = logs.map((log: any) => formatLogEntry(log)).join('');
  container.scrollTop = container.scrollHeight;
}

function appendLog(log: { level: string; message: string; timestamp: string }): void {
  const container = document.getElementById('log-container')!;
  container.innerHTML += formatLogEntry(log);
  container.scrollTop = container.scrollHeight;
}

function formatLogEntry(log: { level: string; message: string; timestamp: string }): string {
  const time = new Date(log.timestamp).toLocaleTimeString('zh-CN');
  return `<div class="log-entry ${log.level}"><span class="log-time">${time}</span> <span class="log-level">[${log.level.toUpperCase()}]</span> ${escapeHtml(log.message)}</div>`;
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ========== Message Handling ==========
function listenForMessages(): void {
  chrome.runtime.onMessage.addListener((message: Message) => {
    if (message.type === 'STATUS_UPDATE') {
      status = message.status;
      updatePublishUI(message.status);
    }
    if (message.type === 'LOG') {
      appendLog(message);
    }
  });
}

function sendMessage(message: Message): void {
  chrome.runtime.sendMessage(message).catch(() => {});
}

async function refreshStatus(): Promise<void> {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    if (result && result.isRunning !== undefined) {
      updatePublishUI(result);
    }
  } catch {
    // Background may not be ready
  }
}
