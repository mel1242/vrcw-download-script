'use strict';

// The inventory search exists twice: in Rust (wasm/), and in JavaScript for pages that
// forbid WebAssembly. Both have to find the same items in the same order.

const assert = require('node:assert/strict');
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
        createSearchIndex,
        loadRustSearch,
        searchableTag,
        searchableText,
        searchEntries,
    };
    return;

${injectionPoint}`);

function load(globals = {}) {
    const context = {
        AbortSignal, TextEncoder, URL, atob,
        Event: class Event {},
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: { dispatchEvent() {}, getElementById() { return null; }, head: { appendChild() {} }, createElement() { return {}; } },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        ...globals,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return context.__VRCW_TEST_API__;
}

const api = load();
const CATEGORIES = ['prop', 'emoji', 'sticker', 'droneskin'];
const WORDS = ['Fox', 'fOxglove', 'ｗｉｄｅ', '狐', 'ネオン', 'Straße', '🦊', '🦊🐺', 'a', 'É', 'e\u0301', 'Lantern', 'x_y', '#1', '%', 'lan'];

// The same numbers in every run, so that a failure can be repeated.
function createRandom(seed) {
    return limit => {
        seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
        return seed % limit;
    };
}

function makeEntry(number, random) {
    const pick = count => Array.from({ length: count }, () => WORDS[random(WORDS.length)]);
    const name = pick(random(5)).join(random(4) ? ' ' : '');
    return {
        name,
        title: api.searchableText(name),
        id: `prop_${String(number).padStart(8, '0')}-2222-4333-8444-${String(random(1e6)).padStart(12, '0')}`,
        aliases: Array.from({ length: random(3) }, (_, index) => `inv${index}_${number}`),
        tagTexts: [...pick(random(4)), 'Item'].map(api.searchableTag),
        category: CATEGORIES[random(CATEGORIES.length)],
        createdAt: random(5) && 1.6e12 + random(50),
    };
}

const QUERIES = [
    '', ' ', 'f', 'fox', 'FOX', 'foxglove', 'glove', 'ox', 'wide', 'ｆｏｘ', '狐', 'ネオ', 'オン', 'ß', '🦊', '🐺', 'é', 'lan',
    'lantern', 'tern', 'lantern fox', '#', '##', '#lan', '#item', 'item', 'x_y', 'x y', '%', '#1', '1', '22', '222', 'prop_',
    'prop_00000007', '-2222-4333-8444-', 'inv0_3', 'inv0_', 'inv1_12', 'zzz', 'q'.repeat(400), 'fox '.repeat(100),
];

function outcome(hits) {
    return Array.from(hits, ({ entry, rank }) => `${rank} ${entry.id}`);
}

function compareAll(entries, indexes) {
    for (const query of [...QUERIES, [...entries.values()].at(-1).id, [...entries.values()][0].title]) {
        for (const order of ['match', 'newest', 'oldest', 'ascending', 'descending']) {
            const expected = outcome(api.searchEntries(entries.values(), query, { order }));
            for (const [name, index] of indexes) {
                assert.deepEqual(outcome(index.search(query, { order })), expected, `${name}: ${order} "${query}"`);
            }
        }
        const [rust, script] = indexes.map(([, index]) => outcome(index.search(query, { category: 'emoji' })));
        assert.deepEqual(rust, script);
    }
}

test('the Rust search finds the same as the one in JavaScript, also while items arrive', async () => {
    const random = createRandom(7);
    const entries = new Map();
    assert.ok(await api.loadRustSearch(), 'the module does not start');
    const indexes = [
        ['Rust', api.createSearchIndex(entries)],
        ['JavaScript', api.createSearchIndex(entries, Promise.resolve(null))],
    ];
    // The user can be faster than the module.
    entries.set(0, makeEntry(0, random));
    compareAll(entries, indexes);
    await indexes[0][1].ready;
    for (const size of [1, 40, 400]) {
        while (entries.size < size) entries.set(entries.size, makeEntry(entries.size, random));
        compareAll(entries, indexes);
    }
    // An item turns up again under another ID.
    const known = entries.get(12);
    known.aliases = [...known.aliases, 'invt_again'];
    for (const [name, index] of indexes) {
        index.changed(known);
        assert.deepEqual(outcome(index.search('invt_again')), [`0 ${known.id}`], name);
    }
    compareAll(entries, indexes);
});

test('a text with the separator leaves the search to JavaScript', async () => {
    const entries = new Map([[1, makeEntry(1, createRandom(1))], [2, { ...makeEntry(2, createRandom(2)), title: 'a\0b' }]]);
    assert.equal((await api.loadRustSearch()).add([...entries.values()], 0), false);
    const index = api.createSearchIndex(entries);
    await index.ready;
    assert.deepEqual(outcome(index.search('b')), outcome(api.searchEntries(entries.values(), 'b')));
    assert.equal(index.search('a\0b').length, 1);
});

test('the memory of the Rust search grows with the inventory', async () => {
    const random = createRandom(3);
    const entries = new Map();
    const index = api.createSearchIndex(entries);
    await index.ready;
    for (const size of [3000, 9000]) {
        while (entries.size < size) entries.set(entries.size, makeEntry(entries.size, random));
        for (const query of ['fox', '🦊', 'prop_00002', 'zzz']) {
            assert.deepEqual(outcome(index.search(query)), outcome(api.searchEntries(entries.values(), query)), query);
        }
    }
});

test('the search works where WebAssembly is forbidden or missing', async () => {
    const instantiate = async () => { throw new EvalError('Refused by the Content Security Policy'); };
    for (const WebAssembly of [{ instantiate }, undefined]) {
        const other = load({ WebAssembly });
        assert.equal(await other.loadRustSearch(), null);
        const index = other.createSearchIndex(new Map([[1, makeEntry(1, createRandom(1))]]));
        await index.ready;
        assert.equal(index.search('prop_').length, 1);
    }
});

test('the extensions have the module as a file, not as encoded text', async () => {
    const [, encoded] = source.match(/const SEARCH_MODULE = '([^']+)'/);
    for (const browser of ['chrome', 'edge', 'firefox', 'opera', 'mv2']) {
        const file = fs.readFileSync(path.join(root, browser, 'search.wasm'));
        assert.ok(file.equals(Buffer.from(encoded, 'base64')), browser);
        const content = fs.readFileSync(path.join(root, browser, 'content.js'), 'utf8');
        assert.equal(content, source.replace(encoded, ''), browser);
        assert.doesNotMatch(content, /[A-Za-z0-9+/]{120}/, `encoded text in ${browser}`);
        const context = {
            AbortSignal, TextEncoder, URL, atob,
            chrome: { runtime: {
                id: 'x',
                sendMessage: ({ type }, answer) => answer({ ok: type === 'VRCHAT_ASSET_SEARCH_MODULE', bytes: [...file] }),
            } },
            Event: class Event {},
            console: { debug() {} },
            document: { dispatchEvent() {}, getElementById() { return null; }, head: { appendChild() {} }, createElement() { return {}; } },
            location: { origin: 'https://vrchat.com', pathname: '/' },
        };
        vm.runInNewContext(content.replace(injectionPoint, 'globalThis.load = loadRustSearch; return;\n' + injectionPoint), context);
        assert.ok(await context.load(), browser);
    }
});

test('the userscript holds a module with the needed functions and no imports', () => {
    const [, encoded] = source.match(/const SEARCH_MODULE = '([^']+)'/);
    const module = new WebAssembly.Module(Buffer.from(encoded, 'base64'));
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const names = WebAssembly.Module.exports(module).map(({ name }) => name);
    for (const name of ['add', 'memory', 'rank', 'start']) assert.ok(names.includes(name), name);
    assert.ok(encoded.length < 8000, 'the module has grown a lot');
});
