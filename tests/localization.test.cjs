'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
const scriptPath = path.join(root, 'vrcwDownloader.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const injectionPoint = '    // Controls';
assert.ok(source.includes(injectionPoint), 'test injection point missing');

const instrumented = source.replace(injectionPoint, `    globalThis.__VRCW_TEST_API__ = {
        humanError,
        messages: MESSAGES,
        makeAsset,
        findPreloadLimit,
        queuePreload,
        requestJson,
        specs: ASSET_TYPES,
        text,
        VrcwError,
    };
    return;

${injectionPoint}`);

const localeFolders = ['en', 'ja', 'zh_CN', 'ru'];

function load(languages, overrides = {}) {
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
        location: { origin: 'https://vrchat.com', pathname: '/' },
        navigator: { languages },
        setTimeout,
        ...overrides,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return context.__VRCW_TEST_API__;
}

test('follows the browser language order and falls back to English', () => {
    const cases = [
        [['ja'], 'ja'],
        [['ja-JP', 'en-US'], 'ja'],
        [['zh-CN'], 'zh-CN'],
        [['zh-TW'], 'zh-CN'],
        [['ru-RU'], 'ru'],
        [['en-US', 'ja'], 'en'],
        [['fr-FR', 'ru', 'en'], 'ru'],
        [['fr-FR'], 'en'],
        [['constructor'], 'en'],
        [[], 'en'],
        [undefined, 'en'],
    ];
    for (const [languages, expected] of cases) {
        assert.equal(load(languages).text.languageTag, expected, JSON.stringify(languages));
    }
});

test('every language defines every message', () => {
    const { messages } = load(['en']);
    assert.deepEqual(Object.keys(messages), ['en', 'ja', 'zh', 'ru']);
    const english = messages.en;
    const probe = (value, ...args) => typeof value === 'function' ? value(...args) : value;

    for (const [locale, table] of Object.entries(messages)) {
        assert.deepEqual(Object.keys(table), Object.keys(english), locale);
        for (const [key, value] of Object.entries(table)) {
            const label = `${locale}.${key}`;
            assert.equal(typeof value, typeof english[key], label);
            if (typeof value === 'function') {
                assert.equal(value.length, english[key].length, label);
                const result = probe(value, 'first', 'second');
                assert.match(result, value.length ? /first/i : /./, label);
                if (value.length > 1) assert.match(result, /second/, label);
                assert.doesNotMatch(result, /undefined|\[object/, label);
            } else if (typeof value === 'object') {
                assert.deepEqual(Object.keys(value), Object.keys(english[key]), label);
                assert.ok(Object.values(value).every(Boolean), label);
            } else {
                assert.ok(value.trim(), label);
            }
        }
    }
});

test('shows errors in the browser language with the matching asset name', () => {
    const { humanError, makeAsset, specs, VrcwError } = load(['ja-JP']);
    const hidden = asset => humanError(new VrcwError('bundle_url_unavailable', '', {
        details: { asset, platform: 'android' },
    })).full;
    const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    assert.match(hidden(makeAsset(specs.world, `wrld_${id}`)), /^このワールドには.*Android版.*アップロードしたアカウント/);
    // Uploading is unrelated to inventory items, so the hint is left out.
    assert.match(hidden(makeAsset(specs.prop, `prop_${id}`)), /^このアイテムには.*公開していません。$/);
    // Whatever no other text fits.
    for (const error of [new VrcwError('download_failed', ''), new VrcwError('http', '', { status: 500 }), new TypeError(), undefined]) {
        assert.deepEqual({ ...humanError(error) }, { short: 'エラー(114514)', full: 'エラー(114514)' });
    }
    assert.notEqual(humanError(new VrcwError('timeout', '')).short, 'エラー(114514)');
});

test('extension popup and description are translated consistently', () => {
    const manifest = JSON.parse(read('src/manifest.json'));
    assert.equal(manifest.default_locale, 'en');
    assert.deepEqual(fs.readdirSync(path.join(root, 'src', '_locales')).sort(), [...localeFolders].sort());

    const english = JSON.parse(read('src/_locales/en/messages.json'));
    const popupHtml = read('src/popup.html');
    const popupKeys = [...popupHtml.matchAll(/data-i18n="([^"]+)">([^<]+)</g)];
    assert.equal(popupKeys.length, 8);
    for (const [, key, content] of popupKeys) assert.equal(content, english[key].message);
    const updateScript = read('src/update.js');
    for (const [, key] of updateScript.matchAll(/'(update[A-Z]\w+)'/g)) assert.ok(english[key], key);
    assert.ok(english[read('src/update.html').match(/data-i18n="([^"]+)"/)[1]]);

    for (const folder of localeFolders) {
        const messages = JSON.parse(read(`src/_locales/${folder}/messages.json`));
        assert.deepEqual(Object.keys(messages), Object.keys(english), folder);
        for (const [key, { message }] of Object.entries(messages)) assert.ok(message.trim(), `${folder}.${key}`);
        // Browser stores and Chromium limit the description to 132 characters.
        assert.ok(messages.extensionDescription.message.length <= 132, folder);
        assert.match(read('src/i18n.js'), new RegExp(`'${folder}'`));
        // The update page fills these in.
        const names = message => (message.match(/\{\w+\}/g) || []).sort();
        for (const key of Object.keys(english)) assert.deepEqual(names(messages[key].message), names(english[key].message), `${folder}.${key}`);
    }
});

test('loads card sizes two at a time and pauses after a rate limit', async () => {
    let status = 429;
    const timers = [];
    const api = load(['en'], {
        clearTimeout() {},
        setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; },
        async fetch() { return { ok: status === 200, status, async json() { return {}; } }; },
        performance: { getEntriesByType: () => [{ name: 'https://vrchat.com/api/1/auth', nextHopProtocol: 'http/1.1' }] },
    });
    const settle = () => new Promise(resolve => setImmediate(resolve));

    const started = [];
    const finish = [];
    const load3 = name => () => new Promise(resolve => {
        started.push(name);
        finish.push(resolve);
    });
    for (const name of ['a', 'b', 'c']) api.queuePreload(name, load3(name));
    await settle();
    assert.deepEqual(started, ['a', 'b']);
    finish[0]();
    await settle();
    assert.deepEqual(started, ['a', 'b', 'c']);
    finish.forEach(resolve => resolve());
    await settle();

    await assert.rejects(api.requestJson('https://vrchat.com/api/1/test'), error => error?.status === 429);
    timers.length = 0;
    api.queuePreload('d', load3('d'));
    await settle();
    assert.deepEqual(started, ['a', 'b', 'c']);
    assert.equal(timers.length, 1);
    assert.ok(timers[0].delay > 50_000 && timers[0].delay <= 60_000);
});

test('sends nothing to VRChat until a rate limit has ended', async () => {
    let now = 1_800_000_000_000;
    let retryAfter = null;
    let requests = 0;
    class Clock extends Date { static now() { return now; } }
    const api = load(['ja'], {
        Date: Clock,
        async fetch() {
            requests++;
            return { ok: false, status: 429, headers: { get: name => name === 'Retry-After' ? retryAfter : null } };
        },
    });
    const isRefused = async (path = 'test') => {
        const before = requests;
        await assert.rejects(api.requestJson(path), error => error?.status === 429);
        return requests - before;
    };
    assert.equal(await isRefused(), 1);
    now += 59_999;
    assert.equal(await isRefused(), 0);
    // Other hosts have nothing to do with it.
    assert.equal(await isRefused('https://example.com/'), 1);
    now += 1;
    // VRChat may ask for more time, but a shorter one does not count.
    retryAfter = '90';
    assert.equal(await isRefused(), 1);
    now += 89_999;
    assert.equal(await isRefused(), 0);
    now += 1;
    retryAfter = '5';
    assert.equal(await isRefused(), 1);
    now += 59_999;
    assert.equal(await isRefused(), 0);

    assert.equal(api.humanError(new api.VrcwError('rate_limit', '')).full, '過剰アクセスです（429）');
    assert.equal(api.text.rateLeft(45), '残り時間 45秒');
    assert.equal(api.text.rateUntil('14:31:10'), 'アクセス可能時間 14:31:10');
});

test('loads more card sizes at once over HTTP/2 and HTTP/3, until a rate limit', async () => {
    for (const nextHopProtocol of ['h2', 'h3']) {
        const api = load(['en'], {
            clearTimeout() {},
            setTimeout() { return 1; },
            async fetch() { return { ok: false, status: 429 }; },
            // Other hosts say nothing about VRChat.
            performance: { getEntriesByType: () => [
                { name: 'https://example.com/', nextHopProtocol: 'http/1.1' },
                { name: 'https://vrchat.com/api/1/auth/user', nextHopProtocol },
            ] },
        });
        const settle = () => new Promise(resolve => setImmediate(resolve));
        const started = [];
        const wait = name => () => new Promise(() => { started.push(name); });
        for (const name of 'abcdef') api.queuePreload(name, wait(name));
        await settle();
        assert.deepEqual(started, ['a', 'b', 'c', 'd']);
        assert.equal(api.findPreloadLimit(), 4);
        await assert.rejects(api.requestJson('https://vrchat.com/api/1/test'));
        assert.equal(api.findPreloadLimit(), 2);
    }
    const other = load(['en'], { performance: { getEntriesByType: () => [
        { name: 'https://example.com/', nextHopProtocol: 'h2' },
        { name: 'https://vrchat.com/api/1/auth/user', nextHopProtocol: 'http/1.1' },
    ] } });
    assert.equal(other.findPreloadLimit(), 2);
});
