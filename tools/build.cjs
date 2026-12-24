'use strict';

// Builds one ready-to-load extension folder per browser from src/, the icons of
// that browser, and the Tampermonkey userscript in the repository root.
//
//   node tools/build.cjs            write chrome/, edge/, firefox/, and opera/
//   node tools/build.cjs --check    fail if a folder is out of date
//   node tools/build.cjs --package  also write store-ready archives to dist/

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.join(__dirname, '..');
const sourceDir = path.join(root, 'src');
const iconDir = path.join(root, 'icons');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Oldest supported browsers. Opera numbers its versions differently: Opera and
// Opera GX 134 are the first ones built on Chromium 150.
const MINIMUM = Object.freeze({ chromium: '150', opera: '134', firefox: '150.0' });
const serviceWorker = { background: { service_worker: 'background.js' } };
const BROWSERS = {
    chrome: { archive: 'zip', manifest: { ...serviceWorker, minimum_chrome_version: MINIMUM.chromium } },
    edge: { archive: 'zip', manifest: { ...serviceWorker, minimum_chrome_version: MINIMUM.chromium } },
    // One package serves both Opera and Opera GX.
    opera: { archive: 'zip', manifest: { ...serviceWorker, minimum_opera_version: MINIMUM.opera } },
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

function buildFiles(browser) {
    const files = new Map();
    for (const name of listFiles(sourceDir)) {
        files.set(name, fs.readFileSync(path.join(sourceDir, name)));
    }
    for (const name of listFiles(path.join(iconDir, browser))) {
        files.set(`icons/${name}`, fs.readFileSync(path.join(iconDir, browser, name)));
    }
    files.set('content.js', fs.readFileSync(path.join(root, 'vrcwDownloader.user.js')));
    files.set('LICENSE', fs.readFileSync(path.join(root, 'LICENSE')));

    const { manifest_version, name, ...shared } = JSON.parse(files.get('manifest.json'));
    const manifest = { manifest_version, name, version, ...shared, ...BROWSERS[browser].manifest };
    files.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
    return new Map([...files].sort(([left], [right]) => (left < right ? -1 : 1)));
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
            for (const name of FOLDER_ONLY) files.delete(name);
            const archive = `vrchat-asset-downloader-${version}-${browser}.${BROWSERS[browser].archive}`;
            fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
            fs.writeFileSync(path.join(root, 'dist', archive), createZip(files));
            console.log(`dist/${archive}`);
        }
    }
    if (outdated) {
        console.error('Run "npm run build".');
        process.exitCode = 1;
    }
}

module.exports = { BROWSERS, FOLDER_ONLY, buildFiles, createZip, differences };
if (require.main === module) main(process.argv.slice(2));
