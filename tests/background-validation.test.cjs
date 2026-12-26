'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'background.js'), 'utf8');

function harness({ fetch, origin = 'chrome-extension://test/' } = {}) {
    let messageListener;
    let downloadListener;
    const downloads = [];
    const statuses = [];
    const context = {
        AbortController,
        AbortSignal,
        URL,
        clearTimeout,
        console,
        fetch,
        navigator: { userAgent: '' },
        setTimeout,
        chrome: {
            downloads: {
                download(options, callback) {
                    downloads.push(options);
                    callback(17);
                },
                onChanged: { addListener(listener) { downloadListener = listener; } },
            },
            runtime: {
                getURL(file) { return origin + file; },
                lastError: null,
                onInstalled: { addListener() {} },
                onUpdateAvailable: { addListener() {} },
                onMessage: { addListener(listener) { messageListener = listener; } },
            },
            storage: { session: { async set() {}, async get() { return {}; }, async remove() {} } },
            tabs: { sendMessage(tabId, message) { statuses.push([tabId, message]); } },
        },
    };
    vm.runInNewContext(source, context, { filename: 'background.js' });
    return { downloads, downloadListener, messageListener, statuses };
}

function request(listener, message, sender = {}) {
    return new Promise(resolve => {
        const keepAlive = listener(message, {
            url: 'https://vrchat.com/home/avatar/avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            tab: { id: 9 },
            frameId: 0,
            ...sender,
        }, resolve);
        if (keepAlive === false) queueMicrotask(() => resolve(undefined));
    });
}

test('accepts the supplied avatar and a matching safe VRCA filename', async () => {
    const { downloads, messageListener } = harness();
    const response = await request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://vrchat.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
        filename: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v7.vrca',
        requestId: 'request_aaaaaaaa',
        assetKind: 'avatar',
        entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    assert.equal(response.ok, true);
    assert.equal(downloads.length, 1);
});

test('tells the page once when its download has ended', async () => {
    const { downloadListener, messageListener, statuses } = harness();
    await request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://vrchat.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
        filename: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v7.vrca',
        requestId: 'request_aaaaaaaa',
        assetKind: 'avatar',
        entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    const change = async delta => {
        downloadListener(delta);
        await new Promise(resolve => setTimeout(resolve, 5));
    };
    await change({ id: 17, totalBytes: { current: 5 } });
    await change({ id: 18, state: { current: 'complete' } });
    assert.deepEqual(statuses, []);
    await change({ id: 17, state: { current: 'interrupted' }, error: { current: 'NETWORK_FAILED' } });
    await change({ id: 17, state: { current: 'complete' } });
    assert.deepEqual(JSON.parse(JSON.stringify(statuses)), [[9, {
        type: 'VRCW_DOWNLOAD_STATUS', requestId: 'request_aaaaaaaa', state: 'interrupted', error: 'NETWORK_FAILED',
    }]]);
});

test('ignores messages that it does not know', async () => {
    const { downloads, messageListener } = harness();
    for (const type of ['VRCW_DOWNLOAD', 'toString', undefined]) {
        assert.equal(await request(messageListener, { type, url: 'https://vrchat.com/' }), undefined);
    }
    assert.deepEqual(downloads, []);
});

test('rejects foreign hosts and mismatched filenames', async () => {
    const { downloads, messageListener } = harness();
    const response = await request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://example.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
        filename: 'avtr_deadbeef-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v7.vrca',
        requestId: 'request_deadbeef',
        assetKind: 'avatar',
        entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    assert.equal(response.ok, false);
    assert.equal(downloads.length, 0);
});

test('accepts an inventory item only with its own VRCP filename', async () => {
    const { downloads, messageListener } = harness();
    const message = {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://vrchat.com/api/1/file/file_11111111-2222-3333-4444-555555555555/3/file',
        filename: 'prop_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_Android_v3.vrcp',
        requestId: 'request_prop',
        assetKind: 'prop',
        entityId: 'prop_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    };
    assert.equal((await request(messageListener, message)).ok, true);
    assert.equal(downloads.length, 1);

    for (const change of [
        { filename: 'prop_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_Android_v3.vrca' },
        { filename: 'prop_deadbeef-bbbb-4ccc-8ddd-eeeeeeeeeeee_Android_v3.vrcp' },
        { entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' },
    ]) {
        assert.equal((await request(messageListener, { ...message, ...change })).ok, false);
    }
    assert.equal(downloads.length, 1);
});

const fileUrl = 'https://vrchat.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file';
const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

test('repeats only the read-only API requests that the controls need', async () => {
    const requested = [];
    const { messageListener } = harness({
        async fetch(url, options) {
            requested.push([url, options.credentials, options.method]);
            return { ok: true, status: 200, async json() { return { id: 'answer' }; } };
        },
    });
    const get = (url, sender) => request(messageListener, { type: 'VRCHAT_API_GET', url }, sender);
    const base = 'https://vrchat.com/api/1/';
    const allowed = [
        'auth/user', `worlds/wrld_${uuid}`, `worlds/wrld_${uuid}/files`, `avatars/avtr_${uuid}`,
        `props/prop_${uuid}`, `avatarparts/avp_${uuid}`, `adminassetbundles/aab_${uuid}`, `file/file_${uuid}`, `analysis/file_${uuid}/12/security`,
        'inventory?n=100&offset=0&types=prop&archived=false', 'inventory/global', `inventory/inv_${uuid}`,
        'avatars?marketplace=free&search=cat&n=50&offset=0', 'avatars/favorites?n=50&offset=0',
        'avatars/licensed?n=100&offset=0', 'avatars?marketplace=paid&sort=listingDate&n=50&offset=0',
        'worlds?user=me&releaseStatus=private&n=100&offset=0', 'worlds/recent?n=100&offset=0',
        'worlds/favorites?n=100&offset=0', 'props?n=100&offset=0',
        'inventory/drops', `inventory/template/invt_${uuid}`, 'cosmetics/index/portalskin',
    ];
    for (const path of allowed) {
        const response = await get(base + path);
        assert.equal(response.ok, true, path);
        assert.equal(response.data.id, 'answer');
    }
    assert.deepEqual(requested.map(([url]) => url), allowed.map(path => base + path));
    assert.ok(requested.every(([, credentials, method]) => credentials === 'include' && !method));

    for (const url of [
        `${base}avatars/avtr_${uuid}/select`, `${base}inventory/template`, `${base}cosmetics/index/portalskin/x`,
        `${base}auth/user/friends`, `${base}auth`, `${base}users/usr_${uuid}`, `${base}file/file_${uuid}/7/file`,
        `${base}worlds/active`, `${base}props/x`, 'https://paw-api.amelia.fun/', 'https://paw-api.amelia.fun.example.com/vrcx_search?search=cat',
        'https://example.com/api/1/auth/user', 'http://vrchat.com/api/1/auth/user', 'not a url', undefined,
    ]) assert.equal((await get(url)).ok, false, String(url));
    assert.equal((await get(`${base}auth/user`, { url: 'https://example.com/' })).ok, false);
    assert.equal(requested.length, allowed.length);

    // The community database learns nothing about the account.
    const community = 'https://paw-api.amelia.fun/vrcx_search?n=50&search=cat';
    assert.equal((await get(community)).ok, true);
    assert.deepEqual(requested.at(-1).slice(0, 2), [community, 'omit']);
});

test('reads only the first bytes of a file and then drops the connection', async () => {
    let signal;
    let range;
    let reads = 0;
    const { messageListener } = harness({
        async fetch(url, options) {
            signal = options.signal;
            range = options.headers.Range;
            const read = async () => {
                reads++;
                return { done: false, value: new Uint8Array(4096).fill(65) };
            };
            const headers = new Headers({ 'content-length': '123456' });
            return { ok: true, status: 200, headers, body: { getReader: () => ({ read }) } };
        },
    });
    const response = await request(messageListener, { type: 'VRCHAT_ASSET_HEADER', url: fileUrl });
    assert.equal(response.header, 'A'.repeat(16));
    assert.equal(response.size, '123456');
    assert.equal(range, 'bytes=0-15');
    assert.equal(reads, 1);
    assert.equal(signal.aborted, true);

    const foreign = await request(messageListener, {
        type: 'VRCHAT_ASSET_HEADER',
        url: fileUrl.replace('vrchat.com', 'example.com'),
    });
    assert.equal(foreign.ok, false);
});

test('uses the private session only where the browser supports the option', async () => {
    const message = {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: fileUrl,
        filename: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v7.vrca',
        requestId: 'request_private',
        assetKind: 'avatar',
        entityId: `avtr_${uuid}`,
    };
    const sender = { tab: { id: 9, incognito: true } };
    const firefox = harness({ origin: 'moz-extension://test/' });
    await request(firefox.messageListener, message, sender);
    assert.equal(firefox.downloads[0].incognito, true);
    const chromium = harness();
    await request(chromium.messageListener, message, sender);
    assert.equal('incognito' in chromium.downloads[0], false);
});

test('reports the size of the whole file, not of the part that was read', async () => {
    const { messageListener } = harness({
        async fetch() {
            const headers = new Headers({ 'content-length': '16', 'content-range': 'bytes 0-15/987654' });
            const read = async () => ({ done: false, value: new Uint8Array(16) });
            return { ok: true, status: 206, headers, body: { getReader: () => ({ read }) } };
        },
    });
    const response = await request(messageListener, { type: 'VRCHAT_ASSET_HEADER', url: fileUrl });
    assert.equal(response.size, '987654');
});

test('accepts the other inventory kinds only with their own host, ID, and name', async () => {
    const { downloads, messageListener } = harness();
    const bundleUrl = 'https://assets.vrchat.com/adminfiles/adfl_11111111-2222-3333-4444-555555555555_a_standalonewindows';
    const ask = change => request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD', requestId: 'request_inventory', ...change,
    });
    const cosmetic = { url: bundleUrl, assetKind: 'cosmetic', entityId: `aab_${uuid}`, filename: `aab_${uuid}_PC_v4.assetbundle` };
    const accessory = { url: fileUrl, assetKind: 'accessory', entityId: `avp_${uuid}`, filename: `avp_${uuid}_iOS_v7.vrcx` };
    const image = { url: fileUrl, assetKind: 'image', entityId: `file_${uuid}`, filename: `file_${uuid}_Image_v1.png` };
    for (const message of [cosmetic, accessory, image]) {
        assert.equal((await ask(message)).ok, true, message.assetKind);
    }
    for (const message of [
        { ...cosmetic, url: 'https://assets.vrchat.com/www/app.js' },
        { ...cosmetic, url: bundleUrl.replace('adminfiles/', 'adminfiles/x/') },
        { ...cosmetic, url: bundleUrl.replace('assets.vrchat.com', 'vrchat.com') },
        { ...cosmetic, url: bundleUrl.replace('https:', 'http:') },
        { ...cosmetic, filename: `aab_${uuid}_PC_v4.exe` },
        { ...accessory, filename: `avp_${uuid}_Image_v7.vrcx` },
        { ...accessory, filename: `avp_${uuid}_iOS_v7.vrcx.exe` },
        { ...image, filename: `file_${uuid}_PC_v1.png` },
        { ...image, filename: `file_${uuid}_Image_v1.svg` },
        { ...image, url: fileUrl.replace('vrchat.com', 'assets.vrchat.com') },
    ]) assert.equal((await ask(message)).ok, false, JSON.stringify(message));
    assert.equal(downloads.length, 3);
});
