import { getAuthToken } from './google-auth';

const BASE_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

async function sheetsRequest(url: string, options: RequestInit = {}): Promise<any> {
  const token = await getAuthToken(false);
  const response = await fetch(url, {
    ...options,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...options.headers,
    },
  });
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Sheets API error ${response.status}: ${error}`);
  }
  return response.json();
}

export class GoogleSheetsService {
  private spreadsheetId: string = '';

  setSpreadsheetId(id: string): void {
    this.spreadsheetId = id;
  }

  private get baseUrl(): string {
    return `${BASE_URL}/${this.spreadsheetId}`;
  }

  // Initialize: create sheets if they don't exist
  async initSheets(): Promise<void> {
    const info = await sheetsRequest(this.baseUrl);
    const existingSheets = info.sheets?.map((s: any) => s.properties.title) || [];

    const requiredSheets = ['发现的外链', '评论者网站', '发布记录', '我的网站'];
    const toCreate = requiredSheets.filter(name => !existingSheets.includes(name));

    if (toCreate.length === 0) return;

    const requests = toCreate.map(title => ({
      addSheet: { properties: { title } }
    }));

    await sheetsRequest(`${this.baseUrl}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    });

    // Set up headers for publish record
    if (toCreate.includes('发布记录')) {
      await this.setPublishHeaders(['目标URL', '平台']);
    }

    // Set up headers for my sites
    if (toCreate.includes('我的网站')) {
      await sheetsRequest(
        `${this.baseUrl}/values/我的网站!A1:G1?valueInputOption=RAW`,
        {
          method: 'PUT',
          body: JSON.stringify({ values: [['网站名称', '域名', 'URL', '昵称', '邮箱', '描述', '启用']] }),
        }
      );
    }

    // Ensure all existing sites have columns in publish records
    await this.ensureAllSiteColumns();
  }

  // Format sheets: column widths, header style, freeze row
  async formatSheets(): Promise<void> {
    // Always ensure "我的网站" headers are up-to-date (7 columns)
    try {
      await sheetsRequest(
        `${this.baseUrl}/values/我的网站!A1:G1?valueInputOption=RAW`,
        {
          method: 'PUT',
          body: JSON.stringify({ values: [['网站名称', '域名', 'URL', '昵称', '邮箱', '描述', '启用']] }),
        }
      );
    } catch { /* sheet may not exist yet */ }

    const info = await sheetsRequest(this.baseUrl);
    const sheets = info.sheets || [];

    // Build a map: sheetName -> sheetId
    const sheetIdMap: Record<string, number> = {};
    for (const s of sheets) {
      sheetIdMap[s.properties.title] = s.properties.sheetId;
    }

    const requests: any[] = [];

    // Helper: set column width
    const setColWidth = (sheetId: number, colIndex: number, width: number) => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: colIndex, endIndex: colIndex + 1 },
        properties: { pixelSize: width },
        fields: 'pixelSize',
      },
    });

    // Helper: bold + background for header row
    const formatHeader = (sheetId: number, colCount: number) => [
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: colCount },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.925, green: 0.937, blue: 0.957 },
              textFormat: { bold: true, fontSize: 10 },
              verticalAlignment: 'MIDDLE',
              padding: { top: 4, bottom: 4, left: 6, right: 6 },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat,verticalAlignment,padding)',
        },
      },
      {
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
          fields: 'gridProperties.frozenRowCount',
        },
      },
    ];

    // Helper: set text clipping for a column range
    const setClip = (sheetId: number, colIndex: number) => ({
      repeatCell: {
        range: { sheetId, startRowIndex: 1, startColumnIndex: colIndex, endColumnIndex: colIndex + 1 },
        cell: {
          userEnteredFormat: { wrapStrategy: 'CLIP' },
        },
        fields: 'userEnteredFormat.wrapStrategy',
      },
    });

    // Format "发布记录"
    if (sheetIdMap['发布记录'] !== undefined) {
      const sid = sheetIdMap['发布记录'];
      // Get current header count
      const headers = await this.getPublishHeaders();
      const colCount = Math.max(headers.length, 2);

      requests.push(
        setColWidth(sid, 0, 360),  // 目标URL
        setColWidth(sid, 1, 100),  // 平台
        setClip(sid, 0),           // clip long URLs
        ...formatHeader(sid, colCount),
      );
      // Site status columns: width + center alignment
      for (let i = 2; i < colCount; i++) {
        requests.push(setColWidth(sid, i, 120));
      }
      if (colCount > 2) {
        requests.push({
          repeatCell: {
            range: { sheetId: sid, startRowIndex: 1, startColumnIndex: 2, endColumnIndex: colCount },
            cell: {
              userEnteredFormat: {
                horizontalAlignment: 'CENTER',
                verticalAlignment: 'MIDDLE',
                wrapStrategy: 'CLIP',
              },
            },
            fields: 'userEnteredFormat(horizontalAlignment,verticalAlignment,wrapStrategy)',
          },
        });
      }
      // Fixed row height for publish records
      requests.push({
        updateDimensionProperties: {
          range: { sheetId: sid, dimension: 'ROWS', startIndex: 1, endIndex: 1000 },
          properties: { pixelSize: 24 },
          fields: 'pixelSize',
        },
      });
    }

    // Format "我的网站"
    if (sheetIdMap['我的网站'] !== undefined) {
      const sid = sheetIdMap['我的网站'];
      requests.push(
        setColWidth(sid, 0, 180),  // 网站名称
        setColWidth(sid, 1, 160),  // 域名
        setColWidth(sid, 2, 260),  // URL
        setColWidth(sid, 3, 90),   // 昵称
        setColWidth(sid, 4, 200),  // 邮箱
        setColWidth(sid, 5, 250),  // 描述
        setColWidth(sid, 6, 50),   // 启用
        setClip(sid, 5),           // clip description
        ...formatHeader(sid, 7),
      );
      // Set row height for data rows to a fixed size (prevent description from stretching)
      requests.push({
        updateDimensionProperties: {
          range: { sheetId: sid, dimension: 'ROWS', startIndex: 1, endIndex: 100 },
          properties: { pixelSize: 28 },
          fields: 'pixelSize',
        },
      });
    }

    // Format "发现的外链"
    if (sheetIdMap['发现的外链'] !== undefined) {
      const sid = sheetIdMap['发现的外链'];
      requests.push(...formatHeader(sid, 5));
    }

    // Format "评论者网站"
    if (sheetIdMap['评论者网站'] !== undefined) {
      const sid = sheetIdMap['评论者网站'];
      requests.push(...formatHeader(sid, 5));
    }

    if (requests.length > 0) {
      await sheetsRequest(`${this.baseUrl}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests }),
      });
    }
  }

  // Set publish record headers
  private async setPublishHeaders(headers: string[]): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/发布记录!A1:${this.colLetter(headers.length)}1?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [headers] }),
      }
    );
  }

  // Get current publish record headers (to know which site columns exist)
  async getPublishHeaders(): Promise<string[]> {
    try {
      const data = await sheetsRequest(
        `${this.baseUrl}/values/发布记录!1:1`
      );
      return data.values?.[0] || ['目标URL', '平台'];
    } catch {
      return ['目标URL', '平台'];
    }
  }

  // Add a new site column to publish record (use site name as header)
  async addSiteColumn(columnName: string): Promise<void> {
    const headers = await this.getPublishHeaders();
    if (headers.includes(columnName)) return;

    headers.push(columnName);
    await this.setPublishHeaders(headers);
  }

  // Ensure all enabled sites from "我的网站" have columns in "发布记录"
  async ensureAllSiteColumns(): Promise<boolean> {
    const sites = await this.getSites();
    const siteNames = sites.filter(s => s.enabled && (s.name || s.domain)).map(s => s.name || s.domain);
    if (siteNames.length === 0) return false;

    const headers = await this.getPublishHeaders();
    const missing = siteNames.filter(n => !headers.includes(n));
    if (missing.length === 0) return false;

    headers.push(...missing);
    await this.setPublishHeaders(headers);
    return true;
  }

  // Update platform column (B) for a publish record row
  async updatePlatform(rowIndex: number, platform: string): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/发布记录!B${rowIndex}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [[platform]] }),
      }
    );
  }

  // Get all publish records
  async getPublishRecords(): Promise<{ headers: string[]; rows: string[][] }> {
    try {
      const data = await sheetsRequest(
        `${this.baseUrl}/values/发布记录`
      );
      const allRows = data.values || [];
      const headers = allRows[0] || ['目标URL', '平台'];
      const rows = allRows.slice(1);
      return { headers, rows };
    } catch {
      return { headers: ['目标URL', '平台'], rows: [] };
    }
  }

  // Get unpublished targets for a specific site
  async getUnpublishedTargets(siteDomain: string): Promise<{ url: string; platform: string; rowIndex: number }[]> {
    const { headers, rows } = await this.getPublishRecords();
    const siteColIndex = headers.indexOf(siteDomain);

    if (siteColIndex === -1) return [];

    const targets: { url: string; platform: string; rowIndex: number }[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const url = row[0] || '';
      const platform = row[1] || '';
      const status = row[siteColIndex] || '';

      // Empty or '-' means not yet published
      if (url && (!status || status === '-')) {
        targets.push({ url, platform, rowIndex: i + 2 }); // +2 for header row and 1-based index
      }
    }
    return targets;
  }

  // Update publish status for a specific (targetUrl, site) cell
  async updatePublishStatus(rowIndex: number, siteDomain: string, status: string): Promise<void> {
    const headers = await this.getPublishHeaders();
    const colIndex = headers.indexOf(siteDomain);
    if (colIndex === -1) return;

    const cell = `发布记录!${this.colLetter(colIndex + 1)}${rowIndex}`;
    await sheetsRequest(
      `${this.baseUrl}/values/${cell}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [[status]] }),
      }
    );
  }

  // Add a new target URL row to publish records
  async addPublishTarget(url: string, platform: string): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/发布记录!A:B:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: [[url, platform]] }),
      }
    );
  }

  // Batch add target URLs
  async batchAddPublishTargets(targets: { url: string; platform: string }[]): Promise<void> {
    if (targets.length === 0) return;
    const values = targets.map(t => [t.url, t.platform]);
    await sheetsRequest(
      `${this.baseUrl}/values/发布记录!A:B:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values }),
      }
    );
  }

  // Test connection
  async testConnection(): Promise<boolean> {
    try {
      await sheetsRequest(this.baseUrl);
      return true;
    } catch {
      return false;
    }
  }

  // ===== My Sites (从 Sheet 读写网站配置) =====

  // Read all sites from sheet
  async getSites(): Promise<{ name: string; domain: string; url: string; nickname: string; email: string; description: string; enabled: boolean }[]> {
    try {
      const data = await sheetsRequest(`${this.baseUrl}/values/我的网站`);
      const rows = data.values || [];
      if (rows.length <= 1) return []; // Only header or empty

      return rows.slice(1).filter((row: string[]) => row[0]).map((row: string[]) => ({
        name: row[0] || '',
        domain: row[1] || '',
        url: row[2] || '',
        nickname: row[3] || '',
        email: row[4] || '',
        description: row[5] || '',
        enabled: (row[6] || 'TRUE').toUpperCase() !== 'FALSE',
      }));
    } catch {
      return [];
    }
  }

  // Write a new site to sheet
  async addSite(site: { name: string; domain: string; url: string; nickname: string; email: string; description: string }): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/我的网站!A:G:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          values: [[site.name, site.domain, site.url, site.nickname, site.email, site.description, 'TRUE']],
        }),
      }
    );
  }

  // Update a site by row index (2-based, 1 is header)
  async updateSite(rowIndex: number, site: { name: string; domain: string; url: string; nickname: string; email: string; description: string; enabled: boolean }): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/我的网站!A${rowIndex}:G${rowIndex}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({
          values: [[site.name, site.domain, site.url, site.nickname, site.email, site.description, site.enabled ? 'TRUE' : 'FALSE']],
        }),
      }
    );
  }

  // Delete a site by clearing its row
  async deleteSite(rowIndex: number): Promise<void> {
    await sheetsRequest(
      `${this.baseUrl}/values/我的网站!A${rowIndex}:G${rowIndex}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: [['', '', '', '', '', '', '']] }),
      }
    );
  }

  // Read data from an external spreadsheet (for import)
  async readExternalSheet(sourceSheetId: string, gid?: number): Promise<{ headers: string[]; rows: string[][] }> {
    // First get sheet metadata to find the sheet name by gid
    const info = await sheetsRequest(`${BASE_URL}/${sourceSheetId}`);
    const sheets = info.sheets || [];

    let sheetName: string;
    if (gid !== undefined) {
      const found = sheets.find((s: any) => s.properties.sheetId === gid);
      sheetName = found ? found.properties.title : sheets[0]?.properties.title;
    } else {
      sheetName = sheets[0]?.properties.title;
    }

    if (!sheetName) throw new Error('找不到指定的表');

    const data = await sheetsRequest(
      `${BASE_URL}/${sourceSheetId}/values/${encodeURIComponent(sheetName)}`
    );
    const allRows = data.values || [];
    if (allRows.length === 0) return { headers: [], rows: [] };

    return { headers: allRows[0], rows: allRows.slice(1) };
  }

  // Import URLs from external sheet into publish records (with dedup)
  async importUrlsFromSheet(sourceSheetId: string, gid?: number): Promise<{ imported: number; skipped: number; total: number }> {
    const { headers, rows } = await this.readExternalSheet(sourceSheetId, gid);
    if (rows.length === 0) throw new Error('来源表格没有数据');

    // Find URL column(s): check header keywords or scan for http links
    const urlColIndices: number[] = [];
    const urlKeywords = ['url', 'link', '链接', '外链', '地址', 'backlink', 'target'];
    for (let i = 0; i < headers.length; i++) {
      const h = (headers[i] || '').toLowerCase();
      if (urlKeywords.some(kw => h.includes(kw))) {
        urlColIndices.push(i);
      }
    }

    // If no URL column found by header, scan first row for http patterns
    if (urlColIndices.length === 0) {
      for (let i = 0; i < (rows[0] || []).length; i++) {
        const val = (rows[0][i] || '').trim();
        if (val.startsWith('http://') || val.startsWith('https://')) {
          urlColIndices.push(i);
          break;
        }
      }
    }

    if (urlColIndices.length === 0) throw new Error('在来源表格中找不到 URL 列');

    // Extract all URLs from identified columns
    const urlCol = urlColIndices[0]; // primary URL column
    const urls = rows
      .map(row => (row[urlCol] || '').trim())
      .filter(u => u.startsWith('http://') || u.startsWith('https://'));

    if (urls.length === 0) throw new Error('没有找到有效的 URL');

    // Get existing URLs from publish records to dedup
    const existing = await this.getPublishRecords();
    const existingUrls = new Set(existing.rows.map(row => (row[0] || '').trim().toLowerCase()));

    const newUrls = urls.filter(u => !existingUrls.has(u.toLowerCase()));

    if (newUrls.length > 0) {
      await this.batchAddPublishTargets(newUrls.map(u => ({ url: u, platform: '' })));
    }

    return { imported: newUrls.length, skipped: urls.length - newUrls.length, total: urls.length };
  }

  // Convert column number to letter (1=A, 2=B, ..., 27=AA)
  private colLetter(n: number): string {
    let result = '';
    while (n > 0) {
      n--;
      result = String.fromCharCode(65 + (n % 26)) + result;
      n = Math.floor(n / 26);
    }
    return result;
  }
}

export const sheetsService = new GoogleSheetsService();
