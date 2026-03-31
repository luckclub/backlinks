export class TabManager {
  // Open a URL in a new tab
  async openTab(url: string, active: boolean = false): Promise<chrome.tabs.Tab> {
    return chrome.tabs.create({ url, active });
  }

  // Wait for a tab to finish loading
  async waitForLoad(tabId: number, timeoutMs: number = 30000): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(listener);
        reject(new Error('Page load timeout'));
      }, timeoutMs);

      const listener = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      };

      chrome.tabs.onUpdated.addListener(listener);

      // Check if already loaded
      chrome.tabs.get(tabId, (tab) => {
        if (tab?.status === 'complete') {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      });
    });
  }

  // Execute a function in a tab's context (with timeout)
  async executeInTab<T>(tabId: number, func: (...args: any[]) => T, args?: any[], timeoutMs: number = 30000): Promise<T> {
    const execPromise = chrome.scripting.executeScript({
      target: { tabId },
      func,
      args: args || [],
    }).then(results => results[0]?.result as T);

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Script execution timeout')), timeoutMs)
    );

    return Promise.race([execPromise, timeoutPromise]);
  }

  // Close a tab
  async closeTab(tabId: number): Promise<void> {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Tab may already be closed
    }
  }
}

export const tabManager = new TabManager();
