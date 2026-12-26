'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
const { buildFiles } = require('../tools/build.cjs');
const manifest = JSON.parse(buildFiles('chrome').get('manifest.json'));
const packageJson = JSON.parse(read('package.json'));
const userscript = read('vrcwDownloader.user.js');
const popupHtml = read('src/popup.html');
const popupJs = read('src/popup.js');
const englishMessages = JSON.parse(read(path.join('src', '_locales', 'en', 'messages.json')));
const repositoryUrl = 'https://github.com/maikyes/vrchat-authorized-asset-downloader';

test('public versions stay synchronized', () => {
    const metadataVersion = userscript.match(/^\/\/ @version\s+(\S+)/m)?.[1];
    const runtimeVersion = userscript.match(/const SCRIPT_VERSION = '([^']+)'/)?.[1];

    assert.equal(manifest.version, '6.1.0');
    assert.equal(packageJson.version, manifest.version);
    assert.equal(metadataVersion, manifest.version);
    assert.equal(runtimeVersion, manifest.version);
    assert.equal(manifest.homepage_url, repositoryUrl);
    assert.equal(packageJson.homepage, `${repositoryUrl}#readme`);
    assert.match(userscript, new RegExp(`^// @homepageURL\\s+${repositoryUrl}$`, 'm'));
});

test('extension keeps only the permissions required for downloads and updates', () => {
    // scripting: puts the new version into pages that are already open.
    assert.deepEqual(manifest.permissions, ['downloads', 'scripting', 'storage']);
    assert.equal(manifest.permissions.includes('nativeMessaging'), false);
    assert.match(userscript, /requiresInventory:\s*true/);
    assert.doesNotMatch(userscript, /amazonaws|cloudfront/i);
});

test('English is the default language of the interface and documentation', () => {
    assert.equal(manifest.description, '__MSG_extensionDescription__');
    assert.match(englishMessages.extensionDescription.message, /^Downloads VRCW world, VRCA avatar, and own-inventory item packages/);
    assert.match(popupHtml, /<html lang="en">/);
    assert.match(popupHtml, /Extension active/);
    assert.match(popupHtml, /Open worlds/);
    assert.match(popupHtml, /Open favorite avatars/);
    assert.match(popupHtml, /Open inventory items/);
    assert.match(popupJs, /getManifest\(\)\.version/);
    assert.match(userscript, /download: extension => `Download/);
    assert.match(userscript, /loginShort: 'Log in first'/);
    assert.match(read('README.md'), /^# VRChat Authorized Asset Downloader\n\nA Manifest V3/m);
    // Firefox opens this section of the guide.
    assert.match(read(path.join('docs', 'guide.md')), /^## Automatic updates$/m);
});

test('links between the documents lead to existing files', () => {
    for (const file of ['README.md', 'HANDOFF.md', 'item.md', 'docs/guide.md', 'docs/development.md']) {
        for (const [, target] of read(file).matchAll(/(?:\]\(|src=")([^)"#]+)/g)) {
            if (/^https?:/.test(target)) continue;
            assert.ok(fs.existsSync(path.join(root, path.dirname(file), target)), `${file}: ${target}`);
        }
    }
});

test('cache conversion and local identifying artifacts are absent', () => {
    const combinedPublicUi = `${JSON.stringify(manifest)}\n${popupHtml}\n${popupJs}`;
    assert.doesNotMatch(combinedPublicUi, /__data|nativeMessaging|openCache|convert(?:ing)? cache|cache conversion/i);

    const forbiddenPaths = [
        'cache-core.js',
        'cache.js',
        'cache.html',
        'cache.css',
        'native_host',
        'output',
        '.playwright-cli',
    ];
    for (const relativePath of forbiddenPaths) {
        assert.equal(fs.existsSync(path.join(root, relativePath)), false, `${relativePath} must not be published`);
    }

    const allText = [
        read('README.md'),
        read('item.md'),
        read(path.join('docs', 'guide.md')),
        read(path.join('docs', 'development.md')),
        read(path.join('src', 'background.js')),
        popupHtml,
        popupJs,
        userscript,
        read(path.join('tests', 'background-validation.test.cjs')),
        read(path.join('tests', 'inventory.test.cjs')),
        read(path.join('tests', 'localization.test.cjs')),
        read(path.join('tests', 'packages.test.cjs')),
        read(path.join('tests', 'updates.test.cjs')),
        read(path.join('tests', 'self-update.test.cjs')),
        read(path.join('src', 'update.html')),
        read(path.join('src', 'update.js')),
        read(path.join('tests', 'version-history.test.cjs')),
        ...['en', 'ja', 'zh_CN', 'ru'].map(folder => read(path.join('src', '_locales', folder, 'messages.json'))),
        read(path.join('tests', 'package-selection.test.cjs')),
    ].join('\n');
    assert.doesNotMatch(allText, /KendroVR|097a3082-fb16-411d-88e7-71a5f65b3479|C:\\Users\\maiko|MaikyKeys/i);
});
