'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scriptPath = path.join(__dirname, '..', 'vrcwDownloader.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const injectionPoint = '    // Controls';
assert.ok(source.includes(injectionPoint), 'test injection point missing');

const instrumented = source.replace(injectionPoint, `    globalThis.__VRCW_TEST_API__ = {
        getHistory,
        isUnencrypted,
        loadVersions,
        makeAsset,
        isPaused: () => apiPausedUntil > Date.now(),
        requestJson,
        specs: ASSET_TYPES,
    };
    return;

${injectionPoint}`);

const worldId = 'wrld_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const currentFile = 'file_11111111-2222-3333-4444-555555555555';
const olderFile = 'file_22222222-2222-3333-4444-555555555555';
const bundleUrl = (fileId, version, suffix = '') =>
    `https://api.vrchat.cloud/api/1/file/${fileId}/${version}/file${suffix}`;
const day = number => `2025-01-${String(number).padStart(2, '0')}T00:00:00Z`;

function fileWith(fileId, versions, extra = {}) {
    return {
        extension: '.vrcw',
        versions: versions.map(([version, createdAt, overrides]) => ({
            version,
            status: 'complete',
            created_at: createdAt,
            file: { status: 'complete', url: bundleUrl(fileId, version), sizeInBytes: 1000 * version },
            ...overrides,
        })),
        ...extra,
    };
}

function pkg(fileId, version, overrides = {}) {
    return {
        platform: 'standalonewindows',
        assetUrl: bundleUrl(fileId, version),
        assetVersion: 4,
        unityVersion: '2022.3.22f1',
        variant: 'standard',
        ...overrides,
    };
}

// routes: { '/path': body | HTTP status | 'blocked' }
function createHarness(routes, globals = {}) {
    const requests = [];
    const answer = url => {
        const request = String(url).replace('https://vrchat.com/api/1', '');
        requests.push(request);
        return routes[request] ?? 404;
    };
    const context = {
        AbortSignal,
        Event: class Event {},
        URL,
        clearTimeout,
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            createElement() { return {}; },
            dispatchEvent() {},
            getElementById() { return null; },
            head: { appendChild() {} },
        },
        async fetch(url) {
            const body = answer(url);
            if (body === 'blocked') throw new TypeError('Failed to fetch');
            const status = typeof body === 'number' ? body : 200;
            return { ok: status === 200, status, async json() { return body; } };
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout,
        ...globals,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    const api = context.__VRCW_TEST_API__;
    return { api, requests, asset: api.makeAsset(api.specs.world, worldId) };
}

const label = entry => `${entry.fileId === currentFile ? 'current' : 'older'} v${entry.version}`;
const labels = versions => Array.from(versions, label);

test('finds older versions that were uploaded to another file', async () => {
    const { api, asset, requests } = createHarness({
        [`/worlds/${worldId}`]: {
            unityPackages: [
                pkg(currentFile, 2),
                pkg(olderFile, 3, { assetVersion: 3, unityVersion: '2019.4.31f1' }),
                pkg('file_33333333-2222-3333-4444-555555555555', 9, { platform: 'android' }),
            ],
        },
        [`/file/${currentFile}`]: fileWith(currentFile, [[1, day(20)], [2, day(30)]]),
        [`/file/${olderFile}`]: fileWith(olderFile, [
            [1, day(1)], [2, day(25), { deleted: true }], [3, day(25)],
        ]),
    });
    // The size on a card needs only the current file.
    assert.deepEqual(labels(await api.loadVersions(asset, 'standalonewindows')), ['current v2', 'current v1']);
    assert.equal(requests.includes(`/file/${olderFile}`), false);

    const { versions, complete } = await api.getHistory(asset, 'standalonewindows');
    assert.equal(complete, true);
    // The current version stays first; the rest is ordered by date.
    assert.deepEqual(labels(versions), ['current v2', 'older v3', 'current v1', 'older v1']);
    assert.equal(versions[1].unityVersion, '2019.4.31f1');
    assert.equal(versions[1].sizeBytes, 3000);
});

test('lists the history of a file whose current package is a variant', async () => {
    const variant = bundleUrl(currentFile, 3, '/variant/security');
    const { api, asset } = createHarness({
        [`/worlds/${worldId}`]: { unityPackages: [pkg(currentFile, 3, { assetUrl: variant, variant: 'security' })] },
        [`/file/${currentFile}`]: fileWith(currentFile, [[1, day(1)], [2, day(2)], [3, day(3)]]),
    });
    const versions = await api.loadVersions(asset, 'standalonewindows');
    assert.deepEqual(labels(versions), ['current v3', 'current v2', 'current v1']);
    // The package that VRChat selected is never swapped for another file.
    assert.match(versions[0].url, /\/3\/file\/variant\/security$/);
    assert.match(versions[1].url, /\/2\/file$/);
});

test('reports an incomplete history and asks again on retry', async () => {
    const routes = {
        [`/worlds/${worldId}`]: {
            unityPackages: [pkg(currentFile, 2), pkg(olderFile, 3, { assetVersion: 3, created_at: day(1) })],
        },
        [`/file/${currentFile}`]: fileWith(currentFile, [[2, day(30)]]),
        [`/file/${olderFile}`]: 500,
    };
    const { api, asset } = createHarness(routes);
    const partial = await api.getHistory(asset, 'standalonewindows');
    assert.equal(partial.complete, false);
    // The one version that the package itself names is still offered.
    assert.deepEqual(labels(partial.versions), ['current v2', 'older v3']);

    routes[`/file/${olderFile}`] = fileWith(olderFile, [[2, day(1)], [3, day(2)]]);
    const full = await api.getHistory(asset, 'standalonewindows');
    assert.equal(full.complete, true);
    assert.deepEqual(labels(full.versions), ['current v2', 'older v3', 'older v2']);
});

function extensionGlobals(respond) {
    const messages = [];
    const runtime = {
        id: 'test',
        lastError: null,
        sendMessage(message, callback) {
            messages.push(message);
            queueMicrotask(() => callback(respond(message)));
        },
    };
    return { messages, globals: { chrome: { runtime } } };
}

test('repeats a request outside the page when a content blocker stops it', async () => {
    const url = 'https://vrchat.com/api/1/auth/user';
    const { messages, globals } = extensionGlobals(() => ({ ok: true, status: 200, data: { id: 'usr' } }));
    const extension = createHarness({ '/auth/user': 'blocked' }, globals);
    assert.equal((await extension.api.requestJson(url)).id, 'usr');
    assert.deepEqual(messages.map(({ type }) => type), ['VRCHAT_API_GET']);

    const tampermonkey = createHarness({ '/auth/user': 'blocked' }, {
        GM_xmlhttpRequest({ onload }) { onload({ status: 200, responseText: '{"id":"gm"}' }); },
    });
    assert.equal((await tampermonkey.api.requestJson(url)).id, 'gm');

    // An answer from VRChat, even a refusal, is final.
    const refused = createHarness({ '/auth/user': 403 }, globals);
    await assert.rejects(refused.api.requestJson(url), error => error?.status === 403);
    assert.equal(messages.length, 1);
});

test('marks only files that start like a standard Unity bundle', async () => {
    const headers = {
        1: 'UnityFS\0\0\0\0\x085.x.',
        2: '\x8f\x02\x11UnityFS\0garbage',
        3: 'UnityFSx........',
    };
    const { messages, globals } = extensionGlobals(({ url }) => {
        const header = headers[url.match(/\/(\d+)\/file$/)[1]];
        return header ? { ok: true, header } : { ok: false, error: 'HTTP 403' };
    });
    const { api } = createHarness({}, globals);
    const check = version => api.isUnencrypted({ url: bundleUrl(currentFile, version) });
    assert.equal(await check(1), true);
    assert.equal(await check(2), false);
    assert.equal(await check(3), false);
    assert.equal(await check(4), null);
    await check(1);
    assert.equal(messages.length, 4);
    assert.equal(api.isPaused(), false);
    assert.ok(messages.every(({ type, url }) =>
        type === 'VRCHAT_ASSET_HEADER' && url.startsWith('https://vrchat.com/')));
});

test('asks Tampermonkey for a few bytes and stops a server that sends more', async () => {
    let options;
    let aborted = false;
    const respond = { current: null };
    const { api } = createHarness({}, {
        GM_xmlhttpRequest(request) {
            options = request;
            queueMicrotask(() => respond.current(request));
            return { abort() { aborted = true; } };
        },
    });
    const bytes = Uint8Array.from(Buffer.from('UnityFS\0\0\0\0\x085.x.', 'latin1')).buffer;
    respond.current = ({ onload }) => onload({ status: 206, response: bytes });
    assert.equal(await api.isUnencrypted({ url: bundleUrl(currentFile, 1) }), true);
    assert.equal(options.headers.Range, 'bytes=0-15');

    respond.current = ({ onprogress }) => onprogress({ loaded: 1_000_000 });
    assert.equal(await api.isUnencrypted({ url: bundleUrl(currentFile, 2) }), null);
    assert.equal(aborted, true);
});

test('pauses background requests when a header check hits the rate limit', async () => {
    const { globals } = extensionGlobals(() => ({ ok: false, error: 'HTTP 429', status: 429 }));
    const extension = createHarness({}, globals);
    assert.equal(await extension.api.isUnencrypted({ url: bundleUrl(currentFile, 1) }), null);
    assert.equal(extension.api.isPaused(), true);

    const tampermonkey = createHarness({}, {
        GM_xmlhttpRequest({ onload }) { onload({ status: 429 }); },
    });
    assert.equal(await tampermonkey.api.isUnencrypted({ url: bundleUrl(currentFile, 1) }), null);
    assert.equal(tampermonkey.api.isPaused(), true);
});

test('takes the size of a file without a record from the answer of its host', async () => {
    const image = 'file_33333333-2222-3333-4444-555555555555';
    const sizeWith = async response => {
        const { api } = createHarness({ [`/file/${image}`]: 403 }, {
            GM_xmlhttpRequest: options => {
                options.onload({ response: new Uint8Array(16).buffer, ...response });
                return { abort() {} };
            },
        });
        const asset = { ...api.makeAsset(api.specs.image, image), url: `https://vrchat.com/api/1/file/${image}/1/file` };
        return (await api.loadVersions(asset, 'image'))[0].sizeBytes;
    };
    assert.equal(await sizeWith({ status: 206, responseHeaders: 'Content-Type: image/png\r\nContent-Range: bytes 0-15/2048\r\n' }), 2048);
    assert.equal(await sizeWith({ status: 200, responseHeaders: '' }), 16);
    assert.equal(await sizeWith({ status: 206, responseHeaders: '' }), null);
    assert.equal(await sizeWith({ status: 403 }), null);
});
