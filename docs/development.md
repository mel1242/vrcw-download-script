[Back to the README](../README.md) · [Guide](guide.md)

# Development

## Project structure

| File | Purpose |
| --- | --- |
| `vrcwDownloader.user.js` | Tampermonkey version, also used as the extensions' content script: asset detection, interface, inventory validation, and package selection. |
| `chrome/`, `edge/`, `firefox/`, `opera/` | Ready-to-load extension for each browser. These folders are generated; do not edit them. |
| `src/manifest.json` | Shared part of the extension manifests. |
| `src/background.js` | Browser downloads, progress tracking, updates, and requests outside the page, with additional validation. |
| `src/card-ids.js` | Tells the content script which item an inventory card shows. Tampermonkey does not need it. |
| `src/popup.html`, `src/popup.css`, `src/popup.js` | Extension status and quick links. |
| `src/update.html`, `src/update.js` | Page that updates an extension loaded from a folder. Store packages do not contain it. |
| `src/i18n.js` | Language of the extension's own pages. |
| `src/_locales/` | Translations of the popup, the update page, and the extension description. Website controls are translated in `vrcwDownloader.user.js`. |
| `icons/chrome/`, `icons/edge/`, `icons/firefox/`, `icons/opera/` | Extension icon of each browser. |
| `icons/tampermonkey.png` | Icon that Tampermonkey shows for the script. |
| `icons/store/` | Images to upload in the extension stores. They are not part of the packages. |
| `icons/repository/` | Picture at the top of the README, and `social-preview.jpg` (1280×640) for **Settings > General > Social preview** on GitHub. They are not part of the packages. |
| `tools/build.cjs` | Generates the browser folders and packages, including the settings that differ between browsers. |
| `docs/` | This documentation, its images, and the [install page](#install-page). |
| `item.md` | Known IDs of VRChat items, cosmetics, and accessories, in Japanese. |
| `tests/` | Permission, package-selection, version-history, inventory, localization, packaging, update, security, and public-surface tests. |

## Development and testing

Node.js 18 or newer is required. The project has no runtime dependencies or third-party packages to install.

| Command | Purpose |
| --- | --- |
| `npm run build` | Update the four browser folders after a change to `src/` or `vrcwDownloader.user.js`. |
| `npm run package` | Also write a `.zip` or `.xpi` package for each browser to `dist/`. |
| `npm run verify` | Check JavaScript syntax and that the browser folders are up to date, then run all tests with the built-in Node.js test runner. |

### Publishing a new version

Users receive a change only when the version number is higher. For every change to `vrcwDownloader.user.js` or `src/`:

1. Raise `@version` and `SCRIPT_VERSION` in the userscript and `version` in `package.json`.
2. Add an entry for that version at the top of `RELEASE_NOTES`, in every language. Users see this text after the update.
3. Run `npm run build` and `npm run verify`. The tests fail if a step was missed.
4. Merge into `main`. This publishes the version to everyone who uses the Tampermonkey version or an extension folder.
5. For the browser stores, run `npm run package` and upload the files from `dist/`. Browsers install the version once the store has approved it.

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
