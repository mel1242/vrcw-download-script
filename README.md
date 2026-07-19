# VRChat Authorized Asset Downloader

A Manifest V3 browser extension and Tampermonkey userscript that add authorized VRChat package download controls to the VRChat website:

- `.vrcw` world packages when the current session can access them;
- `.vrca` avatar packages only when the signed-in account is the uploader;
- PC, Android, and iOS platform selection;
- selection from the package versions exposed by VRChat;
- strict validation of hosts, paths, file types, identifiers, and output filenames before a download begins.

The public release **does not convert `__data` cache files**, install native executables, or use `nativeMessaging`.

> Use this tool only for content you own or have explicit permission to download. It does not bypass VRChat access controls or server-side restrictions.

## Interface preview

These screenshots were captured from the real English v5.1.0 extension running in Opera GX. Only extension-owned controls are shown; surrounding VRChat content, account details, asset names, and identifiers are intentionally excluded.

### Extension popup

<p align="center">
  <img src="docs/images/extension-popup.png" alt="VRChat Authorized Asset Downloader popup in Opera GX" width="300">
</p>

### World package controls (VRCW)

| Ready to download | Download request in progress |
| --- | --- |
| ![VRCW download, platform, and version controls](docs/images/vrcw-controls.png) | ![VRCW download request showing the Fetching status](docs/images/vrcw-download-attempt.png) |

### Owner-authorized avatar package controls (VRCA)

| Ready to download | Authorization and package request in progress |
| --- | --- |
| ![VRCA download, platform, and version controls](docs/images/vrca-controls.png) | ![VRCA authorization and package request showing the Fetching status](docs/images/vrca-download-attempt.png) |

The **Fetching...** state appears immediately after selecting a download. VRChat then decides whether the signed-in session may access the requested package.

## How it works

The script runs only on `vrchat.com`. It detects world and avatar pages or cards, then queries the VRChat API through the browser session that is already signed in.

Before downloading a VRCA, it checks twice that the returned `authorId` matches the signed-in account: once while loading the package and again when the download button is clicked. This second check protects against account changes between opening the version menu and starting the download.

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
2. Open [vrcwDownloader.user.js version 5.1.0](https://raw.githubusercontent.com/maikyes/vrchat-authorized-asset-downloader/87821bd56408ded443ae01b8f1bbf8026d7f2a9e/vrcwDownloader.user.js). Tampermonkey should display its installation screen.
3. Confirm the userscript installation.
4. If Tampermonkey asks, enable browser downloads and add `vrcw` and `vrca` to **Whitelisted File Extensions**.
5. Sign in to `vrchat.com` and reload the page.

The native extension and userscript provide the same main download interface. You do not need to install both.

## Usage

1. Open a world, a world list, one of your own avatars, or your favorite avatars on the VRChat website.
2. Find the added **Download VRCW** or **Download VRCA** control.
3. Choose a platform and, when available, a package version.
4. Select the download button.

If an avatar was uploaded by another account you own, first switch to the browser profile signed in with that uploader account. An avatar URL alone does not grant access across accounts.

## Common messages

- **Log in first**: VRChat returned `401`; sign in and reload the page.
- **Use uploader account**: the signed-in account does not match the avatar uploader.
- **Access denied**: the current session cannot access that resource.
- **URL hidden**: a package exists for the selected platform, but VRChat did not expose its download URL.
- **VRChat blocked VRCA**: the server requires a verified client or rejected the request with `403`.
- **No bundles / No platform**: the API did not expose a compatible package.

## Privacy and permissions

The extension does not request or store passwords, authentication tokens, two-factor authentication codes, or cookie values. It uses the active browser session without exporting it. It also contains no analytics, telemetry, remote code, native host, or cache conversion component.

| Permission | Purpose |
| --- | --- |
| `downloads` | Save an authorized VRCW or VRCA package. |
| `storage` | Temporarily track download status and progress. |
| VRChat domain access | Read package metadata and download only from allowed official hosts. |

## Project structure

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3 extension configuration. |
| `vrcwDownloader.user.js` | Asset detection, interface, ownership validation, and package selection. |
| `background.js` | Native browser downloads and progress tracking with additional validation. |
| `popup.html`, `popup.css`, `popup.js` | Extension status and quick links. |
| `tests/` | Permission, package-selection, security, and public-surface tests. |

## Development and testing

Node.js 18 or newer is required. The project has no runtime dependencies or third-party packages to install.

```powershell
npm run verify
```

This command checks JavaScript syntax and runs the complete test suite with the built-in Node.js test runner.

## License

[LICENSE](LICENSE).

This is an unofficial community project. It is not affiliated with, endorsed by, or maintained by VRChat Inc.
