'use strict';

// Updates an extension that was loaded from a folder. The browser lets the
// user give this page access to that folder; the page then replaces the files
// with those of the main branch and restarts the extension. Packages for the
// extension stores do not contain this page.

const REPOSITORY = 'mel1242/vrcw-download-script';
const FILE_NAME_RE = /^(?:[\w-]+\/)*[\w-]+(?:\.\w+)*$/;
const parameters = new URLSearchParams(location.search);
const folder = ['chrome', 'edge', 'opera', 'mv2'].find(name => name === parameters.get('folder'));
const button = document.getElementById('update');
const statusText = document.getElementById('status');
let messages;
let savedFolder = null;

class UpdateError extends Error {
    constructor(key) {
        super(key);
        this.key = key;
    }
}

function format(key, values = {}) {
    return messages[key].message.replace(/\{(\w+)\}/g, (_, name) => values[name]);
}

function store(mode, action) {
    return new Promise((resolve, reject) => {
        const opening = indexedDB.open('update', 1);
        opening.onupgradeneeded = () => opening.result.createObjectStore('handles');
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
            const request = action(opening.result.transaction('handles', mode).objectStore('handles'));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        };
    });
}

const loadFolder = () => store('readonly', handles => handles.get('extension'));
const saveFolder = handle => store('readwrite', handles => handles.put(handle, 'extension'));
const forgetFolder = () => store('readwrite', handles => handles.delete('extension'));

async function readOwn(name) {
    return (await fetch(chrome.runtime.getURL(name), { cache: 'no-store' })).text();
}

async function readFrom(directory, name) {
    return (await (await directory.getFileHandle(name)).getFile()).text();
}

// The chosen folder has to be the one this extension was loaded from.
async function isOwnFolder(directory) {
    try {
        for (const name of ['manifest.json', 'content.js']) {
            if (await readFrom(directory, name) !== await readOwn(name)) return false;
        }
        return true;
    } catch (error) {
        if (['NotFoundError', 'TypeMismatchError'].includes(error?.name)) return false;
        throw error;
    }
}

async function chooseFolder() {
    let directory = savedFolder;
    try {
        directory ||= await showDirectoryPicker({ id: 'extension', mode: 'readwrite' });
    } catch (error) {
        throw error?.name === 'AbortError' ? new UpdateError('updateDenied') : error;
    }
    const access = { mode: 'readwrite' };
    if (await directory.queryPermission(access) !== 'granted' &&
        await directory.requestPermission(access) !== 'granted') {
        throw new UpdateError('updateDenied');
    }
    if (!await isOwnFolder(directory)) {
        savedFolder = null;
        await forgetFolder();
        throw new UpdateError('updateWrongFolder');
    }
    savedFolder = directory;
    await saveFolder(directory);
    return directory;
}

async function request(url, accept) {
    const response = await fetch(url, {
        credentials: 'omit',
        ...(accept ? { headers: { Accept: accept } } : {}),
        signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error(`${new URL(url).hostname}: HTTP ${response.status}`);
    return response;
}

// Git's own checksum of a file.
async function checksum(bytes) {
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const content = new Uint8Array(header.length + bytes.length);
    content.set(header);
    content.set(bytes, header.length);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', content));
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

// All files come from one commit and are checked before the first is written.
async function downloadFiles() {
    const api = `https://api.github.com/repos/${REPOSITORY}`;
    const commit = (await (await request(`${api}/commits/main`, 'application/vnd.github.sha')).text()).trim();
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('GitHub did not name a commit');
    const { tree, truncated } = await (await request(`${api}/git/trees/${commit}?recursive=1`)).json();
    if (truncated) throw new Error('GitHub did not list every file');

    const entries = tree.filter(entry => entry.type === 'blob' && entry.path.startsWith(`${folder}/`));
    const files = new Map();
    await Promise.all(entries.map(async ({ path, sha }) => {
        const name = path.slice(folder.length + 1);
        if (!FILE_NAME_RE.test(name)) throw new Error(`Unexpected file name: ${name}`);
        const response = await request(`https://raw.githubusercontent.com/${REPOSITORY}/${commit}/${path}`);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (await checksum(bytes) !== sha) throw new Error(`Damaged file: ${name}`);
        files.set(name, bytes);
    }));
    return files;
}

function readManifest(files) {
    const content = files.get('manifest.json');
    if (!content) throw new Error('GitHub sent no manifest');
    return JSON.parse(new TextDecoder().decode(content));
}

async function writeFile(directory, name, bytes) {
    const parents = name.split('/');
    const fileName = parents.pop();
    let target = directory;
    for (const parent of parents) target = await target.getDirectoryHandle(parent, { create: true });
    const writable = await (await target.getFileHandle(fileName, { create: true })).createWritable();
    await writable.write(bytes);
    await writable.close();
}

async function update() {
    const directory = await chooseFolder();
    statusText.textContent = format('updateLoading');
    const files = await downloadFiles();
    const current = chrome.runtime.getManifest();
    const next = readManifest(files);
    if (next.name !== current.name) throw new Error('GitHub sent a different extension');
    if (next.version === current.version) {
        statusText.textContent = format('updateCurrent');
        return;
    }

    // The manifest comes last: the extension takes the new version from it.
    const names = [...files.keys()].filter(name => name !== 'manifest.json');
    for (const name of [...names, 'manifest.json']) await writeFile(directory, name, files.get(name));
    if (JSON.parse(await readOwn('manifest.json')).version !== next.version) {
        // An identical copy of the folder was chosen.
        savedFolder = null;
        await forgetFolder();
        throw new UpdateError('updateWrongFolder');
    }
    // The background script restarts the extension after a running download.
    const session = await chrome.storage.session.get(null);
    if (Object.keys(session).some(key => key.startsWith('vrcwDownload:'))) {
        await chrome.storage.session.set({ updateReady: true });
        statusText.textContent = format('updateWaiting');
        return;
    }
    statusText.textContent = format('updateDone');
    // Restarting closes this page. Open VRChat pages receive the new version.
    setTimeout(() => chrome.runtime.reload(), 1200);
}

function describe() {
    button.textContent = format(savedFolder ? 'updateButton' : 'updateChooseButton');
    document.getElementById('hint').textContent =
        format(savedFolder ? 'updateHintSaved' : 'updateHint', { folder });
}

button.addEventListener('click', async () => {
    button.disabled = true;
    statusText.textContent = '';
    statusText.classList.remove('error');
    try {
        await update();
    } catch (error) {
        console.error('[VRChat Assets] Update failed:', error);
        statusText.classList.add('error');
        statusText.textContent = error instanceof UpdateError
            ? format(error.key, { folder })
            : format('updateFailed', { reason: error?.message || error });
    } finally {
        button.disabled = false;
        describe();
    }
});

(async () => {
    messages = await messagesPromise;
    localizePage(messages);
    savedFolder = await loadFolder().catch(() => null) || null;
    const { version } = chrome.runtime.getManifest();
    const next = parameters.get('version');
    document.getElementById('versions').textContent = /^[\d.]+$/.test(next || '')
        ? format('updateVersions', { current: version, next })
        : `${format('version')} ${version}`;
    describe();
    button.disabled = !folder || typeof showDirectoryPicker !== 'function';
})().catch(error => console.error('[VRChat Assets]', error));
