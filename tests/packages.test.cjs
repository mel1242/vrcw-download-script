'use strict';

const assert = require('node:assert/strict');
const { createHash, createPublicKey, generateKeyPairSync, verify } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const {
    BROWSERS, FOLDER_ONLY, STORE_NAME, buildFiles, createNex, createZip, differences, toStoreFiles,
} = require('../tools/build.cjs');
const root = path.join(__dirname, '..');
const manifestOf = browser => JSON.parse(buildFiles(browser).get('manifest.json'));

test('every browser folder matches the shared sources', () => {
    assert.deepEqual(Object.keys(BROWSERS).sort(), ['chrome', 'edge', 'firefox', 'mv2', 'opera']);
    for (const browser of Object.keys(BROWSERS)) {
        assert.deepEqual(differences(browser, buildFiles(browser)), { changed: [], extra: [] },
            `${browser}/ is out of date; run "npm run build"`);
    }
});

test('the userscript stays in the root and is the extension content script', () => {
    const userscript = fs.readFileSync(path.join(root, 'vrcwDownloader.user.js'));
    for (const browser of Object.keys(BROWSERS)) {
        // Except for the compiled search, which tests/search-module.test.cjs checks.
        const [, encoded] = String(userscript).match(/const SEARCH_MODULE = '([^']+)'/);
        assert.equal(String(buildFiles(browser).get('content.js')), String(userscript).replace(encoded, ''), browser);
    }
    // Tampermonkey needs these grants for the same features as the extensions.
    const header = userscript.toString().split('// ==/UserScript==')[0];
    for (const line of [
        '@grant        GM_download', '@grant        GM_xmlhttpRequest',
        '@connect      vrchat.com', '@connect      vrchat.cloud',
    ]) assert.ok(header.includes(`// ${line}\n`), line);
});

test('each manifest uses the background type its browser supports', () => {
    for (const browser of ['chrome', 'edge', 'opera']) {
        const manifest = manifestOf(browser);
        assert.deepEqual(manifest.background, { service_worker: 'background.js' }, browser);
        assert.equal('browser_specific_settings' in manifest, false, browser);
    }
    const firefox = manifestOf('firefox');
    assert.deepEqual(firefox.background, { scripts: ['background.js'] });
    assert.match(firefox.browser_specific_settings.gecko.id, /^[a-z0-9._-]+@[a-z0-9._-]+$/i);
    assert.deepEqual(firefox.browser_specific_settings.gecko.data_collection_permissions, { required: ['none'] });
});

test('only the Opera manifest leaves out "world", which its store refuses', () => {
    for (const browser of ['chrome', 'edge', 'firefox']) {
        assert.deepEqual(manifestOf(browser).content_scripts[1].world, 'MAIN', browser);
    }
    assert.deepEqual(manifestOf('opera').content_scripts, manifestOf('chrome').content_scripts.slice(0, 1));
});

test('the Manifest V2 package has the same rights and scripts as the others', () => {
    const v3 = manifestOf('chrome');
    const v2 = manifestOf('mv2');
    assert.equal(v2.manifest_version, 2);
    assert.deepEqual(v2.permissions, [...v3.permissions.filter(name => name !== 'scripting'), ...v3.host_permissions]);
    assert.deepEqual(v2.browser_action, v3.action);
    assert.deepEqual(v2.content_scripts, v3.content_scripts.map(({ world, ...script }) => script));
    // storage.session lives in the background page, so that page must stay open.
    assert.deepEqual(v2.background, { scripts: ['compat.js', 'background.js'], persistent: true });
    for (const key of ['action', 'host_permissions']) assert.equal(key in v2, false, key);

    const files = buildFiles('mv2');
    const added = [];
    vm.runInNewContext(files.get('card-ids.js').toString(), {
        document: {
            createElement: () => ({ remove() {} }),
            documentElement: { append: script => added.push(script.textContent) },
        },
    });
    assert.deepEqual(added, [buildFiles('chrome').get('card-ids.js').toString()]);
    const scripts = [...files.get('update.html').toString().matchAll(/<script src="([^"]+)">/g)].map(match => match[1]);
    assert.deepEqual(scripts, ['compat.js', 'i18n.js', 'update.js']);
});

test('the Manifest V2 replacements behave like the Chrome APIs', async () => {
    const injected = [];
    const runtime = {};
    const backgroundChrome = {
        extension: {}, runtime, storage: {},
        tabs: {
            executeScript(tabId, details, done) {
                injected.push([tabId, details.file]);
                runtime.lastError = tabId === 1 ? undefined : { message: 'No tab' };
                done();
            },
        },
    };
    const load = (chrome, page, background) => {
        chrome.extension.getBackgroundPage = () => background;
        vm.runInNewContext(fs.readFileSync(path.join(root, 'src-mv2', 'compat.js'), 'utf8'), {
            chrome, structuredClone, window: page,
        });
    };
    const background = { chrome: backgroundChrome };
    load(backgroundChrome, background, background);
    const { session } = backgroundChrome.storage;
    const plain = value => JSON.parse(JSON.stringify(value));
    const record = { tabId: 4 };
    await session.set({ a: record, b: true });
    record.tabId = 5;
    assert.deepEqual(plain(await session.get('a')), { a: { tabId: 4 } });
    assert.deepEqual(plain(await session.get('missing')), {});
    await session.remove('a');
    assert.deepEqual(plain(await session.get(null)), { b: true });

    // The update page sees the values of the background page.
    const pageChrome = { extension: {}, runtime: {}, storage: {}, tabs: {} };
    load(pageChrome, { chrome: pageChrome }, background);
    assert.equal(pageChrome.storage.session, session);

    const { executeScript } = backgroundChrome.scripting;
    await executeScript({ target: { tabId: 1 }, files: ['x.js', 'y.js'], world: 'ISOLATED' });
    assert.deepEqual(injected, [[1, 'x.js'], [1, 'y.js']]);
    await assert.rejects(executeScript({ target: { tabId: 2 }, files: ['x.js'] }), /No tab/);
});

test('every package requires Chromium 150 or Firefox 150', () => {
    assert.equal(manifestOf('chrome').minimum_chrome_version, '150');
    assert.equal(manifestOf('edge').minimum_chrome_version, '150');
    assert.equal(manifestOf('mv2').minimum_chrome_version, '150');
    // Opera and Opera GX 134 are the first versions built on Chromium 150.
    assert.equal(manifestOf('opera').minimum_opera_version, '134');
    assert.equal(manifestOf('firefox').browser_specific_settings.gecko.strict_min_version, '150.0');
});

function pngSize(content) {
    assert.equal(content.toString('latin1', 1, 4), 'PNG');
    return [content.readUInt32BE(16), content.readUInt32BE(20)];
}

test('every browser and Tampermonkey have their own icon in the declared sizes', () => {
    const largest = new Set();
    for (const browser of Object.keys(BROWSERS)) {
        const files = buildFiles(browser);
        const { action, browser_action, icons } = manifestOf(browser);
        for (const [size, name] of [...Object.entries(icons), ...Object.entries((action || browser_action).default_icon)]) {
            assert.deepEqual(pngSize(files.get(name)), [Number(size), Number(size)], `${browser}/${name}`);
        }
        largest.add(files.get(icons[128]).toString('base64'));
    }
    // The Manifest V2 package shares the icon of Chrome.
    assert.equal(largest.size, Object.keys(BROWSERS).length - 1);

    const icon = fs.readFileSync(path.join(root, 'vrcwDownloader.user.js'), 'utf8').match(/^\/\/ @icon\s+(\S+)$/m)[1];
    const base = 'https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/';
    assert.ok(icon.startsWith(base));
    assert.deepEqual(pngSize(fs.readFileSync(path.join(root, icon.slice(base.length)))), [128, 128]);
});

test('store images have the sizes in their names', () => {
    const directory = path.join(root, 'icons', 'store');
    for (const name of fs.readdirSync(directory)) {
        const size = name.match(/-(\d+)x(\d+)\.png$/).slice(1).map(Number);
        assert.deepEqual(pngSize(fs.readFileSync(path.join(directory, name))), size, name);
    }
});

test('packages share their code, and contain every referenced file', () => {
    const chrome = buildFiles('chrome');
    for (const browser of Object.keys(BROWSERS)) {
        const files = buildFiles(browser);
        const own = browser === 'mv2' ? ['card-ids.js', 'compat.js', 'update.html'] : [];
        assert.deepEqual([...files.keys()].filter(name => name !== 'compat.js'), [...chrome.keys()], browser);
        for (const [name, content] of files) {
            if (name === 'manifest.json' || name.startsWith('icons/') || own.includes(name)) continue;
            assert.ok(content.equals(chrome.get(name)), `${browser}/${name}`);
        }
        const manifest = manifestOf(browser);
        const action = manifest.action || manifest.browser_action;
        const referenced = [
            ...Object.values(manifest.icons), ...Object.values(action.default_icon),
            action.default_popup, 'card-ids.js', ...manifest.content_scripts.flatMap(script => script.js),
            ...(manifest.background.scripts || [manifest.background.service_worker]),
        ];
        for (const name of referenced) assert.ok(files.has(name), `${browser}: ${name}`);
    }
});

test('store archives leave out the page that updates a folder', () => {
    const files = buildFiles('chrome');
    for (const name of FOLDER_ONLY) assert.ok(files.has(name), name);
    // Nothing that a store package contains may need the page.
    const manifest = files.get('manifest.json').toString();
    for (const name of FOLDER_ONLY) assert.equal(manifest.includes(name), false, name);
    assert.match(files.get('background.js').toString(), /isUnpacked && isNewer/);
});

test('store archives differ from the folders only in their name and the update page', () => {
    assert.equal(STORE_NAME, 'PROPS&VRCW DL');
    for (const browser of ['chrome', 'edge', 'opera', 'firefox']) {
        const folder = buildFiles(browser);
        const store = toStoreFiles(folder);
        assert.deepEqual([...store.keys()], [...folder.keys()].filter(name => !FOLDER_ONLY.includes(name)), browser);
        for (const [name, content] of store) {
            if (name !== 'manifest.json') assert.ok(content.equals(folder.get(name)), `${browser}/${name}`);
        }
        const expected = manifestOf(browser);
        // Versions before this one update a folder only from an extension of the same name.
        assert.equal(expected.name, 'VRChat Authorized Asset Downloader');
        expected.name = STORE_NAME;
        expected.action.default_title = STORE_NAME;
        assert.deepEqual(JSON.parse(store.get('manifest.json')), expected, browser);
    }
});

test('archives are valid, reproducible ZIP files', () => {
    const files = buildFiles('firefox');
    const archive = createZip(files);
    assert.ok(archive.equals(createZip(buildFiles('firefox'))));

    let offset = 0;
    for (const [name, content] of files) {
        assert.equal(archive.readUInt32LE(offset), 0x04034b50);
        const size = archive.readUInt32LE(offset + 18);
        const start = offset + 30 + archive.readUInt16LE(offset + 26);
        assert.equal(archive.toString('utf8', offset + 30, start), name);
        assert.ok(zlib.inflateRawSync(archive.subarray(start, start + size)).equals(content), name);
        offset = start + size;
    }
    assert.equal(archive.readUInt32LE(offset), 0x02014b50);
});

test('the Opera package is a signed CRX3 file around the archive', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const archive = createZip(buildFiles('opera'));
    const nex = createNex(archive, privateKey);
    assert.equal(nex.toString('latin1', 0, 4), 'Cr24');
    assert.equal(nex.readUInt32LE(4), 3);
    const start = 12 + nex.readUInt32LE(8);
    assert.ok(nex.subarray(start).equals(archive));

    // Reads length-delimited protocol buffer fields.
    const fields = buffer => {
        const result = {};
        let offset = 0;
        const varint = () => {
            let value = 0;
            for (let shift = 0; ; shift += 7) {
                const byte = buffer[offset++];
                value += (byte & 127) * 2 ** shift;
                if (byte < 128) return value;
            }
        };
        while (offset < buffer.length) {
            const tag = varint();
            assert.equal(tag % 8, 2);
            const size = varint();
            result[(tag - 2) / 8] = buffer.subarray(offset, offset += size);
        }
        return result;
    };
    const { 2: proof, 10000: signedData } = fields(nex.subarray(12, start));
    const { 1: key, 2: signature } = fields(proof);
    assert.ok(key.equals(publicKey.export({ type: 'spki', format: 'der' })));
    assert.ok(fields(signedData)[1].equals(createHash('sha256').update(key).digest().subarray(0, 16)));
    const length = Buffer.alloc(4);
    length.writeUInt32LE(signedData.length);
    const signed = Buffer.concat([Buffer.from('CRX3 SignedData\0'), length, signedData, archive]);
    assert.ok(verify('sha256', signed, createPublicKey({ key, format: 'der', type: 'spki' }), signature));
});

test('Git ignores the signing key and the packages', () => {
    const ignored = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n');
    for (const line of ['secrets/', '*.pem', 'dist/']) assert.ok(ignored.includes(line), line);
});
