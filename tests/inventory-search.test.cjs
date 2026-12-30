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
        createListedCatalog,
        MARKETPLACE,
        PRIVATE_WORLDS,
        PUBLIC_AVATARS,
        SEARCH_PATHS,
        createCatalog,
        getPackages,
        KNOWN_TEMPLATES,
        SHOP_LISTINGS,
        KNOWN_PROPS,
        makeAvatar: id => makeAsset(ASSET_TYPES.avatar, id),
        pictureColumns,
        verifyDownloadPermission,
    };
    return;

${injectionPoint}`);

const uuid = number => `${String(number).padStart(8, '0')}-2222-4333-8444-555555555555`;
const fileUrl = (number, version = 1) =>
    `https://api.vrchat.cloud/api/1/file/file_${uuid(number)}/${version}/file`;
const item = (number, name, itemType, metadata, extra = {}) => ({
    id: `inv_${uuid(number)}`,
    templateId: `invt_${uuid(number)}`,
    name,
    itemType,
    imageUrl: `https://api.vrchat.cloud/api/1/image/file_${uuid(number + 500)}/1/256`,
    metadata,
    ...extra,
});
const template = (...values) => {
    const { templateId, ...data } = item(...values);
    return { ...data, id: templateId };
};
const prop = number => ({ propId: `prop_${uuid(number)}` });
const cosmetic = number => ({ assetBundleId: `aab_${uuid(number)}` });

// Timers run at once: the script waits between the requests for templates.
function createHarness(routes = {}, storage = new Map()) {
    const requests = [];
    const waits = [];
    const context = {
        AbortSignal,
        TextEncoder,
        atob,
        Event: class Event {},
        URL,
        URLSearchParams,
        clearTimeout() {},
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            createElement() { return {}; },
            dispatchEvent() {},
            getElementById() { return null; },
            head: { appendChild() {} },
        },
        async fetch(url, { credentials }) {
            const request = String(url).replace('https://vrchat.com/api/1', '');
            // Cookies are for VRChat alone.
            assert.equal(credentials, request.startsWith('/') ? 'include' : 'omit', request);
            requests.push(request);
            const [route, query] = request.split('?');
            const known = routes[route] ?? 404;
            const body = typeof known === 'function' ? known(new URLSearchParams(query)) : known;
            const status = typeof body === 'number' ? body : 200;
            return { ok: status === 200, status, async json() { return body; } };
        },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        navigator: { languages: ['en'] },
        setTimeout(callback, delay) {
            // The time limit of a request has to stay silent.
            if (delay >= 18000) return 0;
            waits.push(delay);
            setImmediate(callback);
            return 0;
        },
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, requests, storage, waits };
}

const inventory = (...items) => query => {
    const types = query.get('types').split(',');
    const data = items.filter(entry => types.includes(entry.itemType) &&
        String(Boolean(entry.isArchived)) === query.get('archived'));
    const offset = Number(query.get('offset'));
    return { data: data.slice(offset, offset + Number(query.get('n'))), totalCount: data.length };
};
const names = (api, catalog, value, options) => Array.from(
    catalog.search(value, options), ({ entry, rank }) => `${rank} ${entry.name}`);
const titles = (...values) => names(...values).map(name => name.slice(2));

test('ranks whole titles and IDs before parts of them', async () => {
    const { api } = createHarness({
        '/inventory': inventory(
            item(1, 'Drone', 'droneskin', cosmetic(1)),
            item(2, 'Red Drone', 'droneskin', cosmetic(2)),
            item(3, 'Drone  Buddy', 'prop', { ...prop(3), propKind: 1 }),
            item(4, 'Mug', 'prop', prop(4)),
        ),
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();

    assert.deepEqual(names(api, catalog, 'drone'), ['0 Drone', '1 Drone  Buddy', '2 Red Drone']);
    assert.deepEqual(names(api, catalog, ' ＤＲＯＮＥ　ｂｕ'), ['1 Drone  Buddy']);
    assert.deepEqual(names(api, catalog, `prop_${uuid(4)}`), ['0 Mug']);
    assert.deepEqual(names(api, catalog, `PROP_${uuid(4)}`), ['0 Mug']);
    assert.deepEqual(names(api, catalog, `invt_${uuid(4)}`), ['0 Mug']);
    assert.deepEqual(names(api, catalog, 'prop_0000'), ['4 Drone  Buddy', '4 Mug']);
    // Two characters are in almost every ID.
    assert.deepEqual(names(api, catalog, '22'), []);
    assert.deepEqual(names(api, catalog, 'camera'), []);
    const [{ entry }] = catalog.search('buddy');
    assert.equal(entry.category, 'companion');
});

test('searches tags, collections, and categories', async () => {
    const { api } = createHarness({
        '/inventory': inventory(
            item(1, 'Cozy Lodge', 'portalskin', cosmetic(1), {
                tags: ['winter_2025', 'author_tag_cabin'], collections: ['Premium Portals'],
            }),
            item(2, 'Winter Hat', 'accessory', { avatarpartId: `avp_${uuid(2)}` }, { flags: ['vrc_plus_exclusive'] }),
            item(3, 'Sign #7', 'prop', { ...prop(3), propKind: 0 }, { tags: null, itemTypeLabel: 'Gadget' }),
        ),
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();
    const search = value => names(api, catalog, value);

    assert.deepEqual(search('winter'), ['1 Winter Hat', '3 Cozy Lodge']);
    for (const value of ['winter_2025', 'WINTER 2025', '#winter_2025', '＃２０２５', 'cabin', 'premium', '#portal', 'cosmetic']) {
        assert.deepEqual(search(value), ['3 Cozy Lodge'], value);
    }
    assert.deepEqual(search('vrc+'), ['3 Winter Hat']);
    assert.deepEqual(search('gadget'), ['3 Sign #7']);
    // A title can contain the sign as well.
    assert.deepEqual(search('#7'), ['2 Sign #7']);
    // One letter is enough; author_tag_ is not a tag of its own.
    assert.deepEqual(search('b'), ['3 Cozy Lodge']);
    assert.deepEqual(search('_'), []);
    assert.deepEqual(search('author'), []);
    const [{ entry }] = catalog.search('cozy');
    assert.deepEqual(Array.from(entry.tags), ['winter_2025', 'cabin', 'Premium Portals']);
});

test('limits the hits to a category and sorts them', async () => {
    const dated = (created_at, extra) => ({ created_at: '2026-01-01T00:00:00Z', template_created_at: created_at, ...extra });
    const { api } = createHarness({
        '/inventory': inventory(
            item(1, 'Gate 10', 'portalskin', cosmetic(1), dated('2025-03-01T00:00:00Z')),
            item(2, 'Gate 9', 'portalskin', cosmetic(2), dated('2025-02-01T00:00:00Z')),
            item(3, 'Red Drone', 'droneskin', cosmetic(3), dated('2025-04-01T00:00:00Z')),
            item(4, 'Undated', 'droneskin', cosmetic(4)),
            item(5, 'Buddy', 'prop', { ...prop(5), propKind: 1 }, dated('2025-01-01T00:00:00Z')),
            item(6, 'Mug', 'prop', { ...prop(6), propKind: 0 }, dated('2024-01-01T00:00:00Z')),
            // The template of an own emoji is older than the emoji.
            item(7, 'My emoji', 'emoji', { imageUrl: fileUrl(7) }, dated('2023-01-01T00:00:00Z', { flags: ['ugc'] })),
        ),
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();
    const list = (category, order, value = '') => titles(api, catalog, value, { category, order });

    assert.deepEqual(list('portalskin'), ['Gate 9', 'Gate 10']);
    assert.deepEqual(list('cosmetic'), ['Gate 9', 'Gate 10', 'Red Drone', 'Undated']);
    assert.deepEqual(list('item'), ['Buddy', 'Mug']);
    assert.deepEqual(list('companion'), ['Buddy']);
    assert.deepEqual(list('prop'), ['Mug']);
    assert.deepEqual(list('sticker'), []);
    assert.deepEqual(list('cosmetic', 'match', 'drone'), ['Red Drone', 'Undated']);
    assert.deepEqual(list('portalskin', 'match', 'drone'), []);

    assert.deepEqual(list('', 'newest'), ['My emoji', 'Red Drone', 'Gate 10', 'Gate 9', 'Buddy', 'Mug', 'Undated']);
    assert.deepEqual(list('', 'oldest'), ['Mug', 'Buddy', 'Gate 9', 'Gate 10', 'Red Drone', 'My emoji', 'Undated']);
    assert.deepEqual(list('portalskin', 'ascending'), ['Gate 9', 'Gate 10']);
    assert.deepEqual(list('portalskin', 'descending'), ['Gate 10', 'Gate 9']);
});

test('searches everything in the inventory except photos', async () => {
    const { api, requests } = createHarness({
        '/inventory': inventory(
            item(1, 'Test prop', 'prop', prop(1)),
            item(2, 'Test crown', 'accessory', { avatarpartId: `avp_${uuid(2)}` }),
            item(3, 'Test warp', 'warpeffect', cosmetic(3), { isArchived: true }),
            item(4, 'Test sticker', 'sticker', { imageUrl: fileUrl(4), animated: true, frames: 9 }),
            item(5, 'Test emoji', 'emoji', { imageUrl: fileUrl(5), ...cosmetic(5) }),
            item(6, 'Test bundle', 'bundle', {}),
        ),
        '/inventory/global': [template(7, 'Test pen', 'prop', prop(7)), template(1, 'Test prop', 'prop', prop(1))],
    });
    const catalog = api.createCatalog();
    let changes = 0;
    catalog.onChange = () => { changes++; };
    await catalog.loadLists();
    assert.ok(changes > 1);

    const found = Object.fromEntries(Array.from(
        catalog.search('test'), ({ entry }) => [entry.name, entry]));
    assert.deepEqual(Object.keys(found).sort(), [
        'Test crown', 'Test emoji', 'Test pen', 'Test prop', 'Test sticker', 'Test warp',
    ]);
    assert.equal(found['Test emoji'].id, `file_${uuid(5)}`);
    assert.equal(found['Test emoji'].asset.effect.id, `aab_${uuid(5)}`);
    assert.equal(found['Test sticker'].columns, 4);
    assert.ok(requests.every(request => !/file|gallery|icons/.test(request)));

    // Nothing is asked for again while the answers are fresh.
    const { length } = requests;
    await catalog.loadLists();
    assert.equal(requests.length, length);

    // No hit has to be in the inventory when it is downloaded.
    for (const { asset } of catalog.entries.values()) await api.verifyDownloadPermission(asset);
    await api.verifyDownloadPermission(found['Test emoji'].asset.effect);
    assert.equal(requests.length, length);
});

test('finds an item by an ID that arrives after the first search', async () => {
    const id = `inv_${uuid(90)}`;
    const archived = { data: [item(1, 'Test prop', 'prop', prop(1), { id })], totalCount: 1 };
    let showArchived = null;
    const list = inventory(item(1, 'Test prop', 'prop', prop(1)));
    const { api } = createHarness({
        '/inventory': query => (query.get('archived') === 'true'
            ? new Promise(resolve => { showArchived = () => resolve(archived); }) : list(query)),
        '/inventory/global': [],
    });
    const catalog = api.createCatalog();
    const loading = catalog.loadLists();
    // The compiled search starts in the meantime.
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(catalog.search('test').length, 1);
    assert.equal(catalog.search(id).length, 0);
    showArchived();
    await loading;
    assert.equal(catalog.entries.size, 1);
    assert.equal(catalog.search(id).length, 1);
});

test('reads every page of a large inventory', async () => {
    const { api } = createHarness({
        '/inventory': inventory(...Array.from({ length: 1234 }, (_, index) =>
            item(index + 1, `Prop ${index + 1}`, 'prop', prop(index + 1)))),
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();
    assert.equal(catalog.entries.size, 1234);
});

const publicRoutes = {
    '/inventory': inventory(item(1, 'Red Drone', 'droneskin', cosmetic(1))),
    '/inventory/global': [],
    '/cosmetics/index/droneskin': [
        template(1, 'Red Drone', 'droneskin', cosmetic(1)),
        template(2, 'Gold Drone', 'droneskin', cosmetic(2)),
        // Without its bundle, the template has to be read.
        template(3, 'Drone without details', 'droneskin', undefined),
    ],
    '/cosmetics/index/portalskin': [],
    '/cosmetics/index/warpeffect': [],
    '/inventory/drops': [
        { startDropDate: '2025-01-01T00:00:00Z', templateIds: [`invt_${uuid(4)}`] },
        { startDropDate: '2025-06-01T00:00:00Z', templateIds: [`invt_${uuid(5)}`, 'invt_/../x'] },
        { startDropDate: '2999-01-01T00:00:00Z', templateIds: [`invt_${uuid(8)}`] },
        { isDisabled: true, templateIds: [`invt_${uuid(9)}`] },
    ],
    [`/inventory/template/invt_${uuid(3)}`]: template(3, 'Hidden Drone', 'droneskin', cosmetic(3)),
    [`/inventory/template/invt_${uuid(4)}`]: template(4, 'Snowball', 'prop', prop(4), {
        tags: ['winter'], created_at: '2025-05-01T00:00:00Z',
    }),
    [`/inventory/template/invt_${uuid(5)}`]: template(5, 'Bundle', 'bundle', {
        inventoryItemsToInstantiate: [`invt_${uuid(6)}`],
    }),
    [`/inventory/template/invt_${uuid(6)}`]: template(6, 'Goggles', 'accessory', { avatarpartId: `avp_${uuid(6)}` }),
};
const templateRequests = requests => requests
    .filter(request => request.startsWith('/inventory/template/'))
    .map(request => request.split('/').pop());

test('finds items that the account does not own', async () => {
    const { api, requests, storage, waits } = createHarness(publicRoutes);
    const catalog = api.createCatalog();
    await catalog.loadLists();
    assert.deepEqual(names(api, catalog, 'drone'), ['2 Gold Drone', '2 Red Drone']);

    const progress = [];
    catalog.onChange = () => { if (catalog.progress) progress.push(catalog.progress.total); };
    await catalog.loadTemplates(() => true);
    assert.deepEqual(names(api, catalog, 'drone'), ['2 Gold Drone', '2 Hidden Drone', '2 Red Drone']);
    assert.deepEqual(names(api, catalog, 'snowball'), ['0 Snowball']);
    assert.deepEqual(names(api, catalog, 'goggles'), ['0 Goggles']);
    assert.equal(catalog.progress, null);
    assert.ok(progress.length > 1);

    // The newest drop first, nothing unpublished, and one request per second.
    const wanted = [3, 5, 4].map(number => `invt_${uuid(number)}`);
    assert.deepEqual(templateRequests(requests), [...wanted, ...api.KNOWN_TEMPLATES, `invt_${uuid(6)}`]);
    // Every request that reads a template or a listing waits a second.
    const read = request => request.startsWith('/inventory/template/') || request.startsWith('/listing/');
    assert.equal(waits.filter(delay => delay >= 1000).length, requests.filter(read).length);
    // Every listing of the wiki is read in one visit; unknown here, so nothing.
    assert.equal(requests.filter(request => request.startsWith('/listing/')).length, api.SHOP_LISTINGS.length);
    assert.ok(requests.filter(read).length < 1000);

    // The next visit reads nothing again.
    const next = createHarness(publicRoutes, storage);
    const again = next.api.createCatalog();
    await again.loadTemplates(() => true);
    assert.deepEqual(names(next.api, again, 'goggles'), ['0 Goggles']);
    assert.deepEqual(templateRequests(next.requests), []);
    const [{ entry }] = again.search('#winter');
    assert.equal(entry.name, 'Snowball');
    assert.equal(entry.createdAt, Date.parse('2025-05-01T00:00:00Z'));

    // What an older version of the script stored lacks the tags.
    const { items, until } = JSON.parse(storage.get('vrcwTemplates'));
    const old = createHarness(publicRoutes, new Map([['vrcwTemplates', JSON.stringify({ items, until })]]));
    await old.api.createCatalog().loadTemplates(() => true);
    assert.deepEqual(templateRequests(old.requests), templateRequests(requests));
});

test('names the maker of an item and finds the item by that name', async () => {
    const maker = `usr_${uuid(77)}`;
    const author = customName => ({ attribution: { creator: { customName, userId: maker } } });
    const { api, requests } = createHarness({
        '/inventory': inventory(
            item(1, 'Loud Pin', 'accessory', { avatarpartId: `avp_${uuid(1)}` }, { ...author('Nae the Loud'), authorId: maker }),
            // Only the account that uploaded the item: its display name is asked for.
            item(2, 'Tailored Coat', 'accessory', { avatarpartId: `avp_${uuid(2)}` }, { authorId: maker }),
            item(3, 'Plain Mug', 'prop', prop(3), { authorId: maker }),
            item(4, 'Group Crown', 'accessory', { avatarpartId: `avp_${uuid(4)}` }, author('Polygon Tailor Group')),
            item(5, 'Loose Note', 'prop', prop(5), { authorId: 'not an account' }),
        ),
        [`/users/${maker}`]: { id: maker, displayName: ' Aev VRC ' },
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();
    const labels = name => Array.from(catalog.search(name)[0].entry.labels);
    assert.deepEqual(labels('loud'), ['Accessory', 'by Nae the Loud']);
    assert.deepEqual(labels('group'), ['Accessory', 'by Polygon Tailor Group']);
    // Like a tag: a part of the name of the maker is enough.
    assert.deepEqual(names(api, catalog, 'nae the loud'), ['3 Loud Pin']);
    assert.deepEqual(names(api, catalog, 'polygon'), ['3 Group Crown']);

    // The display name arrives after the lists, one request for both items.
    for (let turns = 0; !requests.includes(`/users/${maker}`) && turns < 20; turns++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    for (let turns = 0; catalog.search('aev').length < 2 && turns < 20; turns++) {
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(requests.filter(request => request.startsWith('/users/')).length, 1);
    assert.deepEqual(names(api, catalog, 'aev vrc').map(name => name.slice(2)).sort(), ['Plain Mug', 'Tailored Coat']);
    assert.deepEqual(labels('mug'), ['Item', 'by Aev VRC']);
    assert.deepEqual(names(api, catalog, 'note'), ['2 Loose Note']);
    assert.deepEqual(labels('note'), ['Item']);
});

test('reads the items that the store of VRChat offers', async () => {
    const listing = number => `prod_${uuid(number)}`;
    const sale = `invt_${uuid(11)}`;
    const gone = `invt_${uuid(12)}`;
    const known = createHarness().api.KNOWN_TEMPLATES;
    const routes = {
        '/inventory': inventory(),
        '/economy/store/shelves': [
            { listings: [{ id: listing(1), productTypes: ['inventory', 'prop'] }, { id: 'not a listing' }] },
            { listings: [{ id: listing(2), productTypes: ['avatar'] }, { id: listing(3), productTypes: ['inventory'] }] },
        ],
        [`/listing/${listing(1)}`]: { hydratedProducts: [
            { inventoryItemTemplateId: sale }, { inventoryItemTemplateId: gone }, { avatarId: `avtr_${uuid(13)}` },
        ] },
        [`/listing/${listing(3)}`]: 404,
        [`/inventory/template/${sale}`]: template(11, 'Sale Prop', 'prop', prop(11)),
        [`/inventory/template/${gone}`]: 404,
        // The templates that the script knows have nothing to say here.
        ...Object.fromEntries(known.map(id => [`/inventory/template/${id}`, {}])),
    };
    // The listings that the wiki names come after these, as many as the limit of
    // a search allows; unknown, they are answered with 404 and stored as empty.
    const shopIds = new Set(createHarness().api.SHOP_LISTINGS.map(([, id]) => id));
    const isShopListing = request => request.startsWith('/listing/') && shopIds.has(request.slice(9, -13));
    const storeRequests = requests => requests.filter(request =>
        request.startsWith('/listing/') && !isShopListing(request) || request.startsWith('/inventory/template/'));
    const { api, requests, storage, waits } = createHarness(routes);
    const catalog = api.createCatalog();
    await catalog.loadLists();
    assert.deepEqual(names(api, catalog, 'sale'), []);
    await catalog.loadTemplates(() => true);
    assert.deepEqual(names(api, catalog, 'sale'), ['1 Sale Prop']);
    // A listing right after the items it holds are known, an avatar for sale is not
    // asked for, and there is one request a second.
    assert.deepEqual(storeRequests(requests), [
        ...known.map(id => `/inventory/template/${id}`),
        `/listing/${listing(1)}?hydrate=true`, `/inventory/template/${sale}`, `/inventory/template/${gone}`,
        `/listing/${listing(3)}?hydrate=true`,
    ]);
    const read = request => request.startsWith('/listing/') || request.startsWith('/inventory/template/');
    // Everything is read in one visit, under the limit of 1000.
    assert.ok(requests.filter(read).length > shopIds.size && requests.filter(read).length < 1000);
    assert.equal(waits.filter(delay => delay >= 1000).length, requests.filter(read).length);
    const stored = JSON.parse(storage.get('vrcwTemplates'));
    assert.deepEqual(Object.fromEntries(Object.entries(stored.listings).filter(([id]) => !shopIds.has(id))),
        { [listing(1)]: [sale, gone], [listing(3)]: [] });
    // Every listing that answered nothing is stored as empty, so none is read again.
    assert.equal(Object.values(stored.listings).filter(ids => ids.length === 0).length, shopIds.size + 1);

    // The next visit asks for none of them again and still has the item.
    const next = createHarness(routes, storage);
    const again = next.api.createCatalog();
    await again.loadTemplates(() => true);
    assert.deepEqual(names(next.api, again, 'sale'), ['1 Sale Prop']);
    assert.deepEqual(storeRequests(next.requests), []);
});

test('reads first the listing of the wiki whose name is looked for', async () => {
    const [name, listing] = createHarness().api.SHOP_LISTINGS[0];
    const train = `invt_${uuid(21)}`;
    const cap = `invt_${uuid(22)}`;
    const drop = `invt_${uuid(23)}`;
    const routes = {
        '/inventory': inventory(),
        // A drop that is not read yet: it would come before any listing.
        '/inventory/drops': [{ templateIds: [drop] }],
        [`/listing/${listing}`]: { hydratedProducts: [{ inventoryItemTemplateId: train }, { inventoryItemTemplateId: cap }] },
        [`/inventory/template/${train}`]: template(21, 'Train Plushie', 'prop', prop(21)),
        [`/inventory/template/${cap}`]: template(22, 'Conductor Cap', 'accessory', { avatarpartId: `avp_${uuid(22)}` }),
        [`/inventory/template/${drop}`]: template(23, 'Drop Mug', 'prop', prop(23)),
    };
    const { api, requests } = createHarness(routes);
    const catalog = api.createCatalog();
    await catalog.loadLists();
    assert.deepEqual(names(api, catalog, 'train plush'), []);
    // Part of the name of the listing is enough.
    await catalog.loadTemplates(() => true, () => ({ value: 'TRAIN PLUSHIE' }));
    assert.deepEqual(requests.filter(request => request.startsWith('/listing/') ||
        request.startsWith('/inventory/template/')).slice(0, 4), [
        `/listing/${listing}?hydrate=true`, `/inventory/template/${train}`, `/inventory/template/${cap}`,
        `/inventory/template/${drop}`,
    ]);
    // Both are found by the name of the listing, which has "plushie" as well.
    assert.deepEqual(names(api, catalog, 'plushie'), ['2 Train Plushie', '3 Conductor Cap']);
    assert.deepEqual(names(api, catalog, '227 series'), ['3 Conductor Cap', '3 Train Plushie']);
    assert.deepEqual(names(api, catalog, 'conductor'), ['1 Conductor Cap']);

    // The maker that the wiki names is looked for in the same way: a search by
    // maker reads the listing first, then what it holds.
    const maker = createHarness().api.SHOP_LISTINGS[0][2];
    assert.ok(maker);
    const byMaker = createHarness(routes);
    const makers = byMaker.api.createCatalog();
    await makers.loadTemplates(() => true, () => ({ value: maker.toUpperCase() }));
    assert.deepEqual(byMaker.requests.filter(request => request.startsWith('/listing/') ||
        request.startsWith('/inventory/template/')).slice(0, 3), [
        `/listing/${listing}?hydrate=true`, `/inventory/template/${train}`, `/inventory/template/${cap}`,
    ]);
    assert.deepEqual(names(byMaker.api, makers, maker), ['3 Conductor Cap', '3 Train Plushie']);
});

test('reads an item that no list names by the ID that the archive gives', async () => {
    const bundle = { platform: 'standalonewindows', assetUrl: fileUrl(900, 3), variant: 'standard' };
    const [name, id] = createHarness().api.KNOWN_PROPS[0];
    const word = name.split(' ').slice(0, 2).join(' ').toLowerCase();
    const routes = {
        '/inventory': inventory(),
        [`/props/${id}`]: { id, name, authorName: 'VRChat', unityPackages: [bundle] },
    };
    const { api, requests, waits } = createHarness(routes);
    const catalog = api.createCatalog();
    await catalog.loadLists();
    // A text that is part of the name reads that item first, before the rest.
    await catalog.loadTemplates(() => true, () => ({ value: word }));
    assert.equal(requests.find(request => request.startsWith('/props/')), `/props/${id}`);
    assert.ok(!requests.slice(0, requests.indexOf(`/props/${id}`)).some(request => request.startsWith('/listing/') || request.startsWith('/inventory/template/')));
    assert.ok(waits[requests.indexOf(`/props/${id}`)] >= 1000);
    assert.deepEqual(names(api, catalog, word), ['1 ' + name]);
    // The name that the archive of the user gives is looked for as well.
    const archive = createHarness().api.KNOWN_PROPS[0][2];
    assert.ok(archive && archive !== name);
    const byArchive = createHarness(routes);
    const archived = byArchive.api.createCatalog();
    await archived.loadTemplates(() => true, () => ({ value: archive }));
    assert.equal(byArchive.requests.find(request => request.startsWith('/props/')), `/props/${id}`);
    // It is asked for once, and a tag is not a name.
    const before = requests.length;
    await catalog.loadTemplates(() => true, () => ({ value: word }));
    await catalog.loadTemplates(() => true, () => ({ value: '#' + word }));
    assert.deepEqual(requests.slice(before).filter(request => request === `/props/${id}`), []);
    // A missing one is reported as unavailable, not as a search that failed.
    const [otherName, otherId] = createHarness().api.KNOWN_PROPS[1];
    const missing = createHarness({ ...routes, [`/props/${otherId}`]: 404 });
    const other = missing.api.createCatalog();
    await other.loadTemplates(() => true, () => ({ value: otherName.split(' ').pop().toLowerCase() }));
    assert.equal(missing.requests.find(request => request.startsWith('/props/')), `/props/${otherId}`);
    assert.deepEqual(names(missing.api, other, otherName.split(' ').pop().toLowerCase()), []);
});

test('stops reading templates when the search ends or VRChat refuses them', async () => {
    const drops = [{ templateIds: Array.from({ length: 300 }, (_, index) => `invt_${uuid(index + 1)}`) }];
    const run = async (answer, isWanted = () => true) => {
        const routes = { '/inventory': inventory(), '/inventory/drops': drops };
        for (const id of drops[0].templateIds) routes[`/inventory/template/${id}`] = answer;
        const { api, requests, storage } = createHarness(routes);
        await api.createCatalog().loadTemplates(isWanted);
        return { count: templateRequests(requests).length, stored: storage.has('vrcwTemplates'), all: templateRequests(requests), listings: requests.filter(r => r.startsWith('/listing/')).length };
    };
    let searches = 5;
    assert.equal((await run(template(1, 'x', 'prop', prop(1)), () => searches-- > 0)).count, 5);
    // While the search lasts, everything is read in one go: no template is
    // left and every listing of the wiki is asked, unknown as it is here.
    const many = await run(template(1, 'x', 'prop', prop(1)));
    assert.equal(new Set(many.all).size, many.count);
    assert.equal(many.listings, createHarness().api.SHOP_LISTINGS.length);
    assert.ok(many.count > 300 && many.count < 1000);
    const refused = await run(403);
    assert.deepEqual([refused.count, refused.stored, refused.listings], [3, false, 0]);
});

test('works without the public lists and reports a failed inventory', async () => {
    const own = createHarness({ '/inventory': inventory(item(1, 'Mug', 'prop', prop(1))) });
    const catalog = own.api.createCatalog();
    await catalog.loadLists();
    assert.equal(catalog.error, null);
    assert.deepEqual(names(own.api, catalog, 'mug'), ['0 Mug']);

    const signedOut = createHarness({ '/inventory': 401 });
    const empty = signedOut.api.createCatalog();
    await empty.loadTemplates(() => true);
    assert.equal(empty.error.code, 'auth');
    assert.deepEqual(templateRequests(signedOut.requests), []);
});

test('looks up a complete ID that is in none of the lists', async () => {
    const bundle = { platform: 'standalonewindows', assetUrl: fileUrl(900, 3), variant: 'standard' };
    const picture = (number, tags) => ({
        id: `file_${uuid(number)}`,
        extension: '.png',
        mimeType: 'image/png',
        tags,
        versions: [{ version: 1, status: 'complete', file: { status: 'complete', url: fileUrl(number), sizeInBytes: 9 } }],
    });
    const { api, requests } = createHarness({
        '/inventory': inventory(item(1, 'Mug', 'prop', prop(1))),
        [`/props/prop_${uuid(2)}`]: { id: `prop_${uuid(2)}`, name: 'Unowned', unityPackages: [bundle] },
        [`/avatarparts/avp_${uuid(3)}`]: 403,
        [`/file/file_${uuid(4)}`]: picture(4, ['sticker']),
        [`/file/file_${uuid(5)}`]: picture(5, ['gallery']),
        [`/inventory/template/invt_${uuid(6)}`]: template(6, 'From template', 'prop', prop(6)),
    });
    const catalog = api.createCatalog();
    const search = async value => {
        await catalog.lookUp({ value });
        return names(api, catalog, value);
    };
    assert.deepEqual(await search(`prop_${uuid(1)}`), ['0 Mug']);
    assert.ok(!requests.some(request => request.startsWith('/props/')));
    assert.deepEqual(await search(` PROP_${uuid(2)} `), ['0 Unowned']);
    assert.deepEqual(await search(`file_${uuid(4)}`), ['0 ']);
    assert.deepEqual(await search(`invt_${uuid(6)}`), ['0 From template']);
    assert.deepEqual(titles(api, catalog, '', { category: 'sticker' }), ['']);
    // Photos are not searched, not even by ID.
    assert.deepEqual(await search(`file_${uuid(5)}`), []);
    await assert.rejects(catalog.lookUp({ value: `avp_${uuid(3)}` }), error => error.code === 'forbidden');
    await assert.rejects(catalog.lookUp({ value: `prop_${uuid(9)}` }), error => error.code === 'not_found');

    const { length } = requests;
    for (const value of ['', 'mug', 'prop_1234', `wrld_${uuid(1)}`, `avtr_${uuid(1)}`]) {
        await catalog.lookUp({ value });
    }
    assert.equal(requests.length, length);
});

test('shows one frame of an animation and the search on its own pages only', () => {
    const { api } = createHarness();
    const columns = [undefined, 1, 2, 4, 5, 16, 17, 64].map(frames => api.pictureColumns({ animated: true, frames }));
    assert.deepEqual(columns, [1, 1, 2, 2, 4, 4, 8, 8]);
    assert.equal(api.pictureColumns({ frames: 16 }), 1);
    assert.equal(api.pictureColumns(undefined), 1);

    const pages = {
        inventory: ['/home/inventory', '/home/inventory/', '/home/inventory/photos', '/home/inventory/items/props'],
        avatars: ['/home/avatars', '/home/avatars/', '/home/favorites/avatar', '/home/favorites/avatar/avatars1'],
        marketplace: ['/home/marketplace', '/home/marketplace/welcome', '/home/marketplace/wallet'],
        worlds: ['/home/worlds', '/home/worlds/'],
        none: ['/home', '/home/inventoryx', '/x/home/inventory', '/home/avatar/avtr_1', '/home/avatars/x',
            '/home/favorites/avatars', '/home/favorites/avatarx', '/home/marketplaces', '/home/world/wrld_1', '/home/worlds/x'],
    };
    for (const [expected, paths] of Object.entries(pages)) {
        for (const page of paths) {
            const found = Object.keys(api.SEARCH_PATHS).filter(name => api.SEARCH_PATHS[name].test(page));
            assert.deepEqual(found, expected === 'none' ? [] : [expected], page);
        }
    }
});

// What VRChat answers for the avatar with this number.
const avatarOf = (number, name, extra = {}) => ({
    id: `avtr_${uuid(number)}`,
    name,
    authorName: 'Maker',
    releaseStatus: 'public',
    tags: ['author_tag_robot', 'system_approved'],
    thumbnailImageUrl: `https://api.vrchat.cloud/api/1/image/file_${uuid(number + 500)}/1/256`,
    created_at: `2025-01-${String(number % 28 + 1).padStart(2, '0')}T00:00:00Z`,
    unityPackages: [{ platform: 'standalonewindows', variant: 'standard', assetUrl: fileUrl(number + 900) }],
    ...extra,
});
const bundleOf = (number, status = 'complete') => ({
    id: `file_${uuid(number + 900)}`,
    extension: '.vrca',
    versions: [{ version: 1, status, file: { status, url: fileUrl(number + 900), sizeInBytes: 9 } }],
});
const avatarRoutes = (avatars, { listed = {}, answers = {} } = {}) => {
    const routes = { '/avatars/favorites': listed.favorites || [] };
    routes['/avatars'] = query => {
        if (query.get('featured')) return listed.featured || [];
        if (query.get('user')) return listed.own || [];
        const results = listed.search?.(query.get('search'), Number(query.get('offset'))) || [];
        return Array.isArray(results) ? { results, hasNext: false, totalCount: results.length } : results;
    };
    for (const avatar of avatars) {
        const number = Number(avatar.id.slice(5, 13));
        routes[`/avatars/${avatar.id}`] = avatar;
        routes[`/file/file_${uuid(number + 900)}`] = bundleOf(number);
    }
    return { ...routes, ...answers };
};
async function searchAvatars({ api }, value, options = {}, catalog = api.createListedCatalog(api.PUBLIC_AVATARS)) {
    const request = { value, order: 'match', limit: 10, ...options };
    await catalog.loadLists();
    let error = null;
    await catalog.lookUp(request).catch(reason => { error = reason; });
    await catalog.work(() => request, () => true);
    for (let turn = 0; turn < 200 && catalog.view(request).isBusy; turn++) await new Promise(setImmediate);
    const view = catalog.view(request);
    return { catalog, error, view, names: Array.from(view.hits, ({ entry }) => entry.name) };
}

test('finds public avatars by name, author, tag, URL, and in the search of VRChat', async () => {
    const [cat, dog, bird, own, other] = [
        avatarOf(1, 'Robot Cat'), avatarOf(2, 'Dog'), avatarOf(3, 'Bird', { authorName: 'Cat Lover', tags: [] }),
        avatarOf(4, 'My Catalogue', { tags: [] }), avatarOf(5, 'Elsewhere', { tags: [] }),
    ];
    const harness = createHarness(avatarRoutes([cat, dog, bird, own, other], {
        listed: { featured: [cat], own: [own], favorites: [bird], search: value => value === 'cat' ? [dog] : [] },
    }));
    const { view, names: found } = await searchAvatars(harness, 'Cat');
    // Title, author, and last what only VRChat's own search connects with the text.
    assert.deepEqual(found, ['My Catalogue', 'Robot Cat', 'Bird', 'Dog']);
    const [{ entry }] = view.hits;
    assert.equal(entry.url, `https://vrchat.com/home/avatar/avtr_${uuid(4)}`);
    assert.deepEqual(Array.from(entry.labels), ['by Maker']);
    assert.equal(entry.asset.kind, 'avatar');
    assert.ok(harness.requests.some(request => /marketplace=free.*search=cat&/.test(request)));

    assert.deepEqual((await searchAvatars(harness, '#robot')).names, ['Robot Cat']);
    assert.deepEqual((await searchAvatars(harness, 'approved')).names, []);
    for (const value of [`avtr_${uuid(5)}`, ` HTTPS://vrchat.com/home/avatar/AVTR_${uuid(5)}?x=1 `]) {
        assert.deepEqual((await searchAvatars(harness, value)).names, ['Elsewhere'], value);
    }
    // An incomplete address is not worth a search, but one letter is.
    const { length } = harness.requests.filter(request => request.includes('search='));
    await searchAvatars(harness, 'https://vrchat.com/home/avatar/avtr_0000');
    assert.equal(harness.requests.filter(request => request.includes('search=')).length, length);
    for (const value of ['c', '猫']) await searchAvatars(harness, value);
    assert.equal(harness.requests.filter(request => request.includes('search=')).length, length + 2);
});

test('leaves out avatars that are deleted, private, or incomplete', async () => {
    const bad = {
        'made private': [{ releaseStatus: 'private' }],
        'deleted by the author or the moderation': [{ releaseStatus: 'hidden' }],
        'without a name': [{ name: ' ' }],
        'without an image': [{ thumbnailImageUrl: '', imageUrl: '' }],
        'without a package': [{ unityPackages: [] }],
        'only an impostor': [{ unityPackages: [{ platform: 'android', variant: 'impostor', assetUrl: fileUrl(1) }] }],
        'not uploaded yet': [{ pendingUpload: true }],
        gone: [404],
        refused: [403],
        'file gone': [{}, 404],
        'file not complete': [{}, 'deleted'],
    };
    for (const [reason, [answer, file]] of Object.entries(bad)) {
        const listed = avatarOf(1, 'Test avatar');
        const id = `/avatars/avtr_${uuid(1)}`;
        const answers = { [id]: typeof answer === 'number' ? answer : { ...listed, ...answer } };
        if (file) answers[`/file/file_${uuid(901)}`] = file === 404 ? 404 : bundleOf(1, file);
        const harness = createHarness(avatarRoutes([listed, avatarOf(2, 'Test control')], {
            listed: { featured: [listed, avatarOf(2, 'Test control')] }, answers,
        }));
        // The list still names it, but it never becomes a hit.
        assert.deepEqual((await searchAvatars(harness, 'test')).names, ['Test control'], reason);
        const { view } = await searchAvatars(harness, `avtr_${uuid(1)}`);
        assert.equal(view.hits.length, 0, reason);
        assert.match(view.nothing, /deleted, is not public, or its data is incomplete/);
        assert.ok(!view.error, reason);
    }

    // The lists themselves can say so as well: then VRChat is not even asked.
    const hidden = avatarOf(3, 'Test hidden', { releaseStatus: 'hidden' });
    const harness = createHarness(avatarRoutes([hidden], { listed: { favorites: [hidden] } }));
    assert.deepEqual((await searchAvatars(harness, 'test')).names, []);
    assert.ok(!harness.requests.some(request => request.includes(hidden.id)));

    // A withheld URL is not a missing file.
    const withheld = avatarOf(4, 'Test withheld', { unityPackages: [{ platform: 'android', variant: 'standard' }] });
    const shown = createHarness(avatarRoutes([withheld], { listed: { featured: [withheld] } }));
    assert.deepEqual((await searchAvatars(shown, 'test')).names, ['Test withheld']);
});

test('asks VRChat only about the avatars that are about to be shown', async () => {
    const avatars = Array.from({ length: 120 }, (_, index) => avatarOf(index + 1, `Robot ${index + 1}`));
    const page = (value, offset) => ({
        results: avatars.slice(offset, offset + 50), hasNext: offset + 50 < avatars.length, totalCount: 120,
    });
    const harness = createHarness(avatarRoutes(avatars, { listed: { search: page } }));
    const checked = () => harness.requests.filter(request => request.startsWith('/avatars/avtr_')).length;
    const first = await searchAvatars(harness, 'robot');
    assert.equal(first.names.length, 10);
    assert.equal(checked(), 10);
    assert.equal(first.view.more, 'Show more');
    // All of them are found at once, but only those that are shown are checked.
    assert.equal(first.view.count, 'Found: 120, shown: 10');

    const next = await searchAvatars(harness, 'robot', { limit: 60 }, first.catalog);
    assert.equal(next.names.length, 60);
    assert.equal(checked(), 60);
    const all = await searchAvatars(harness, 'robot', { limit: 200, order: 'descending' }, first.catalog);
    assert.equal(all.names.length, 120);
    assert.equal(all.names[0], 'Robot 120');
    assert.equal(all.view.more, false);
    assert.equal(harness.requests.filter(request => request.includes('search=robot')).length, 3);
});

test('tells a failed avatar search from a missing avatar', async () => {
    const avatar = avatarOf(1, 'Robot');
    const id = `/avatars/avtr_${uuid(1)}`;
    const noSearch = createHarness(avatarRoutes([avatar], { listed: { featured: [avatar], search: () => { throw new TypeError(); } } }));
    // The lists are searched all the same.
    assert.deepEqual((await searchAvatars(noSearch, 'robot')).names, ['Robot']);

    const refused = createHarness({ '/avatars/favorites': [], '/avatars': query => query.get('search') ? 400 : [] });
    assert.equal((await searchAvatars(refused, 'robot')).error.code, 'search_failed');
    const signedOut = createHarness({ '/avatars/favorites': 401, '/avatars': 401 });
    const { catalog, error } = await searchAvatars(signedOut, 'robot');
    assert.equal(error.code, 'auth');
    assert.equal(catalog.error.code, 'auth');

    // An error of the server says nothing about the avatar: ask again next time.
    let status = 500;
    const flaky = createHarness(avatarRoutes([avatar], { answers: { [id]: () => status || avatar } }));
    const failed = await searchAvatars(flaky, `avtr_${uuid(1)}`);
    assert.equal(failed.view.hits.length, 0);
    assert.equal(failed.view.error.status, 500);
    status = 0;
    assert.deepEqual((await searchAvatars(flaky, `avtr_${uuid(1)}`, {}, failed.catalog)).names, ['Robot']);
});

const forSale = (number, name, extra = {}) => avatarOf(number, name, {
    releaseStatus: 'private', tags: [], productId: `prod_${uuid(number)}`, authorId: `usr_${uuid(900)}`,
    listingDate: `2025-03-${String(number).padStart(2, '0')}T00:00:00Z`, ...extra,
});
// The marketplace answers a page as VRChat does, sorted by the date of the listing.
const marketRoutes = (avatars, purchases = [], extra = {}) => ({
    ...avatarRoutes(avatars),
    '/avatars/licensed': query => Number(query.get('offset')) ? [] : purchases,
    '/auth/user': { id: `usr_${uuid(1)}` },
    '/avatars': query => {
        assert.equal(query.get('marketplace'), 'paid');
        // Avatars for sale are private: a filter for public ones would hide them all.
        assert.equal(query.get('releaseStatus'), null);
        const offset = Number(query.get('offset'));
        const found = avatars.filter(({ name }) => name.toLowerCase().includes(query.get('search') || ''));
        const results = found.slice(offset, offset + Number(query.get('n')));
        return { results, hasNext: offset + results.length < found.length, totalCount: found.length };
    },
    ...extra,
});

test('searches the marketplace by text, style, and purchase', async () => {
    const [knight, dragon, robot, bought] = [
        forSale(1, 'Knight', { styles: { primary: 'Fantasy', secondary: 'Human' } }),
        forSale(2, 'Dragon', { styles: { primary: 'Fantasy', secondary: null } }),
        forSale(3, 'Robot', { styles: { primary: 'Sci-Fi', secondary: 'Not Specified' } }),
        forSale(4, 'Bought knight', { styles: { primary: 'Pop Culture' } }),
    ];
    const harness = createHarness(marketRoutes([knight, dragon, robot, bought], [bought]));
    const catalog = harness.api.createListedCatalog(harness.api.MARKETPLACE);
    const search = async (value, options) => (await searchAvatars(harness, value, options, catalog)).names;

    assert.deepEqual(await search('knight'), ['Knight', 'Bought knight']);
    assert.deepEqual(await search('', { category: 'fantasy' }), ['Dragon', 'Knight']);
    assert.deepEqual(await search('', { category: 'scifi' }), ['Robot']);
    assert.deepEqual(await search('knight', { category: 'fantasy' }), ['Knight']);
    assert.deepEqual(await search('fantasy', { order: 'newest' }), ['Dragon', 'Knight']);
    assert.deepEqual(await search('', { owner: 'owned' }), ['Bought knight']);
    assert.deepEqual(await search('', { owner: 'sample', order: 'newest' }), ['Robot', 'Dragon', 'Knight']);
    assert.deepEqual(await search('knight', { owner: 'sample' }), ['Knight']);
    assert.deepEqual(await search(`avtr_${uuid(3)}`), ['Robot']);

    const { view } = await searchAvatars(harness, 'bought', {}, catalog);
    const [{ entry }] = view.hits;
    assert.deepEqual(Array.from(entry.labels), ['by Maker', 'Purchased']);
    assert.deepEqual(Array.from(entry.tags), ['Pop Culture']);
    // The hit shows the ID; there is no page for it to link to.
    assert.ok(!entry.url);
    const paths = harness.requests.filter(request => request.startsWith('/avatars?'));
    assert.ok(paths.some(path => path.includes('sort=listingDate&order=descending')));
    assert.ok(paths.some(path => path.includes('sort=relevance&search=knight')));
    // The purchases are known as a whole.
    assert.ok(harness.requests.filter(request => request.startsWith('/avatars/licensed')).length <= 1);
});

test('finds parts of names that the search of VRChat does not find', async () => {
    const avatars = Array.from({ length: 120 }, (_, index) => forSale(index + 1, `Filler ${index + 1}`));
    avatars[0] = forSale(1, 'Midnight');
    avatars[110] = forSale(111, 'Dark Knight');
    let status = 0;
    let fuzzy = null;
    const answer = marketRoutes(avatars)['/avatars'];
    const start = letterAnswer => createHarness(marketRoutes(avatars, [], {
        // Whole words only, as a server may search. Without a text, the list.
        '/avatars': query => {
            const text = query.get('search');
            if (text?.length === 1 && letterAnswer) return letterAnswer;
            if (text && fuzzy) return { results: fuzzy, hasNext: false };
            if (text) return { results: avatars.filter(({ name }) => name.toLowerCase().split(' ').includes(text)), hasNext: false };
            if (query.get('offset') === '50' && status) {
                const failure = status;
                status = 0;
                return failure;
            }
            return answer(query);
        },
    }));
    const lists = ({ requests }) => requests.filter(request => /order=ascending&n=/.test(request)).length;

    const harness = start();
    const { catalog, names: found } = await searchAvatars(harness, 'nigh', {}, harness.api.createListedCatalog(harness.api.MARKETPLACE));
    assert.deepEqual(found, ['Dark Knight', 'Midnight']);
    assert.equal(lists(harness), 3);
    // The list is read only once, with a break between its pages.
    const single = await searchAvatars(harness, 'k', {}, catalog);
    assert.deepEqual(Array.from(single.view.hits.slice(0, 2), ({ rank, entry }) => `${rank} ${entry.name}`),
        ['2 Dark Knight', '3 Filler 2']);
    assert.deepEqual((await searchAvatars(harness, 'night', { order: 'descending' }, catalog)).names, ['Midnight', 'Dark Knight']);
    assert.equal(lists(harness), 3);
    assert.equal(harness.waits.filter(delay => delay === 500).length, 2);

    // What VRChat finds by the description alone does not replace the names.
    fuzzy = avatars.slice(1, 31);
    const described = start();
    assert.deepEqual((await searchAvatars(described, 'nigh', {}, described.api.createListedCatalog(described.api.MARKETPLACE)))
        .names.slice(0, 3), ['Dark Knight', 'Midnight', 'Filler 2']);
    fuzzy = null;

    // All hits count, not only as many as are shown. Without a text, the list is read as needed.
    const many = start();
    const all = await searchAvatars(many, 'ille', {}, many.api.createListedCatalog(many.api.MARKETPLACE));
    assert.equal(all.view.count, 'Found: 118, shown: 10');
    assert.equal(lists(many), 3);
    const unnamed = start();
    const some = await searchAvatars(unnamed, '', {}, unnamed.api.createListedCatalog(unnamed.api.MARKETPLACE));
    assert.equal(some.view.count, 'Found: 50+, shown: 10');
    assert.equal(lists(unnamed), 1);

    // VRChat may refuse a single letter. The list still has it, and that is no error.
    const refusing = start(400);
    const letter = await searchAvatars(refusing, 'k', {}, refusing.api.createListedCatalog(refusing.api.MARKETPLACE));
    assert.equal(letter.error, null);
    assert.equal(letter.names[0], 'Dark Knight');

    // An interrupted list goes on where it stopped, at the latest with the next search.
    status = 500;
    const flaky = start();
    const broken = await searchAvatars(flaky, 'nigh', {}, flaky.api.createListedCatalog(flaky.api.MARKETPLACE));
    assert.equal(broken.error, null);
    assert.ok(!broken.view.error);
    const { length } = flaky.requests;
    assert.deepEqual((await searchAvatars(flaky, 'dark kn', {}, broken.catalog)).names, ['Dark Knight']);
    assert.ok(!flaky.requests.slice(length).some(request => /order=ascending&n=50&offset=0$/.test(request)));
});

test('leaves out avatars that are gone from the marketplace', async () => {
    const [sold, deleted, unnamed, gone] = [
        forSale(1, 'Test sold'), forSale(2, 'Test deleted'), forSale(3, 'Test unnamed'), forSale(4, 'Test gone'),
    ];
    const harness = createHarness(marketRoutes([sold, deleted, unnamed, gone], [], {
        [`/avatars/${deleted.id}`]: { ...deleted, releaseStatus: 'hidden' },
        [`/avatars/${unnamed.id}`]: { ...unnamed, name: '???' },
        [`/avatars/${gone.id}`]: 404,
    }));
    const catalog = harness.api.createListedCatalog(harness.api.MARKETPLACE);
    assert.deepEqual((await searchAvatars(harness, 'test', {}, catalog)).names, ['Test sold']);
});

test('hands out avatars for sale only to their buyers and their seller', async () => {
    const avatar = forSale(1, 'Knight');
    const packagesWith = async (purchases, extra = {}) => {
        const { api } = createHarness(marketRoutes([avatar], purchases, extra));
        return api.getPackages(api.makeAvatar(avatar.id));
    };
    await assert.rejects(packagesWith([]), error => error.code === 'not_purchased');
    assert.equal((await packagesWith([avatar])).length, 1);
    assert.equal((await packagesWith([], { '/auth/user': { id: avatar.authorId } })).length, 1);
    // Without an answer, nobody has bought it.
    await assert.rejects(packagesWith(500), error => error.status === 500);
    await assert.rejects(packagesWith(429), error => error.code === 'rate_limit');
    // A failure of the server does not mean that there are no bundles.
    const answer = status => createHarness({ [`/avatars/${avatar.id}`]: status }).api;
    for (const [status, code] of [[500, 'http'], [404, 'no_packages']]) {
        const api = answer(status);
        await assert.rejects(api.getPackages(api.makeAvatar(avatar.id)), error => error.code === code);
    }
    // Other avatars need no purchase, and no request for the purchases.
    const free = createHarness(avatarRoutes([avatarOf(2, 'Free')]));
    assert.equal((await free.api.getPackages(free.api.makeAvatar(`avtr_${uuid(2)}`))).length, 1);
    assert.equal(free.requests.length, 1);
});

test('finds private worlds, and any world by its URL', async () => {
    const worldOf = (number, name, extra = {}) => ({
        id: `wrld_${uuid(number)}`, name, authorName: 'Builder', releaseStatus: 'private', tags: [],
        thumbnailImageUrl: 'https://api.vrchat.cloud/api/1/image/x/1/256', created_at: '2025-01-01T00:00:00Z',
        unityPackages: [{ platform: 'standalonewindows', assetUrl: fileUrl(number + 900) }], ...extra,
    });
    const [own, visited, favorite, published, other, deleted] = [
        worldOf(1, 'Test own'), worldOf(2, 'Test visited'), worldOf(3, 'Test favorite'),
        worldOf(4, 'Test public', { releaseStatus: 'public' }), worldOf(5, 'Elsewhere'),
        worldOf(6, 'Test deleted'),
    ];
    const routes = {
        '/worlds': query => query.get('user') === 'me' ? [own, deleted] : 400,
        '/worlds/recent': [visited, published],
        '/worlds/favorites': [favorite, published, { id: '???', name: '???', releaseStatus: 'hidden' }],
    };
    for (const world of [own, visited, favorite, published, other]) routes[`/worlds/${world.id}`] = world;
    routes[`/worlds/${deleted.id}`] = { ...deleted, releaseStatus: 'hidden' };
    const harness = createHarness(routes);
    const catalog = harness.api.createListedCatalog(harness.api.PRIVATE_WORLDS);
    const found = await searchAvatars(harness, 'test', {}, catalog);
    assert.deepEqual(found.names, ['Test favorite', 'Test own', 'Test visited']);
    assert.equal(found.view.hits[1].entry.url, `https://vrchat.com/home/world/${own.id}`);
    // VRChat may refuse to search for private worlds. That is no error of the user.
    assert.equal(found.error, null);
    const nothing = await searchAvatars(harness, 'nowhere', {}, catalog);
    assert.ok(!nothing.view.error);
    assert.match(nothing.view.nothing, /does not list the private worlds of other people/);

    for (const [world, name] of [[published, 'Test public'], [other, 'Elsewhere']]) {
        const address = `https://vrchat.com/home/world/${world.id}/info`;
        assert.deepEqual((await searchAvatars(harness, address, {}, catalog)).names, [name]);
    }
    assert.deepEqual((await searchAvatars(harness, 'public', {}, catalog)).names, []);
    const gone = await searchAvatars(harness, deleted.id, {}, catalog);
    assert.match(gone.view.nothing, /it was deleted/);
});

test('asks the community database only after the user has agreed', async () => {
    const community = 'https://paw-api.amelia.fun/vrcx_search';
    const [listed, removed, unlisted] = [
        avatarOf(1, 'Community cat'), avatarOf(2, 'Community dog'), avatarOf(3, 'Community bird'),
    ];
    const answer = [listed, { ...removed }, { ...unlisted, releaseStatus: 'private' }];
    const routes = avatarRoutes([listed, unlisted], {
        answers: { [community]: answer, [`/avatars/${removed.id}`]: 404 },
    });
    const isAsked = ({ requests }) => requests.some(request => request.startsWith(community));

    const without = createHarness(routes);
    assert.deepEqual((await searchAvatars(without, 'community')).names, []);
    assert.ok(!isAsked(without));

    const agreed = new Map([['vrcwCommunitySearch', 'on']]);
    const harness = createHarness(routes, agreed);
    // VRChat confirms every hit.
    assert.deepEqual((await searchAvatars(harness, 'community')).names, ['Community cat']);
    assert.ok(harness.requests.includes(`${community}?n=50&search=community`));
    assert.ok(!harness.requests.some(request => request.includes(unlisted.id)));
    // An ID or the profile of an author stays between the user and VRChat.
    const before = harness.requests.length;
    await searchAvatars(harness, `avtr_${uuid(1)}`);
    await searchAvatars(harness, `https://vrchat.com/home/user/usr_${uuid(7)}`);
    assert.ok(!isAsked({ requests: harness.requests.slice(before) }));
    assert.ok(harness.requests.some(request => request.includes(`marketplace=free&releaseStatus=public&metadata=true&sort=relevance&userId=usr_${uuid(7)}`)));

    const broken = createHarness({ ...routes, [community]: 500 }, agreed);
    const { view, error } = await searchAvatars(broken, 'community');
    assert.equal(error, null);
    assert.equal(view.note, 'PAW, the community database, did not answer.');
});

test('adds the items that VRChat lists as props', async () => {
    const listed = (number, name, extra = {}) => ({
        id: `prop_${uuid(number)}`, name, releaseStatus: 'public', _created_at: '2025-01-01T00:00:00Z', ...extra,
    });
    const { api } = createHarness({
        '/inventory': inventory(item(1, 'Mug', 'prop', { ...prop(1), propKind: 1 })),
        '/props': query => Number(query.get('offset')) ? [] : [
            listed(1, 'Mug'), listed(2, 'Lamp'), listed(3, 'Deleted lamp', { releaseStatus: 'hidden' }),
        ],
    });
    const catalog = api.createCatalog();
    await catalog.loadLists();
    assert.deepEqual(names(api, catalog, '', { order: 'ascending' }), ['1 Lamp', '1 Mug']);
    // The inventory knows more about its own items.
    assert.deepEqual(titles(api, catalog, '', { category: 'companion' }), ['Mug']);
});
