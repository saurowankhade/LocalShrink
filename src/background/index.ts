import {
  appendHistory,
  clearHistory,
  deleteOverride,
  getStorage,
  saveOverride,
  setAllowPdfRasterize,
  setEnabled,
  setHostEnabled,
} from '../shared/storage';
import type { BackgroundRequest } from '../shared/types';

const OFFSCREEN_URL = 'offscreen/offscreen.html';
let creatingOffscreen: Promise<void> | null = null;

async function hasOffscreenDocument(): Promise<boolean> {
  if ('getContexts' in chrome.runtime && typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument(): Promise<void> {
  if (await hasOffscreenDocument()) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }

  creatingOffscreen = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons: [chrome.offscreen.Reason.BLOBS, chrome.offscreen.Reason.WORKERS],
        justification: 'Compress oversized PDFs and images locally using Canvas, pdf-lib, and pdf.js.',
      });
    } catch (err) {
      // Ignore race if Chrome says an offscreen document already exists
      const msg = err instanceof Error ? err.message : String(err);
      if (!/single offscreen document/i.test(msg)) {
        throw err;
      }
    } finally {
      creatingOffscreen = null;
    }
  })();

  await creatingOffscreen;
}

async function notifyActiveTabsSettingsChanged() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        chrome.tabs
          .sendMessage(tab.id, { target: 'content', type: 'REFRESH_SETTINGS' })
          .catch(() => {});
      }
    }
  } catch {
    // Ignore when no tabs permission or no open tabs
  }
}

chrome.runtime.onMessage.addListener((message: BackgroundRequest, _sender, sendResponse) => {
  if (!message || message.target !== 'background') return false;

  (async () => {
    try {
      switch (message.type) {
        case 'ENSURE_OFFSCREEN':
          await ensureOffscreenDocument();
          sendResponse({ ok: true });
          break;
        case 'GET_STATE': {
          const storage = await getStorage();
          const host = message.host || '';
          const hostEnabled = storage.enabled && !storage.disabledHosts.includes(host);
          sendResponse({
            ok: true,
            state: {
              ...storage,
              hostEnabled,
              hostOverrides: host ? storage.overrides[host] || {} : {},
            },
          });
          break;
        }
        case 'SET_ENABLED': {
          const storage = await setEnabled(message.enabled);
          await notifyActiveTabsSettingsChanged();
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'SET_HOST_ENABLED': {
          const storage = await setHostEnabled(message.host, message.enabled);
          await notifyActiveTabsSettingsChanged();
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'SET_ALLOW_RASTERIZE': {
          const storage = await setAllowPdfRasterize(message.allow);
          await notifyActiveTabsSettingsChanged();
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'SAVE_OVERRIDE': {
          const storage = await saveOverride(message.host, message.override);
          await notifyActiveTabsSettingsChanged();
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'DELETE_OVERRIDE': {
          const storage = await deleteOverride(message.host, message.key);
          await notifyActiveTabsSettingsChanged();
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'LOG_HISTORY': {
          const storage = await appendHistory(message.entry);
          sendResponse({ ok: true, state: storage });
          break;
        }
        case 'CLEAR_HISTORY': {
          const storage = await clearHistory();
          sendResponse({ ok: true, state: storage });
          break;
        }
      }
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();

  return true;
});
