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
        describeVersion,
        downloadBundle,
        fetchInventoryItems,
        findInventoryAsset,
        getHistory,
        readCardItemId,
        formatFileSize,
        formatVersionDate,
        indexInventoryItems,
        loadVersions,
        makeAsset,
        specs: ASSET_TYPES,
    };
    return;

${injectionPoint}`);

const MB = 1024 * 1024;
const ownerId = 'usr_11111111-2222-3333-4444-555555555555';
const otherId = 'usr_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const propId = 'prop_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const otherPropId = 'prop_bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const itemId = 'inv_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const worldId = 'wrld_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const fileId = 'file_11111111-2222-3333-4444-555555555555';
const imageUrl = 'https://api.vrchat.cloud/api/1/image/file_99999999-2222-3333-4444-555555555555/1/256';

function bundleUrl(version, variant = '') {
    return `https://api.vrchat.cloud/api/1/file/${fileId}/${version}/file${variant && `/variant/${variant}`}`;
}

function fileVersion(version, sizeInBytes, createdAt) {
    return {
        version,
        status: 'complete',
        created_at: createdAt,
        file: { status: 'complete', url: bundleUrl(version), sizeInBytes },
    };
}

function inventoryItem(overrides = {}) {
    return {
        id: itemId,
        name: 'Party Popper',
        itemType: 'prop',
        holderId: ownerId,
        imageUrl,
        metadata: { propId, imageUrl },
        ...overrides,
    };
}

function propEntity() {
    return {
        id: propId,
        authorId: otherId,
        unityPackageUrl: null,
        unityPackages: [
            { platform: 'standalonewindows', assetUrl: bundleUrl(3), assetVersion: 4, variant: 'standard' },
        ],
    };
}

// routes: { '/path?query': body | Error status number }
function createHarness(routes, globals = {}) {
    const requests = [];
    const gmDownloads = [];
    const context = {
        AbortController,
        Event: class Event {},
        URL,
        URLSearchParams,
        clearTimeout,
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            createElement() { return {}; },
            dispatchEvent() {},
            getElementById() { return null; },
            head: { appendChild() {} },
        },
        async fetch(url) {
            const request = String(url).replace('https://vrchat.com/api/1', '');
            requests.push(request);
            const route = routes[request] ?? routes[request.split('?')[0]] ?? 404;
            const body = typeof route === 'function' ? route(new URL(url)) : route;
            const status = typeof body === 'number' ? body : 200;
            return { ok: status === 200, status, async json() { return body; } };
        },
        GM_download(options) {
            gmDownloads.push(options);
            options.onload?.();
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout,
        ...globals,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, gmDownloads, requests };
}

function inventoryAsset(api, items = [inventoryItem()]) {
    const index = api.indexInventoryItems(new Map(), items);
    return api.findInventoryAsset(index, { imageUrl, name: 'Party Popper' });
}

test('formats a version as version, size and date', () => {
    const { api } = createHarness({});
    assert.equal(
        api.describeVersion({ version: 12, sizeBytes: 45.3 * MB, createdAt: '2025-06-13T12:00:00' }),
        'v12 · 45.3 MB · 2025-06-13',
    );
    assert.equal(api.describeVersion({ version: 3, sizeBytes: null, createdAt: null }), 'v3');
    assert.equal(api.formatFileSize(512 * 1024), '512 KB');
    assert.equal(api.formatFileSize(1.5 * 1024 * MB), '1.50 GB');
    assert.equal(api.formatFileSize(0), '');
    assert.equal(api.formatVersionDate('not a date'), '');
});

test('exposes size and date for every selectable version', async () => {
    const { api } = createHarness({
        [`/worlds/${worldId}`]: {
            id: worldId,
            unityPackages: [{ platform: 'android', assetUrl: bundleUrl(2), created_at: '2020-01-01T00:00:00Z' }],
        },
        [`/file/${fileId}`]: {
            extension: '.vrcw',
            versions: [
                fileVersion(1, 10 * MB, '2025-01-01T00:00:00Z'),
                fileVersion(2, 20 * MB, '2025-02-01T00:00:00Z'),
            ],
        },
    });
    const versions = await api.loadVersions(api.makeAsset(api.specs.world, worldId), 'android');
    assert.deepEqual(
        Array.from(versions, entry => [entry.version, entry.sizeBytes, entry.createdAt]),
        [[2, 20 * MB, '2025-02-01T00:00:00Z'], [1, 10 * MB, '2025-01-01T00:00:00Z']],
    );
});

test('uses the analysis size for a variant bundle and the date of its file version', async () => {
    const { api, requests } = createHarness({
        [`/worlds/${worldId}`]: {
            id: worldId,
            unityPackages: [{ platform: 'standalonewindows', assetUrl: bundleUrl(2, 'security') }],
        },
        [`/file/${fileId}`]: {
            extension: '.vrcw',
            versions: [fileVersion(2, 20 * MB, '2025-02-01T00:00:00Z')],
        },
        [`/analysis/${fileId}/2/security`]: { success: true, fileSize: 21 * MB },
    });
    const versions = await api.loadVersions(api.makeAsset(api.specs.world, worldId), 'standalonewindows');
    assert.equal(versions.length, 1);
    assert.equal(versions[0].sizeBytes, 21 * MB);
    assert.equal(versions[0].createdAt, '2025-02-01T00:00:00Z');
    assert.ok(requests.includes(`/analysis/${fileId}/2/security`));
});

test('still lists the current version when size and date are unavailable', async () => {
    const { api } = createHarness({
        [`/worlds/${worldId}`]: {
            id: worldId,
            unityPackages: [{ platform: 'standalonewindows', assetUrl: bundleUrl(2) }],
        },
        [`/file/${fileId}`]: 403,
    });
    const versions = await api.loadVersions(api.makeAsset(api.specs.world, worldId), 'standalonewindows');
    assert.equal(versions.length, 1);
    assert.equal(versions[0].sizeBytes, null);
});

test('reads every inventory page and adds global items of the same type', async () => {
    const pages = Array.from({ length: 130 }, (_, index) => ({ id: `inv_${index}`, itemType: 'prop' }));
    const { api, requests } = createHarness({
        '/inventory': url => {
            const offset = Number(url.searchParams.get('offset'));
            return { data: pages.slice(offset, offset + 100), totalCount: pages.length };
        },
        '/inventory/global': [
            { id: 'inv_global', itemType: 'prop' },
            { id: 'inv_sticker', itemType: 'sticker' },
        ],
    });
    const items = await api.fetchInventoryItems({ type: 'prop', archived: false });
    assert.equal(items.length, 131);
    assert.deepEqual({ ...items.at(-1) }, { id: 'inv_global', itemType: 'prop', isGlobal: true });
    assert.equal(requests.filter(request => request.startsWith('/inventory?')).length, 2);
});

test('matches inventory cards by image and name without guessing', () => {
    const { api } = createHarness({});
    assert.equal(inventoryAsset(api).id, propId);
    // Two copies of one item are the same bundle; two different items are not.
    assert.equal(inventoryAsset(api, [inventoryItem(), inventoryItem({ id: 'inv_copy' })]).id, propId);
    assert.equal(inventoryAsset(api, [
        inventoryItem(),
        inventoryItem({ id: 'inv_other', metadata: { propId: otherPropId, imageUrl } }),
    ]), null);
    assert.equal(inventoryAsset(api, [inventoryItem({ name: 'Mug' })]), null);
});

test('downloads a held inventory item under a safe VRCP filename', async () => {
    const { api, gmDownloads } = createHarness({
        '/auth/user': { id: ownerId },
        [`/inventory/${itemId}`]: inventoryItem(),
        [`/props/${propId}`]: propEntity(),
        [`/file/${fileId}`]: {
            extension: '.vrcp',
            mimeType: 'application/x-prop',
            versions: [
                fileVersion(2, 20 * MB, '2025-02-01T00:00:00Z'),
                fileVersion(3, 30 * MB, '2025-03-01T00:00:00Z'),
            ],
        },
    });
    const asset = inventoryAsset(api);
    const versions = await api.loadVersions(asset, 'standalonewindows');
    assert.deepEqual(Array.from(versions, entry => entry.version), [3, 2]);
    await api.downloadBundle(versions[1], asset, 'standalonewindows');
    assert.equal(gmDownloads.length, 1);
    assert.equal(gmDownloads[0].url, bundleUrl(2).replace('api.vrchat.cloud', 'vrchat.com'));
    assert.equal(gmDownloads[0].name, `${propId}_PC_v2.vrcp`);
});

test('accepts a prop by MIME type and rejects any other bundle type', async () => {
    const load = async file => {
        const { api } = createHarness({
            [`/props/${propId}`]: propEntity(),
            [`/file/${fileId}`]: { versions: [], ...file },
        });
        return api.loadVersions(inventoryAsset(api), 'standalonewindows');
    };
    assert.equal((await load({ extension: '.bin', mimeType: 'application/x-prop' })).length, 1);
    await assert.rejects(
        load({ extension: '.vrca', mimeType: 'application/x-avatar' }),
        error => error?.code === 'wrong_file_type',
    );
});

test('blocks items that left the inventory or belong to another account', async () => {
    const entry = { version: 3, url: bundleUrl(3) };
    for (const item of [404, inventoryItem({ holderId: otherId }), inventoryItem({ metadata: { propId: otherPropId } })]) {
        const { api, gmDownloads } = createHarness({
            '/auth/user': { id: ownerId },
            [`/inventory/${itemId}`]: item,
        });
        await assert.rejects(
            api.downloadBundle(entry, inventoryAsset(api), 'standalonewindows'),
            error => error?.code === 'not_in_inventory',
        );
        assert.equal(gmDownloads.length, 0);
    }
});

test('verifies global items against the global inventory', async () => {
    const entry = { version: 3, url: bundleUrl(3) };
    const globalItem = inventoryItem({ isGlobal: true, holderId: undefined });
    const attempt = async globals => {
        const { api, gmDownloads } = createHarness({
            '/auth/user': { id: ownerId },
            '/inventory/global': globals,
        });
        await api.downloadBundle(entry, inventoryAsset(api, [globalItem]), 'standalonewindows');
        return gmDownloads.length;
    };
    assert.equal(await attempt([globalItem]), 1);
    await assert.rejects(attempt([]), error => error?.code === 'not_in_inventory');
});

test('adds the items of several types for one page', async () => {
    const { api, requests } = createHarness({
        '/inventory': { data: [{ id: 'inv_1', itemType: 'droneskin' }], totalCount: 1 },
        '/inventory/global': [
            { id: 'invt_1', itemType: 'loadingscreen' },
            { id: 'invt_2', itemType: 'emoji' },
        ],
    });
    const items = await api.fetchInventoryItems({ type: 'droneskin,loadingscreen', archived: false });
    assert.deepEqual(Array.from(items, item => item.id), ['inv_1', 'invt_1']);
    assert.match(requests[0], /types=droneskin%2Cloadingscreen/);
});

const accessoryId = 'avp_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const cosmeticId = 'aab_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const pictureId = 'file_99999999-2222-3333-4444-555555555555';
const pictureUrl = `https://api.vrchat.cloud/api/1/file/${pictureId}/2/file`;
const cosmeticUrl = platform => `https://assets.vrchat.com/adminfiles/adfl_11111111-2222-3333-4444-555555555555_x_${platform}`;

function findById(api, item) {
    return api.findInventoryAsset(api.indexInventoryItems(new Map(), [item]), { itemId: item.id });
}

// Loads the versions of an item, downloads one, and returns its URL and name.
async function downloadItem(item, platform, routes, pick = asset => asset) {
    const harness = createHarness({
        '/auth/user': { id: ownerId },
        [`/inventory/${item.id}`]: item,
        ...routes,
    });
    const asset = pick(findById(harness.api, item));
    const versions = await harness.api.loadVersions(asset, platform);
    await harness.api.downloadBundle(versions[0], asset, platform);
    const [{ url, name }] = harness.gmDownloads;
    return { ...harness, asset, versions, url, name };
}

test('downloads the original picture of an emoji or a sticker', async () => {
    for (const itemType of ['emoji', 'sticker']) {
        const item = inventoryItem({ itemType, metadata: { imageUrl: pictureUrl, animated: true } });
        const { asset, versions, url, name } = await downloadItem(item, 'image', {
            [`/file/${pictureId}`]: {
                extension: '.png',
                mimeType: 'image/png',
                versions: [{
                    version: 2,
                    status: 'complete',
                    created_at: '2025-03-01T00:00:00Z',
                    file: { status: 'complete', url: pictureUrl, sizeInBytes: 4096 },
                }],
            },
        });
        assert.equal(asset.kind, 'image');
        assert.deepEqual([versions[0].sizeBytes, versions[0].createdAt], [4096, '2025-03-01T00:00:00Z']);
        assert.equal(url, pictureUrl.replace('api.vrchat.cloud', 'vrchat.com'));
        assert.equal(name, `${pictureId}_Image_v2.png`);
    }
});

test('takes the original instead of the reduced picture, and only from VRChat', () => {
    const { api } = createHarness({});
    const picture = url => findById(api, inventoryItem({ itemType: 'sticker', imageUrl: url, metadata: {} }));
    assert.equal(
        picture(`https://api.vrchat.cloud/api/1/image/${pictureId}/3/256`).url,
        `https://vrchat.com/api/1/file/${pictureId}/3/file`,
    );
    assert.equal(picture(pictureUrl.replace('api.vrchat.cloud', 'example.com')), null);
    assert.equal(picture('https://api.vrchat.cloud/api/1/auth/user'), null);
    assert.equal(picture(undefined), null);
});

test('offers the effect of an emoji next to its picture', async () => {
    const item = inventoryItem({ itemType: 'emoji', metadata: { imageUrl: pictureUrl, assetBundleId: cosmeticId } });
    const { api } = createHarness({});
    assert.equal(findById(api, item).kind, 'image');
    const { name } = await downloadItem(item, 'android', {
        [`/adminassetbundles/${cosmeticId}`]: {
            unityPackages: [{ platform: 'android', assetUrl: cosmeticUrl('android'), assetVersion: 4 }],
        },
    }, asset => asset.effect);
    assert.equal(name, `${cosmeticId}_Android_v4.assetbundle`);
});

test('downloads a cosmetic from the host of its bundles', async () => {
    for (const itemType of ['droneskin', 'portalskin', 'warpeffect', 'loadingscreen']) {
        const item = inventoryItem({ itemType, metadata: { imageUrl: pictureUrl, assetBundleId: cosmeticId } });
        const { api, asset, requests, versions, url, name } = await downloadItem(item, 'standalonewindows', {
            [`/adminassetbundles/${cosmeticId}`]: {
                _updated_at: '2025-04-01T00:00:00Z',
                unityPackages: ['standalonewindows', 'android', 'ios'].map(platform => ({
                    platform, assetUrl: cosmeticUrl(platform), assetVersion: 4, unityVersion: '2022.3.22f1-DWR', variant: 'standard',
                })),
            },
        });
        assert.equal(asset.kind, 'cosmetic');
        assert.equal(versions.length, 1);
        assert.equal(versions[0].createdAt, '2025-04-01T00:00:00Z');
        assert.equal(url, cosmeticUrl('standalonewindows'));
        assert.equal(name, `${cosmeticId}_PC_v4.assetbundle`);
        // These files have no record that could be asked for.
        assert.ok(!requests.some(request => /^\/(?:file|analysis)\//.test(request)));
        assert.equal((await api.getHistory(asset, 'ios')).complete, true);
    }
});

test('downloads an accessory and keeps the file type that VRChat reports', async () => {
    const item = inventoryItem({ itemType: 'accessory', metadata: { imageUrl: pictureUrl, avatarpartId: accessoryId } });
    const names = [];
    for (const file of [403, { extension: '.vrcx' }, { extension: '.exe' }]) {
        const { name, url } = await downloadItem(item, 'ios', {
            [`/avatarparts/${accessoryId}`]: {
                unityPackages: [{ platform: 'ios', assetUrl: bundleUrl(9), assetVersion: 1, variant: 'standard' }],
            },
            [`/file/${fileId}`]: file,
        });
        assert.equal(url, bundleUrl(9).replace('api.vrchat.cloud', 'vrchat.com'));
        names.push(name);
    }
    assert.deepEqual(names, [
        `${accessoryId}_iOS_v9.assetbundle`, `${accessoryId}_iOS_v9.vrcx`, `${accessoryId}_iOS_v9.assetbundle`,
    ]);
});

test('offers the picture of an item for which VRChat names no bundle', () => {
    const { api } = createHarness({});
    assert.equal(findById(api, inventoryItem({ itemType: 'portalskin', metadata: { imageUrl: pictureUrl } })).kind, 'image');
});

test('blocks every new kind once the item left the inventory', async () => {
    for (const [itemType, metadata] of [
        ['sticker', { imageUrl: pictureUrl }],
        ['accessory', { avatarpartId: accessoryId }],
        ['warpeffect', { assetBundleId: cosmeticId }],
    ]) {
        const item = inventoryItem({ itemType, metadata });
        for (const answer of [404, { ...item, holderId: otherId }]) {
            const { api, gmDownloads } = createHarness({
                '/auth/user': { id: ownerId },
                [`/inventory/${item.id}`]: answer,
            });
            await assert.rejects(
                api.downloadBundle({ version: 1, url: bundleUrl(1) }, findById(api, item), 'standalonewindows'),
                error => error?.code === 'not_in_inventory',
            );
            assert.equal(gmDownloads.length, 0);
        }
    }
});

test('reads the item of a card in the same way in Tampermonkey and in the extensions', () => {
    let listener;
    class Element {
        constructor(...keys) {
            this.attributes = {};
            // The card itself, then the components around it.
            this.__reactFiber$abc = keys.reduceRight((parent, key) => ({ key, return: parent }), null);
        }
        setAttribute(name, value) { this.attributes[name] = value; }
    }
    vm.runInNewContext(
        fs.readFileSync(path.join(__dirname, '..', 'src', 'card-ids.js'), 'utf8'),
        { document: { addEventListener(type, handler) { listener = [type, handler]; } }, Element, Object },
    );
    assert.ok(source.includes(`const IDENTIFY_EVENT = '${listener[0]}';`));

    const { api } = createHarness({});
    const templateId = itemId.replace('inv_', 'invt_');
    for (const [card, expected] of [
        [new Element(null, itemId), itemId],
        [new Element(null, templateId, itemId), templateId],
        [new Element(null, '0', 'usr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'), ''],
        [new Element(null, null, null, null, itemId), ''],
    ]) {
        assert.equal(api.readCardItemId(card), expected);
        listener[1]({ target: card });
        assert.equal(card.attributes['data-vrcw-item'] || '', expected);
    }
    assert.equal(api.readCardItemId({}), '');
});

test('saves pictures without the extra permission that Tampermonkey asks for', async () => {
    const item = inventoryItem({ itemType: 'sticker', metadata: { imageUrl: pictureUrl } });
    const attempt = async respond => {
        const requests = [];
        const { api, gmDownloads } = createHarness({
            '/auth/user': { id: ownerId },
            [`/inventory/${item.id}`]: item,
        }, {
            GM_xmlhttpRequest(options) {
                requests.push(options);
                respond(options);
            },
            navigator: { languages: ['en'], userActivation: { isActive: false } },
        });
        const asset = findById(api, item);
        const error = await api.downloadBundle({ version: 2, url: asset.url }, asset, 'image').catch(reason => reason);
        assert.deepEqual([requests.length, gmDownloads.length], [1, 0]);
        assert.equal(requests[0].url, asset.url);
        return error;
    };
    assert.equal((await attempt(({ onload }) => onload({ status: 403 }))).details.status, 403);
    assert.equal((await attempt(({ onerror }) => onerror({ error: 'offline' }))).code, 'download_failed');
});
