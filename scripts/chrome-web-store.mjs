#!/usr/bin/env node

import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST_DIR = resolve(ROOT, 'dist');
const LAST_UPLOAD_FILE = resolve(DIST_DIR, 'chrome-web-store-last-upload.json');
const PACKAGE_PREFIX = 'avondale-gmail-extension';
const PACKAGE_FILES = [
  'manifest.json',
  'background.js',
  'content.js',
  'sidepanel.html',
  'sidepanel.js',
  'styles.css',
  'tailwind.css',
  'icons',
];

const [command = 'help', ...rawArgs] = process.argv.slice(2);
const options = parseArgs(rawArgs);

try {
  if (command === 'build') {
    const zipPath = await buildPackage({ dryRun: options.dryRun });
    console.log(zipPath);
  } else if (command === 'upload') {
    const env = await loadEnv(options.envFile);
    const zipPath = options.zip || await buildPackage({ dryRun: false });
    await uploadPackage({ env, zipPath });
  } else if (command === 'publish') {
    const env = await loadEnv(options.envFile);
    await publishPackage({ env, publishTarget: options.publishTarget });
  } else if (command === 'release') {
    const env = await loadEnv(options.envFile);
    const zipPath = options.zip || await buildPackage({ dryRun: false });
    const uploadResult = await uploadPackage({ env, zipPath });
    const publishTarget = options.publishTarget || env.CWS_PUBLISH_TARGET || 'default';
    await publishPackage({ env: { ...env, CWS_EXTENSION_ID: uploadResult.extensionId }, publishTarget });
  } else {
    printUsage();
    process.exit(command === 'help' ? 0 : 1);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

function parseArgs(args) {
  const result = {
    dryRun: false,
    envFile: '',
    publishTarget: '',
    zip: '',
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg === '--env-file') {
      result.envFile = args[index + 1] || '';
      index += 1;
    } else if (arg === '--publish-target') {
      result.publishTarget = args[index + 1] || '';
      index += 1;
    } else if (arg === '--zip') {
      result.zip = args[index + 1] || '';
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return result;
}

function printUsage() {
  console.log(`Usage:
  node scripts/chrome-web-store.mjs build [--dry-run]
  node scripts/chrome-web-store.mjs upload [--env-file .env.chrome-web-store.local] [--zip dist/file.zip]
  node scripts/chrome-web-store.mjs publish [--env-file .env.chrome-web-store.local] [--publish-target default]
  node scripts/chrome-web-store.mjs release [--env-file .env.chrome-web-store.local] [--publish-target default]`);
}

async function buildPackage({ dryRun }) {
  const manifest = JSON.parse(await readFile(resolve(ROOT, 'manifest.json'), 'utf8'));
  const version = String(manifest.version || '0.0.0').trim();
  const zipPath = resolve(DIST_DIR, `${PACKAGE_PREFIX}-v${version}.zip`);

  await ensureFilesExist(PACKAGE_FILES);

  if (dryRun) {
    console.log(`Would package ${PACKAGE_FILES.length} entries into ${zipPath}`);
    for (const file of PACKAGE_FILES) console.log(` - ${file}`);
    return zipPath;
  }

  await mkdir(DIST_DIR, { recursive: true });
  await rm(zipPath, { force: true });

  const result = spawnSync('zip', ['-qr', zipPath, ...PACKAGE_FILES], {
    cwd: ROOT,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || 'zip failed');
  }

  return zipPath;
}

async function ensureFilesExist(entries) {
  for (const entry of entries) {
    try {
      await stat(resolve(ROOT, entry));
    } catch {
      throw new Error(`Required package entry is missing: ${entry}`);
    }
  }
}

async function loadEnv(envFile) {
  const merged = { ...process.env };
  if (!envFile) return merged;

  const filePath = resolve(ROOT, envFile);
  const source = await readFile(filePath, 'utf8');
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const separator = trimmed.indexOf('=');
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    merged[key] = value;
  }
  return merged;
}

function requireEnv(env, key) {
  const value = String(env[key] || '').trim();
  if (!value) throw new Error(`Missing required env var: ${key}`);
  return value;
}

async function getAccessToken(env) {
  const clientId = requireEnv(env, 'CWS_CLIENT_ID');
  const clientSecret = requireEnv(env, 'CWS_CLIENT_SECRET');
  const refreshToken = requireEnv(env, 'CWS_REFRESH_TOKEN');

  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  const payload = await response.json();
  if (!response.ok || !payload.access_token) {
    throw new Error(`Failed to obtain Google access token: ${JSON.stringify(payload)}`);
  }

  return payload.access_token;
}

async function uploadPackage({ env, zipPath }) {
  const accessToken = await getAccessToken(env);
  const extensionId = String(env.CWS_EXTENSION_ID || '').trim();
  const url = extensionId
    ? `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${extensionId}`
    : 'https://www.googleapis.com/upload/chromewebstore/v1.1/items';
  const method = extensionId ? 'PUT' : 'POST';
  const zipBody = await readFile(resolve(ROOT, zipPath));

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/zip',
      'x-goog-api-version': '2',
    },
    body: zipBody,
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`Chrome Web Store upload failed: ${JSON.stringify(payload)}`);
  }

  const nextExtensionId = String(payload.id || payload.item_id || extensionId || '').trim();
  if (!nextExtensionId) {
    throw new Error(`Chrome Web Store upload succeeded but no extension id was returned: ${JSON.stringify(payload)}`);
  }

  await mkdir(DIST_DIR, { recursive: true });
  await writeFile(LAST_UPLOAD_FILE, JSON.stringify({
    extensionId: nextExtensionId,
    uploadedAt: new Date().toISOString(),
    zipPath,
    response: payload,
  }, null, 2));

  console.log(JSON.stringify({
    ok: true,
    action: extensionId ? 'update' : 'insert',
    extensionId: nextExtensionId,
    zipPath,
    uploadState: payload.uploadState || null,
  }, null, 2));

  if (!extensionId) {
    console.log(`Set CWS_EXTENSION_ID=${nextExtensionId} for future updates.`);
  }

  return { extensionId: nextExtensionId, payload };
}

async function publishPackage({ env, publishTarget }) {
  const accessToken = await getAccessToken(env);
  const resolvedExtensionId = String(env.CWS_EXTENSION_ID || '').trim() || await readLastUploadedExtensionId();
  const resolvedTarget = String(publishTarget || env.CWS_PUBLISH_TARGET || 'default').trim();

  if (!resolvedExtensionId) {
    throw new Error('No extension id available. Set CWS_EXTENSION_ID or run upload/release first.');
  }

  const url = `https://www.googleapis.com/chromewebstore/v1.1/items/${resolvedExtensionId}/publish?publishTarget=${encodeURIComponent(resolvedTarget)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'x-goog-api-version': '2',
    },
  });

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`Chrome Web Store publish failed: ${JSON.stringify(payload)}`);
  }

  console.log(JSON.stringify({
    ok: true,
    extensionId: resolvedExtensionId,
    publishTarget: resolvedTarget,
    status: payload.status || null,
    statusDetail: payload.statusDetail || null,
  }, null, 2));

  return payload;
}

async function readLastUploadedExtensionId() {
  try {
    const payload = JSON.parse(await readFile(LAST_UPLOAD_FILE, 'utf8'));
    return String(payload.extensionId || '').trim();
  } catch {
    return '';
  }
}
