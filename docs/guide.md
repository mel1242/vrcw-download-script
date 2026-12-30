[Back to the README](../README.md) · [Development](development.md)

# Guide

A Manifest V3 browser extension for Chrome, Edge, Firefox, and Opera / Opera GX, and a Tampermonkey userscript, that add authorized VRChat package download controls to the VRChat website:

- `.vrcw` world packages when the current session can access them;
- `.vrca` avatar packages, your own or other people's, when VRChat gives the signed-in account a download URL for them;
- `.vrcp` item packages (props and companions) held in the signed-in account's own VRChat inventory;
- the emojis, stickers, cosmetics (drones, portals, warp effects, and loading screens), and accessories in that inventory, including archived ones;
- search boxes for [items](#search-the-inventory) on the inventory pages, [public avatars](#search-public-avatars) on the Avatars page, [avatars for sale](#search-the-marketplace) on the Marketplace pages, and [private worlds](#search-private-worlds) on the Discover Worlds page;
- a field in the bottom right corner that [downloads an item by its ID](#download-by-id);
- a **Redeem** link in the menu on the left, below **Help Desk**, that opens VRChat's page for [redeeming codes](https://vrchat.com/home/redeem);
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
  <img src="images/extension-popup.png" alt="VRChat Asset Downloader popup" width="300">
</p>

### World package controls (VRCW)

![VRCW download, platform, and version controls](images/vrcw-controls.png)

### Avatar package controls (VRCA)

![VRCA download, platform, and version controls](images/vrca-controls.png)

### Version menu and inventory item controls (VRCP)

| Version menu | Inventory card |
| --- | --- |
| <img src="images/version-menu.png" alt="Version menu listing version, size, date, and a mark on unencrypted files" width="370"> | <img src="images/inventory-controls.png" alt="Inventory card with the ID above the image and the VRCP download, platform, and version controls below it" width="215"> |

## How it works

The script runs only on `vrchat.com`. It detects world and avatar pages or cards and inventory item cards, then queries the VRChat API through the browser session that is already signed in.

For worlds and avatars, VRChat decides whether the signed-in account receives a download URL. The script adds no check of its own.

Before downloading anything from an inventory card, it checks when the download button is clicked that the item is still held by the signed-in account, or is an item VRChat grants to everyone. Items are not limited to those you uploaded, so make sure you have permission to use the file. An item that you [enter by its ID](#download-by-id) or find with the [search box](#search-the-inventory) does not have to be in your inventory; as with worlds and avatars, VRChat decides.

Sizes and dates come from VRChat's file metadata; a size is the size of the download, and a date is the local date on which that version was created. While the newest version is selected, the control shows its size, for example **Latest 76.3MB**; an older version is shown with its version number, size, and date. `—` means that VRChat does not expose the value to your account, as can happen for assets uploaded by someone else.

Loading a size takes up to two API requests per asset. Cards therefore load it only when they come into view, a few at a time.

If VRChat reports too many requests (`429`), nothing more is sent to its API for a minute, or longer if VRChat asks for it. The control or search that needs an answer then counts down the seconds and shows the time, on your computer's clock, from which access is possible again. An open version menu or search continues by itself; a download button has to be selected again.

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

The ID of the download (`prop_…`, `file_…`, `aab_…`, or `avp_…`) is shown above the image of each item. One click selects all of it, so that you can copy it. The title at the bottom of the image is VRChat's own. Emojis and stickers have none there, so the title from your inventory is shown below their image. The Photo Gallery is left as it is.

Emoji and sticker cards are drawn without a name or an image address, so a card is matched with the item ID that VRChat's own page code keeps for it. That ID is only used to find the item in the signed-in account's inventory.

### Search the inventory

<img src="images/inventory-search.png" alt="Search box above the inventory with menus for the category and the order, and four hits, each with an image, title, category, ID, tags, and the download, platform, and version controls" width="640">

The search box is above the title of every inventory page. Hits appear while you type:

- A search matches any part of a title, even a single letter. From three characters on, it also matches any part of an ID. Hits whose whole title or ID matches come first and are marked **Exact match**. Upper case, full-width letters, and extra spaces make no difference.
- A search also matches the tags of an item: the tags and collections that VRChat gives it, **VRC+** for items of subscribers, and its category, such as *portal*. Start with **#** to leave out the IDs, for example `#winter`.
- A search also matches any part of the name of the maker, such as `nae`. Each hit names the maker as **by …** when VRChat tells who it is.
- The menus to the left limit the hits to a category and sort them by match, date, or title. They also work without a search text, for example to list all portals. The date is the one on which the item was created, not the one on which you received it.
- Each hit shows its image, title, category, tags, and ID, with an icon that copies the ID, followed by the download button and the platform and version menus.
- Items (props and companions), cosmetics, accessories, emojis, and stickers are searched, including archived ones. The Photo Gallery is not.
- The list shows how many hits there are. Scroll down to see the next ones.
- **↓** and **↑** move between the box and the download buttons of the hits. **Escape** or a click elsewhere closes the list.

Items that you do not own are found as well, as far as VRChat lists them:

| Not in your inventory | Found by |
| --- | --- |
| Drones, portals, warp effects, and loading screens | Title, ID, or tag, from VRChat's lists of published cosmetics. VRChat may not offer such a list for every kind. |
| Items that VRChat has handed out in its drops, and the contents of their bundles | Title, ID, or tag. VRChat only lists the IDs of these items, so their details are loaded one per second while you search. The browser keeps them for 30 days. |
| Items that VRChat's own store sells or sold, which other people have made | Title, ID, tag, or maker. VRChat lists what is for sale today; the wiki of VRChat names every listing with its ID, also those that are no longer on sale, such as the permanent collection of accessories. The items in each listing are loaded one per second while you search and kept for 30 days. Type part of the name of what you want, or of the maker that the wiki names: that listing is read first, and what a bundle holds is found by the name of the bundle as well. |
| 28 props that VRChat handed out without a listing, such as the Campfire, the Groan Tube, or the Bigscreen Beyond 2e: VRChat Edition | Title. The script knows their IDs and asks VRChat for one as soon as part of its name is typed. |
| Anything else, for example an item that is only sold by another creator | Its complete ID (`prop_…`, `file_…`, `aab_…`, `avp_…`, or the template ID `invt_…`) |

Items of drops that have not started yet are left out. VRChat decides whether your account receives a file, and its refusal is final. Being able to download an item grants no right to use it.

### Download by ID

<img src="images/download-by-id.png" alt="The ID field with an ID, an image, its title, and the download, platform, and version controls" width="360">

The field in the bottom right corner is on every page of the VRChat website except the sign-in pages. VRChat's cookie notice covers it until you answer the notice.

- While the site's friends list is open, the field is hidden and does not react. It comes back when you close the list. A running download continues, and its message waits until the list is closed.
- On narrow screens such as phones (up to 768 pixels wide), the field is folded away at the right edge. The **ID** button opens it, and the arrow folds it away again.

1. Enter or paste a complete ID and press **Enter**. The field accepts half-width characters only.
2. The image of the item appears, with the ID above it and the title below it, followed by the download button and the platform and version menus.
3. Select the download button. When the file is saved, a message says so and the field is empty again, ready for the next ID.

| ID | Item | Image shown |
| --- | --- | --- |
| `prop_…` | Item (prop or companion) | The one VRChat gives for the item |
| `aab_…` | Cosmetic, or the effect of an emoji | The one VRChat gives for the item |
| `avp_…` | Accessory | The one VRChat gives for the item |
| `file_…` | Emoji, sticker, or another image on VRChat. There is no platform menu, because an image is the same on every platform. | The image itself |

If VRChat gives no image for an item, the image is taken from the same item in your inventory. If it is not there either, **No image** appears; the download works all the same. VRChat gives no title for a `file_` ID, so an image has one only if it belongs to an emoji or a sticker in your inventory. A `file_` ID of a world, an avatar, or an item package is refused.

The item does not have to be in your inventory. VRChat decides whether your account receives the file, and its refusal is final. Being able to download an item grants no right to use it. **Escape** or **×** clears the field.

### Avatars

The controls work on every avatar page and card, not only on your own avatars. The script asks VRChat for the avatar's packages and downloads them only if the answer contains a download URL. If VRChat lists a package without a URL, the control reports that the URL is hidden; the script does not try to obtain it in another way. VRChat does not document when it gives out the URLs of other people's avatars, public or private. An avatar that is sold in the Avatar Marketplace can be downloaded only by an account that has bought it, or by its seller; for everyone else, the control says **Not purchased**. In the search boxes below, the controls say **In preparation** in both cases. Being able to download an avatar grants no right to use it, so make sure you have the creator's permission.

### Search public avatars

<img src="images/avatar-search.png" alt="Search box for public avatars with a menu for the order, and four hits, each with an image, name, author, URL, tags, and the download, platform, and version controls" width="640">

The search box is above **Current Avatar** on the [Avatars page](https://vrchat.com/home/avatars) and above **Favorite Avatars** on the [Favorite Avatars page](https://vrchat.com/home/favorites/avatar). It works like the [search box of the inventory](#search-the-inventory), with these differences:

- It matches any part of the name, the author, and the tags, even a single letter. Start with **#** to search the tags and authors only.
- Each hit shows its image, name, author, URL, and tags. The icon next to the URL copies it, and the URL itself opens the avatar in a new tab. The download button and the platform and version menus follow.
- VRChat is asked for each search. So the hits appear a moment after you stop typing, ten at a time, and the next ones when you scroll down.
- VRChat's own search can miss parts of words. The script therefore also reads VRChat's list of these avatars and looks for the text itself. It reads one page every half second, up to 2,000 hits of the search and 10,000 avatars of the list, so a search can take more than two minutes to complete. Better hits can still move to the top until then. Closing the list stops it, and what was read is kept until you reload the page.

| Avatar | Found by |
| --- | --- |
| Avatars that VRChat's own search lists as free, featured avatars, your favorites, and your own public avatars | Name, author, or tag. VRChat also finds some of them by other text, such as the description. |
| The public avatars of one author | The ID (`usr_…`) or the profile URL of the author |
| Public avatars in the community database PAW, if you switch it on | Name, author, or other text |
| Any other public avatar | Its URL (`https://vrchat.com/home/avatar/avtr_…`) or its complete ID (`avtr_…`) |

VRChat does not offer a search of all public avatars and does not document which ones its search lists. The switch at the end of the list therefore adds [PAW](https://paw.amelia.fun/), a database of public avatars that a player runs. It is off until you switch it on, because every text that you search for is then also sent to `paw-api.amelia.fun`. No cookies and nothing about your VRChat account are sent, but like every server, PAW sees your IP address. PAW has no connection to this project or to VRChat and can be out of date or unavailable. Its hits go through the same checks as all others. The Firefox extension does not offer the switch, because Mozilla requires a separate consent dialog for such requests; Tampermonkey in Firefox does.

Before an avatar is shown, the script reads its current data from VRChat. It leaves out:

- avatars that VRChat reports as deleted or does not find, whether the author, VRChat, or a copyright (DMCA) notice was the reason;
- avatars that are not public, including those that were public before;
- avatars with incomplete data: no name, no image, an unfinished upload, no package for PC, Android, or iOS, or a file that VRChat no longer has.

An avatar whose package exists but whose URL VRChat withholds is shown, and its download button says **In preparation**. See [Avatars](#avatars).

### Search the marketplace

<img src="images/marketplace-search.png" alt="Search box for avatars for sale with menus for the category, for purchased avatars and samples, and for the order, and three hits, each with an image, name, author, ID, tags, and the download, platform, and version controls" width="640">

The search box is above the title of the [Marketplace pages](https://vrchat.com/home/marketplace). It works like the [search for public avatars](#search-public-avatars), with these differences:

- It covers the avatars that are for sale in VRChat's Avatar Marketplace. Each hit shows the ID of the avatar with a copy icon.
- The first menu limits the hits to one of VRChat's avatar styles, such as *Anime* or *Furry*.
- The second menu shows either the avatars that you have bought (**Purchased**) or those that you have not (**Samples**), which you can try on in VRChat before buying.
- The third menu sorts by match, listing date, or name. The menus also work without a search text; the list is then read as you scroll.

Only avatars that you have bought, or that you sell yourself, can be downloaded, and only if VRChat gives your account a URL. For all others, the download button and the version menu say **In preparation**.

### Search private worlds

<img src="images/world-search.png" alt="Search box for private worlds with a menu for the order, and three hits, each with an image, name, author, URL, tags, and the download, platform, and version controls" width="640">

The search box is above **Discover Worlds** on the [Worlds page](https://vrchat.com/home/worlds). It matches the name, the author, and the tags, and each hit shows the URL of the world with a copy icon.

| World | Found by |
| --- | --- |
| Your own private worlds, and private worlds among your favorites and recently visited worlds | Name, author, or tag |
| Any other world that your account may see, private or public | Its URL (`https://vrchat.com/home/world/wrld_…`) or its complete ID (`wrld_…`) |

VRChat lists the private worlds of other people nowhere, and no database of them is used. Worlds that were deleted, that your account may not see, or that have incomplete data are left out.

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
| Other Chromium-based browsers with Manifest V2 | `mv2` | `chrome://extensions` | Chromium 150 |

Opera numbers its versions differently: 134 is the first one built on Chromium 150. The browsers refuse to load the extension in an older version. The Tampermonkey version supports the same browser versions but does not check them.

**Chrome, Edge, Opera, Opera GX, and other Chromium-based browsers**

1. Open the extensions page and enable **Developer mode**.
2. Select **Load unpacked** and choose the folder for your browser.
3. Open `https://vrchat.com/home`, sign in, and reload the page.

**Firefox**

1. Open `about:debugging#/runtime/this-firefox` and select **Load Temporary Add-on**.
2. Choose `manifest.json` in the `firefox` folder.
3. Open `https://vrchat.com/home`, sign in, and reload the page.

Firefox removes a temporary add-on when it closes. A permanent installation in the regular Firefox release needs a package signed by Mozilla, for example through your own [addons.mozilla.org](https://addons.mozilla.org/developers/) account; `npm run package` creates the `.xpi` file to submit. The Tampermonkey version below stays installed without this step.

### Manifest V2

The `mv2` folder, also available as a ZIP on the [releases page](https://github.com/mel1242/vrcw-download-script/releases), contains the same extension for Chromium-based browsers that still accept Manifest V2. It has the same functions, permissions, and updates. Extract the ZIP to a permanent folder and load that folder as described above.

| Browser | Manifest V2 |
| --- | --- |
| Thorium 159, Brave (Chromium 159), Vivaldi (Chromium 156) | Works |
| Edge 159, Opera and Opera GX (Chromium 159) | Works, but their own folders above are the better choice |
| Google Chrome 159 | Refuses it: "unsupported manifest version" |

Most of these browsers show a note that Manifest V2 is deprecated. If a browser drops it in a later version, remove the extension and load the `chrome` folder.

**Updating from 5.3.0 or older:** the repository's root folder can no longer be loaded as an extension. Remove the old entry from the extensions page and load the folder for your browser.

### Faster downloads

A server often limits the speed of each request. Loading a large file in several parts at the same time then takes less time. If your own connection is the limit, it changes nothing.

| You use | What to do |
| --- | --- |
| Extension in Chrome, Opera, Opera GX, or Thorium | Open `chrome://flags/#enable-parallel-downloading` (in Opera, `opera://flags/#enable-parallel-downloading`), select **Enabled**, and restart the browser. It then loads the file in three parts. |
| Extension in Edge | Nothing helps at the moment: in our test, Edge 159 for Linux did not split any download, even with that flag enabled. |
| Extension in Firefox | Open the popup of the extension and switch on **Download in parallel parts**. Firefox has no such function of its own. |
| Tampermonkey, in any browser | Nothing: the script itself loads eight parts at a time. If you have added the file extensions to Tampermonkey's **Whitelisted File Extensions**, the browser does the download, and its flag counts. |

If the parts do not fit together or the server does not offer them, the file is loaded as a whole. Files up to 1 MB always take one request. In Firefox and with Tampermonkey, the page holds the file in memory until it is complete, so keep the page open.

Two other settings that are often recommended:

- **`network.http.max-persistent-connections-per-server`** (Firefox, `about:config`) limits the connections to a server that uses HTTP/1.1, for example behind some proxies and virus scanners. The extension uses up to eight of them. VRChat's servers use HTTP/2, where all requests share one connection, so the setting makes no difference there.
- **QUIC** (HTTP/3): VRChat's servers did not offer it in December 2026. Nothing in the extension stands in the way; the browser uses it as soon as they do.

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
| Extension from a folder: Chrome, Edge, Opera, Opera GX, Manifest V2 | The page offers the version. The extension replaces the files in its own folder with the newest ones from this repository and restarts. | Select **Update**, then **Update now**, and allow the change. The first time, also choose the folder. |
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
3. Choose a platform and, when available, a package version by its version, size, and date. The platform is PC until you choose another one, and your choice applies to that item only, until you reload or leave the page.
4. Select the download button.

To download an item whose ID you know, use the field in the bottom right corner instead: see [Download by ID](#download-by-id).

The photo gallery and prints have no controls.

## Common messages

- **Log in first**: VRChat returned `401`; sign in and reload the page.
- **Access denied**: the current session cannot access that resource.
- **In preparation**: only in the searches for public avatars and in the marketplace. Your account has not bought the avatar, or VRChat did not expose its download URL. The script cannot tell whether that will change.
- **URL hidden**: a package exists for the selected platform, but VRChat did not expose its download URL.
- **Too many requests (429)**: VRChat limits how much can be requested. Wait until the time that the message shows.
- **VRChat found nothing with this ID**: the ID does not exist, was deleted, or is not visible to your account.
- **Not purchased**: the avatar is for sale in the Avatar Marketplace, and the signed-in account has not bought it.
- **Not in inventory**: the item is no longer in the signed-in account's inventory.
- **VRChat blocked VRCW / VRCA / VRCP / BUNDLE**: the server requires a verified client or rejected the request with `403`.
- **Allow .vrcp**: Tampermonkey does not accept that extension and the script could not load the file itself; add the extension to **Whitelisted File Extensions**.
- **Some older versions could not be loaded**: select the message at the bottom of the version menu to try again.
- **No bundles / No platform**: the API did not expose a compatible package.
- **Error (114514)**: none of the other messages fits, for example because VRChat's server failed. Try again later. The browser's console has the details.

## Privacy and permissions

The extension does not request or store passwords, authentication tokens, two-factor authentication codes, or cookie values. It uses the active browser session without exporting it. It also contains no analytics, telemetry, native host, or cache conversion component, and runs only code from its own files. To find new versions, it reads files of this repository from `raw.githubusercontent.com` and, during an update, `api.github.com`; these requests contain no information about you or your VRChat session.

What you type into the search boxes for avatars and worlds is sent to VRChat, like a search on its website. The search of the inventory runs in your browser; its core is a small WebAssembly module, `search.wasm`, whose source code is in `wasm/`. Only if you switch on the [community database](#search-public-avatars), the text that you search for in public avatars is also sent to `paw-api.amelia.fun`, without cookies or information about your VRChat account. The switch is off by default, is remembered in your browser, and can be switched off at any time.

| Permission | Purpose |
| --- | --- |
| `downloads` | Save an authorized package or image. |
| `scripting` | Bring VRChat pages that are already open to a new version of the extension. |
| `storage` | Temporarily track download status, and remember the last update and, in Firefox, the switch for parallel downloads. |
| VRChat domain access | Read package metadata and file headers, and download only from allowed official hosts. |
