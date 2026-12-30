'use strict';

const DOWNLOAD_MESSAGE = 'VRCHAT_ASSET_DOWNLOAD';
const STATUS_MESSAGE = 'VRCW_DOWNLOAD_STATUS';
const API_MESSAGE = 'VRCHAT_API_GET';
const HEADER_MESSAGE = 'VRCHAT_ASSET_HEADER';
const PART_MESSAGE = 'VRCHAT_ASSET_PART';
const MODULE_MESSAGE = 'VRCHAT_ASSET_SEARCH_MODULE';
const UPDATE_MESSAGE = 'VRCHAT_ASSET_UPDATE_CHECK';
const UPDATE_PAGE_MESSAGE = 'VRCHAT_ASSET_UPDATE_PAGE';
const STORAGE_PREFIX = 'vrcwDownload:';
const HEADER_BYTES = 16;
const REQUEST_TIMEOUT_MS = 18000;
const KEEP_ALIVE_MS = 10000;
const FILE_PATH_RE = /^\/api\/1\/file\/file_[0-9a-zA-Z-]+\/\d+\/file(?:\/variant\/[a-z0-9_-]+)?\/?$/i;
// VRChat keeps the bundles of cosmetics on a host of their own.
const COSMETIC_HOST = 'assets.vrchat.com';
const COSMETIC_PATH_RE = /^\/adminfiles\/adfl_[^/]+$/;
const pendingDownloads = new Map();
const IS_FIREFOX = chrome.runtime.getURL('').startsWith('moz-extension:');
const REPOSITORY = 'mel1242/vrcw-download-script';
// GitHub serves a file for up to five minutes before it looks for a new one.
const UPDATE_CHECK_MS = 4 * 60 * 1000;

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
    `worlds(?:/recent|/favorites|/wrld_${UUID_PATTERN}(?:/files)?)?`,
    `avatars(?:/favorites|/licensed|/avtr_${UUID_PATTERN})?`,
    `props(?:/prop_${UUID_PATTERN})?`,
    `avatarparts/avp_${UUID_PATTERN}`,
    `adminassetbundles/aab_${UUID_PATTERN}`,
    'file/file_[0-9a-zA-Z-]+',
    'analysis/file_[0-9a-zA-Z-]+/\\d+/(?:standard|security)',
    `inventory(?:/global|/drops|/inv_${UUID_PATTERN}|/template/invt_${UUID_PATTERN})?`,
    'cosmetics/index/[a-z]+',
    // The maker of an item, and the store that lists what other people made.
    `users/(?:usr_${UUID_PATTERN}|[0-9A-Za-z]{8,12})`,
    'economy/store/shelves',
    `listing/prod_${UUID_PATTERN}`,
].join('|')})$`);
// The database of the community, which the user has to switch on. It gets no cookies.
const COMMUNITY_URL = 'https://paw-api.amelia.fun/vrcx_search?';

function isAllowedApiRequest(value) {
    try {
        const url = new URL(value);
        return url.href.startsWith(COMMUNITY_URL) ||
            (url.origin === 'https://vrchat.com' && API_PATH_RE.test(url.pathname));
    } catch {
        return false;
    }
}

async function readApi(url) {
    const response = await fetch(url, {
        credentials: url.startsWith(COMMUNITY_URL) ? 'omit' : 'include',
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
        if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, status: response.status };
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

// Where VRChat has redirected the first part of a file to; the others go there directly.
const partSources = new Map();

// Part of a file, for the parallel downloads that Firefox does not offer. Only Firefox
// can hand over a Blob in a message.
async function readPart(url, { from, to }) {
    const isRange = [from, to].every(Number.isSafeInteger) && from >= 0 && from <= to;
    if (!IS_FIREFOX || !isRange) return { ok: false, error: 'Invalid part' };
    // Firefox stops this script, and with it the request, after 30 seconds without
    // a call to the browser.
    const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo(), KEEP_ALIVE_MS);
    try {
        const response = await fetch(from && partSources.get(url) || url, {
            credentials: 'include',
            // Requests for the same address would wait for each other in the cache.
            cache: 'no-store',
            headers: { Range: `bytes=${from}-${to}` },
        });
        const { ok, status, headers } = response;
        if (!ok) return { ok, error: `HTTP ${status}`, status };
        if (!from) partSources.set(url, response.url);
        return {
            ok,
            status,
            blob: await response.blob(),
            total: Number(headers.get('content-range')?.split('/')[1]),
            etag: headers.get('etag') || '',
        };
    } finally {
        clearInterval(keepAlive);
    }
}

// The search of the inventory, which is written in Rust (wasm/). Pages cannot read
// the files of the extension, and messages in Chromium cannot hold binary data.
async function readSearchModule() {
    const response = await fetch(chrome.runtime.getURL('search.wasm'));
    return { ok: true, bytes: [...new Uint8Array(await response.arrayBuffer())] };
}

function isSafeFilename(value) {
    return typeof value === 'string' &&
        !value.includes('..') &&
        !/[\\/]/.test(value);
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
    const { updateReady } = await chrome.storage.session.get('updateReady');
    if (updateReady) await switchToUpdate();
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

// ---------------------------------------------------------------------------
// Updates
//
// Installed from a store: the browser downloads new versions. Asking for them
// while VRChat is open, and switching at once, saves the wait of several hours.
// Loaded from a folder: the browser never updates it. The extension reads its
// own folder, switches when the files there changed, and otherwise reports the
// version in the repository, so that the page can offer it.
// ---------------------------------------------------------------------------

function browserFolder() {
    if (chrome.runtime.getManifest().manifest_version === 2) return 'mv2';
    if (IS_FIREFOX) return 'firefox';
    if (/\bEdg\//.test(navigator.userAgent)) return 'edge';
    return /\bOPR\//.test(navigator.userAgent) ? 'opera' : 'chrome';
}

function isNewer(version, than) {
    if (!/^\d+(?:\.\d+){0,3}$/.test(version)) return false;
    const [a, b] = [version, than].map(value => value.split('.').map(Number));
    for (let index = 0; index < 4; index++) {
        const difference = (a[index] || 0) - (b[index] || 0);
        if (difference) return difference > 0;
    }
    return false;
}

// Switches to the new version, which is already on the computer. A running
// download is left to finish first, because its progress would be lost.
async function switchToUpdate() {
    const stored = await chrome.storage.session.get(null);
    if (Object.keys(stored).some(key => key.startsWith(STORAGE_PREFIX))) {
        await chrome.storage.session.set({ updateReady: true });
        return;
    }
    chrome.runtime.reload();
}

// The browser reads the files of an unpacked extension from the folder each
// time, while the running code and getManifest() are still the old ones.
async function versionInFolder() {
    const read = name => fetch(chrome.runtime.getURL(name), { cache: 'no-store' });
    const { version } = await (await read('manifest.json')).json();
    const script = await (await read('content.js')).text();
    // Different versions: the files are being replaced at this moment.
    return script.includes(`SCRIPT_VERSION = '${version}'`) ? version : null;
}

async function publishedVersion() {
    const url = `https://raw.githubusercontent.com/${REPOSITORY}/main/${browserFolder()}/manifest.json`;
    const response = await fetch(url, {
        cache: 'no-cache',
        credentials: 'omit',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return String((await response.json()).version);
}

// Returns the newer version that the user has to install, or null.
async function checkForUpdate() {
    const { version } = chrome.runtime.getManifest();
    const { installType } = await chrome.management.getSelf();
    const isUnpacked = installType === 'development';
    if (isUnpacked) {
        const inFolder = await versionInFolder();
        const { reloadedFor } = await chrome.storage.local.get('reloadedFor');
        // Once per version: if the browser did not take it, asking again is useless.
        if (inFolder && inFolder !== version && inFolder !== reloadedFor) {
            await chrome.storage.local.set({ reloadedFor: inFolder });
            await switchToUpdate();
            return null;
        }
    }

    const { updateCheck } = await chrome.storage.session.get('updateCheck');
    const isRecent = updateCheck && Date.now() - updateCheck.time < UPDATE_CHECK_MS;
    if (!isRecent) {
        const check = { time: Date.now(), version: null };
        await chrome.storage.session.set({ updateCheck: check });
        if (isUnpacked) {
            check.version = await publishedVersion();
            await chrome.storage.session.set({ updateCheck: check });
        } else {
            // Leads to onUpdateAvailable below when there is a new version.
            await chrome.runtime.requestUpdateCheck();
        }
        return isUnpacked && isNewer(check.version, version) ? check.version : null;
    }
    return updateCheck.version && isNewer(updateCheck.version, version) ? updateCheck.version : null;
}

let updateRecorded = Promise.resolve();

async function answerUpdateCheck() {
    await updateRecorded;
    // Told once, to the first page that asks.
    const { updatedFrom = null } = await chrome.storage.local.get('updatedFrom');
    if (updatedFrom) await chrome.storage.local.remove('updatedFrom');
    const version = await checkForUpdate().catch(error => {
        console.warn('[VRChat Assets] Could not check for updates:', error);
        return null;
    });
    return { ok: true, version, updatedFrom };
}

async function openUpdatePage() {
    const version = await checkForUpdate();
    const page = `update.html?folder=${browserFolder()}&version=${version || ''}`;
    // Firefox lets no extension write to a folder.
    const url = IS_FIREFOX
        ? `https://github.com/${REPOSITORY}/blob/main/docs/guide.md#automatic-updates`
        : chrome.runtime.getURL(page);
    await chrome.tabs.create({ url });
    return { ok: true };
}

chrome.runtime.onUpdateAvailable.addListener(() => {
    switchToUpdate().catch(error => console.error('[VRChat Assets] Update failed:', error));
});

// The Opera package does not declare card-ids.js, because developers report that
// Opera's store refuses a manifest with "world". The browser keeps this
// registration until the next update of the extension.
async function registerPageScript([{ matches }]) {
    const script = { js: ['card-ids.js'], world: 'MAIN' };
    await chrome.scripting.unregisterContentScripts();
    await chrome.scripting.registerContentScripts([{ id: 'card-ids', matches, runAt: 'document_start', ...script }]);
    return script;
}

// Pages that are open keep the scripts of the old version, which can no longer
// reach the extension. Put the new ones in; they remove the old controls.
// Firefox does this by itself.
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
    const { version, content_scripts: declared } = chrome.runtime.getManifest();
    const isComplete = declared.some(script => script.js.includes('card-ids.js'));
    const pageScript = isComplete ? Promise.resolve(null) : registerPageScript(declared).catch(error => {
        console.error('[VRChat Assets] Could not register card-ids.js:', error);
        return null;
    });
    if (reason !== 'update' || !previousVersion || previousVersion === version) return;
    updateRecorded = chrome.storage.local.set({ updatedFrom: previousVersion }).catch(() => {});
    if (IS_FIREFOX) return;
    void (async () => {
        await updateRecorded;
        const scripts = [...declared, await pageScript].filter(Boolean);
        const tabs = await chrome.tabs.query({ url: declared[0].matches });
        await Promise.allSettled(tabs.flatMap(tab => scripts.map(script => chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: script.js,
            world: script.world || 'ISOLATED',
        }))));
    })().catch(error => console.error('[VRChat Assets] Could not refresh open pages:', error));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const readers = {
        [API_MESSAGE]: [isAllowedApiRequest, readApi],
        [HEADER_MESSAGE]: [isAllowedDownload, readHeader],
        [PART_MESSAGE]: [isAllowedDownload, readPart],
    };
    const type = message?.type;
    const isReader = Object.hasOwn(readers, type || '');
    const action = new Map([
        [UPDATE_MESSAGE, answerUpdateCheck],
        [UPDATE_PAGE_MESSAGE, openUpdatePage],
        [MODULE_MESSAGE, readSearchModule],
    ]).get(type);
    if (!isReader && !action && type !== DOWNLOAD_MESSAGE) return false;

    const source = sender.url || sender.tab?.url || '';
    if (!isAllowedPage(source)) {
        sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid sender' } });
        return false;
    }
    if (action) {
        action().then(sendResponse, error => {
            sendResponse({ ok: false, error: String(error?.message || error) });
        });
        return true;
    }
    if (isReader) {
        const [isAllowed, read] = readers[type];
        if (!isAllowed(message.url)) {
            sendResponse({ ok: false, error: { code: 'not_permitted', message: 'Invalid request' } });
            return false;
        }
        read(message.url, message).then(sendResponse, error => {
            sendResponse({ ok: false, error: String(error?.message || error) });
        });
        return true;
    }
    if (
        !isAllowedDownload(message.url) ||
        !isAllowedFilename(message.filename, message.assetKind, message.entityId) ||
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

chrome.downloads.onChanged.addListener(({ id, state, error }) => {
    if (!['complete', 'interrupted'].includes(state?.current)) return;
    void (async () => {
        const record = await readPending(id);
        if (!record) return;
        sendStatus(record, { state: state.current, error: error?.current || null });
        await removePending(id);
    })().catch(reason => console.error('[VRChat Assets] Download status tracking failed:', reason));
});
