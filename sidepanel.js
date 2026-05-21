/**
 * Avondale Case Tracking — Side Panel Logic
 *
 * Manages form population from Gmail email context, form submission
 * via the background service worker, and settings persistence.
 */

(() => {
  'use strict';

  const KNOWN_BASE_URLS = [
    'https://n8n.shortcentral.com',
    'https://n8n.proxy.shortcentral.com',
  ];

  /* ── DOM references ──────────────────────────────────────── */

  const $ = (sel) => document.querySelector(sel);
  const emailContextSection = $('#email-context');
  const noEmailBanner = $('#no-email-banner');
  const ctxSender = $('#ctx-sender');
  const ctxEmail = $('#ctx-email');
  const ctxSubject = $('#ctx-subject');
  const form = $('#case-form');
  const fieldTitle = $('#field-title');
  const fieldName = $('#field-name');
  const fieldEmail = $('#field-email');
  const fieldPhone = $('#field-phone');
  const fieldPriority = $('#field-priority');
  const fieldNote = $('#field-note');
  const fieldIncludeThreadHistory = $('#field-include-thread-history');
  const threadHistoryHint = $('#thread-history-hint');
  const btnSubmit = $('#btn-submit');
  const btnText = $('#btn-text');
  const btnLoading = $('#btn-loading');
  const resultArea = $('#result-area');
  const fieldBaseUrl = $('#field-base-url');
  const fieldApiToken = $('#field-api-token');
  const btnSaveSettings = $('#btn-save-settings');
  const settingsStatus = $('#settings-status');
  const btnRefresh = $('#btn-refresh');

  /* ── State ───────────────────────────────────────────────── */

  let isSubmitting = false;
  let currentEmailContext = null;

  /* ── Helpers ─────────────────────────────────────────────── */

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function showResult(html) {
    resultArea.innerHTML = html;
    resultArea.classList.remove('hidden');
  }

  function hideResult() {
    resultArea.classList.add('hidden');
    resultArea.innerHTML = '';
  }

  function setSubmitting(busy) {
    isSubmitting = busy;
    btnSubmit.disabled = busy;
    btnText.textContent = busy ? 'Creating…' : 'Create Case';
    btnLoading.classList.toggle('hidden', !busy);
  }

  function updateThreadHistoryControls(ctx) {
    const hasThreadHistory = Boolean(ctx?.threadHistoryText);
    fieldIncludeThreadHistory.disabled = !hasThreadHistory;

    if (!hasThreadHistory) {
      fieldIncludeThreadHistory.checked = false;
      threadHistoryHint.textContent = 'Open a Gmail conversation to include the visible thread in the opening note.';
      return;
    }

    threadHistoryHint.textContent = ctx.threadHistoryTruncated
      ? 'Appends the visible Gmail thread to the opening note. Very long threads are trimmed automatically.'
      : 'Appends the visible Gmail thread to the opening note.';
  }

  function buildOpeningNote(note, ctx, includeThreadHistory) {
    const trimmedNote = note.trim();
    if (!includeThreadHistory || !ctx?.threadHistoryText) {
      return trimmedNote;
    }

    const sections = [];
    if (trimmedNote) sections.push(trimmedNote);

    const label = ctx.threadHistoryTruncated
      ? 'Email thread history (truncated):'
      : 'Email thread history:';
    sections.push(`${label}\n\n${ctx.threadHistoryText}`);

    return sections.join('\n\n---\n\n');
  }

  /* ── Email context extraction ────────────────────────────── */

  /**
   * Ask the content script in the active Gmail tab for email data.
   */
  async function requestEmailContext() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      if (!tab?.id || !tab.url?.includes('mail.google.com')) {
        updateEmailContext(null);
        return;
      }

      const sendExtract = (tabId) => new Promise((resolve) => {
        chrome.tabs.sendMessage(tabId, { action: 'extractEmail' }, (response) => {
          if (chrome.runtime.lastError) {
            resolve(null);
          } else {
            resolve(response);
          }
        });
      });

      let response = await sendExtract(tab.id);

      if (!response) {
        // Content script not present (e.g. tab was open before extension loaded/reloaded).
        // Inject it now and retry.
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        response = await sendExtract(tab.id);
      }

      updateEmailContext(response?.hasEmailOpen ? response : null);
    } catch {
      updateEmailContext(null);
    }
  }

  /**
   * Populate the context banner and pre-fill form fields.
   */
  function updateEmailContext(ctx) {
    currentEmailContext = ctx;
    updateThreadHistoryControls(ctx);

    if (ctx && (ctx.senderName || ctx.senderEmail)) {
      ctxSender.textContent = ctx.senderName || '—';
      ctxEmail.textContent = ctx.senderEmail || '—';
      ctxSubject.textContent = ctx.subject || '—';
      emailContextSection.classList.remove('hidden');
      noEmailBanner.classList.add('hidden');

      // Pre-fill form (only if currently empty — don't overwrite user edits)
      if (!fieldTitle.value) fieldTitle.value = ctx.subject || '';
      if (!fieldName.value) fieldName.value = ctx.senderName || '';
      if (!fieldEmail.value) fieldEmail.value = ctx.senderEmail || '';
    } else {
      emailContextSection.classList.add('hidden');
      noEmailBanner.classList.remove('hidden');
    }
  }

  /* ── Settings ────────────────────────────────────────────── */

  function loadSettings() {
    chrome.runtime.sendMessage({ action: 'getSettings' }, (response) => {
      if (response?.ok && response.settings) {
        fieldBaseUrl.value = response.settings.caseApiBaseUrl || '';
        fieldApiToken.value = response.settings.caseApiToken || '';
      }
    });
  }

  function showSettingsStatus(text, success) {
    settingsStatus.textContent = text;
    settingsStatus.className = `text-xs ml-2 ${success ? 'text-success' : 'text-error'}`;
    settingsStatus.classList.remove('hidden');
    setTimeout(() => settingsStatus.classList.add('hidden'), 2000);
  }

  async function saveSettings() {
    const url = fieldBaseUrl.value.trim().replace(/\/+$/, '');
    const caseApiToken = fieldApiToken.value.trim();
    if (!url) return;

    let origin;
    try {
      origin = new URL(url).origin + '/*';
    } catch {
      showSettingsStatus('Invalid URL', false);
      return;
    }

    const granted = await new Promise((resolve) => {
      chrome.permissions.request({ origins: [origin] }, resolve);
    });

    if (!granted) {
      showSettingsStatus('Permission denied', false);
      return;
    }

    if (!KNOWN_BASE_URLS.includes(url)) {
      fieldBaseUrl.value = url;
    }

    chrome.runtime.sendMessage(
      { action: 'saveSettings', payload: { caseApiBaseUrl: url, caseApiToken } },
      (response) => {
        if (response?.ok) showSettingsStatus('Saved ✓', true);
      }
    );
  }

  /* ── Form submission ─────────────────────────────────────── */

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;

    hideResult();
    setSubmitting(true);

    const payload = {
      title: fieldTitle.value.trim(),
      contact_name: fieldName.value.trim(),
      contact_email: fieldEmail.value.trim(),
      contact_phone: fieldPhone.value.trim(),
      priority: fieldPriority.value,
      opening_note: buildOpeningNote(
        fieldNote.value,
        currentEmailContext,
        fieldIncludeThreadHistory.checked,
      ),
    };

    // Validate required fields
    if (!payload.title) {
      showResult('<div class="alert alert-error text-sm"><span>Title is required.</span></div>');
      setSubmitting(false);
      return;
    }
    if (!payload.contact_name) {
      showResult('<div class="alert alert-error text-sm"><span>Contact name is required.</span></div>');
      setSubmitting(false);
      return;
    }

    try {
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { action: 'createCase', payload },
          (res) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else {
              resolve(res);
            }
          }
        );
      });

      if (response?.ok) {
        const caseLink = response.caseUrl
          ? `<a href="${escapeHtml(response.caseUrl)}" target="_blank" class="link link-primary text-sm">Open case →</a>`
          : '';
        showResult(`
          <div class="alert alert-success shadow-sm">
            <div class="flex flex-col gap-1">
              <span class="font-semibold text-sm">${escapeHtml(response.message || 'Case created')}</span>
              ${caseLink}
            </div>
          </div>
        `);
        // Reset form for next case
        form.reset();
        fieldPriority.value = 'Medium';
        fieldIncludeThreadHistory.checked = false;
      } else {
        showResult(`
          <div class="alert alert-error shadow-sm">
            <span class="text-sm">${escapeHtml(response?.error || 'Unknown error')}</span>
          </div>
        `);
      }
    } catch (err) {
      showResult(`
        <div class="alert alert-error shadow-sm">
          <span class="text-sm">Failed to connect: ${escapeHtml(err.message)}</span>
        </div>
      `);
    } finally {
      setSubmitting(false);
    }
  }

  /* ── Listen for email changes from content script ────────── */

  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === 'emailChanged' && message.context) {
      const ctx = message.context.hasEmailOpen ? message.context : null;
      updateEmailContext(ctx);
    }
  });

  /* ── Event bindings ──────────────────────────────────────── */

  form.addEventListener('submit', handleSubmit);
  btnSaveSettings.addEventListener('click', saveSettings);

  btnRefresh.addEventListener('click', () => {
    // Clear form and re-extract
    form.reset();
    fieldPriority.value = 'Medium';
    fieldIncludeThreadHistory.checked = false;
    hideResult();
    requestEmailContext();
  });

  /* ── Initialise ──────────────────────────────────────────── */

  loadSettings();
  requestEmailContext();
})();
