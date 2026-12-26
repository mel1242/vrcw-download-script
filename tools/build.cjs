'use strict';

// Builds one ready-to-load extension folder per browser from src/, the icons of
// that browser, and the Tampermonkey userscript in the repository root.
//
//   node tools/build.cjs            write chrome/, edge/, firefox/, opera/, and mv2/
//   node tools/build.cjs --check    fail if a folder is out of date
//   node tools/build.cjs --package  also write the packages to dist/

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } = require('node:crypto');

const root = path.join(__dirname, '..');
const sourceDir = path.join(root, 'src');
const compatibilityDir = path.join(root, 'src-mv2');
const iconDir = path.join(root, 'icons');
// Identifies the Opera package. Git ignores it; whoever has it can sign as us.
const signingKeyFile = path.join(root, 'secrets', 'opera.pem');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Oldest supported browsers. Opera numbers its versions differently: Opera and
// Opera GX 134 are the first ones built on Chromium 150.
const MINIMUM = Object.freeze({ chromium: '150', opera: '134', firefox: '150.0' });
const serviceWorker = { background: { service_worker: 'background.js' } };
const BROWSERS = {
    chrome: { archive: 'zip', manifest: { ...serviceWorker, minimum_chrome_version: MINIMUM.chromium } },
    edge: { archive: 'zip', manifest: { ...serviceWorker, minimum_chrome_version: MINIMUM.chromium } },
    // One package serves both Opera and Opera GX.
    opera: { archive: 'nex', manifest: { ...serviceWorker, minimum_opera_version: MINIMUM.opera } },
    // For Chromium-based browsers that still accept Manifest V2, such as Thorium.
    // Google Chrome refuses it.
    mv2: {
        archive: 'zip', icons: 'chrome', folderOnly: true,
        manifest: {
            background: { scripts: ['compat.js', 'background.js'], persistent: true },
            minimum_chrome_version: MINIMUM.chromium,
        },
    },
    firefox: {
        archive: 'xpi',
        manifest: {
            // Firefox has no extension service workers; it uses an event page.
            background: { scripts: ['background.js'] },
            browser_specific_settings: {
                gecko: {
                    id: 'vrchat-authorized-asset-downloader@mel1242',
                    strict_min_version: MINIMUM.firefox,
                    data_collection_permissions: { required: ['none'] },
                },
            },
        },
    },
};

// Stores update their extensions themselves and do not accept another way.
const FOLDER_ONLY = ['update.html', 'update.js'];

// The name in the extension stores. The folders keep theirs: update.js of
// earlier versions refuses files of an extension with another name.
const STORE_NAME = 'PROPS&VRCW DL';

// Written there by tools/wasm.cjs.
const SEARCH_MODULE_RE = /const SEARCH_MODULE = '([^']+)';/;

// Browsers and file managers may leave these in a loaded folder.
const IGNORED = new Set(['_metadata', '.DS_Store', 'Thumbs.db']);

function listFiles(directory, prefix = '') {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        if (IGNORED.has(entry.name)) return [];
        const name = prefix + entry.name;
        return entry.isDirectory()
            ? listFiles(path.join(directory, entry.name), `${name}/`)
            : [name];
    }).sort();
}

function toManifestV2({ action, content_scripts, host_permissions, permissions, ...manifest }) {
    return {
        ...manifest,
        manifest_version: 2,
        permissions: [...permissions.filter(name => name !== 'scripting'), ...host_permissions],
        content_scripts: content_scripts.map(({ world, ...script }) => script),
        browser_action: action,
    };
}

// Manifest V2 has no content scripts that run in the page itself. This one
// adds the code to the page instead.
function runInPage(source) {
    return Buffer.from([
        "'use strict';",
        '',
        '// Generated from src/card-ids.js.',
        "const script = document.createElement('script');",
        `script.textContent = ${JSON.stringify(source.toString())};`,
        'document.documentElement.append(script);',
        'script.remove();',
        '',
    ].join('\n'));
}

function addCompatibility(files) {
    for (const name of listFiles(compatibilityDir)) {
        files.set(name, fs.readFileSync(path.join(compatibilityDir, name)));
    }
    files.set('card-ids.js', runInPage(files.get('card-ids.js')));
    const page = files.get('update.html').toString();
    files.set('update.html', Buffer.from(page.replace('<script ', '<script src="compat.js"></script>\n    <script ')));
}

function buildFiles(browser) {
    const files = new Map();
    for (const name of listFiles(sourceDir)) {
        files.set(name, fs.readFileSync(path.join(sourceDir, name)));
    }
    const icons = path.join(iconDir, BROWSERS[browser].icons || browser);
    for (const name of listFiles(icons)) {
        files.set(`icons/${name}`, fs.readFileSync(path.join(icons, name)));
    }
    const script = fs.readFileSync(path.join(root, 'vrcwDownloader.user.js'), 'utf8');
    // The userscript has to be one file. In the extensions, compiled code is a file of its
    // own: browser stores refuse encoded code as an attempt to hide something.
    const [, encoded] = script.match(SEARCH_MODULE_RE);
    files.set('content.js', Buffer.from(script.replace(SEARCH_MODULE_RE, "const SEARCH_MODULE = '';")));
    files.set('search.wasm', Buffer.from(encoded, 'base64'));
    files.set('LICENSE', fs.readFileSync(path.join(root, 'LICENSE')));

    const isV2 = browser === 'mv2';
    if (isV2) addCompatibility(files);
    const source = JSON.parse(files.get('manifest.json'));
    // background.js registers the other one; see registerPageScript there.
    if (browser === 'opera') source.content_scripts = source.content_scripts.filter(script => !script.world);
    const { manifest_version, name, ...shared } = isV2 ? toManifestV2(source) : source;
    const manifest = { manifest_version, name, version, ...shared, ...BROWSERS[browser].manifest };
    files.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    return new Map([...files].sort(([left], [right]) => (left < right ? -1 : 1)));
}

function toStoreFiles(files) {
    const store = new Map([...files].filter(([name]) => !FOLDER_ONLY.includes(name)));
    const manifest = JSON.parse(store.get('manifest.json'));
    manifest.name = STORE_NAME;
    manifest.action.default_title = STORE_NAME;
    return store.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
}

function differences(browser, files) {
    const directory = path.join(root, browser);
    const existing = fs.existsSync(directory) ? listFiles(directory) : [];
    const changed = [...files].filter(([name, content]) =>
        !existing.includes(name) || !fs.readFileSync(path.join(directory, name)).equals(content));
    return {
        changed: changed.map(([name]) => name),
        extra: existing.filter(name => !files.has(name)),
    };
}

function writeFolder(browser, files) {
    const directory = path.join(root, browser);
    const { changed, extra } = differences(browser, files);
    for (const name of changed) {
        const target = path.join(directory, name);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, files.get(name));
    }
    for (const name of extra) fs.unlinkSync(path.join(directory, name));
    return changed.length + extra.length;
}

function crc32(buffer) {
    let crc = ~0;
    for (const byte of buffer) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xEDB88320 : 0);
    }
    return ~crc >>> 0;
}

// Fixed timestamps, so that the same sources always give the same archive.
function createZip(files) {
    const DOS_DATE = 0x21; // 1980-01-01
    const locals = [];
    const directory = [];
    let offset = 0;
    for (const [name, content] of files) {
        const nameBytes = Buffer.from(name);
        const data = zlib.deflateRawSync(content, { level: 9 });
        const fields = Buffer.alloc(26);
        fields.writeUInt16LE(20, 0); // version needed
        fields.writeUInt16LE(0x0800, 2); // UTF-8 names
        fields.writeUInt16LE(8, 4); // deflate
        fields.writeUInt16LE(DOS_DATE, 8);
        fields.writeUInt32LE(crc32(content), 10);
        fields.writeUInt32LE(data.length, 14);
        fields.writeUInt32LE(content.length, 18);
        fields.writeUInt16LE(nameBytes.length, 22);
        locals.push(Buffer.from('PK\x03\x04', 'latin1'), fields, nameBytes, data);

        const trailer = Buffer.alloc(14);
        trailer.writeUInt32LE(offset, 10);
        directory.push(
            Buffer.from('PK\x01\x02\x14\x00', 'latin1'), fields, trailer, nameBytes,
        );
        offset += 30 + nameBytes.length + data.length;
    }
    const directoryBytes = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.write('PK\x05\x06', 'latin1');
    end.writeUInt16LE(files.size, 8);
    end.writeUInt16LE(files.size, 10);
    end.writeUInt32LE(directoryBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directoryBytes, end]);
}

// A length-delimited protocol buffer field.
function field(number, content) {
    const varint = value => {
        const bytes = [];
        for (; value > 127; value >>>= 7) bytes.push((value & 127) | 128);
        return Buffer.from([...bytes, value]);
    };
    return Buffer.concat([varint(number * 8 + 2), varint(content.length), content]);
}

function uint32(value) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
}

// Opera's .nex is Chromium's signed package format (CRX3) under another name.
function createNex(archive, privateKey) {
    const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    const id = createHash('sha256').update(publicKey).digest().subarray(0, 16);
    const signedData = field(1, id);
    const signature = sign('sha256', Buffer.concat([
        Buffer.from('CRX3 SignedData\0'), uint32(signedData.length), signedData, archive,
    ]), privateKey);
    const header = Buffer.concat([
        field(2, Buffer.concat([field(1, publicKey), field(2, signature)])),
        field(10000, signedData),
    ]);
    return Buffer.concat([Buffer.from('Cr24'), uint32(3), uint32(header.length), header, archive]);
}

// The same key for every version: a package with another one is another extension.
function readSigningKey() {
    if (!fs.existsSync(signingKeyFile)) {
        const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
        fs.mkdirSync(path.dirname(signingKeyFile), { recursive: true });
        fs.writeFileSync(signingKeyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
        console.log('Created secrets/opera.pem. Keep a private copy; updates of the Opera package need it.');
    }
    return createPrivateKey(fs.readFileSync(signingKeyFile));
}

function main(options) {
    let outdated = false;
    for (const browser of Object.keys(BROWSERS)) {
        const files = buildFiles(browser);
        if (options.includes('--check')) {
            const { changed, extra } = differences(browser, files);
            if (changed.length || extra.length) {
                outdated = true;
                console.error(`${browser}/ is out of date: ${[...changed, ...extra].join(', ')}`);
            }
            continue;
        }
        console.log(`${browser}/: ${writeFolder(browser, files)} file(s) updated`);
        if (options.includes('--package')) {
            const { archive: type, folderOnly } = BROWSERS[browser];
            const zip = createZip(folderOnly ? files : toStoreFiles(files));
            const archive = `vrchat-asset-downloader-${version}-${browser}.${type}`;
            const content = type === 'nex' ? createNex(zip, readSigningKey()) : zip;
            fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
            fs.writeFileSync(path.join(root, 'dist', archive), content);
            console.log(`dist/${archive}`);
        }
    }
    if (outdated) {
        console.error('Run "npm run build".');
        process.exitCode = 1;
    }
}

module.exports = { BROWSERS, FOLDER_ONLY, STORE_NAME, buildFiles, createNex, createZip, differences, toStoreFiles };
if (require.main === module) main(process.argv.slice(2));
