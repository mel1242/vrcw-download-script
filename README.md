<p align="center">
  <img src="icons/repository/icon.png" alt="" width="160">
</p>

# VRChat Authorized Asset Downloader

A Manifest V3 browser extension for Chrome, Edge, Firefox, and Opera / Opera GX, and a Tampermonkey userscript, that add authorized VRChat package download controls to the VRChat website:

- `.vrcw` world packages when the current session can access them;
- `.vrca` avatar packages, your own or other people's, when VRChat gives the signed-in account a download URL for them;
- `.vrcp` item packages (props and companions) held in the signed-in account's own VRChat inventory;
- the emojis, stickers, cosmetics (drones, portals, warp effects, and loading screens), and accessories in that inventory, including archived ones;
- PC, Android, and iOS platform selection;
- the size of the latest package on every control, and a version menu that lists the **version, size, and date** of every package exposed by VRChat, including older uploads kept in separate files;
- a **🔓︎** mark in that menu on files confirmed to be unencrypted;
- an interface in English, Japanese, Simplified Chinese, and Russian that follows the browser's language;
- strict validation of hosts, paths, file types, identifiers, and output filenames before a download begins.

The public release **does not convert `__data` cache files**, install native executables, or use `nativeMessaging`.

> Use this tool only for content you own or have explicit permission to download. It does not bypass VRChat access controls or server-side restrictions.

## Interface preview

These screenshots show the v5.4.0 extension running on VRChat's website code with sample data. The names, versions, sizes, and dates are not real assets.

### Extension popup

<p align="center">
  <img src="docs/images/extension-popup.png" alt="VRChat Asset Downloader popup" width="300">
</p>

### World package controls (VRCW)

![VRCW download, platform, and version controls](docs/images/vrcw-controls.png)

### Avatar package controls (VRCA)

![VRCA download, platform, and version controls](docs/images/vrca-controls.png)

### Version menu and inventory item controls (VRCP)

| Version menu | Inventory card |
| --- | --- |
| <img src="docs/images/version-menu.png" alt="Version menu listing version, size, date, and a mark on unencrypted files" width="370"> | <img src="docs/images/inventory-controls.png" alt="VRCP download, platform, and version controls below an inventory card" width="251"> |

## How it works

The script runs only on `vrchat.com`. It detects world and avatar pages or cards and inventory item cards, then queries the VRChat API through the browser session that is already signed in.

Before downloading a VRCA, it checks twice that the returned `authorId` matches the signed-in account: once while loading the package and again when the download button is clicked. This second check protects against account changes between opening the version menu and starting the download.

Before downloading anything from the inventory, it checks when the download button is clicked that the item is still held by the signed-in account, or is an item VRChat grants to everyone. Items are not limited to those you uploaded, so make sure you have permission to use the file.

Sizes and dates come from VRChat's file metadata; a size is the size of the download, and a date is the local date on which that version was created. While the newest version is selected, the control shows its size, for example **Latest 76.3MB**; an older version is shown with its version number, size, and date. `—` means that VRChat does not expose the value to your account, as can happen for assets uploaded by someone else.

Loading a size takes up to two API requests per asset. Cards therefore load it only when they come into view, two at a time, and loading pauses for a minute if VRChat reports a rate limit.

Opening the version menu also searches for older versions. A package made with another Unity version is a separate file on VRChat with its own numbering, so the menu combines the histories of all such files for the selected platform. Versions from another file are tagged with their Unity version, for example **v6 Unity 2019**. The newest version comes first and the rest are sorted by date. Only versions that VRChat still lists can appear; versions that were deleted, or whose package VRChat no longer mentions, cannot be found.

### The 🔓︎ mark

For the versions visible in the menu, the first 16 bytes of each file are read, never the whole file. 🔓︎ appears when they are the header of a standard Unity bundle, which means that the file is not encrypted. No mark means that the header is different or that VRChat did not allow the file to be read, as is usual for avatars.

The mark describes the header only. It does not prove that the file is complete or that a particular program can open it. VRChat staff have stated that world files are encrypted only in the local cache and are always served unencrypted, so expect the mark on most worlds. Nothing is ever decrypted, and VRChat's encryption keys are never read.

### Inventory items

What can be downloaded depends on the kind of item:

| Inventory page | Download | Platforms and versions |
| --- | --- | --- |
| Items | `.vrcp` package | PC, Android, and iOS; all versions that VRChat lists |
| Emojis, Stickers | The original image, usually `.png`. An animated one is a single image that contains all frames. | One image for every platform |
| Emojis with special effects | The image, or the effect: select **Image** or a platform in the platform menu | PC, Android, and iOS for the effect |
| Cosmetics | Unity bundle | PC, Android, and iOS; only the current version |
| Accessories | Unity bundle | PC, Android, and iOS; all versions that VRChat lists to your account |

VRChat gives no file type for cosmetics, and none is documented for accessories. Unless VRChat reports one, these bundles are saved as `.assetbundle`. VRChat may refuse some of these files outside its own client; the control then says so.

Emoji and sticker cards are drawn without a name or an image address, so a card is matched with the item ID that VRChat's own page code keeps for it. That ID is only used to find the item in the signed-in account's inventory.

### Avatars

The controls work on every avatar page and card, not only on your own avatars. The script asks VRChat for the avatar's packages and downloads them only if the answer contains a download URL. If VRChat lists a package without a URL, the control reports that the URL is hidden; the script does not try to obtain it in another way. VRChat does not document when it gives out the URLs of other people's avatars, public or private. Being able to download an avatar grants no right to use it, so make sure you have the creator's permission.

### Content blockers

The controls contain no ads or trackers and do not disable or evade your content blocker. If a blocker stops one of the page's requests to the VRChat API, the extension or Tampermonkey repeats that request outside the page, and controls that are removed from the page are added again.

### File names

Files are named `ID_platform_version`, with the complete ID of the world, avatar, or item:

| Asset | Example |
| --- | --- |
| World | `wrld_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v12.vrcw` |
| Avatar | `avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_Android_v3.vrca` |
| Inventory item | `prop_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_iOS_v2.vrcp` |
| Emoji, sticker | `file_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_Image_v1.png` |
| Cosmetic, emoji effect | `aab_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v4.assetbundle` |
| Accessory | `avp_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee_PC_v9.assetbundle` |

An image is the same on every platform, so `Image` takes the place of the platform. VRChat keeps no file versions of cosmetics; their number is the version that VRChat gives the bundle.

### Download checks

Downloads are accepted only over HTTPS and from allowed VRChat domains. The extension's background script also validates the asset UUID, official file path, expected extension, request identifier, and safe output filename.

VRChat always makes the final access decision. If the API hides a package URL or returns `403`, the extension reports the condition and does not attempt to bypass it.

## Install as a browser extension

On GitHub, select **Code > Download ZIP** and extract the ZIP to a permanent folder. Each browser has its own ready-to-use folder:

| Browser | Folder | Extensions page | Minimum version |
| --- | --- | --- | --- |
| Google Chrome | `chrome` | `chrome://extensions` | 150 |
| Microsoft Edge | `edge` | `edge://extensions` | 150 |
| Opera and Opera GX | `opera` | `opera://extensions` | 134 (Chromium 150) |
| Firefox | `firefox` | `about:debugging#/runtime/this-firefox` | 150 |

Opera numbers its versions differently: 134 is the first one built on Chromium 150. The browsers refuse to load the extension in an older version. The Tampermonkey version supports the same browser versions but does not check them.

**Chrome, Edge, Opera, and Opera GX**

1. Open the extensions page and enable **Developer mode**.
2. Select **Load unpacked** and choose the folder for your browser.
3. Open `https://vrchat.com/home`, sign in, and reload the page.

**Firefox**

1. Open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on**.
2. Choose `manifest.json` in the `firefox` folder.
3. Open `https://vrchat.com/home`, sign in, and reload the page.

Firefox removes a temporary add-on when it closes. A permanent installation in the regular Firefox release needs a package signed by Mozilla, for example through your own [addons.mozilla.org](https://addons.mozilla.org/developers/) account; `npm run package` creates the `.xpi` file to submit. The Tampermonkey version below stays installed without this step.

**Updating from 5.3.0 or older:** the repository's root folder can no longer be loaded as an extension. Remove the old entry from the extensions page and load the folder for your browser.

## Install with Tampermonkey

The userscript is in the root of the repository and has the same features as the extensions. Use one or the other, not both.

**Direct install link:** <https://mel1242.github.io/vrcw-download-script/>

With Tampermonkey set up (steps 1 and 2), this link opens Tampermonkey's installation page and then takes you to `https://vrchat.com/home`, also if you cancel. The script file itself is at <https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js>; installing from there works too, but does not open VRChat.

1. Install Tampermonkey from its official website or your browser's extension store.
2. In Opera, Opera GX, Chrome, and other Chromium browsers, open the extensions page (`opera://extensions`, `chrome://extensions`), select **Details** for Tampermonkey, and turn on **Allow User Scripts**.
3. Open the direct install link above and select **Install** (or **Update**) in Tampermonkey.
4. VRChat opens. Sign in if necessary.

**Nothing appears on VRChat?** Step 2 is missing: without that switch Tampermonkey installs the script but the browser never runs it, and the script cannot show a message about it.

Downloads need no further settings. Tampermonkey refuses to save file extensions that it does not know, so the script then loads the file itself and saves it from the page. For very large files, you can let Tampermonkey save them directly: set **Config mode** to **Advanced** and add `vrcw`, `vrca`, and `vrcp` to **Whitelisted File Extensions** in its settings.

### Switching from an older repository

Copies installed from `maikyes/vrchat-authorized-asset-downloader` or `VRCUploader/vrcw-download-script` do not receive updates from this repository. Open the direct install link above once; from then on the script updates itself from here.

- **VRChat Authorized Asset Downloader** (maikyes) is replaced by the new version.
- **VRChat World Downloader** (VRCUploader) has a different name and stays installed next to the new script. Delete it in the Tampermonkey dashboard.

## Automatic updates

While a VRChat page is open and visible, the script looks for a new version when the page opens and then every five minutes. GitHub itself can take up to five minutes to serve a new file. After the update, a message on the page lists the changes.

| Installed as | What happens when a new version is published | What you have to do |
| --- | --- | --- |
| Extension from a browser store | The extension asks the store at once, instead of after several hours, and switches to the new version. | Nothing. A new version reaches the store only after the store's review. |
| Extension from a folder: Chrome, Edge, Opera, Opera GX | The page offers the version. The extension replaces the files in its own folder with the newest ones from this repository and restarts. | Select **Update**, then **Update now**, and allow the change. The first time, also choose the folder. |
| Extension from a folder: Firefox | The page offers the version. Firefox lets no extension write to a folder. | Replace the files in the folder. The rest happens by itself. |
| Tampermonkey | Tampermonkey installs the version by itself, once a day by default. The page offers it earlier. | Nothing, or select **Update** on the page and in Tampermonkey to have it now. |

Open VRChat pages switch to a new version of the extension without being reloaded. With Tampermonkey, the page reloads when you return to it. A running download is not interrupted. **Later** hides the offer for one day.

**Extension folders**

- Browsers never update an extension that was loaded from a folder, and forget the permission to write to it when the update page closes. That is why each update needs a confirmation.
- The extension also notices files that were replaced in another way, for example with `git pull` in a clone of this repository, and switches to them by itself. If you run `git pull` on a schedule, the updates need no action at all. In that case, do not use the update page, because Git would see its changes as your own.
- All files are taken from one commit of the `main` branch and compared with Git's checksums before the first one is replaced.
- Versions before 5.7.0 cannot update themselves. Replace the files in the folder once and select the reload button on the browser's extensions page.

**Tampermonkey**

- Tampermonkey asks for confirmation when a new version needs access to more sites. This happens once for 5.7.0, which reads its newest version number from `raw.githubusercontent.com`.
- Tampermonkey can check every 6 hours at most: open its dashboard, then **Settings > Userscript Update > Check Interval**. To check immediately, open the Tampermonkey menu on any page and select **Utilities > Check for userscript updates**.
- If you switch off updates for this script in Tampermonkey, the page does not offer them either. Tampermonkey does not update a script that you have edited.
- Versions before 5.5.0 contain no update address. If yours came from a local file, install the current version once from the direct install link above; from then on it updates itself, wherever it was installed from.

## Language

The interface uses the first of your browser's preferred languages that has a translation: English, Japanese, Simplified Chinese (also used for Traditional Chinese), or Russian. Other languages fall back to English. Change the language in your browser's settings and reload the page. The extension description on the browser's extensions page follows the language of the browser itself.

Controls and messages are named in English in this document.

## Usage

1. Open a world, a world list, an avatar, your favorite avatars, or your **Inventory** on the VRChat website.
2. Find the added **Download VRCW**, **Download VRCA**, or **VRCP** control. Cards use a shorter label, tiles in the world lists only the download icon. Inventory controls appear below each item and are named **VRCP**, **Image**, or **BUNDLE**.
3. Choose a platform and, when available, a package version by its version, size, and date.
4. Select the download button.

The photo gallery and prints have no controls.

## Common messages

- **Log in first**: VRChat returned `401`; sign in and reload the page.
- **Access denied**: the current session cannot access that resource.
- **URL hidden**: a package exists for the selected platform, but VRChat did not expose its download URL.
- **Not in inventory**: the item is no longer in the signed-in account's inventory.
- **VRChat blocked VRCW / VRCA / VRCP / BUNDLE**: the server requires a verified client or rejected the request with `403`.
- **Allow .vrcp**: Tampermonkey does not accept that extension and the script could not load the file itself; add the extension to **Whitelisted File Extensions**.
- **Some older versions could not be loaded**: select the message at the bottom of the version menu to try again.
- **No bundles / No platform**: the API did not expose a compatible package.

## Privacy and permissions

The extension does not request or store passwords, authentication tokens, two-factor authentication codes, or cookie values. It uses the active browser session without exporting it. It also contains no analytics, telemetry, native host, or cache conversion component, and runs only code from its own files. To find new versions, it reads files of this repository from `raw.githubusercontent.com` and, during an update, `api.github.com`; these requests contain no information about you or your VRChat session.

| Permission | Purpose |
| --- | --- |
| `downloads` | Save an authorized package or image. |
| `scripting` | Bring VRChat pages that are already open to a new version of the extension. |
| `storage` | Temporarily track download status and progress, and remember the last update. |
| VRChat domain access | Read package metadata and file headers, and download only from allowed official hosts. |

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
| `icons/repository/` | Picture at the top of this document, and `social-preview.jpg` (1280×640) for **Settings > General > Social preview** on GitHub. They are not part of the packages. |
| `tools/build.cjs` | Generates the browser folders and packages, including the settings that differ between browsers. |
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

## License

[LICENSE](LICENSE).

This is an unofficial community project. It is not affiliated with, endorsed by, or maintained by VRChat Inc.
