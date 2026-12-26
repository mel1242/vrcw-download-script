'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const scriptPath = path.join(root, 'vrcwDownloader.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const injectionPoint = '    // Controls';
assert.ok(source.includes(injectionPoint), 'test injection point missing');

const instrumented = source.replace(injectionPoint, `    globalThis.__VRCW_TEST_API__ = {
        compareVersions,
        downloadBundle,
        findUpdate,
        isUpdateWanted,
        locales: Object.keys(MESSAGES),
        makeAsset,
        notes: RELEASE_NOTES,
        postponeUpdate,
        releaseNotesSince,
        specs: ASSET_TYPES,
        takeUpdateNews,
    };
    return;

${injectionPoint}`);

const metadata = (text, key) => text.match(new RegExp(`^// @${key}\\s+(\\S+)`, 'm'))?.[1];
const version = metadata(source, 'version');

function createHarness(globals = {}) {
    const saved = [];
    const context = {
        AbortSignal,
        Blob,
        Event: class Event {},
        URL: Object.assign(class extends URL {}, {
            createObjectURL: blob => `blob:${blob.type}/${blob.size}`,
            revokeObjectURL() {},
        }),
        clearTimeout,
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            body: { append() {} },
            createElement() {
                return { click() { saved.push([this.href, this.download]); }, remove() {} };
            },
            dispatchEvent() {},
            getElementById() { return null; },
            head: { appendChild() {} },
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout(callback, delay) {
            const timer = setTimeout(callback, delay);
            timer.unref();
            return timer;
        },
        ...globals,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, saved };
}

function storage(initial) {
    const values = new Map(initial ? [['lastVersion', initial]] : []);
    return {
        GM_getValue: (key, fallback) => (values.has(key) ? values.get(key) : fallback),
        GM_setValue: (key, value) => values.set(key, value),
    };
}

test('Tampermonkey updates itself from the main branch of this repository', () => {
    const url = 'https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js';
    assert.equal(metadata(source, 'updateURL'), url);
    assert.equal(metadata(source, 'downloadURL'), url);
    assert.ok(source.includes(`const SCRIPT_VERSION = '${version}';`));
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version, version);
});

test('a changed userscript has a higher version, or nobody would receive it', t => {
    let published;
    try {
        published = execFileSync('git', ['show', 'origin/main:vrcwDownloader.user.js'], {
            cwd: root,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
    } catch {
        t.skip('origin/main is not available');
        return;
    }
    if (published === source) return;
    const { api } = createHarness();
    const publishedVersion = metadata(published, 'version');
    assert.ok(api.compareVersions(version, publishedVersion) > 0,
        `raise @version above ${publishedVersion}`);
});

test('the current version has release notes in every language', () => {
    const { api } = createHarness();
    assert.equal(api.notes[0].version, version);
    for (const entry of api.notes) {
        for (const locale of api.locales) {
            assert.equal(entry[locale]?.length, entry.en.length, `${entry.version} ${locale}`);
            assert.ok(entry[locale].every(change => change.trim()), `${entry.version} ${locale}`);
        }
    }
});

test('lists every change since the version that ran last', () => {
    const { api } = createHarness();
    const notes = [
        { version: '5.10.0', en: ['ten'] },
        { version: '5.9.1', en: ['nine-one'] },
        { version: '5.9.0', en: ['nine'] },
    ];
    const since = previous => [...api.releaseNotesSince(previous, notes)];
    assert.deepEqual(since('5.9.0'), ['ten', 'nine-one']);
    assert.deepEqual(since('5.1'), ['ten', 'nine-one', 'nine']);
    assert.deepEqual(since('5.10.0'), []);
    assert.deepEqual(since('6.0.0'), []);
    assert.deepEqual(since(null), ['ten']);
});

test('announces an update once', () => {
    const updated = createHarness(storage('5.0.0')).api;
    assert.equal(updated.takeUpdateNews().title, `Updated to v${version}`);
    assert.equal(updated.takeUpdateNews(), null);

    const installed = createHarness(storage()).api;
    assert.equal(installed.takeUpdateNews().title, `v${version} is installed`);
    assert.equal(installed.takeUpdateNews(), null);

    assert.equal(createHarness(storage(version)).api.takeUpdateNews(), null);
    // The background script of the extensions keeps track of their updates.
    assert.equal(createHarness().api.takeUpdateNews(), null);
});

test('reads only the first lines of the published script to find a new version', async () => {
    const requests = [];
    const answer = reply => ({ GM_xmlhttpRequest: options => { requests.push(options); options.onload(reply); } });
    const header = value => `// ==UserScript==\n// @name         X\n// @version      ${value}\n// @description  x`;

    const { api } = createHarness(answer({ status: 206, responseText: header('99.0.0') }));
    assert.equal((await api.findUpdate()).version, '99.0.0');
    assert.equal(requests[0].url, metadata(source, 'downloadURL'));
    assert.deepEqual({ ...requests[0].headers }, { Range: 'bytes=0-1023' });
    assert.ok(source.indexOf(`// @version      ${version}`) < 1000);
    assert.match(source, /^\/\/ @connect\s+raw\.githubusercontent\.com$/m);

    for (const reply of [{ status: 404, responseText: '404: Not Found' }, { status: 200, responseText: '<html>' }]) {
        await assert.rejects(createHarness(answer(reply)).api.findUpdate());
    }

    // Updates of this script are switched off in Tampermonkey.
    requests.length = 0;
    const off = createHarness({ ...answer({}), GM_info: { scriptWillUpdate: false } }).api;
    assert.equal((await off.findUpdate()).version, null);
    assert.equal(requests.length, 0);
});

test('offers only newer versions, and not again after "Later"', () => {
    const values = new Map();
    const localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
    const { api } = createHarness({ localStorage });
    for (const value of [null, '1.0.0', version]) assert.equal(api.isUpdateWanted(value), false);
    assert.equal(api.isUpdateWanted('99.0.0'), true);
    api.postponeUpdate('99.0.0');
    assert.equal(api.isUpdateWanted('99.0.0'), false);
    assert.equal(api.isUpdateWanted('99.0.1'), true);
    values.set('vrcwUpdateLater', `99.0.0|${Date.now() - 1}`);
    assert.equal(api.isUpdateWanted('99.0.0'), true);
});

const worldId = 'wrld_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const entry = {
    version: 7,
    url: 'https://api.vrchat.cloud/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
};
const refuseExtension = ({ onerror }) => onerror({ error: 'not_whitelisted' });

function download(globals) {
    const { api, saved } = createHarness(globals);
    const progress = [];
    const asset = api.makeAsset(api.specs.world, worldId);
    return api.downloadBundle(entry, asset, 'standalonewindows', percent => progress.push(percent))
        .then(result => ({ progress, result, saved }), error => ({ error, saved }));
}

test('saves a file whose extension Tampermonkey does not allow', async () => {
    const requests = [];
    const { progress, result, saved } = await download({
        GM_download: refuseExtension,
        GM_xmlhttpRequest(options) {
            requests.push(options);
            options.onprogress({ loaded: 5e6, total: 10e6 });
            options.onload({ status: 200, response: new Blob(['UnityFS'], { type: 'bundle' }) });
        },
    });
    assert.equal(result.state, 'complete');
    assert.deepEqual(saved, [['blob:bundle/7', `${worldId}_PC_v7.vrcw`]]);
    assert.deepEqual(progress, [50]);
    assert.match(requests[0].url, /^https:\/\/vrchat\.com\/api\/1\/file\//);
    assert.equal(requests[0].responseType, 'blob');
    // Tampermonkey gives up at once if the limit is 0.
    assert.equal('timeout' in requests[0], false);
});

test('leaves the download to the browser when Tampermonkey cannot load the file', async () => {
    const attempt = isActive => download({
        GM_download: refuseExtension,
        GM_xmlhttpRequest({ onerror }) { onerror({ error: 'redirect blocked' }); },
        navigator: { userActivation: { isActive } },
    });
    const opened = await attempt(true);
    assert.equal(opened.result.state, 'opened');
    assert.match(opened.saved[0][0], /^https:\/\/vrchat\.com\/api\/1\/file\//);

    // Long after the click the browser would block the link: show the advice.
    const late = await attempt(false);
    assert.equal(late.error.code, 'download_not_whitelisted');
    assert.deepEqual(late.saved, []);
});

test('reports a refusal by VRChat instead of trying another way', async () => {
    const { error, saved } = await download({
        GM_download: refuseExtension,
        GM_xmlhttpRequest({ onload }) { onload({ status: 403, response: {} }); },
        navigator: { userActivation: { isActive: true } },
    });
    assert.equal(error.code, 'download_failed');
    assert.equal(error.status, 403);
    assert.deepEqual(saved, []);
});

test('does not load the file again when Tampermonkey can save it', async () => {
    const { result } = await download({
        GM_download({ onload }) { onload(); },
        GM_xmlhttpRequest() { assert.fail('unexpected request'); },
    });
    assert.equal(result.state, 'complete');
});
