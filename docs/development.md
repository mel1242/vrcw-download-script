[Back to the README](../README.md) · [Guide](guide.md)

# Development

## Project structure

| File | Purpose |
| --- | --- |
| `vrcwDownloader.user.js` | Tampermonkey version, also used as the extensions' content script: asset detection, interface, inventory validation, and package selection. |
| `chrome/`, `edge/`, `firefox/`, `opera/` | Ready-to-load extension for each browser. These folders are generated; do not edit them. |
| `mv2/` | The same extension with Manifest V2, for Chromium-based browsers that still accept it. Also generated. |
| `src/manifest.json` | Shared part of the extension manifests. |
| `src/background.js` | Browser downloads, progress tracking, updates, and requests outside the page, with additional validation. |
| `src/card-ids.js` | Tells the content script which item an inventory card shows. Tampermonkey does not need it. |
| `src-mv2/compat.js` | Replaces the two Chrome APIs that Manifest V2 lacks, so that `mv2/` uses the same code. |
| `src/popup.html`, `src/popup.css`, `src/popup.js` | Extension status and quick links. |
| `src/update.html`, `src/update.js` | Page that updates an extension loaded from a folder. Store packages do not contain it. |
| `src/i18n.js` | Language of the extension's own pages. |
| `src/_locales/` | Translations of the popup, the update page, and the extension description. Website controls are translated in `vrcwDownloader.user.js`. |
| `wasm/` | Core of the inventory search, in Rust. See [Rust module](#rust-module). |
| `icons/chrome/`, `icons/edge/`, `icons/firefox/`, `icons/opera/` | Extension icon of each browser. |
| `icons/tampermonkey.png` | Icon that Tampermonkey shows for the script. |
| `icons/store/` | Images to upload in the extension stores. They are not part of the packages. |
| `icons/repository/` | Picture at the top of the README, and `social-preview.jpg` (1280×640) for **Settings > General > Social preview** on GitHub. They are not part of the packages. |
| `store/` | The packages of the current version for the four extension stores, ready to upload. |
| `tools/build.cjs` | Generates the browser folders and packages, including the settings that differ between browsers. |
| `tools/wasm.cjs` | Compiles `wasm/` and writes the result into the userscript. |
| `tools/wiki-listings.cjs` | Reads the shop listings that the wiki of VRChat names with their product ID and writes them into the userscript (`SHOP_LISTINGS`). Needs the network; `--check` fails if the list is out of date. |
| `docs/` | This documentation, its images, and the [install page](#install-page). |
| `item.md` | Known IDs of VRChat items, cosmetics, and accessories, in Japanese. |
| `HANDOFF.md` | State of the work, rules, and tools for continuing on another computer or with an AI assistant, in Japanese. |
| `tests/` | Permission, package-selection, version-history, parallel-download, Rust-search, inventory, item, avatar, marketplace, and world search, download-by-ID, localization, packaging, update, security, and public-surface tests. |

## Development and testing

Node.js 18 or newer is required. The project has no runtime dependencies or third-party packages to install. Rust is only needed for changes in `wasm/`.

| Command | Purpose |
| --- | --- |
| `npm run build` | Update the extension folders after a change to `src/`, `src-mv2/`, or `vrcwDownloader.user.js`. |
| `npm run package` | Also write the [packages](#packages) to `dist/`. |
| `npm run verify` | Check JavaScript syntax and that the browser folders are up to date, then run all tests with the built-in Node.js test runner. |

### Rust module

For each letter typed, the inventory search looks at every item. That part is written in Rust and compiled to WebAssembly.

| Command | Purpose |
| --- | --- |
| `npm run wasm` | Compile `wasm/` and write the result into `vrcwDownloader.user.js`. Run `npm run build` afterwards. |
| `npm run wasm -- --check` | Compile, and fail if the userscript holds something else. |

Install Rust with [rustup](https://rustup.rs); it fetches the version in `wasm/rust-toolchain.toml` by itself. The crate has no dependencies. On Linux (x64), the same source gives the same bytes in any folder.

- The userscript has to be one file, so it holds the module as text (`SEARCH_MODULE`). The extensions get it as a file, `search.wasm`, because the [Chrome Web Store](https://developer.chrome.com/docs/webstore/program-policies/policies) treats encoded code as obfuscated.
- Under Tampermonkey, the rules of the page can forbid WebAssembly. The search then uses `matchRank()` in the userscript. `tests/search-module.test.cjs` makes sure that both find the same.

### Publishing a new version

Users receive a change only when the version number is higher. For every change to `vrcwDownloader.user.js` or `src/`:

1. Raise `@version` and `SCRIPT_VERSION` in the userscript and `version` in `package.json`.
2. Add an entry for that version at the top of `RELEASE_NOTES`, in every language. Users see this text after the update.
3. Run `npm run build` and `npm run verify`. The tests fail if a step was missed.
4. Merge into `main`. This publishes the version to everyone who uses the Tampermonkey version or an extension folder.
5. For the browser stores, run `npm run package`, replace the files in `store/` with the new ones from `dist/` (all but `…-mv2.zip`), and upload them. Browsers install the version once the store has approved it.

### Packages

| File in `dist/` | Manifest | For |
| --- | --- | --- |
| `…-chrome.zip` | V3 | Chrome Web Store |
| `…-edge.zip` | V3 | Microsoft Edge Add-ons |
| `…-opera.nex` | V3 | Opera Add-ons |
| `…-firefox.xpi` | V3 | Firefox Add-ons, which signs it |
| `…-mv2.zip` | V2 | GitHub releases, as a pre-release. Not for the stores. |

In the stores, the extension is called **PROPS&VRCW DL**; `STORE_NAME` in `tools/build.cjs` sets that name. The folders and the Manifest V2 package keep the name VRChat Authorized Asset Downloader, because installed versions update themselves only from an extension of the same name.

The `.nex` file is signed with `secrets/opera.pem`. The first run creates that key. Keep a private copy and use it for every version: a package signed with another key is a different extension. Git ignores the file; never publish it.

The Opera manifest does not contain `"world": "MAIN"`, because developers [report](https://forums.opera.com/topic/82899/unable-to-upload-manifest-v3-world-was-unexpected-in-add-ons-management-panel/) that the store refuses it. `src/background.js` registers `card-ids.js` instead.

Reviewers have to be able to read the source of `search.wasm`:

- **Firefox Add-ons** requires the [source code](https://extensionworkshop.com/documentation/publish/source-code-submission/) of compiled files. Answer **Yes** when the form asks for it, upload the ZIP of this repository (**Code > Download ZIP** at the commit of the version), and point to this page: `npm run wasm -- --check` compiles the module and compares it, `npm run package` writes the package.
- **Chrome, Edge, and Opera**: mention in the notes for the reviewer that `search.wasm` is built from `wasm/` in this repository.

### Icons and store images

To change an icon, replace the PNG files in `icons/` with files of the same names and sizes and run `npm run build`. Tampermonkey loads its icon from the `main` branch.

The store thumbnails are uploaded by hand in each store's developer dashboard:

| Store | Icon | Thumbnail |
| --- | --- | --- |
| Chrome Web Store | `icons/store/icon-128x128.png` | `icons/store/tile-440x280.png` |
| Microsoft Edge Add-ons | `icons/store/icon-300x300.png` | `icons/store/tile-440x280.png` |
| Firefox Add-ons | `icons/store/icon-128x128.png` | None |
| Opera Add-ons | `icons/store/icon-128x128.png` | `icons/store/tile-440x280.png`; check the size that the upload form asks for |

### Install page

`docs/` contains the page behind the direct install link. GitHub Pages serves it when **Settings > Pages** is set to **Deploy from a branch**, branch `main`, folder `/docs`.
