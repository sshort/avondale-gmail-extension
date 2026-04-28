# Avondale Gmail Case Tracking Extension

A Chrome extension that adds a side panel to Gmail for creating case tracking tickets directly from emails.

## Features

- **Auto-extract** sender name, email, and subject from the currently open Gmail email
- **One-click case creation** via the existing n8n case-tracking-actions webhook
- **Pre-filled form** with editable fields for title, contact details, priority, and notes
- **Real-time updates** — the panel detects when you navigate to a different email
- **Configurable** n8n base URL via the built-in settings panel
- **DaisyUI styling** consistent with the existing Case Tracking web app

## Installation

1. Open Chrome and navigate to `chrome://extensions`
2. Enable **Developer mode** (toggle in the top-right corner)
3. Click **Load unpacked**
4. Select the `avondale-gmail-extension` directory
5. The extension icon will appear in the toolbar

## Usage

1. Open Gmail (`mail.google.com`)
2. Open any email
3. Click the extension icon in the toolbar — a side panel opens
4. The form is auto-populated with the sender's details and email subject
5. Adjust priority, add an opening note, and click **Create Case**
6. The case appears in the Case Tracking dashboard at `https://n8n.proxy.shortcentral.com/webhook/case-tracking`

## Configuration

Click **Settings** at the bottom of the side panel to configure:

- **n8n Base URL** — a combo-style URL field with both known servers prelisted:
  - `https://n8n.proxy.shortcentral.com` (recommended)
  - `https://n8n.shortcentral.com` (legacy)

## Architecture

```
avondale-gmail-extension/
├── manifest.json      # Chrome Manifest V3 configuration
├── background.js      # Service worker — proxies webhook requests
├── content.js         # Injected into Gmail — extracts email data
├── sidepanel.html     # Side panel UI
├── sidepanel.js       # Side panel logic and form handling
├── styles.css         # Custom styles
├── icons/
│   ├── icon-16.png
│   ├── icon-48.png
│   └── icon-128.png
└── README.md
```

### Flow

1. **Content script** (`content.js`) is injected into Gmail pages and extracts sender/subject from the DOM
2. **Side panel** (`sidepanel.html/js`) requests email context from the content script and pre-fills the form
3. On submit, the side panel sends the form data to the **background worker** (`background.js`)
4. The background worker POSTs to the n8n `case-tracking-actions` webhook
5. The webhook creates the case in the Postgres `cases` table and returns a success redirect
6. The background worker parses the response and sends the result back to the side panel

### Integration Points

- **Webhook**: `POST /webhook/case-tracking-actions` with `action=create_case`
- **Database**: Creates rows in `public.cases` and optionally `public.case_emails` (for the opening note)
- **Source field**: Cases created by this extension have `source = 'gmail-extension'`
