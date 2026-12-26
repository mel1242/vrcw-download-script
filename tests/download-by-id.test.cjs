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
        assetFromId,
        downloadBundle,
        findInventoryItem,
        halfWidthOnly,
        ID_ROUTE_RE,
        loadVersions,
        lookUpAsset,
    };
    return;

${injectionPoint}`);

const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const fileId = 'file_11111111-2222-3333-4444-555555555555';
const fileUrl = (id, version) => `https://vrchat.com/api/1/file/${id}/${version}/file`;
const imageUrl = size => `https://api.vrchat.cloud/api/1/image/file_${uuid}/1/${size}`;

const entity = id => ({
    id,
    name: 'Party Popper',
    imageUrl: imageUrl(512),
    thumbnailImageUrl: imageUrl(256),
    unityPackages: [{ platform: 'standalonewindows', assetUrl: fileUrl(fileId, 3), assetVersion: 4, variant: 'standard' }],
});

const fileRecord = (id, extension, mimeType, versions = [1, 2]) => ({
    id,
    extension,
    mimeType,
    versions: versions.map(version => ({
        version,
        status: 'complete',
        file: { status: 'complete', url: fileUrl(id, version), sizeInBytes: 2048 },
    })),
});

// routes: { '/path': body | Error status number }
function createHarness(routes = {}) {
    const requests = [];
    const downloads = [];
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
            const body = routes[request.split('?')[0]] ?? 404;
            const status = typeof body === 'number' ? body : 200;
            return { ok: status === 200, status, async json() { return body; } };
        },
        GM_download(options) {
            downloads.push([options.name, options.url]);
            options.onload?.();
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, downloads, requests };
}

test('accepts only complete IDs of the four item types', () => {
    const { api } = createHarness();
    for (const [prefix, kind] of [['prop', 'prop'], ['file', 'image'], ['aab', 'cosmetic'], ['avp', 'accessory']]) {
        assert.equal(api.assetFromId(`${prefix}_${uuid}`)?.kind, kind);
    }
    assert.equal(api.assetFromId(` PROP_${uuid.toUpperCase()}\n`).id, `prop_${uuid}`);
    for (const value of [
        '', 'prop_', `prop_${uuid.slice(1)}`, `prop_${uuid}0`, `xprop_${uuid}`, uuid,
        `wrld_${uuid}`, `avtr_${uuid}`, `inv_${uuid}`, `prop_${uuid}/../../auth/user`,
    ]) assert.equal(api.assetFromId(value), null, value);
});

test('keeps only half-width characters', () => {
    const { api } = createHarness();
    assert.equal(api.halfWidthOnly(` prop_${uuid}\n`), `prop_${uuid}`);
    assert.equal(api.halfWidthOnly('ｐｒｏｐ＿１２'), '');
    assert.equal(api.halfWidthOnly('aｂあc　ｱd😀-_'), 'acd-_');
});

test('shows the field on the pages of the site, but not while signing in', () => {
    const { api } = createHarness();
    for (const page of ['/home', '/home/', '/home/worlds', '/home/inventory/items', `/home/world/wrld_${uuid}`]) {
        assert.match(page, api.ID_ROUTE_RE);
    }
    for (const page of ['/', '/legal', '/homes', '/home/login', '/home/register', '/home/twofactorauth', '/home/emailtwofactorauth']) {
        assert.doesNotMatch(page, api.ID_ROUTE_RE);
    }
});

test('finds the name and the picture with a single request and downloads without an inventory item', async () => {
    const id = `prop_${uuid}`;
    const { api, downloads, requests } = createHarness({
        [`/props/${id}`]: entity(id),
        [`/file/${fileId}`]: fileRecord(fileId, '.vrcp', 'application/x-prop', [1, 2, 3]),
    });
    const { asset, name, pictures } = await api.lookUpAsset(api.assetFromId(id));
    assert.equal(name, 'Party Popper');
    assert.deepEqual([...pictures], [imageUrl(256), imageUrl(512)]);

    const versions = await api.loadVersions(asset, 'standalonewindows');
    assert.deepEqual(Array.from(versions, entry => entry.version), [3, 2, 1]);
    await api.downloadBundle(versions[1], asset, 'standalonewindows');
    assert.deepEqual(downloads, [[`${id}_PC_v2.vrcp`, fileUrl(fileId, 2)]]);
    assert.deepEqual(requests, [`/props/${id}`, `/file/${fileId}`]);
});

test('leaves the decision about access to VRChat', async () => {
    const cases = [[401, 'auth'], [403, 'forbidden'], [404, 'not_found'], [429, 'rate_limit']];
    for (const [status, code] of cases) {
        for (const [prefix, collection] of [['prop', 'props'], ['aab', 'adminassetbundles'], ['avp', 'avatarparts']]) {
            const id = `${prefix}_${uuid}`;
            const { api, requests } = createHarness({ [`/${collection}/${id}`]: status });
            await assert.rejects(api.lookUpAsset(api.assetFromId(id)), error => error?.code === code, `${id} ${status}`);
            assert.deepEqual(requests, [`/${collection}/${id}`]);
        }
    }
    // An item whose URL VRChat withholds stays unavailable.
    const id = `prop_${uuid}`;
    const { api } = createHarness({
        [`/props/${id}`]: { ...entity(id), unityPackages: [{ platform: 'standalonewindows', assetUrl: null }] },
    });
    const { asset } = await api.lookUpAsset(api.assetFromId(id));
    await assert.rejects(api.loadVersions(asset, 'standalonewindows'), error => error?.code === 'bundle_url_unavailable');
});

test('takes the newest version of a picture', async () => {
    const { api, downloads } = createHarness({ [`/file/${fileId}`]: fileRecord(fileId, '.webp', 'image/webp') });
    const { asset, isUnconfirmed, pictures } = await api.lookUpAsset(api.assetFromId(fileId));
    assert.equal(isUnconfirmed, false);
    assert.deepEqual([...pictures], [`https://vrchat.com/api/1/image/${fileId}/2/256`, fileUrl(fileId, 2)]);
    const [latest] = await api.loadVersions(asset, 'image');
    await api.downloadBundle(latest, asset, 'image');
    assert.deepEqual(downloads, [[`${fileId}_Image_v2.webp`, fileUrl(fileId, 2)]]);
});

test('refuses files that are no pictures or have no usable version', async () => {
    const lookUp = body => {
        const { api } = createHarness({ [`/file/${fileId}`]: body });
        return api.lookUpAsset(api.assetFromId(fileId));
    };
    await assert.rejects(lookUp(fileRecord(fileId, '.vrca', 'application/x-avatar')), error => error?.code === 'not_image');
    await assert.rejects(lookUp(fileRecord(fileId, '.png', 'image/png', [])), error => error?.code === 'not_found');
    await assert.rejects(lookUp(401), error => error?.code === 'auth');
    // VRChat does not describe its own files: the picture itself has to load.
    for (const status of [403, 404]) assert.equal((await lookUp(status)).isUnconfirmed, true);
});

test('takes a missing picture or title from the same item of the inventory', async () => {
    const item = (itemType, metadata, name = ' Ice Crown ') => ({
        id: `inv_${uuid}`, name, itemType, imageUrl: imageUrl(256), metadata,
    });
    const find = async (id, held) => {
        const { api, requests } = createHarness({
            '/inventory': { data: [held], totalCount: 1 },
            '/inventory/global': [],
        });
        const first = await api.findInventoryItem(api.assetFromId(id));
        const count = requests.length;
        await api.findInventoryItem(api.assetFromId(id));
        assert.equal(requests.length, count, 'the answers are kept for the next ID');
        return { name: first.name, pictures: [...first.pictures], requests };
    };

    const id = `avp_${uuid}`;
    const found = await find(id, item('accessory', { avatarpartId: id }));
    assert.deepEqual([found.name, found.pictures], ['Ice Crown', [imageUrl(256)]]);
    assert.equal(found.requests.length, 2);

    const emoji = await find(`file_${uuid}`, item('emoji', { imageUrl: fileUrl(`file_${uuid}`, 1) }, 'Wave'));
    assert.equal(emoji.name, 'Wave');
    assert.match(emoji.requests[0], /types=emoji%2Csticker/);

    // Not among the current items: look at the archived ones before giving up.
    const missing = await find(id, item('accessory', { avatarpartId: id.replace('avp_a', 'avp_b') }));
    assert.deepEqual([missing.name, missing.pictures], ['', []]);
    assert.deepEqual(
        missing.requests.map(request => request.match(/archived=(\w+)/)?.[1] || 'global'),
        ['false', 'global', 'true'],
    );
});
