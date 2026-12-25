'use strict';

const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const settle = () => new Promise(resolve => setTimeout(resolve, 20));
const REPOSITORY = 'mel1242/vrcw-download-script';
const PAGE = { url: 'https://vrchat.com/home', tab: { id: 9 }, frameId: 0 };

function area(initial = {}) {
    const values = { ...initial };
    return {
        values,
        async get(key) { return key === null ? { ...values } : (key in values ? { [key]: values[key] } : {}); },
        async set(entries) { Object.assign(values, structuredClone(entries)); },
        async remove(key) { delete values[key]; },
    };
}

function background({
    running = '1.0.0', inFolder = running, script = inFolder, published = running,
    installType = 'development', manifest = 'chrome', origin = 'chrome-extension://test/', userAgent = 'Chrome/150.0.0.0 Safari/537.36',
} = {}) {
    const listeners = {};
    const event = name => ({ addListener(listener) { listeners[name] = listener; } });
    const calls = { fetched: [], reloads: 0, storeChecks: 0, scripts: [], registered: [], tabs: [] };
    const state = { inFolder, script, published };
    const session = area();
    const local = area();
    const { content_scripts, manifest_version } = JSON.parse(read(`${manifest}/manifest.json`));
    vm.runInNewContext(read('src/background.js'), {
        AbortController, AbortSignal, URL, clearTimeout, setTimeout,
        console: { error() {}, warn() {} },
        navigator: { userAgent },
        async fetch(url) {
            if (url.endsWith('/content.js')) return { async text() { return `const SCRIPT_VERSION = '${state.script}';`; } };
            if (url === `${origin}manifest.json`) return { async json() { return { version: state.inFolder }; } };
            calls.fetched.push(url);
            return { ok: true, async json() { return { version: state.published }; } };
        },
        chrome: {
            downloads: { download() {}, onChanged: event('downloadChanged') },
            management: { async getSelf() { return { installType }; } },
            runtime: {
                getManifest: () => ({ version: running, content_scripts, manifest_version }),
                getURL: file => origin + file,
                onInstalled: event('installed'),
                onMessage: event('message'),
                onUpdateAvailable: event('updateAvailable'),
                reload() { calls.reloads++; },
                async requestUpdateCheck() { calls.storeChecks++; return { status: 'no_update' }; },
            },
            scripting: {
                async executeScript(options) { calls.scripts.push(options); },
                async registerContentScripts(scripts) { calls.registered.push(...scripts); },
                async unregisterContentScripts() { calls.registered.length = 0; },
            },
            storage: { local, session },
            tabs: {
                async create({ url }) { calls.tabs.push(url); },
                async query() { return [{ id: 1 }, { id: 2 }]; },
                sendMessage() {},
            },
        },
    }, { filename: 'background.js' });
    const send = (type, sender = PAGE) => new Promise(resolve => {
        if (listeners.message({ type }, sender, resolve) === false) queueMicrotask(() => resolve(undefined));
    });
    return { calls, check: () => send('VRCHAT_ASSET_UPDATE_CHECK'), listeners, local, send, session, state };
}

test('offers the version in the repository to an extension loaded from a folder', async () => {
    const { calls, check } = background({ published: '1.10.0', running: '1.9.0' });
    assert.equal((await check()).version, '1.10.0');
    assert.equal((await check()).version, '1.10.0');
    // Several open pages share one request.
    assert.deepEqual(calls.fetched, [`https://raw.githubusercontent.com/${REPOSITORY}/main/chrome/manifest.json`]);
    assert.equal(calls.reloads, 0);

    for (const published of ['1.9.0', '1.8.9', 'newest', '2.0.0<b>']) {
        assert.equal((await background({ published, running: '1.9.0' }).check()).version, null, published);
    }
});

test('looks in the folder of the browser in use', async () => {
    for (const [suffix, folder] of [['Edg/150.0.0.0', 'edge'], ['OPR/134.0.0.0', 'opera'], ['', 'chrome']]) {
        const { calls, check } = background({ userAgent: `Chrome/150.0.0.0 Safari/537.36 ${suffix}` });
        await check();
        assert.ok(calls.fetched[0].endsWith(`/main/${folder}/manifest.json`), folder);
    }
    // Whatever the browser, a Manifest V2 folder must not receive the V3 files.
    const v2 = background({ manifest: 'mv2', userAgent: 'Chrome/150.0.0.0 Safari/537.36 Edg/150.0.0.0' });
    await v2.check();
    assert.ok(v2.calls.fetched[0].endsWith('/main/mv2/manifest.json'));
});

test('switches to new files in the folder once they are complete', async () => {
    const extension = background({ inFolder: '1.1.0', script: '1.0.0' });
    await extension.check();
    assert.equal(extension.calls.reloads, 0, 'files are still being replaced');
    extension.state.script = '1.1.0';
    await extension.check();
    assert.equal(extension.calls.reloads, 1);
    // The browser did not take the version: do not restart again and again.
    await extension.check();
    assert.equal(extension.calls.reloads, 1);
});

test('lets a running download finish before the switch', async () => {
    const extension = background({ installType: 'normal' });
    await extension.session.set({ 'vrcwDownload:5': { requestId: 'request_1', tabId: 9, frameId: 0 } });
    extension.listeners.updateAvailable({ version: '1.1.0' });
    await settle();
    assert.equal(extension.calls.reloads, 0);
    extension.listeners.downloadChanged({ id: 5, state: { current: 'complete' } });
    await settle();
    assert.equal(extension.calls.reloads, 1);
});

test('leaves an extension from a store to the browser and asks it to look now', async () => {
    const { calls, check } = background({ installType: 'normal', published: '2.0.0' });
    assert.equal((await check()).version, null);
    await check();
    assert.equal(calls.storeChecks, 1);
    assert.deepEqual(calls.fetched, []);
});

test('brings open pages to the new version and announces it once', async () => {
    const { calls, check, listeners } = background({ running: '1.1.0' });
    listeners.installed({ reason: 'install' });
    listeners.installed({ reason: 'update', previousVersion: '1.1.0' });
    await settle();
    assert.equal(calls.scripts.length, 0);
    listeners.installed({ reason: 'update', previousVersion: '1.0.0' });
    await settle();
    assert.deepEqual(calls.scripts.map(({ target, files, world }) => [target.tabId, files[0], world]), [
        [1, 'content.js', 'ISOLATED'], [1, 'card-ids.js', 'MAIN'],
        [2, 'content.js', 'ISOLATED'], [2, 'card-ids.js', 'MAIN'],
    ]);
    assert.equal((await check()).updatedFrom, '1.0.0');
    assert.equal((await check()).updatedFrom, null);

    // Firefox refreshes open pages itself and cannot write to a folder.
    const firefox = background({ running: '1.1.0', origin: 'moz-extension://test/' });
    firefox.listeners.installed({ reason: 'update', previousVersion: '1.0.0' });
    assert.equal((await firefox.check()).updatedFrom, '1.0.0');
    assert.equal(firefox.calls.scripts.length, 0);
    await firefox.send('VRCHAT_ASSET_UPDATE_PAGE');
    assert.deepEqual(firefox.calls.tabs, [`https://github.com/${REPOSITORY}/blob/main/docs/guide.md#automatic-updates`]);
});

test('registers the page script that the Opera manifest does not declare', async () => {
    const opera = background({ manifest: 'opera', running: '1.1.0' });
    opera.listeners.installed({ reason: 'install' });
    await settle();
    const matches = ['https://vrchat.com/*', 'https://www.vrchat.com/*'];
    const script = { id: 'card-ids', js: ['card-ids.js'], matches, runAt: 'document_start', world: 'MAIN' };
    assert.deepEqual(JSON.parse(JSON.stringify(opera.calls.registered)), [script]);
    assert.equal(opera.calls.scripts.length, 0);
    opera.listeners.installed({ reason: 'update', previousVersion: '1.0.0' });
    await settle();
    assert.equal(opera.calls.registered.length, 1);
    assert.deepEqual(opera.calls.scripts.map(({ files, world }) => [files[0], world]).slice(0, 2), [
        ['content.js', 'ISOLATED'], ['card-ids.js', 'MAIN'],
    ]);

    for (const manifest of ['chrome', 'mv2']) {
        const other = background({ manifest });
        other.listeners.installed({ reason: 'install' });
        await settle();
        assert.equal(other.calls.registered.length, 0, manifest);
    }
});

test('only VRChat pages can ask for updates', async () => {
    const { calls, send } = background({ published: '2.0.0' });
    const other = { url: 'https://example.com/', tab: { id: 3 } };
    for (const type of ['VRCHAT_ASSET_UPDATE_CHECK', 'VRCHAT_ASSET_UPDATE_PAGE']) {
        assert.equal((await send(type, other)).ok, false);
    }
    assert.deepEqual([calls.fetched.length, calls.tabs.length], [0, 0]);
    await send('VRCHAT_ASSET_UPDATE_PAGE');
    assert.deepEqual(calls.tabs, ['chrome-extension://test/update.html?folder=chrome&version=2.0.0']);
});

// A folder as the browser presents it to the update page.
function directory(files, prefix = '', written = []) {
    return {
        files, written,
        async queryPermission() { return 'granted'; },
        async getDirectoryHandle(name) { return directory(files, `${prefix}${name}/`, written); },
        async getFileHandle(name, options) {
            const key = prefix + name;
            if (!(key in files) && !options?.create) throw Object.assign(new Error(key), { name: 'NotFoundError' });
            return {
                async getFile() { return { async text() { return files[key]; } }; },
                async createWritable() {
                    let content;
                    return {
                        async write(bytes) { content = new TextDecoder().decode(bytes); },
                        async close() { files[key] = content; written.push(key); },
                    };
                },
            };
        },
    };
}

const manifestText = version => JSON.stringify({ name: 'VRChat Authorized Asset Downloader', version });
const COMMIT = 'a'.repeat(40);

async function runUpdate({ chosen, own = chosen, damaged = null, published = '2.0.0', extra = {}, session = area() }) {
    const remote = {
        'manifest.json': manifestText(published),
        'content.js': 'new content',
        '_locales/en/messages.json': '{}',
        ...extra,
    };
    const elements = {};
    const element = id => (elements[id] ||= {
        classList: { add() {}, remove() {} },
        addEventListener(_, listener) { this.click = listener; },
        textContent: '',
    });
    const calls = { reloads: 0 };
    const messages = JSON.parse(read('src/_locales/en/messages.json'));
    const reply = body => ({
        ok: true, status: 200,
        async text() { return body; },
        async json() { return JSON.parse(body); },
        async arrayBuffer() { return new TextEncoder().encode(body).buffer; },
    });
    const sha = text => createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
    vm.runInNewContext(read('src/update.js'), {
        AbortSignal, Error, TextDecoder, TextEncoder, URL, URLSearchParams, Uint8Array,
        console: { error() {} },
        crypto: webcrypto,
        location: { search: `?folder=opera&version=${published}` },
        document: { getElementById: element },
        messagesPromise: Promise.resolve(messages),
        localizePage() {},
        // No folder is remembered.
        indexedDB: {
            open() {
                const request = value => { const result = { result: value }; setTimeout(() => result.onsuccess?.()); return result; };
                const handles = { get: () => request(undefined), put: () => request(), delete: () => request() };
                return request({ transaction: () => ({ objectStore: () => handles }) });
            },
        },
        showDirectoryPicker: async () => chosen,
        setTimeout: (callback, delay) => setTimeout(callback, delay ? 0 : delay),
        chrome: { storage: { session }, runtime: {
            getManifest: () => ({ name: 'VRChat Authorized Asset Downloader', version: '1.0.0' }),
            getURL: name => `own:${name}`,
            reload() { calls.reloads++; },
        } },
        async fetch(url) {
            if (url.startsWith('own:')) return reply(own.files[url.slice(4)]);
            if (url.endsWith('/commits/main')) return reply(COMMIT);
            if (url.includes('/git/trees/')) {
                return reply(JSON.stringify({ tree: [
                    { type: 'blob', path: 'README.md', sha: '0' },
                    ...Object.entries(remote).map(([name, text]) => ({ type: 'blob', path: `opera/${name}`, sha: sha(text) })),
                ] }));
            }
            const name = url.replace(`https://raw.githubusercontent.com/${REPOSITORY}/${COMMIT}/opera/`, '');
            return reply(name === damaged ? 'something else' : remote[name]);
        },
    }, { filename: 'update.js' });
    await settle();
    await elements.update.click();
    await settle();
    return { calls, status: elements.status.textContent };
}

const oldFolder = () => directory({ 'manifest.json': manifestText('1.0.0'), 'content.js': 'old content' });

test('replaces the files of the folder and writes the manifest last', async () => {
    const chosen = oldFolder();
    const { calls, status } = await runUpdate({ chosen });
    assert.equal(chosen.files['content.js'], 'new content');
    assert.equal(chosen.files['_locales/en/messages.json'], '{}');
    assert.equal(chosen.written.at(-1), 'manifest.json');
    assert.equal(chosen.written.includes('README.md'), false);
    assert.match(status, /^Updated/);
    assert.equal(calls.reloads, 1);

    // The background script restarts the extension when the download ends.
    const session = area({ 'vrcwDownload:5': {} });
    const busy = await runUpdate({ chosen: oldFolder(), session });
    assert.equal(busy.calls.reloads, 0);
    assert.equal(session.values.updateReady, true);
});

test('changes nothing if a file is damaged, unsafe, or the folder is wrong', async () => {
    const cases = {
        damaged: { chosen: oldFolder(), damaged: 'content.js' },
        unsafe: { chosen: oldFolder(), extra: { '../evil.js': 'x' } },
        'other folder': { chosen: directory({ 'photo.txt': 'x' }), own: oldFolder() },
        'other version': { chosen: directory({ 'manifest.json': manifestText('0.9.0'), 'content.js': 'x' }), own: oldFolder() },
        'same version': { chosen: oldFolder(), published: '1.0.0' },
    };
    for (const [name, options] of Object.entries(cases)) {
        const { calls, status } = await runUpdate(options);
        assert.deepEqual(options.chosen.written, [], name);
        assert.equal(calls.reloads, 0, name);
        assert.ok(status, name);
    }
});

test('every part takes updates from the same repository', () => {
    for (const file of ['src/background.js', 'src/update.js']) {
        assert.ok(read(file).includes(`const REPOSITORY = '${REPOSITORY}';`), file);
    }
    assert.ok(read('vrcwDownloader.user.js').includes(`// @updateURL    https://raw.githubusercontent.com/${REPOSITORY}/main/`));
});
