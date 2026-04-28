/**
 * Avondale Case Tracking — Background Service Worker
 *
 * Responsibilities:
 *   1. Open the side panel when the extension icon is clicked.
 *   2. Proxy HTTP requests to the n8n webhook (avoids CORS issues).
 *   3. Manage default settings in chrome.storage.local.
 */

const DEFAULT_N8N_BASE_URL = 'https://n8n.proxy.shortcentral.com';
const LEGACY_N8N_BASE_URL = 'https://n8n.shortcentral.com';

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
    chrome.storage.local.get({ n8nBaseUrl: DEFAULT_N8N_BASE_URL }, async (settings) => {
      const normalizedBaseUrl = normalizeBaseUrl(settings.n8nBaseUrl || DEFAULT_N8N_BASE_URL);
      if (normalizedBaseUrl !== settings.n8nBaseUrl) {
        await chrome.storage.local.set({ n8nBaseUrl: normalizedBaseUrl });
      }
      sendResponse({ ok: true, settings: { ...settings, n8nBaseUrl: normalizedBaseUrl } });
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
  const stored = await chrome.storage.local.get({ n8nBaseUrl: DEFAULT_N8N_BASE_URL });
  const baseUrl = normalizeBaseUrl(stored.n8nBaseUrl || DEFAULT_N8N_BASE_URL);
  const fallbackBaseUrl = baseUrl === DEFAULT_N8N_BASE_URL ? '' : DEFAULT_N8N_BASE_URL;

  const result = await createCaseAgainstBaseUrl(baseUrl, payload).catch(async (error) => {
    if (!fallbackBaseUrl || !shouldRetryWithDefaultBaseUrl(baseUrl, error)) throw error;
    const fallbackResult = await createCaseAgainstBaseUrl(fallbackBaseUrl, payload);
    await chrome.storage.local.set({ n8nBaseUrl: fallbackBaseUrl });
    return fallbackResult;
  });

  return result;
}

function normalizeBaseUrl(value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  return text === LEGACY_N8N_BASE_URL ? DEFAULT_N8N_BASE_URL : (text || DEFAULT_N8N_BASE_URL);
}

function shouldRetryWithDefaultBaseUrl(baseUrl, error) {
  if (!error || baseUrl === DEFAULT_N8N_BASE_URL) return false;
  const message = String(error.message || error);
  return message.includes('not registered') || message.includes('HTTP 404') || baseUrl === LEGACY_N8N_BASE_URL;
}

async function createCaseAgainstBaseUrl(baseUrl, payload) {
  const webhookUrl = `${baseUrl}/webhook/case-tracking-actions`;

  // Build form-encoded body matching the existing n8n webhook contract
  const formData = new URLSearchParams();
  formData.append('action', 'create_case');
  formData.append('title', payload.title || '');
  formData.append('contact_name', payload.contact_name || '');
  formData.append('contact_email', payload.contact_email || '');
  formData.append('contact_phone', payload.contact_phone || '');
  formData.append('priority', payload.priority || 'Medium');
  formData.append('opening_note', payload.opening_note || '');
  formData.append('source', 'gmail-extension');
  // return_url is needed by the workflow but won't be followed by us
  formData.append('return_url', `${baseUrl}/webhook/case-tracking?view=dashboard`);

  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formData.toString(),
    redirect: 'follow',
  });

  const html = await response.text();

  // The n8n workflow responds with an HTML page containing a meta-refresh redirect.
  // On success the redirect URL contains ?message=... and the case id in the path.
  // On error it contains ?error=...
  if (!response.ok) {
    const webhookMessageMatch = html.match(/"message":"([^"]+)"/);
    const errorMatch = html.match(/error=([^&"']+)/);
    const errorMessage = webhookMessageMatch
      ? webhookMessageMatch[1]
      : (errorMatch ? decodeURIComponent(errorMatch[1]) : `HTTP ${response.status}`);
    throw new Error(errorMessage);
  }

  // Extract case id and success message from the redirect URL
  const caseIdMatch = html.match(/[?&]id=([0-9a-fA-F-]{36})/);
  const messageMatch = html.match(/message=([^&"']+)/);
  const caseId = caseIdMatch ? caseIdMatch[1] : null;
  const successMessage = messageMatch ? decodeURIComponent(messageMatch[1]) : 'Case created';

  const caseUrl = caseId
    ? `${baseUrl}/webhook/case-tracking?view=case&id=${caseId}`
    : `${baseUrl}/webhook/case-tracking?view=dashboard`;

  return {
    ok: true,
    caseId,
    caseUrl,
    message: successMessage,
  };
}
