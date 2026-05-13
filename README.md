# Avondale Gmail Case Tracking Extension

A Chrome extension that adds a side panel to Gmail for creating case tracking tickets directly from emails.

## Features

- **Auto-extract** sender name, email, and subject from the currently open Gmail email
- **One-click case creation** via the existing n8n case-tracking-actions webhook
- **Pre-filled form** with editable fields for title, contact details, priority, and notes
- **Optional thread capture** — append the visible Gmail conversation history to the opening note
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
  - `https://n8n.shortcentral.com` (primary)
  - `https://n8n.proxy.shortcentral.com` (proxy)

When creating a case, you can also enable **Add email thread history** to append the visible Gmail conversation to the opening note sent to n8n.

## Chrome Web Store

This extension can be packaged, uploaded, and published with the included release script.

### First-time setup

1. Create a Chrome Web Store developer item and decide whether the listing should be `Unlisted` or `Private`.
2. Create a Google OAuth client that can call the Chrome Web Store API.
3. Obtain a refresh token with the `https://www.googleapis.com/auth/chromewebstore` scope.
4. Copy `.env.chrome-web-store.example` to `.env.chrome-web-store.local` and fill in:
   - `CWS_CLIENT_ID`
   - `CWS_CLIENT_SECRET`
   - `CWS_REFRESH_TOKEN`
   - `CWS_EXTENSION_ID`
5. If this is the very first upload, you can leave `CWS_EXTENSION_ID` blank, run an upload once, then copy the returned id into your env file for later updates.

### Commands

- `npm run cws:build`
  - Builds `dist/avondale-gmail-extension-v<version>.zip`
- `npm run cws:upload -- --env-file .env.chrome-web-store.local`
  - Uploads the current package to the Web Store item
- `npm run cws:publish -- --env-file .env.chrome-web-store.local --publish-target default`
  - Publishes the most recently uploaded package
- `npm run cws:release -- --env-file .env.chrome-web-store.local`
  - Builds, uploads, and publishes in one step

### Notes

- The package script only includes runtime files needed by the extension. It excludes `node_modules`, repo metadata, and local tooling.
- The upload step writes `dist/chrome-web-store-last-upload.json` with the last uploaded extension id and response payload.
- Listing visibility and store metadata are still managed in the Chrome Web Store dashboard.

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
