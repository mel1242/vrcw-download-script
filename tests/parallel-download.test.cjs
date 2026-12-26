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
        downloadBundle, makeAsset, specs: ASSET_TYPES,
    };
    return;

${injectionPoint}`);

const MB = 1024 * 1024;
const FILE_URL = 'https://vrchat.com/api/1/file/file_aaaaaaaa-2222-4333-8444-555555555555/7/file';
const PLACE = 'https://files.vrchat.cloud/place?Signature=x';
const worldId = 'wrld_aaaaaaaa-2222-4333-8444-555555555555';
const makeFile = size => Buffer.from(Uint8Array.from({ length: size }, (_, index) => (index * 7 + (index >> 12)) & 255));

// A stand-in for VRChat's file host. answer() can change or refuse a request.
function createHost(file, answer = () => ({})) {
    const host = { requests: [], running: 0, mostAtOnce: 0 };
    host.read = async (url, range) => {
        const [from, to] = range ? range.match(/\d+/g).map(Number) : [0, file.length - 1];
        const request = { url, range, from };
        host.requests.push(request);
        host.mostAtOnce = Math.max(host.mostAtOnce, ++host.running);
        await new Promise(resolve => setImmediate(resolve));
        host.running--;
        const body = file.subarray(from, Math.min(to + 1, file.length));
        return {
            status: range ? 206 : 200, body, etag: '"one"', total: file.length,
            ...answer(request, host.requests.filter(other => other.range === range).length),
        };
    };
    return host;
}

function createContext(globals) {
    const saved = [];
    const context = {
        AbortSignal, Blob,
        Event: class Event {},
        URL: Object.assign(class extends URL {}, {
            createObjectURL(blob) { saved.push(blob); return 'blob:x'; },
            revokeObjectURL() {},
        }),
        clearTimeout,
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            body: { append() {} },
            createElement() { return { click() { saved.push(this.download); }, remove() {} }; },
            dispatchEvent() {}, getElementById() { return null; }, head: { appendChild() {} },
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout(callback, delay) { const timer = setTimeout(callback, delay); timer.unref(); return timer; },
        async fetch() { return { ok: true, status: 200, async json() { return {}; } }; },
        ...globals,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, saved };
}

async function download({ api, saved }) {
    const progress = [];
    const asset = api.makeAsset(api.specs.world, worldId);
    let result = null;
    let error = null;
    try {
        result = await api.downloadBundle({ url: FILE_URL, version: 7 }, asset, 'standalonewindows', value => progress.push(value));
    } catch (reason) {
        error = reason;
    }
    const blob = saved.find(value => value instanceof Blob);
    return { result, error, progress, saved, file: blob && Buffer.from(await blob.arrayBuffer()) };
}

function withTampermonkey(host) {
    return createContext({
        GM_xmlhttpRequest(options) {
            host.read(options.url, options.headers?.Range).then(({ status, body, etag, total, error }) => {
                if (error) return options.onerror({ error });
                options.onprogress({ loaded: body.length, total: body.length });
                return options.onload({
                    status, response: new Blob([body]), finalUrl: PLACE,
                    responseHeaders: `ETag: ${etag}\r\ncontent-range: bytes 0-1/${total}\r\n`,
                });
            });
        },
    });
}

test('Tampermonkey loads a large file in parts, and asks VRChat only once', async () => {
    const file = makeFile(20 * MB + 123);
    const host = createHost(file);
    const { result, progress, saved, file: received } = await download(withTampermonkey(host));
    assert.equal(result.state, 'complete');
    assert.ok(received.equals(file));
    assert.equal(saved.at(-1), `${worldId}_PC_v7.vrcw`);
    assert.equal(host.requests.length, 17);
    assert.deepEqual(host.requests.map(({ url }) => url), [FILE_URL, ...Array(16).fill(PLACE)]);
    assert.equal(host.mostAtOnce, 8);
    assert.equal(progress.at(-1), 100);
    assert.deepEqual(progress, [...progress].sort((left, right) => left - right));
});

test('a small file takes one request', async () => {
    for (const size of [500, MB]) {
        const file = makeFile(size);
        const host = createHost(file);
        assert.ok((await download(withTampermonkey(host))).file.equals(file));
        assert.equal(host.requests.length, 1);
    }
    const file = makeFile(MB + 1);
    const host = createHost(file);
    assert.ok((await download(withTampermonkey(host))).file.equals(file));
    assert.deepEqual(host.requests.map(({ range }) => range), [`bytes=0-${MB - 1}`, `bytes=${MB}-${MB}`]);
});

test('a server without ranges sends the whole file at once', async () => {
    const file = makeFile(3 * MB);
    const host = createHost(file, () => ({ status: 200, body: file }));
    const { file: received } = await download(withTampermonkey(host));
    assert.ok(received.equals(file));
    assert.equal(host.requests.length, 1);
});

test('a lost connection repeats only that part', async () => {
    const file = makeFile(5 * MB);
    const host = createHost(file, ({ from }, attempt) => (from === 2 * MB && attempt < 3 ? { error: 'lost' } : {}));
    const { file: received } = await download(withTampermonkey(host));
    assert.ok(received.equals(file));
    assert.equal(host.requests.length, 1 + 4 + 2);
});

test('parts that do not fit together are replaced by the whole file', async () => {
    const file = makeFile(5 * MB);
    for (const problem of [{ etag: '"two"' }, { status: 200 }, { status: 403 }, { body: Buffer.alloc(5) }, { error: 'lost' }]) {
        const host = createHost(file, ({ from }) => (from === 3 * MB ? problem : {}));
        const { file: received, result } = await download(withTampermonkey(host));
        assert.equal(result.state, 'complete');
        assert.ok(received.equals(file), JSON.stringify(problem));
        assert.deepEqual([host.requests.at(-1).url, host.requests.at(-1).range], [FILE_URL, undefined]);
        // Only a lost connection is worth another try.
        const tries = host.requests.filter(({ from }) => from === 3 * MB).length;
        assert.equal(tries, problem.error ? 3 : 1, JSON.stringify(problem));
    }
});

test('a refusal of the first part is final', async () => {
    const host = createHost(makeFile(5 * MB), () => ({ status: 403 }));
    const { error, saved } = await download(withTampermonkey(host));
    assert.equal(error.status, 403);
    assert.equal(host.requests.length, 1);
    assert.deepEqual(saved, []);
});

function withExtension(host, { origin = 'moz-extension://x/', isWanted = true, makeBlob = body => new Blob([body]) } = {}) {
    const messages = [];
    const listeners = new Set();
    const runtime = {
        id: 'x',
        getURL: file => origin + file,
        onMessage: { addListener: listener => listeners.add(listener), removeListener: listener => listeners.delete(listener) },
        sendMessage(message, answer) {
            messages.push(message);
            if (message.type === 'VRCHAT_ASSET_PART') {
                host.read(message.url, `bytes=${message.from}-${message.to}`).then(({ body, status, ...rest }) =>
                    answer(status < 300 ? { ok: true, status, blob: makeBlob(body, message), ...rest } : { ok: false, status }));
                return;
            }
            answer({ ok: true });
            setImmediate(() => listeners.forEach(listener =>
                listener({ type: 'VRCW_DOWNLOAD_STATUS', requestId: message.requestId, state: 'complete' })));
        },
    };
    const storage = { local: { async get() { return isWanted ? { parallelDownloads: true } : {}; } } };
    return { ...createContext({ chrome: { runtime, storage } }), messages };
}

test('the Firefox extension loads parts only if the user has switched it on', async () => {
    const file = makeFile(6 * MB);
    const wanted = withExtension(createHost(file));
    const done = await download(wanted);
    assert.ok(done.file.equals(file));
    assert.equal(done.progress.at(-1), 100);
    assert.ok(wanted.messages.every(({ type }) => type === 'VRCHAT_ASSET_PART'));

    for (const options of [{ isWanted: false }, { origin: 'chrome-extension://x/' }]) {
        const host = createHost(file);
        const context = withExtension(host, options);
        assert.equal((await download(context)).result.state, 'complete');
        assert.deepEqual(context.messages.map(({ type }) => type), ['VRCHAT_ASSET_DOWNLOAD']);
        assert.equal(host.requests.length, 0);
    }
});

// As seen in Firefox: the size stays, the data does not.
test('parts whose data disappears never end up in the file', async () => {
    const file = makeFile(10 * MB);
    const fading = body => {
        let isGone = false;
        setTimeout(() => { isGone = true; }, 5);
        return { size: body.length, type: '', arrayBuffer: async () => (isGone ? new ArrayBuffer(0) : Uint8Array.from(body).buffer) };
    };
    assert.ok((await download(withExtension(createHost(file), { makeBlob: fading }))).file.equals(file));

    const gone = body => ({ size: body.length, type: '', arrayBuffer: async () => new ArrayBuffer(0) });
    const tries = new Map();
    const goneOnce = (body, { from }) => {
        tries.set(from, (tries.get(from) || 0) + 1);
        return from === 3 * MB && tries.get(from) === 1 ? gone(body) : new Blob([body]);
    };
    assert.ok((await download(withExtension(createHost(file), { makeBlob: goneOnce }))).file.equals(file));
    assert.equal(tries.get(3 * MB), 2);

    for (const lost of [0, 3 * MB]) {
        const context = withExtension(createHost(file), {
            makeBlob: (body, { from }) => (from === lost ? gone(body) : new Blob([body])),
        });
        assert.equal((await download(context)).result.state, 'complete');
        assert.deepEqual(context.saved, []);
        assert.equal(context.messages.at(-1).type, 'VRCHAT_ASSET_DOWNLOAD');
    }
});

test('the browser takes over when the Firefox extension cannot load the parts', async () => {
    const context = withExtension(createHost(makeFile(6 * MB), () => ({ status: 403 })));
    const { result, saved } = await download(context);
    assert.equal(result.state, 'complete');
    assert.equal(context.messages.at(-1).type, 'VRCHAT_ASSET_DOWNLOAD');
    assert.deepEqual(saved, []);
});
