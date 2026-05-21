/**
 * Avondale Case Tracking — Background Service Worker
 *
 * Responsibilities:
 *   1. Open the side panel when the extension icon is clicked.
 *   2. Send authenticated create-case requests to the cases API.
 *   3. Manage default settings in chrome.storage.local.
 */

const DEFAULT_CASES_BASE_URL = 'https://n8n.shortcentral.com';
const LEGACY_CASES_BASE_URL = 'https://n8n.proxy.shortcentral.com';
const DEFAULT_SETTINGS = {
  caseApiBaseUrl: DEFAULT_CASES_BASE_URL,
  caseApiToken: '',
};

/* ── Open side panel on icon click ─────────────────────────── */

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

/* ── Message router ────────────────────────────────────────── */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.action === 'createCase') {
    handleCreateCase(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true; // keep channel open for async response
  }

  if (message.action === 'getSettings') {
    chrome.storage.local.get({ ...DEFAULT_SETTINGS, n8nBaseUrl: DEFAULT_CASES_BASE_URL }, async (settings) => {
      const normalizedBaseUrl = normalizeBaseUrl(settings.caseApiBaseUrl || settings.n8nBaseUrl || DEFAULT_CASES_BASE_URL);
      const nextSettings = {
        caseApiBaseUrl: normalizedBaseUrl,
        caseApiToken: String(settings.caseApiToken || '').trim(),
      };
      if (nextSettings.caseApiBaseUrl !== settings.caseApiBaseUrl || nextSettings.caseApiToken !== settings.caseApiToken) {
        await chrome.storage.local.set(nextSettings);
      }
      sendResponse({ ok: true, settings: nextSettings });
    });
    return true;
  }

  if (message.action === 'saveSettings') {
    chrome.storage.local.set(message.payload, () => {
      sendResponse({ ok: true });
    });
    return true;
  }
});

/* ── Create case via n8n webhook ───────────────────────────── */

async function handleCreateCase(payload) {
  const stored = await chrome.storage.local.get({ ...DEFAULT_SETTINGS, n8nBaseUrl: DEFAULT_CASES_BASE_URL });
  const baseUrl = normalizeBaseUrl(stored.caseApiBaseUrl || stored.n8nBaseUrl || DEFAULT_CASES_BASE_URL);
  const apiToken = String(stored.caseApiToken || '').trim();
  const fallbackBaseUrl = baseUrl === DEFAULT_CASES_BASE_URL ? '' : DEFAULT_CASES_BASE_URL;

  if (!apiToken) {
    throw new Error('Missing API token. Open Settings and add the case API token.');
  }

  const result = await createCaseAgainstBaseUrl(baseUrl, apiToken, payload).catch(async (error) => {
    if (!fallbackBaseUrl || !shouldRetryWithDefaultBaseUrl(baseUrl, error)) throw error;
    const fallbackResult = await createCaseAgainstBaseUrl(fallbackBaseUrl, apiToken, payload);
    await chrome.storage.local.set({ caseApiBaseUrl: fallbackBaseUrl });
    return fallbackResult;
  });

  return result;
}

function normalizeBaseUrl(value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  return text === LEGACY_CASES_BASE_URL ? DEFAULT_CASES_BASE_URL : (text || DEFAULT_CASES_BASE_URL);
}

function shouldRetryWithDefaultBaseUrl(baseUrl, error) {
  if (!error || baseUrl === DEFAULT_CASES_BASE_URL) return false;
  const message = String(error.message || error);
  return message.includes('not registered') || message.includes('HTTP 404') || baseUrl === LEGACY_CASES_BASE_URL;
}

async function createCaseAgainstBaseUrl(baseUrl, apiToken, payload) {
  const apiUrl = `${baseUrl}/webhook/case-tracking-extension-api`;

  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'X-Avondale-Case-Token': apiToken,
    },
    body: JSON.stringify({
      title: payload.title || '',
      contact_name: payload.contact_name || '',
      contact_email: payload.contact_email || '',
      contact_phone: payload.contact_phone || '',
      priority: payload.priority || 'Medium',
      opening_note: payload.opening_note || '',
    }),
  });

  const raw = await response.text();
  let body;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    throw new Error(response.ok ? 'Invalid JSON response from cases API.' : `HTTP ${response.status}`);
  }

  if (!response.ok) {
    throw new Error(body?.error || `HTTP ${response.status}`);
  }

  return {
    ok: true,
    caseId: body.caseId || null,
    caseUrl: body.caseUrl || `${baseUrl}/webhook/case-tracking?view=dashboard`,
    message: body.message || 'Case created',
  };
}
