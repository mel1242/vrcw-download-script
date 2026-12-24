'use strict';

const DOWNLOAD_MESSAGE = 'VRCHAT_ASSET_DOWNLOAD';
const LEGACY_DOWNLOAD_MESSAGE = 'VRCW_DOWNLOAD';
const STATUS_MESSAGE = 'VRCW_DOWNLOAD_STATUS';
const API_MESSAGE = 'VRCHAT_API_GET';
const HEADER_MESSAGE = 'VRCHAT_ASSET_HEADER';
const STORAGE_PREFIX = 'vrcwDownload:';
const HEADER_BYTES = 16;
const REQUEST_TIMEOUT_MS = 18000;
const FILE_PATH_RE = /^\/api\/1\/file\/file_[0-9a-zA-Z-]+\/\d+\/file(?:\/variant\/[a-z0-9_-]+)?\/?$/i;
// VRChat keeps the bundles of cosmetics on a host of their own.
const COSMETIC_HOST = 'assets.vrchat.com';
const COSMETIC_PATH_RE = /^\/adminfiles\/adfl_[^/]+$/;
const pendingDownloads = new Map();
const IS_FIREFOX = chrome.runtime.getURL('').startsWith('moz-extension:');

function isAllowedPage(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' &&
            (url.hostname === 'vrchat.com' || url.hostname === 'www.vrchat.com');
    } catch {
        return false;
    }
}

function isAllowedDownload(value) {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        if (url.protocol === 'https:' && host === COSMETIC_HOST) {
            return COSMETIC_PATH_RE.test(url.pathname);
        }
        const allowedHost = host === 'vrchat.com' ||
            host === 'www.vrchat.com' ||
            host === 'api.vrchat.cloud' ||
            host.endsWith('.vrchat.cloud');
        return url.protocol === 'https:' && allowedHost && FILE_PATH_RE.test(url.pathname);
    } catch {
        return false;
    }
}

const UUID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const PLATFORM_NAMES = 'PC|Android|iOS';
function assetRule(prefix, extension, platforms = PLATFORM_NAMES) {
    const idPattern = new RegExp(`^${prefix}_${UUID_PATTERN}$`);
    return Object.freeze({ idPattern, extension, platforms });
}
const ASSET_RULES = Object.freeze({
    world: assetRule('wrld', 'vrcw'),
    avatar: assetRule('avtr', 'vrca'),
    prop: assetRule('prop', 'vrcp'),
    accessory: assetRule('avp', 'assetbundle|vrc[a-z0-9]{1,3}'),
    cosmetic: assetRule('aab', 'assetbundle|vrc[a-z0-9]{1,3}'),
    image: assetRule('file', 'png|jpe?g|gif|webp', 'Image'),
});

// The only read-only endpoints the website controls need.
const API_PATH_RE = new RegExp(`^/api/1/(?:${[
    'auth/user',
    `worlds/wrld_${UUID_PATTERN}(?:/files)?`,
    `avatars/avtr_${UUID_PATTERN}`,
    `props/prop_${UUID_PATTERN}`,
    `avatarparts/avp_${UUID_PATTERN}`,
    `adminassetbundles/aab_${UUID_PATTERN}`,
    'file/file_[0-9a-zA-Z-]+',
    'analysis/file_[0-9a-zA-Z-]+/\\d+/(?:standard|security)',
    `inventory(?:/global|/inv_${UUID_PATTERN})?`,
].join('|')})$`);

function isAllowedApiRequest(value) {
    try {
        const url = new URL(value);
        return url.origin === 'https://vrchat.com' && API_PATH_RE.test(url.pathname);
    } catch {
        return false;
    }
}

async function readApi(url) {
    const response = await fetch(url, {
        credentials: 'include',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return { ok: true, status: response.status, data: await response.json().catch(() => null) };
}

// Reads only the first bytes, then drops the connection, even if the server
// ignores the range and starts to send the whole file.
async function readHeader(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
        const response = await fetch(url, {
            credentials: 'include',
            headers: { Range: `bytes=0-${HEADER_BYTES - 1}` },
            signal: controller.signal,
        });
        if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
        // A server that ignores the range answers 200 with the whole file.
        const size = response.headers.get('content-range')?.split('/')[1] ||
            (response.status === 200 ? response.headers.get('content-length') : null);
        const reader = response.body.getReader();
        let header = '';
        while (header.length < HEADER_BYTES) {
            const { done, value } = await reader.read();
            if (done) break;
            header += String.fromCharCode(...value.subarray(0, HEADER_BYTES - header.length));
        }
        return { ok: true, header, size };
    } finally {
        clearTimeout(timeout);
        controller.abort();
    }
}

function isSafeFilename(value) {
    return typeof value === 'string' &&
        !value.includes('..') &&
        !/[\\/]/.test(value);
}

function isAllowedLegacyFilename(value) {
    return isSafeFilename(value) &&
        /^VRChat_[a-fA-F0-9]{8}_(?:PC|Android|iOS)_v\d+\.vrcw$/i.test(value);
}

function isAllowedFilename(value, assetKind, entityId) {
    if (!isSafeFilename(value)) return false;
    const rule = ASSET_RULES[assetKind];
    if (!rule || !rule.idPattern.test(entityId || '')) return false;
    // ID_platform_version. The pattern above allows only safe characters in the ID.
    return new RegExp(
        `^${entityId}_(?:${rule.platforms})_v\\d+\\.(?:${rule.extension})$`,
    ).test(value);
}

function isAllowedRequestId(value) {
    return typeof value === 'string' && /^[a-zA-Z0-9:_-]{8,100}$/.test(value);
}

function storageKey(downloadId) {
    return `${STORAGE_PREFIX}${downloadId}`;
}

async function savePending(downloadId, record) {
    pendingDownloads.set(downloadId, record);
    try {
        await chrome.storage.session.set({ [storageKey(downloadId)]: record });
    } catch (error) {
        console.warn('[VRChat Assets] Could not persist download tracking:', error);
    }
}

async function readPending(downloadId) {
    const inMemory = pendingDownloads.get(downloadId);
    if (inMemory) return inMemory;
    try {
        const key = storageKey(downloadId);
        const stored = await chrome.storage.session.get(key);
        if (stored?.[key]) {
            pendingDownloads.set(downloadId, stored[key]);
            return stored[key];
        }
    } catch (error) {
        console.warn('[VRChat Assets] Could not restore download tracking:', error);
    }
    return null;
}

async function removePending(downloadId) {
    pendingDownloads.delete(downloadId);
    try {
        await chrome.storage.session.remove(storageKey(downloadId));
    } catch {
        // The terminal status has already been sent; cleanup is best-effort.
    }
}

function sendStatus(record, payload) {
    chrome.tabs.sendMessage(
        record.tabId,
        {
            type: STATUS_MESSAGE,
            requestId: record.requestId,
            ...payload,
        },
        { frameId: record.frameId },
        () => void chrome.runtime.lastError,
    );
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const readers = {
        [API_MESSAGE]: [isAllowedApiRequest, readApi],
        [HEADER_MESSAGE]: [isAllowedDownload, readHeader],
    };
    const type = message?.type;
    const isReader = Object.hasOwn(readers, type || '');
    if (!isReader && ![DOWNLOAD_MESSAGE, LEGACY_DOWNLOAD_MESSAGE].includes(type)) return false;

    const source = sender.url || sender.tab?.url || '';
    if (!isAllowedPage(source)) {
        sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid sender' } });
        return false;
    }
    if (isReader) {
        const [isAllowed, read] = readers[type];
        if (!isAllowed(message.url)) {
            sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid request' } });
            return false;
        }
        read(message.url).then(sendResponse, error => {
            sendResponse({ ok: false, error: String(error?.message || error) });
        });
        return true;
    }
    const validFilename = message.type === LEGACY_DOWNLOAD_MESSAGE
        ? isAllowedLegacyFilename(message.filename)
        : isAllowedFilename(message.filename, message.assetKind, message.entityId);
    if (
        !isAllowedDownload(message.url) ||
        !validFilename ||
        !isAllowedRequestId(message.requestId) ||
        !Number.isInteger(sender.tab?.id)
    ) {
        sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid download request' } });
        return false;
    }

    chrome.downloads.download({
        url: message.url,
        filename: message.filename,
        conflictAction: 'uniquify',
        saveAs: false,
        // Firefox needs this to send a private window's session.
        ...(IS_FIREFOX && sender.tab.incognito ? { incognito: true } : {}),
    }, downloadId => {
        const error = chrome.runtime.lastError;
        if (error || !Number.isInteger(downloadId)) {
            sendResponse({
                ok: false,
                error: {
                    code: 'download_failed',
                    message: error?.message || 'The browser did not start the download',
                },
            });
            return;
        }
        const record = {
            requestId: message.requestId,
            tabId: sender.tab.id,
            frameId: Number.isInteger(sender.frameId) ? sender.frameId : 0,
        };
        savePending(downloadId, record)
            .finally(() => sendResponse({ ok: true, downloadId }));
    });

    return true;
});

chrome.downloads.onChanged.addListener(delta => {
    const state = delta.state?.current;
    const terminal = state === 'complete' || state === 'interrupted';
    const hasProgress = delta.bytesReceived || delta.totalBytes;
    if (!terminal && !hasProgress) return;

    void (async () => {
        const record = await readPending(delta.id);
        if (!record) return;

        if (terminal) {
            sendStatus(record, {
                state,
                error: delta.error?.current || null,
            });
            await removePending(delta.id);
            return;
        }

        sendStatus(record, {
            state: 'progress',
            loaded: Number(delta.bytesReceived?.current) || 0,
            total: Number(delta.totalBytes?.current) || 0,
        });
    })().catch(error => console.error('[VRChat Assets] Download status tracking failed:', error));
});
