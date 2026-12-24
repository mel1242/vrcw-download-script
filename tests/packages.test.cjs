'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const zlib = require('node:zlib');

const { BROWSERS, FOLDER_ONLY, buildFiles, createZip, differences } = require('../tools/build.cjs');
const root = path.join(__dirname, '..');
const manifestOf = browser => JSON.parse(buildFiles(browser).get('manifest.json'));

test('every browser folder matches the shared sources', () => {
    assert.deepEqual(Object.keys(BROWSERS).sort(), ['chrome', 'edge', 'firefox', 'opera']);
    for (const browser of Object.keys(BROWSERS)) {
        assert.deepEqual(differences(browser, buildFiles(browser)), { changed: [], extra: [] },
            `${browser}/ is out of date; run "npm run build"`);
    }
});

test('the userscript stays in the root and is the extension content script', () => {
    const userscript = fs.readFileSync(path.join(root, 'vrcwDownloader.user.js'));
    for (const browser of Object.keys(BROWSERS)) {
        assert.ok(buildFiles(browser).get('content.js').equals(userscript), browser);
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

test('every package requires Chromium 150 or Firefox 150', () => {
    assert.equal(manifestOf('chrome').minimum_chrome_version, '150');
    assert.equal(manifestOf('edge').minimum_chrome_version, '150');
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
        const { action, icons } = manifestOf(browser);
        for (const [size, name] of [...Object.entries(icons), ...Object.entries(action.default_icon)]) {
            assert.deepEqual(pngSize(files.get(name)), [Number(size), Number(size)], `${browser}/${name}`);
        }
        largest.add(files.get(icons[128]).toString('base64'));
    }
    assert.equal(largest.size, Object.keys(BROWSERS).length);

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

test('packages differ only in their manifest and icons, and contain every referenced file', () => {
    const chrome = buildFiles('chrome');
    for (const browser of Object.keys(BROWSERS)) {
        const files = buildFiles(browser);
        assert.deepEqual([...files.keys()], [...chrome.keys()], browser);
        for (const [name, content] of files) {
            if (name !== 'manifest.json' && !name.startsWith('icons/')) assert.ok(content.equals(chrome.get(name)), `${browser}/${name}`);
        }
        const manifest = manifestOf(browser);
        const referenced = [
            ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon),
            manifest.action.default_popup, ...manifest.content_scripts.flatMap(script => script.js),
            manifest.background.service_worker || manifest.background.scripts[0],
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
