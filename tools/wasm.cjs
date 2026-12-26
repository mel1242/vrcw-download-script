'use strict';

// Builds wasm/ and writes the result into the userscript, which has to stay one file.
// Only needed after a change in wasm/. Needs Rust (https://rustup.rs), which installs
// the version in wasm/rust-toolchain.toml by itself.
//
//   node tools/wasm.cjs          build and write
//   node tools/wasm.cjs --check  build, and fail if the userscript holds something else

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const crate = path.join(root, 'wasm');
const script = path.join(root, 'vrcwDownloader.user.js');
const MODULE_RE = /(const SEARCH_MODULE = ')[^']*(';)/;

const { status, error } = spawnSync('cargo', ['build', '--release', '--locked'], { cwd: crate, stdio: 'inherit' });
if (status !== 0) {
    console.error(error ? `Could not start cargo: ${error.message}` : 'The build failed.');
    process.exit(1);
}
const output = path.join(crate, 'target', 'wasm32-unknown-unknown', 'release', 'vrcw_search.wasm');
const wasm = fs.readFileSync(output);
const source = fs.readFileSync(script, 'utf8');
if (!MODULE_RE.test(source)) throw new Error('SEARCH_MODULE is missing in the userscript');
const updated = source.replace(MODULE_RE, `$1${wasm.toString('base64')}$2`);
if (process.argv.includes('--check')) {
    if (updated !== source) {
        console.error('The userscript does not hold this module. Run "npm run wasm" and "npm run build".');
        process.exit(1);
    }
    console.log('The userscript holds this module.');
} else {
    fs.writeFileSync(script, updated);
    console.log(`${wasm.length} bytes written to vrcwDownloader.user.js`);
}
