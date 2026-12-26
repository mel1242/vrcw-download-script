<p align="center">
  <img src="icons/repository/icon.png" alt="" width="160">
</p>

# VRChat Authorized Asset Downloader

A Manifest V3 browser extension and Tampermonkey userscript that add download buttons for worlds, avatars, and inventory items to the VRChat website, search boxes for [inventory items](docs/guide.md#search-the-inventory), [public avatars](docs/guide.md#search-public-avatars), [avatars for sale](docs/guide.md#search-the-marketplace), and [private worlds](docs/guide.md#search-private-worlds), and a field for [downloading an item by its ID](docs/guide.md#download-by-id). Use it only for content that you own or have permission to download.

## Requirements

A VRChat account and one of these browsers:

| Browser | Version | Extension folder |
| --- | --- | --- |
| Google Chrome | 150 or newer | `chrome` |
| Microsoft Edge | 150 or newer | `edge` |
| Opera, Opera GX | 134 or newer | `opera` |
| Firefox | 150 or newer | `firefox` |
| Thorium, Brave, Vivaldi, and other Chromium-based browsers | Chromium 150 or newer | `chrome`, or `mv2` for [Manifest V2](docs/guide.md#manifest-v2) |

## Install

Use Tampermonkey or the extension, not both.

**Tampermonkey**

1. Install [Tampermonkey](https://www.tampermonkey.net/). Except in Firefox, also open its details on the browser's extensions page and turn on **Allow User Scripts**.
2. Open the [script](https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js) and select **Install**.
3. Open <https://vrchat.com/home> and sign in.

**Browser extension**

1. Select **Code > Download ZIP** on GitHub and extract it to a permanent folder.
2. Chrome, Edge, Opera: on the extensions page, turn on **Developer mode**, select **Load unpacked**, and choose the folder from the table.<br>
   Firefox: on `about:debugging#/runtime/this-firefox`, select **Load Temporary Add-on** and choose `firefox/manifest.json`. Firefox removes it when it closes.
3. Open <https://vrchat.com/home> and sign in.

## Documentation

[Guide](docs/guide.md) · [Development](docs/development.md) · [License](LICENSE)

Unofficial community project, not affiliated with VRChat Inc.
