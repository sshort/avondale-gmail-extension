/**
 * Avondale Case Tracking — Content Script (Gmail)
 *
 * Injected into mail.google.com pages.
 * Extracts sender name, sender email, and subject from the currently
 * viewed email in Gmail's DOM.
 *
 * Communicates with the side panel via chrome.runtime messaging.
 */

(() => {
  'use strict';

  if (window.__avondaleLoaded) return;
  window.__avondaleLoaded = true;

  /* ── Selectors ───────────────────────────────────────────── */

  // Gmail DOM selectors — these target the conversation/message view.
  // Gmail's DOM is heavily obfuscated; we use multiple strategies.

  const SELECTORS = {
    // Subject line — the <h2> in the conversation header
    subject: [
      'h2.hP',                          // standard conversation subject
      '[data-thread-perm-id] h2',        // fallback
      '.ha h2',                          // older layout
    ],

    // Sender name — the <span class="gD"> inside the message header
    senderName: [
      'span.gD',                         // sender display name
      '[email] .gD',                     // alternative
      'span.go',                         // compact view
    ],

    // Sender email — extracted from the [email] attribute on spans
    senderEmail: [
      'span.gD[email]',                  // primary: has email attribute
      'span.go[email]',                  // compact view
      '[data-hovercard-id]',             // hovercard-based
    ],

    messageRoot: [
      'div.adn.ads',                     // expanded message card
      'div.adn',                         // fallback message card
    ],

    messageBody: [
      '.a3s.aiL',
      '.a3s',
    ],

    messageTimestamp: [
      '.g3[title]',
      'span[title].g3',
    ],
  };

  const MAX_THREAD_HISTORY_CHARS = 12000;

  /* ── Extraction helpers ──────────────────────────────────── */

  /**
   * Try each selector in order; return the first matched element.
   */
  function queryFirst(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  /**
   * Extract the email address from a Gmail sender element.
   * Prefers the `email` attribute, falls back to `data-hovercard-id`,
   * and finally regex from text content.
   */
  function extractEmail(el) {
    if (!el) return '';
    const email = el.getAttribute('email')
      || el.getAttribute('data-hovercard-id')
      || '';
    if (email && email.includes('@')) return email.trim();
    // Regex fallback from text
    const match = (el.textContent || '').match(/[\w.+-]+@[\w.-]+\.\w{2,}/);
    return match ? match[0].trim() : '';
  }

  /**
   * Extract sender display name.
   */
  function extractSenderName(el) {
    if (!el) return '';
    return (el.getAttribute('name') || el.textContent || '').trim();
  }

  /**
   * Extract subject text.
   */
  function extractSubject(el) {
    if (!el) return '';
    return (el.textContent || '').trim();
  }

  function isVisible(el) {
    return Boolean(el && el.getClientRects().length);
  }

  function normalizeText(value) {
    return String(value || '')
      .replace(/\u00a0/g, ' ')
      .replace(/\r/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function queryAll(selectors) {
    const seen = new Set();
    const matches = [];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seen.has(el)) continue;
        seen.add(el);
        matches.push(el);
      }
    }
    return matches;
  }

  function queryFirstWithin(root, selectors) {
    for (const sel of selectors) {
      const el = root.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function extractThreadHistory() {
    const messageRoots = queryAll(SELECTORS.messageRoot).filter(isVisible);
    const chunks = [];
    const seen = new Set();

    for (const messageRoot of messageRoots) {
      const senderEl = queryFirstWithin(messageRoot, [
        'span.gD[email]',
        'span.gD',
        'span.go[email]',
        '[data-hovercard-id]',
      ]);
      const timestampEl = queryFirstWithin(messageRoot, SELECTORS.messageTimestamp);
      const bodyEl = queryFirstWithin(messageRoot, SELECTORS.messageBody);
      const bodyText = normalizeText(bodyEl?.innerText || bodyEl?.textContent || '');

      if (!bodyText) continue;

      const senderName = extractSenderName(senderEl);
      const senderEmail = extractEmail(senderEl);
      const timestamp = normalizeText(
        timestampEl?.getAttribute('title') || timestampEl?.textContent || ''
      );

      const headerLines = [];
      if (senderName || senderEmail) {
        headerLines.push(`From: ${senderName || senderEmail}${senderName && senderEmail ? ` <${senderEmail}>` : ''}`);
      }
      if (timestamp) headerLines.push(`Date: ${timestamp}`);

      const chunk = [headerLines.join('\n'), bodyText].filter(Boolean).join('\n');
      const dedupeKey = `${senderEmail}|${timestamp}|${bodyText.slice(0, 200)}`;
      if (!chunk || seen.has(dedupeKey)) continue;

      seen.add(dedupeKey);
      chunks.push(chunk);
    }

    const threadHistoryText = chunks.join('\n\n---\n\n');
    if (!threadHistoryText) {
      return { threadHistoryText: '', threadHistoryTruncated: false };
    }

    if (threadHistoryText.length <= MAX_THREAD_HISTORY_CHARS) {
      return { threadHistoryText, threadHistoryTruncated: false };
    }

    return {
      threadHistoryText: `${threadHistoryText.slice(0, MAX_THREAD_HISTORY_CHARS).trimEnd()}\n\n[Thread history truncated]`,
      threadHistoryTruncated: true,
    };
  }

  /**
   * Build the complete email context object from the current DOM state.
   */
  function extractEmailContext() {
    const subjectEl = queryFirst(SELECTORS.subject);
    const senderNameEl = queryFirst(SELECTORS.senderName);
    const senderEmailEl = queryFirst(SELECTORS.senderEmail);

    const subject = extractSubject(subjectEl);
    const senderName = extractSenderName(senderNameEl);
    const senderEmail = extractEmail(senderEmailEl);
    const { threadHistoryText, threadHistoryTruncated } = extractThreadHistory();

    // Determine if we're actually viewing an email
    const hasEmailOpen = Boolean(subject || senderEmail);

    return {
      hasEmailOpen,
      subject,
      senderName,
      senderEmail,
      threadHistoryText,
      threadHistoryTruncated,
    };
  }

  /* ── Message handler ─────────────────────────────────────── */

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.action === 'extractEmail') {
      const context = extractEmailContext();
      sendResponse(context);
    }
  });

  /* ── Auto-notify side panel on navigation ────────────────── */

  // Gmail is a SPA — watch for URL hash changes which indicate navigation
  // between emails. When the user opens a different email, broadcast the
  // new context so the side panel can update if it's open.

  let lastHash = location.hash;
  let debounceTimer = null;

  const observer = new MutationObserver(() => {
    try {
      if (location.hash !== lastHash) {
        lastHash = location.hash;
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          try {
            const context = extractEmailContext();
            chrome.runtime.sendMessage({ action: 'emailChanged', context });
          } catch {
            // Extension was reloaded — stop observing
            observer.disconnect();
          }
        }, 500);
      }
    } catch {
      observer.disconnect();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });
})();
