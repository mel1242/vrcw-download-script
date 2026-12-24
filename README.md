# VRChat Authorized Asset Downloader

A Manifest V3 browser extension and Tampermonkey userscript that add authorized VRChat package download controls to the VRChat website:

- `.vrcw` world packages when the current session can access them;
- `.vrca` avatar packages only when the signed-in account is the uploader;
- `.vrcp` item packages (props and companions) held in the signed-in account's own VRChat inventory;
- PC, Android, and iOS platform selection;
- the size of the latest package on every control, and a version menu that lists the **version, size, and date** of every package exposed by VRChat;
- an interface in English, Japanese, Simplified Chinese, and Russian that follows the browser's language;
- strict validation of hosts, paths, file types, identifiers, and output filenames before a download begins.

The public release **does not convert `__data` cache files**, install native executables, or use `nativeMessaging`.

> Use this tool only for content you own or have explicit permission to download. It does not bypass VRChat access controls or server-side restrictions.

## Interface preview

These screenshots show the v5.3.0 extension running on VRChat's website code with sample data. The names, versions, sizes, and dates are not real assets.

### Extension popup

<p align="center">
  <img src="docs/images/extension-popup.png" alt="VRChat Asset Downloader popup" width="300">
</p>

### World package controls (VRCW)

![VRCW download, platform, and version controls](docs/images/vrcw-controls.png)

### Owner-authorized avatar package controls (VRCA)

![VRCA download, platform, and version controls](docs/images/vrca-controls.png)

### Version menu and inventory item controls (VRCP)

| Version menu | Inventory card |
| --- | --- |
| <img src="docs/images/version-menu.png" alt="Version menu listing version, size, and date" width="338"> | <img src="docs/images/inventory-controls.png" alt="VRCP download, platform, and version controls below an inventory card" width="256"> |

## How it works

The script runs only on `vrchat.com`. It detects world and avatar pages or cards and inventory item cards, then queries the VRChat API through the browser session that is already signed in.

Before downloading a VRCA, it checks twice that the returned `authorId` matches the signed-in account: once while loading the package and again when the download button is clicked. This second check protects against account changes between opening the version menu and starting the download.

Before downloading a VRCP, it checks when the download button is clicked that the item is still held by the signed-in account, or is an item VRChat grants to everyone. Item packages are not limited to items you uploaded, so make sure you have permission to use the file.

Sizes and dates come from VRChat's file metadata; a size is the size of the download, and a date is the local date on which that version was created. While the newest version is selected, the control shows its size, for example **Latest 76.3 MB**; an older version is shown with its version number, size, and date. `—` means that VRChat does not expose the value to your account, which is always the case for avatars uploaded by someone else.

Loading a size takes up to two API requests per asset. Cards therefore load it only when they come into view, two at a time, and loading pauses for a minute if VRChat reports a rate limit.

Downloads are accepted only over HTTPS and from allowed VRChat domains. The extension service worker also validates the asset UUID, official file path, expected extension, request identifier, and safe output filename.

VRChat always makes the final access decision. If the API hides a package URL or returns `403`, the extension reports the condition and does not attempt to bypass it.

## Install as an Opera GX extension

1. On GitHub, select **Code > Download ZIP** and extract the ZIP to a permanent folder.
2. Open `opera://extensions`.
3. Enable **Developer mode**.
4. Select **Load unpacked**.
5. Choose the folder that contains `manifest.json`.
6. Open `https://vrchat.com/home`, sign in, and reload the page.

The same unpacked-extension process works in other Chromium browsers through `chrome://extensions` or `edge://extensions`.

## Install with Tampermonkey

1. Install Tampermonkey from its official website or your browser's extension store.
2. Open [vrcwDownloader.user.js](https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js). Tampermonkey should display its installation screen.
3. Confirm the userscript installation.
4. If Tampermonkey asks, enable browser downloads and add `vrcw`, `vrca`, and `vrcp` to **Whitelisted File Extensions**.
5. Sign in to `vrchat.com` and reload the page.

The native extension and userscript provide the same main download interface. You do not need to install both.

## Language

The interface uses the first of your browser's preferred languages that has a translation: English, Japanese, Simplified Chinese (also used for Traditional Chinese), or Russian. Other languages fall back to English. Change the language in your browser's settings and reload the page. The extension description on the browser's extensions page follows the language of the browser itself.

Controls and messages are named in English in this document.

## Usage

1. Open a world, a world list, one of your own avatars, your favorite avatars, or **Inventory > Items** on the VRChat website.
2. Find the added **Download VRCW**, **Download VRCA**, or **VRCP** control. Cards use a shorter label, and inventory controls appear below each item.
3. Choose a platform and, when available, a package version by its version, size, and date.
4. Select the download button.

Inventory controls appear only for entries that VRChat links to a downloadable item. Emojis, stickers, cosmetics, and photos have no such package. Two different items with the same name and image cannot be told apart on the page, so they get no controls.

If an avatar was uploaded by another account you own, first switch to the browser profile signed in with that uploader account. An avatar URL alone does not grant access across accounts.

## Common messages

- **Log in first**: VRChat returned `401`; sign in and reload the page.
- **Use uploader account**: the signed-in account does not match the avatar uploader.
- **Access denied**: the current session cannot access that resource.
- **URL hidden**: a package exists for the selected platform, but VRChat did not expose its download URL.
- **Not in inventory**: the item is no longer in the signed-in account's inventory.
- **VRChat blocked VRCW / VRCA / VRCP**: the server requires a verified client or rejected the request with `403`.
- **Allow .vrcp**: Tampermonkey does not accept that extension yet; add it to **Whitelisted File Extensions**.
- **No bundles / No platform**: the API did not expose a compatible package.

## Privacy and permissions

The extension does not request or store passwords, authentication tokens, two-factor authentication codes, or cookie values. It uses the active browser session without exporting it. It also contains no analytics, telemetry, remote code, native host, or cache conversion component.

| Permission | Purpose |
| --- | --- |
| `downloads` | Save an authorized VRCW, VRCA, or VRCP package. |
| `storage` | Temporarily track download status and progress. |
| VRChat domain access | Read package metadata and download only from allowed official hosts. |

## Project structure

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3 extension configuration. |
| `vrcwDownloader.user.js` | Asset detection, interface, ownership and inventory validation, and package selection. |
| `background.js` | Native browser downloads and progress tracking with additional validation. |
| `popup.html`, `popup.css`, `popup.js` | Extension status and quick links. |
| `_locales/` | Translations of the popup and the extension description. Website controls are translated in `vrcwDownloader.user.js`. |
| `tests/` | Permission, package-selection, inventory, localization, security, and public-surface tests. |

## Development and testing

Node.js 18 or newer is required. The project has no runtime dependencies or third-party packages to install.

```powershell
npm run verify
```

This command checks JavaScript syntax and runs the complete test suite with the built-in Node.js test runner.

## License

[LICENSE](LICENSE).

This is an unofficial community project. It is not affiliated with, endorsed by, or maintained by VRChat Inc.
