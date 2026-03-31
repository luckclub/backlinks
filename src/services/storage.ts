import { AppConfig } from '../models/types';
import { DEFAULT_CONFIG, STORAGE_KEYS } from '../utils/constants';

export async function getConfig(): Promise<AppConfig> {
  const data = await chrome.storage.sync.get(STORAGE_KEYS.CONFIG);
  const stored = data[STORAGE_KEYS.CONFIG];
  if (!stored) return { ...DEFAULT_CONFIG };
  return {
    ...DEFAULT_CONFIG,
    ...stored,
    rateLimit: { ...DEFAULT_CONFIG.rateLimit, ...stored.rateLimit },
    dataSourceDomains: { ...DEFAULT_CONFIG.dataSourceDomains, ...stored.dataSourceDomains },
  };
}

export async function saveConfig(config: Partial<AppConfig>): Promise<void> {
  const current = await getConfig();
  const merged = { ...current, ...config };
  await chrome.storage.sync.set({ [STORAGE_KEYS.CONFIG]: merged });
}

export async function getLocal<T>(key: string, defaultValue: T): Promise<T> {
  const data = await chrome.storage.local.get(key);
  return data[key] ?? defaultValue;
}

export async function setLocal<T>(key: string, value: T): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}
