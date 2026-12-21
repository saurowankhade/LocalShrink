import type { HistoryEntry, SavedOverride, StorageData } from './types';

const DEFAULT_DATA: StorageData = {
  enabled: true,
  disabledHosts: [],
  overrides: {},
  history: [],
  allowPdfRasterize: true,
};

const MAX_HISTORY = 30;

export async function getStorage(): Promise<StorageData> {
  const raw = await chrome.storage.local.get(Object.keys(DEFAULT_DATA));
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_DATA.enabled,
    disabledHosts: Array.isArray(raw.disabledHosts) ? raw.disabledHosts : [],
    overrides: raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {},
    history: Array.isArray(raw.history) ? raw.history : [],
    allowPdfRasterize:
      typeof raw.allowPdfRasterize === 'boolean'
        ? raw.allowPdfRasterize
        : DEFAULT_DATA.allowPdfRasterize,
  };
}

export async function setEnabled(enabled: boolean): Promise<StorageData> {
  await chrome.storage.local.set({ enabled });
  return getStorage();
}

export async function setAllowPdfRasterize(allowPdfRasterize: boolean): Promise<StorageData> {
  await chrome.storage.local.set({ allowPdfRasterize });
  return getStorage();
}

export async function setHostEnabled(host: string, enabled: boolean): Promise<StorageData> {
  const data = await getStorage();
  const set = new Set(data.disabledHosts);
  if (enabled) {
    set.delete(host);
  } else if (host) {
    set.add(host);
  }
  await chrome.storage.local.set({ disabledHosts: [...set] });
  return getStorage();
}

export async function saveOverride(host: string, override: SavedOverride): Promise<StorageData> {
  const data = await getStorage();
  const next = { ...data.overrides };
  next[host] = { ...(next[host] || {}), [override.key]: override };
  await chrome.storage.local.set({ overrides: next });
  return getStorage();
}

export async function deleteOverride(host: string, key: string): Promise<StorageData> {
  const data = await getStorage();
  const next = { ...data.overrides };
  if (next[host]) {
    const hostMap = { ...next[host] };
    delete hostMap[key];
    if (Object.keys(hostMap).length === 0) {
      delete next[host];
    } else {
      next[host] = hostMap;
    }
    await chrome.storage.local.set({ overrides: next });
  }
  return getStorage();
}

export async function appendHistory(entry: HistoryEntry): Promise<StorageData> {
  const data = await getStorage();
  const history = [entry, ...data.history].slice(0, MAX_HISTORY);
  await chrome.storage.local.set({ history });
  return getStorage();
}

export async function clearHistory(): Promise<StorageData> {
  await chrome.storage.local.set({ history: [] });
  return getStorage();
}
