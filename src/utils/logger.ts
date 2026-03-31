import { STORAGE_KEYS } from './constants';

export type LogLevel = 'info' | 'warn' | 'error';

interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string;
}

const MAX_LOGS = 500;

class Logger {
  private logs: LogEntry[] = [];

  async init(): Promise<void> {
    const data = await chrome.storage.local.get(STORAGE_KEYS.LOGS);
    this.logs = data[STORAGE_KEYS.LOGS] || [];
  }

  private async persist(): Promise<void> {
    if (this.logs.length > MAX_LOGS) {
      this.logs = this.logs.slice(-MAX_LOGS);
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.LOGS]: this.logs });
  }

  private log(level: LogLevel, message: string): void {
    const entry: LogEntry = {
      level,
      message,
      timestamp: new Date().toISOString(),
    };
    this.logs.push(entry);
    console[level](`[Backlink] ${message}`);
    this.persist();

    // Broadcast to popup
    chrome.runtime.sendMessage({
      type: 'LOG',
      ...entry,
    }).catch(() => {});
  }

  info(message: string): void {
    this.log('info', message);
  }

  warn(message: string): void {
    this.log('warn', message);
  }

  error(message: string): void {
    this.log('error', message);
  }

  getLogs(): LogEntry[] {
    return [...this.logs];
  }

  async clear(): Promise<void> {
    this.logs = [];
    await this.persist();
  }
}

export const logger = new Logger();
