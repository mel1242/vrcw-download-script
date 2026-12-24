'use strict';

const DOWNLOAD_MESSAGE = 'VRCHAT_ASSET_DOWNLOAD';
const LEGACY_DOWNLOAD_MESSAGE = 'VRCW_DOWNLOAD';
const STATUS_MESSAGE = 'VRCW_DOWNLOAD_STATUS';
const STORAGE_PREFIX = 'vrcwDownload:';
const FILE_PATH_RE = /^\/api\/1\/file\/file_[0-9a-zA-Z-]+\/\d+\/file(?:\/variant\/[a-z0-9_-]+)?\/?$/i;
const pendingDownloads = new Map();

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
const ASSET_RULES = Object.freeze({
    world: Object.freeze({ idPattern: new RegExp(`^wrld_${UUID_PATTERN}$`), extension: 'vrcw', nameType: '' }),
    avatar: Object.freeze({ idPattern: new RegExp(`^avtr_${UUID_PATTERN}$`), extension: 'vrca', nameType: 'Avatar_' }),
    prop: Object.freeze({ idPattern: new RegExp(`^prop_${UUID_PATTERN}$`), extension: 'vrcp', nameType: 'Prop_' }),
});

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
    const shortId = entityId.slice(5, 13);
    const expected = new RegExp(
        `^VRChat_${rule.nameType}${shortId}_(?:PC|Android|iOS)_v\\d+\\.${rule.extension}$`,
        'i',
    );
    return expected.test(value);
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
    if (![DOWNLOAD_MESSAGE, LEGACY_DOWNLOAD_MESSAGE].includes(message?.type)) return false;

    const source = sender.url || sender.tab?.url || '';
    if (!isAllowedPage(source)) {
        sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid sender' } });
        return false;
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
    }, downloadId => {
        const error = chrome.runtime.lastError;
        if (error || !Number.isInteger(downloadId)) {
            sendResponse({
                ok: false,
                error: {
                    code: 'download_failed',
                    message: error?.message || 'Opera did not start the download',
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
