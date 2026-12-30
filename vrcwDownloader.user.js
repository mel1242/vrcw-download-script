// ==UserScript==
// @name         VRChat Authorized Asset Downloader
// @namespace    https://vrchat.com/
// @version      6.3.0
// @description  Adds VRCW world, VRCA, and own-inventory item (VRCP, emoji, sticker, cosmetic, accessory) download controls to VRChat. Works in Tampermonkey and in the Chrome, Edge, Firefox, and Opera extensions.
// @description:ja     VRChatのサイトに、VRCWワールド、VRCAアバター、所持しているアイテム（VRCP、絵文字、ステッカー、コスメティック、アクセサリー）のダウンロード操作を追加します。
// @description:zh-CN  在 VRChat 网站上添加 VRCW 世界、VRCA 虚拟形象以及本人库存物品（VRCP、表情、贴纸、装扮、配饰）的下载控件。
// @description:ru     Добавляет на сайт VRChat кнопки скачивания миров VRCW, аватаров VRCA и предметов из вашего инвентаря (VRCP, эмодзи, стикеры, косметика, аксессуары).
// @author       VRCUploader Team + Opera GX compatibility edition
// @license      GPL-3.0-or-later
// @homepageURL  https://github.com/maikyes/vrchat-authorized-asset-downloader
// @supportURL   https://github.com/maikyes/vrchat-authorized-asset-downloader/issues
// @source       https://github.com/VRCUploader/vrcw-download-script
// @icon         https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/icons/tampermonkey.png
// @updateURL    https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js
// @downloadURL  https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js
// @match        https://vrchat.com/*
// @match        https://www.vrchat.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_notification
// @connect      vrchat.com
// @connect      www.vrchat.com
// @connect      api.vrchat.cloud
// @connect      vrchat.cloud
// @connect      raw.githubusercontent.com
// @connect      paw-api.amelia.fun
// ==/UserScript==

(function () {
    'use strict';

    const SCRIPT_VERSION = '6.3.0';
    const makeUniqueId = () => globalThis.crypto?.randomUUID?.() ||
        `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const INSTANCE_ID = makeUniqueId();
    const STYLE_ID = 'vrcw-downloader-style';
    const DISPOSE_EVENT = 'vrcw-downloader:dispose';
    const UUID_PATTERN = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
    const USER_ID_RE = new RegExp(`usr_${UUID_PATTERN}`);
    const ASSET_TYPES = Object.freeze({
        world: Object.freeze({
            kind: 'world',
            idPattern: new RegExp(`(wrld_${UUID_PATTERN})`),
            routePattern: new RegExp(`^/home/world/(wrld_${UUID_PATTERN})(?:/|$)`),
            apiCollection: 'worlds',
            extension: 'vrcw',
            linkSelector: 'a[href*="/home/world/wrld_"]',
            cardSelector: '[aria-label="World Card"], [data-testid*="world-card" i]',
            infoSelector: '[aria-label="World Info"], [data-testid*="world-info" i]',
            cardAriaLabel: 'World Card',
        }),
        avatar: Object.freeze({
            kind: 'avatar',
            idPattern: new RegExp(`(avtr_${UUID_PATTERN})`),
            routePattern: new RegExp(`^/home/avatar/(avtr_${UUID_PATTERN})(?:/|$)`),
            apiCollection: 'avatars',
            extension: 'vrca',
            linkSelector: 'a[href*="/home/avatar/avtr_"]',
            cardSelector: '[aria-label="Avatar Card"], [data-testid*="avatar-card" i]',
            infoSelector: '[aria-label="Avatar Info"], [data-testid*="avatar-info" i]',
            cardAriaLabel: 'Avatar Card',
        }),
        // Inventory items have no page or link of their own: cards are matched
        // against the signed-in account's inventory (see fetchInventoryItems).
        prop: Object.freeze({
            kind: 'prop',
            idPattern: new RegExp(`(prop_${UUID_PATTERN})`),
            apiCollection: 'props',
            extension: 'vrcp',
            mimeType: 'application/x-prop',
            requiresInventory: true,
        }),
        // VRChat names no file type for the next two, so a type that it reports
        // is kept (looseExtension) and `extension` is the general Unity one.
        accessory: Object.freeze({
            kind: 'accessory',
            idPattern: new RegExp(`(avp_${UUID_PATTERN})`),
            apiCollection: 'avatarparts',
            extension: 'assetbundle',
            looseExtension: /^vrc[a-z0-9]{1,3}$/,
            label: 'BUNDLE',
            requiresInventory: true,
        }),
        // Drones, portals, warp effects, loading screens, and emoji effects.
        cosmetic: Object.freeze({
            kind: 'cosmetic',
            idPattern: new RegExp(`(aab_${UUID_PATTERN})`),
            apiCollection: 'adminassetbundles',
            extension: 'assetbundle',
            looseExtension: /^vrc[a-z0-9]{1,3}$/,
            label: 'BUNDLE',
            requiresInventory: true,
        }),
        // The picture of an emoji or a sticker: one file for every platform.
        image: Object.freeze({
            kind: 'image',
            idPattern: new RegExp(`(file_${UUID_PATTERN})`),
            extension: 'png',
            looseExtension: /^(?:png|jpe?g|gif|webp)$/,
            requiresInventory: true,
        }),
    });
    const ASSET_SPECS = Object.freeze(Object.values(ASSET_TYPES));
    // The item types that can be downloaded by entering an ID.
    const ID_SPECS = Object.freeze(ASSET_SPECS.filter(spec => spec.requiresInventory));
    const LINKED_SPECS = Object.freeze(ASSET_SPECS.filter(spec => spec.linkSelector));
    // The links in the search box belong to this script.
    const ASSET_LINK = LINKED_SPECS.map(spec => `${spec.linkSelector}:not(.vrcw-search a)`).join(', ');
    // The item types on each inventory page.
    const INVENTORY_TYPES = Object.freeze({
        items: 'prop',
        accessories: 'accessory',
        cosmetics: 'droneskin,portalskin,warpeffect,loadingscreen',
        emojis: 'emoji',
        stickers: 'sticker',
    });
    const INVENTORY_ROUTE_RE = new RegExp(
        `^/home/inventory/(${Object.keys(INVENTORY_TYPES).join('|')})(?:/([a-z-]+))?/?$`, 'i');
    const INVENTORY_ITEM_ID_RE = new RegExp(`^invt?_${UUID_PATTERN}$`);
    const IDENTIFY_EVENT = 'vrcw-downloader:identify';
    // The most that VRChat sends at once in most of its lists.
    const LIST_SIZE = 100;
    const INVENTORY_MAX_PAGES = 10;
    const INVENTORY_RETRY_MS = 60 * 1000;
    // The pages with a search box.
    const SEARCH_PATHS = Object.freeze({
        inventory: /^\/home\/inventory(?:\/|$)/,
        // The favorite avatars are public avatars as well: the same search.
        avatars: /^\/home\/avatars\/?$|^\/home\/favorites\/avatar(?:\/|$)/,
        marketplace: /^\/home\/marketplace(?:\/|$)/,
        worlds: /^\/home\/worlds\/?$/,
    });
    const VALUE_SEPARATOR = ' · ';
    // Shows a single world, to launch it or to join an instance from a link.
    const LAUNCH_ROUTE_RE = /^\/home\/launch(?:\/|$)/;
    // The ID field is on every page of the site except the sign-in pages.
    const ID_ROUTE_RE = /^\/home(?:\/(?!login|register|(?:email)?twofactorauth)|$)/;
    const FILE_PATH_RE = /^\/api\/1\/file\/(file_[0-9a-zA-Z-]+)\/(\d+)\/file(?:\/variant\/([a-z0-9_-]+))?\/?$/i;
    // Bundles of cosmetics are on a host of their own, without file versions.
    const COSMETIC_HOST = 'assets.vrchat.com';
    const COSMETIC_PATH_RE = /^\/adminfiles\/(adfl_[^/]+)$/;
    // /image/…/256 is a reduced copy of the original /file/….
    const IMAGE_PATH_RE = /^\/api\/1\/(?:file|image)\/(file_[0-9a-zA-Z-]+)\/(\d+)\/(?:file|\d+)\/?$/;
    const API_URL = 'https://vrchat.com/api/1/';
    const API_TIMEOUT_MS = 18000;
    const CACHE_TTL_MS = 5 * 60 * 1000;
    const CACHE_LIMIT = 120;
    const API_PAUSE_MS = 60 * 1000;
    const PRELOADS_AT_ONCE = 2;
    const PRELOADS_AT_ONCE_MULTIPLEXED = 4;
    const HEADER_BYTES = 16;

    // Stop an older copy if the script/extension is re-injected without a reload.
    document.dispatchEvent(new Event(DISPOSE_EVENT));

    const PLATFORMS = [
        { id: 'standalonewindows', label: 'PC' },
        { id: 'android', label: 'Android' },
        { id: 'ios', label: 'iOS' },
    ];
    const PLATFORM_IDS = PLATFORMS.map(platform => platform.id);
    // Pictures are the same on every platform.
    const IMAGE_PLATFORM = { id: 'image', label: 'Image' };

    // Every locale defines the same keys (tests/localization.test.cjs).
    // Tampermonkey's own setting names stay in English in every language.
    const MESSAGES = Object.freeze({
        en: {
            languageTag: 'en',
            nouns: { world: 'world', avatar: 'avatar', prop: 'item' },
            download: extension => `Download ${extension.toUpperCase()}`,
            downloadTitle: (platform, extension) => `Download ${platform} (.${extension}) bundle`,
            image: 'Image',
            downloadImageTitle: extension => `Download the original image (.${extension})`,
            latestShort: 'Latest',
            fetching: 'Fetching…',
            downloading: percent => percent == null ? 'Downloading…' : `Downloading… ${percent}%`,
            downloaded: version => `Downloaded v${version} ✓`,
            opened: version => `Download opened v${version} ✓`,
            loginShort: 'Log in first',
            login: 'Log in to vrchat.com and reload the page.',
            accessShort: 'Access denied',
            access: noun => `Your account does not have access to this ${noun}'s files.`,
            clientOnlyShort: extension => `VRChat blocked ${extension.toUpperCase()}`,
            clientOnly: noun => `VRChat requires a verified client to download ${noun} bundles. The extension cannot bypass a server-side 403 response.`,
            notInInventoryShort: 'Not in inventory',
            notInInventory: 'This item is not in the signed-in account\'s inventory. Reload the page and retry.',
            notPurchasedShort: 'Not purchased',
            notPurchased: 'This avatar is sold in the Avatar Marketplace, and your account has not bought it. Only its buyers and its seller can download it.',
            inPreparation: 'In preparation',
            rate: 'Too many requests (429)',
            rateLeft: seconds => `Time left: ${seconds} s`,
            rateUntil: time => `Access possible at ${time}`,
            timeoutShort: 'Timed out',
            timeout: 'VRChat took too long to respond. Please retry.',
            noPackagesShort: 'No bundles',
            noPackages: noun => `This ${noun} exposes no downloadable bundles for your session.`,
            noPlatformShort: platform => `No ${platform}`,
            noPlatform: (noun, platform) => `This ${noun} has no ${platform} bundle available.`,
            bundleUrlHiddenShort: platform => `${platform} found — URL hidden`,
            bundleUrlHidden: (noun, platform) =>
                `This ${noun} has a ${platform} bundle, but VRChat did not expose its download URL to this account.`,
            uploaderHint: ' Sign in with the uploader account and retry.',
            networkShort: 'Network error',
            network: 'Could not reach the VRChat API. Check your connection and retry.',
            unsafeShort: 'URL rejected',
            unsafe: 'VRChat returned an unexpected download URL, so it was blocked for safety.',
            fileTypeShort: 'Wrong file type',
            fileType: extension => `VRChat did not confirm this file as .${extension}; the download was blocked.`,
            downloadDisabledShort: 'Enable downloads',
            downloadDisabled: 'Enable Download Mode: Browser API in Tampermonkey.',
            whitelistShort: extension => `Allow .${extension}`,
            whitelist: extension => `Add ${extension} to Whitelisted File Extensions in Tampermonkey > Settings > Downloads.`,
            permissionShort: 'Allow downloads',
            permission: 'Grant Tampermonkey the browser downloads permission.',
            generic: 'Error (114514)',
            latest: 'Latest',
            versionColumns: ['Version', 'Size', 'Date'],
            versionCount: count => `Versions: ${count}`,
            searchingOlder: 'Searching for older versions…',
            olderFailed: 'Some older versions could not be loaded. Click to retry.',
            notEncrypted: 'Not encrypted',
            installedVersion: version => `v${version} is installed`,
            updatedVersion: version => `Updated to v${version}`,
            updateAvailable: version => `v${version} is available`,
            updateWithTampermonkey: 'Select Update, then confirm it in Tampermonkey. VRChat reloads by itself when you come back to this tab.',
            updateWithExtension: 'Select Update and allow the browser to replace the files in the extension\'s folder.',
            updateWithFirefox: 'Firefox cannot replace the files by itself. Select Update to open the instructions.',
            update: 'Update',
            later: 'Later',
            close: 'Close',
            loading: 'Loading…',
            platformPicker: 'Choose platform',
            versionPicker: 'Choose version',
            menuErrorRetry: 'Click to retry',
            idLabel: 'Download by ID',
            idPlaceholder: 'Enter ID: prop_ file_ aab_ avp_',
            idHalfWidth: 'Only half-width letters, digits, and symbols can be entered.',
            idInvalid: 'Enter a complete ID that starts with prop_, file_, aab_, or avp_.',
            idNotFound: 'VRChat found nothing with this ID.',
            idNotImage: 'This file is not an image. Only images can be downloaded with a file_ ID.',
            noImage: 'No image',
            downloadComplete: 'Download complete ✓',
            inventorySearch: {
                label: 'Search the inventory',
                placeholder: 'Search title, author, ID, or tag',
                none: 'No item has this title, author, ID, or tag. The Photo Gallery is not searched.',
                failed: 'VRChat did not send the list of your inventory. Try again in a minute.',
            },
            avatarSearch: {
                label: 'Search public avatars',
                placeholder: 'Public avatars: name, author, URL',
                none: 'No public avatar found. The search covers the avatars that VRChat lists as free or featured, your favorites, and your own public avatars. Any other public avatar can be found by its URL or its avtr_ ID.',
                failed: 'VRChat did not answer the search for avatars. Try again in a minute.',
                unavailable: 'This avatar is not shown: it was deleted, is not public, or its data is incomplete.',
            },
            marketplaceSearch: {
                label: 'Search the Avatar Marketplace',
                placeholder: 'Avatars for sale: name, seller, ID',
                none: 'No avatar for sale found. Try another category or a shorter text.',
                failed: 'VRChat did not answer the search in the marketplace. Try again in a minute.',
                unavailable: 'This avatar is not shown: it was deleted, your account cannot see it, or its data is incomplete.',
            },
            worldSearch: {
                label: 'Search private worlds',
                placeholder: 'Private worlds: name, author, URL',
                none: 'No private world found. The search covers your own private worlds and those among your favorites and recently visited worlds. VRChat does not list the private worlds of other people, but it shows them to those who enter their URL or wrld_ ID.',
                failed: 'VRChat did not answer the search for worlds. Try again in a minute.',
                unavailable: 'This world is not shown: it was deleted, your account cannot see it, or its data is incomplete.',
            },
            communitySearch: 'Also search PAW, a database kept by the community (sends the search text to paw-api.amelia.fun)',
            communityFailed: 'PAW, the community database, did not answer.',
            searchCount: count => `Found: ${count}`,
            searchElsewhere: count => `Nothing in this category. Found in other categories: ${count}`,
            searchProgress: (done, total) => `Loading items that you do not own… ${done}/${total}`,
            searchMore: count => `Show ${count} more`,
            searchShown: (shown, total) => `Found: ${total}, shown: ${shown}`,
            searchNext: 'Show more',
            author: name => `by ${name}`,
            exactMatch: 'Exact match',
            copyId: 'Copy ID',
            copyUrl: 'Copy URL',
            copied: 'Copied ✓',
            categories: {
                item: 'Item', companion: 'Companion', prop: 'Prop', accessory: 'Accessory',
                droneskin: 'Drone', portalskin: 'Portal', warpeffect: 'Warp effect',
                loadingscreen: 'Loading screen', cosmetic: 'Cosmetic',
                emoji: 'Emoji', sticker: 'Sticker', image: 'Image',
            },
            categoryLabel: 'Category',
            allCategories: { all: 'All types', item: 'All items', cosmetic: 'All cosmetics' },
            styles: {
                animal: 'Animal', anime: 'Anime', cartoon: 'Cartoon', fantasy: 'Fantasy',
                fashion: 'Fashion', furry: 'Furry', human: 'Human', objects: 'Objects',
                popculture: 'Pop Culture', realistic: 'Realistic', scifi: 'Sci-Fi',
            },
            ownerLabel: 'Purchased avatars, or samples: avatars that you have not bought',
            owners: { '': 'All', owned: 'Purchased', sample: 'Samples' },
            orderLabel: 'Sort',
            orders: {
                match: 'Best match', newest: 'Newest', oldest: 'Oldest',
                ascending: 'Title A→Z', descending: 'Title Z→A',
            },
            tags: 'Tags',
        },
        ja: {
            languageTag: 'ja',
            nouns: { world: 'ワールド', avatar: 'アバター', prop: 'アイテム' },
            download: extension => `${extension.toUpperCase()}をダウンロード`,
            downloadTitle: (platform, extension) => `${platform}版のバンドル（.${extension}）をダウンロード`,
            image: '画像',
            downloadImageTitle: extension => `元の画像（.${extension}）をダウンロード`,
            latestShort: '最新',
            fetching: '取得中…',
            downloading: percent => percent == null ? 'ダウンロード中…' : `ダウンロード中… ${percent}%`,
            downloaded: version => `v${version} ダウンロード完了 ✓`,
            opened: version => `v${version} ダウンロードを開きました ✓`,
            loginShort: 'ログインが必要',
            login: 'vrchat.comにログインして、ページを再読み込みしてください。',
            accessShort: 'アクセス不可',
            access: noun => `このアカウントには、この${noun}のファイルにアクセスする権限がありません。`,
            clientOnlyShort: extension => `VRChatが${extension.toUpperCase()}を拒否`,
            clientOnly: noun => `${noun}のバンドルをダウンロードするには、VRChatの認証済みクライアントが必要です。サーバーの403応答を、この拡張機能で回避することはできません。`,
            notInInventoryShort: 'インベントリにありません',
            notInInventory: 'このアイテムは、ログイン中のアカウントのインベントリにありません。ページを再読み込みして、もう一度お試しください。',
            notPurchasedShort: '未購入',
            notPurchased: 'このアバターはAvatar Marketplaceの販売品で、ログイン中のアカウントでは購入していません。ダウンロードできるのは購入者と販売者だけです。',
            inPreparation: '準備中',
            rate: '過剰アクセスです（429）',
            rateLeft: seconds => `残り時間 ${seconds}秒`,
            rateUntil: time => `アクセス可能時間 ${time}`,
            timeoutShort: 'タイムアウト',
            timeout: 'VRChatからの応答に時間がかかりすぎました。もう一度お試しください。',
            noPackagesShort: 'バンドルなし',
            noPackages: noun => `この${noun}には、現在のアカウントでダウンロードできるバンドルがありません。`,
            noPlatformShort: platform => `${platform}版なし`,
            noPlatform: (noun, platform) => `この${noun}には、${platform}版のバンドルがありません。`,
            bundleUrlHiddenShort: platform => `${platform}版あり・URL非公開`,
            bundleUrlHidden: (noun, platform) =>
                `この${noun}には${platform}版のバンドルがありますが、VRChatはこのアカウントにダウンロードURLを公開していません。`,
            uploaderHint: 'アップロードしたアカウントでログインして、もう一度お試しください。',
            networkShort: '通信エラー',
            network: 'VRChat APIに接続できませんでした。通信環境を確認して、もう一度お試しください。',
            unsafeShort: 'URLを拒否',
            unsafe: 'VRChatから想定外のダウンロードURLが返されたので、安全のためブロックしました。',
            fileTypeShort: 'ファイル形式が不一致',
            fileType: extension => `このファイルが.${extension}であることをVRChatの情報で確認できなかったため、ダウンロードを中止しました。`,
            downloadDisabledShort: 'ダウンロードを有効化',
            downloadDisabled: 'TampermonkeyのDownload ModeをBrowser APIに設定してください。',
            whitelistShort: extension => `.${extension}を許可`,
            whitelist: extension => `TampermonkeyのSettings > DownloadsにあるWhitelisted File Extensionsに、${extension}を追加してください。`,
            permissionShort: 'ダウンロードを許可',
            permission: 'Tampermonkeyに、ブラウザーのダウンロード権限を許可してください。',
            generic: 'エラー(114514)',
            latest: '最新',
            versionColumns: ['バージョン', 'サイズ', '日付'],
            versionCount: count => `${count}件のバージョン`,
            searchingOlder: '過去のバージョンを検索中…',
            olderFailed: '一部の過去バージョンを読み込めませんでした。クリックで再試行します。',
            notEncrypted: '暗号化なし',
            installedVersion: version => `v${version}をインストールしました`,
            updatedVersion: version => `v${version}に更新しました`,
            updateAvailable: version => `v${version}に更新できます`,
            updateWithTampermonkey: '「更新」を押し、Tampermonkeyの画面でも更新を確定してください。このタブに戻ると、VRChatが自動で再読み込みされます。',
            updateWithExtension: '「更新」を押し、拡張機能のフォルダーにあるファイルの置き換えを許可してください。',
            updateWithFirefox: 'Firefoxでは自動で置き換えられません。「更新」を押すと手順が開きます。',
            update: '更新',
            later: '後で',
            close: '閉じる',
            loading: '読み込み中…',
            platformPicker: 'プラットフォームを選択',
            versionPicker: 'バージョンを選択',
            menuErrorRetry: 'クリックで再試行',
            idLabel: 'IDでダウンロード',
            idPlaceholder: 'IDを入力: prop_ file_ aab_ avp_',
            idHalfWidth: '入力できるのは半角の英数字と記号だけです。',
            idInvalid: 'prop_、file_、aab_、avp_のいずれかで始まるIDを、最後まで入力してください。',
            idNotFound: 'このIDのデータは、VRChatで見つかりませんでした。',
            idNotImage: 'このファイルは画像ではありません。file_のIDでダウンロードできるのは画像だけです。',
            noImage: '画像なし',
            downloadComplete: 'ダウンロードが完了しました ✓',
            inventorySearch: {
                label: 'インベントリを検索',
                placeholder: 'タイトル・作者・ID・タグ検索',
                none: 'タイトル、作者、ID、タグが一致するアイテムはありません。フォトギャラリーは検索の対象外です。',
                failed: 'インベントリの一覧を読み込めませんでした。1分ほど待ってから、もう一度お試しください。',
            },
            avatarSearch: {
                label: '公開アバターを検索',
                placeholder: '公開アバターの名前・作者・URL',
                none: '公開アバターが見つかりませんでした。検索できるのは、VRChatが無料または特集として載せているアバターと、お気に入り、自分の公開アバターです。ほかの公開アバターは、URLかavtr_のIDを入力すると表示できます。',
                failed: 'VRChatでアバターを検索できませんでした。1分ほど待ってから、もう一度お試しください。',
                unavailable: 'このアバターは、削除されたか、公開されていないか、データが欠けているため、表示しません。',
            },
            marketplaceSearch: {
                label: 'Avatar Marketplaceを検索',
                placeholder: '販売アバターの名前・作者・ID',
                none: '該当する販売アバターが見つかりませんでした。カテゴリを変えるか、短い言葉でお試しください。',
                failed: 'VRChatで販売アバターを検索できませんでした。1分ほど待ってから、もう一度お試しください。',
                unavailable: 'このアバターは、削除されたか、このアカウントでは見られないか、データが欠けているため、表示しません。',
            },
            worldSearch: {
                label: 'プライベートワールドを検索',
                placeholder: 'プライベートワールドの名前・作者・URL',
                none: 'プライベートワールドが見つかりませんでした。検索できるのは、自分のプライベートワールドと、お気に入りや最近訪れたワールドの中のプライベートワールドです。ほかの人のプライベートワールドは、VRChatが一覧に載せないため、URLかwrld_ IDを入力してください。',
                failed: 'VRChatでワールドを検索できませんでした。1分ほど待ってから、もう一度お試しください。',
                unavailable: 'このワールドは、削除されたか、このアカウントでは見られないか、データが欠けているため、表示しません。',
            },
            communitySearch: 'コミュニティDB「PAW」でも検索する（検索した文字を paw-api.amelia.fun に送信します）',
            communityFailed: 'コミュニティDB「PAW」から応答がありませんでした。',
            searchCount: count => `${count}件`,
            searchElsewhere: count => `このカテゴリにはありません。ほかのカテゴリに${count}件あります。`,
            searchProgress: (done, total) => `所持していないアイテムも読み込んでいます… ${done}/${total}`,
            searchMore: count => `あと${count}件を表示`,
            searchShown: (shown, total) => `${total}件中${shown}件を表示中`,
            searchNext: 'さらに表示',
            author: name => `作者: ${name}`,
            exactMatch: '全体一致',
            copyId: 'IDをコピー',
            copyUrl: 'URLをコピー',
            copied: 'コピーしました ✓',
            categories: {
                item: 'アイテム', companion: 'コンパニオン', prop: 'プロップ', accessory: 'アクセサリー',
                droneskin: 'ドローン', portalskin: 'ポータル', warpeffect: 'ワープ',
                loadingscreen: 'ロード画面', cosmetic: 'コスメ',
                emoji: '絵文字', sticker: 'ステッカー', image: '画像',
            },
            categoryLabel: 'カテゴリ',
            allCategories: { all: '全カテゴリ', item: '全アイテム', cosmetic: '全コスメ' },
            styles: {
                animal: '動物', anime: 'アニメ', cartoon: 'カートゥーン', fantasy: 'ファンタジー', fashion: 'ファッション',
                furry: 'ケモノ', human: '人間', objects: '物', popculture: 'ポップカルチャー', realistic: 'リアル',
                scifi: 'SF',
            },
            ownerLabel: '購入品／サンプル（未購入のアバター）',
            owners: { '': 'すべて', owned: '購入品', sample: 'サンプル' },
            orderLabel: '並べ替え',
            orders: {
                match: '一致度順', newest: '新しい順', oldest: '古い順',
                ascending: 'タイトル A→Z', descending: 'タイトル Z→A',
            },
            tags: 'タグ',
        },
        zh: {
            languageTag: 'zh-CN',
            nouns: { world: '世界', avatar: '虚拟形象', prop: '物品' },
            download: extension => `下载 ${extension.toUpperCase()}`,
            downloadTitle: (platform, extension) => `下载 ${platform} 版资源包（.${extension}）`,
            image: '图片',
            downloadImageTitle: extension => `下载原始图片（.${extension}）`,
            latestShort: '最新',
            fetching: '正在获取…',
            downloading: percent => percent == null ? '正在下载…' : `正在下载… ${percent}%`,
            downloaded: version => `已下载 v${version} ✓`,
            opened: version => `已打开下载 v${version} ✓`,
            loginShort: '请先登录',
            login: '请登录 vrchat.com，然后刷新页面。',
            accessShort: '无访问权限',
            access: noun => `你的账号无权访问此${noun}的文件。`,
            clientOnlyShort: extension => `VRChat 拒绝了 ${extension.toUpperCase()}`,
            clientOnly: noun => `VRChat 要求使用经过验证的客户端下载${noun}资源包。本扩展无法绕过服务器返回的 403 响应。`,
            notInInventoryShort: '不在库存中',
            notInInventory: '当前登录账号的库存中没有此物品。请刷新页面后重试。',
            notPurchasedShort: '未购买',
            notPurchased: '此虚拟形象在 Avatar Marketplace 出售，当前账号尚未购买。只有购买者和卖家可以下载。',
            inPreparation: '准备中',
            rate: '访问过于频繁（429）',
            rateLeft: seconds => `剩余时间 ${seconds} 秒`,
            rateUntil: time => `可访问时间 ${time}`,
            timeoutShort: '请求超时',
            timeout: 'VRChat 响应时间过长，请重试。',
            noPackagesShort: '没有资源包',
            noPackages: noun => `此${noun}没有可供当前账号下载的资源包。`,
            noPlatformShort: platform => `没有 ${platform} 版`,
            noPlatform: (noun, platform) => `此${noun}没有 ${platform} 版资源包。`,
            bundleUrlHiddenShort: platform => `有 ${platform} 版，链接未公开`,
            bundleUrlHidden: (noun, platform) =>
                `此${noun}有 ${platform} 版资源包，但 VRChat 未向当前账号提供下载链接。`,
            uploaderHint: '请使用上传者的账号登录后重试。',
            networkShort: '网络错误',
            network: '无法连接 VRChat API，请检查网络后重试。',
            unsafeShort: '链接被拒绝',
            unsafe: 'VRChat 返回了异常的下载链接，为安全起见已将其拦截。',
            fileTypeShort: '文件类型不符',
            fileType: extension => `VRChat 未确认此文件为 .${extension} 格式，因此已阻止下载。`,
            downloadDisabledShort: '请启用下载',
            downloadDisabled: '请在 Tampermonkey 中将 Download Mode 设为 Browser API。',
            whitelistShort: extension => `请允许 .${extension}`,
            whitelist: extension => `请在 Tampermonkey 的 Settings > Downloads 中，将 ${extension} 添加到 Whitelisted File Extensions。`,
            permissionShort: '请允许下载',
            permission: '请授予 Tampermonkey 浏览器下载权限。',
            generic: '错误(114514)',
            latest: '最新',
            versionColumns: ['版本', '大小', '日期'],
            versionCount: count => `共 ${count} 个版本`,
            searchingOlder: '正在查找旧版本…',
            olderFailed: '部分旧版本加载失败，点击重试。',
            notEncrypted: '未加密',
            installedVersion: version => `已安装 v${version}`,
            updatedVersion: version => `已更新到 v${version}`,
            updateAvailable: version => `可更新到 v${version}`,
            updateWithTampermonkey: '请点击“更新”，然后在 Tampermonkey 中确认。返回此标签页时，VRChat 会自动重新加载。',
            updateWithExtension: '请点击“更新”，并允许浏览器替换扩展程序文件夹中的文件。',
            updateWithFirefox: 'Firefox 无法自动替换文件。点击“更新”可查看说明。',
            update: '更新',
            later: '稍后',
            close: '关闭',
            loading: '正在加载…',
            platformPicker: '选择平台',
            versionPicker: '选择版本',
            menuErrorRetry: '点击重试',
            idLabel: '按 ID 下载',
            idPlaceholder: '输入 ID：prop_ file_ aab_ avp_',
            idHalfWidth: '只能输入半角字母、数字和符号。',
            idInvalid: '请输入以 prop_、file_、aab_ 或 avp_ 开头的完整 ID。',
            idNotFound: 'VRChat 中找不到此 ID 对应的内容。',
            idNotImage: '此文件不是图片。使用 file_ ID 只能下载图片。',
            noImage: '无图片',
            downloadComplete: '下载完成 ✓',
            inventorySearch: {
                label: '搜索库存',
                placeholder: '按名称、作者、ID 或标签搜索',
                none: '没有名称、作者、ID 或标签匹配的物品。照片库不在搜索范围内。',
                failed: '无法加载库存列表。请等待约一分钟后重试。',
            },
            avatarSearch: {
                label: '搜索公开虚拟形象',
                placeholder: '公开虚拟形象：名称、作者或网址',
                none: '未找到公开虚拟形象。可搜索的范围是 VRChat 列为免费或精选的虚拟形象、你的收藏以及你自己的公开虚拟形象。其他公开虚拟形象可通过网址或 avtr_ ID 查找。',
                failed: 'VRChat 未响应虚拟形象搜索。请等待约一分钟后重试。',
                unavailable: '不显示此虚拟形象：它已被删除、未公开或数据不完整。',
            },
            marketplaceSearch: {
                label: '搜索 Avatar Marketplace',
                placeholder: '在售虚拟形象：名称、作者或 ID',
                none: '未找到在售的虚拟形象。请更换类别或缩短关键词。',
                failed: 'VRChat 未响应商城搜索。请等待约一分钟后重试。',
                unavailable: '不显示此虚拟形象：它已被删除、当前账号无法查看或数据不完整。',
            },
            worldSearch: {
                label: '搜索私人世界',
                placeholder: '私人世界：名称、作者或网址',
                none: '未找到私人世界。可搜索的范围是你自己的私人世界，以及收藏和最近访问过的世界中的私人世界。VRChat 不会列出他人的私人世界，请输入其网址或 wrld_ ID。',
                failed: 'VRChat 未响应世界搜索。请等待约一分钟后重试。',
                unavailable: '不显示此世界：它已被删除、当前账号无法查看或数据不完整。',
            },
            communitySearch: '同时搜索社区数据库 PAW（搜索文字会发送到 paw-api.amelia.fun）',
            communityFailed: '社区数据库 PAW 没有响应。',
            searchCount: count => `共 ${count} 项`,
            searchElsewhere: count => `此类别中没有结果。其他类别中有 ${count} 项。`,
            searchProgress: (done, total) => `正在加载你未拥有的物品… ${done}/${total}`,
            searchMore: count => `再显示 ${count} 项`,
            searchShown: (shown, total) => `共 ${total} 项，已显示 ${shown} 项`,
            searchNext: '显示更多',
            author: name => `作者：${name}`,
            exactMatch: '完全匹配',
            copyId: '复制 ID',
            copyUrl: '复制网址',
            copied: '已复制 ✓',
            categories: {
                item: '物品', companion: '伙伴', prop: '道具', accessory: '配饰',
                droneskin: '无人机', portalskin: '传送门', warpeffect: '传送特效',
                loadingscreen: '加载画面', cosmetic: '装饰',
                emoji: '表情', sticker: '贴纸', image: '图片',
            },
            categoryLabel: '类别',
            allCategories: { all: '所有类别', item: '所有物品', cosmetic: '所有装饰' },
            styles: {
                animal: '动物', anime: '动漫', cartoon: '卡通', fantasy: '奇幻', fashion: '时尚', furry: '兽人',
                human: '人类', objects: '物品', popculture: '流行文化', realistic: '写实', scifi: '科幻',
            },
            ownerLabel: '已购买，或样品（尚未购买的虚拟形象）',
            owners: { '': '全部', owned: '已购买', sample: '样品' },
            orderLabel: '排序',
            orders: {
                match: '最佳匹配', newest: '从新到旧', oldest: '从旧到新',
                ascending: '名称 A→Z', descending: '名称 Z→A',
            },
            tags: '标签',
        },
        ru: {
            languageTag: 'ru',
            // Genitive case: every message below uses "этого <noun>".
            nouns: { world: 'мира', avatar: 'аватара', prop: 'предмета' },
            download: extension => `Скачать ${extension.toUpperCase()}`,
            downloadTitle: (platform, extension) => `Скачать пакет для ${platform} (.${extension})`,
            image: 'Картинка',
            downloadImageTitle: extension => `Скачать исходное изображение (.${extension})`,
            latestShort: 'Посл.',
            fetching: 'Получение данных…',
            downloading: percent => percent == null ? 'Скачивание…' : `Скачивание… ${percent}%`,
            downloaded: version => `Скачано: v${version} ✓`,
            opened: version => `Скачивание открыто: v${version} ✓`,
            loginShort: 'Сначала войдите',
            login: 'Войдите на vrchat.com и перезагрузите страницу.',
            accessShort: 'Нет доступа',
            access: noun => `У вашей учётной записи нет доступа к файлам этого ${noun}.`,
            clientOnlyShort: extension => `VRChat отклонил ${extension.toUpperCase()}`,
            clientOnly: noun => `Чтобы скачать пакет этого ${noun}, VRChat требует проверенный клиент. Расширение не может обойти ответ сервера 403.`,
            notInInventoryShort: 'Нет в инвентаре',
            notInInventory: 'Этого предмета нет в инвентаре текущей учётной записи. Перезагрузите страницу и повторите попытку.',
            notPurchasedShort: 'Не куплен',
            notPurchased: 'Этот аватар продаётся в Avatar Marketplace, и ваш аккаунт его не покупал. Скачать его могут только покупатели и продавец.',
            inPreparation: 'Готовится',
            rate: 'Слишком много запросов (429)',
            rateLeft: seconds => `Осталось: ${seconds} с`,
            rateUntil: time => `Доступ откроется в ${time}`,
            timeoutShort: 'Время истекло',
            timeout: 'VRChat слишком долго не отвечает. Повторите попытку.',
            noPackagesShort: 'Нет пакетов',
            noPackages: noun => `У этого ${noun} нет пакетов, доступных для скачивания с вашей учётной записи.`,
            noPlatformShort: platform => `Нет для ${platform}`,
            noPlatform: (noun, platform) => `У этого ${noun} нет пакета для ${platform}.`,
            bundleUrlHiddenShort: platform => `${platform}: ссылка скрыта`,
            bundleUrlHidden: (noun, platform) =>
                `У этого ${noun} есть пакет для ${platform}, но VRChat не предоставил вашей учётной записи ссылку на скачивание.`,
            uploaderHint: ' Войдите под учётной записью автора и повторите попытку.',
            networkShort: 'Ошибка сети',
            network: 'Не удалось связаться с API VRChat. Проверьте подключение и повторите попытку.',
            unsafeShort: 'Ссылка отклонена',
            unsafe: 'VRChat вернул неожиданную ссылку на скачивание, поэтому она заблокирована в целях безопасности.',
            fileTypeShort: 'Неверный тип файла',
            fileType: extension => `VRChat не подтвердил, что это файл .${extension}, поэтому скачивание заблокировано.`,
            downloadDisabledShort: 'Включите скачивание',
            downloadDisabled: 'Выберите в Tampermonkey режим Download Mode: Browser API.',
            whitelistShort: extension => `Разрешите .${extension}`,
            whitelist: extension => `Добавьте ${extension} в список Whitelisted File Extensions в Tampermonkey: Settings > Downloads.`,
            permissionShort: 'Разрешите скачивание',
            permission: 'Предоставьте Tampermonkey разрешение браузера на скачивание файлов.',
            generic: 'Ошибка (114514)',
            latest: 'Последняя',
            versionColumns: ['Версия', 'Размер', 'Дата'],
            versionCount: count => `Версий: ${count}`,
            searchingOlder: 'Поиск старых версий…',
            olderFailed: 'Не удалось загрузить часть старых версий. Нажмите, чтобы повторить.',
            notEncrypted: 'Без шифрования',
            installedVersion: version => `Установлена версия ${version}`,
            updatedVersion: version => `Обновлено до версии ${version}`,
            updateAvailable: version => `Доступна версия ${version}`,
            updateWithTampermonkey: 'Нажмите «Обновить» и подтвердите обновление в Tampermonkey. Когда вы вернётесь на эту вкладку, VRChat перезагрузится сам.',
            updateWithExtension: 'Нажмите «Обновить» и разрешите браузеру заменить файлы в папке расширения.',
            updateWithFirefox: 'Firefox не может заменить файлы сам. Нажмите «Обновить», чтобы открыть инструкцию.',
            update: 'Обновить',
            later: 'Позже',
            close: 'Закрыть',
            loading: 'Загрузка…',
            platformPicker: 'Выбрать платформу',
            versionPicker: 'Выбрать версию',
            menuErrorRetry: 'Нажмите, чтобы повторить',
            idLabel: 'Скачать по ID',
            idPlaceholder: 'Введите ID: prop_ file_ aab_ avp_',
            idHalfWidth: 'Можно вводить только обычные латинские буквы, цифры и символы.',
            idInvalid: 'Введите полный ID, который начинается с prop_, file_, aab_ или avp_.',
            idNotFound: 'VRChat ничего не нашёл по этому ID.',
            idNotImage: 'Этот файл — не изображение. По ID file_ можно скачать только изображения.',
            noImage: 'Нет картинки',
            downloadComplete: 'Скачивание завершено ✓',
            inventorySearch: {
                label: 'Поиск в инвентаре',
                placeholder: 'Название, автор, ID или тег',
                none: 'Нет предметов с таким названием, автором, ID или тегом. Фотогалерея в поиск не входит.',
                failed: 'Не удалось загрузить список инвентаря. Повторите попытку через минуту.',
            },
            avatarSearch: {
                label: 'Поиск публичных аватаров',
                placeholder: 'Публичные аватары: имя, URL',
                none: 'Публичный аватар не найден. Поиск охватывает аватары, которые VRChat показывает как бесплатные или рекомендуемые, ваше избранное и ваши публичные аватары. Любой другой публичный аватар можно найти по URL или ID avtr_.',
                failed: 'VRChat не ответил на поиск аватаров. Повторите попытку через минуту.',
                unavailable: 'Этот аватар не показан: он удалён, не публичный или его данные неполны.',
            },
            marketplaceSearch: {
                label: 'Поиск в Avatar Marketplace',
                placeholder: 'Аватары в продаже: имя, ID',
                none: 'Аватары в продаже не найдены. Выберите другую категорию или сократите запрос.',
                failed: 'VRChat не ответил на поиск в магазине. Повторите попытку через минуту.',
                unavailable: 'Этот аватар не показан: он удалён, недоступен вашему аккаунту или его данные неполны.',
            },
            worldSearch: {
                label: 'Поиск приватных миров',
                placeholder: 'Приватные миры: название, URL',
                none: 'Приватный мир не найден. Поиск охватывает ваши приватные миры, а также приватные миры из избранного и недавно посещённых. Чужие приватные миры VRChat не перечисляет: введите URL или ID wrld_.',
                failed: 'VRChat не ответил на поиск миров. Повторите попытку через минуту.',
                unavailable: 'Этот мир не показан: он удалён, недоступен вашему аккаунту или его данные неполны.',
            },
            communitySearch: 'Искать и в PAW, базе сообщества (текст запроса отправляется на paw-api.amelia.fun)',
            communityFailed: 'База сообщества PAW не ответила.',
            searchCount: count => `Найдено: ${count}`,
            searchElsewhere: count => `В этой категории ничего нет. Найдено в других: ${count}`,
            searchProgress: (done, total) => `Загружаются предметы, которых у вас нет… ${done}/${total}`,
            searchMore: count => `Показать ещё ${count}`,
            searchShown: (shown, total) => `Найдено: ${total}, показано: ${shown}`,
            searchNext: 'Показать ещё',
            author: name => `Автор: ${name}`,
            exactMatch: 'Точное совпадение',
            copyId: 'Скопировать ID',
            copyUrl: 'Скопировать URL',
            copied: 'Скопировано ✓',
            categories: {
                item: 'Предмет', companion: 'Компаньон', prop: 'Проп', accessory: 'Аксессуар',
                droneskin: 'Дрон', portalskin: 'Портал', warpeffect: 'Эффект перемещения',
                loadingscreen: 'Экран загрузки', cosmetic: 'Косметика',
                emoji: 'Эмодзи', sticker: 'Стикер', image: 'Картинка',
            },
            categoryLabel: 'Категория',
            allCategories: { all: 'Все типы', item: 'Все предметы', cosmetic: 'Вся косметика' },
            styles: {
                animal: 'Животные', anime: 'Аниме', cartoon: 'Мультяшный', fantasy: 'Фэнтези',
                fashion: 'Мода', furry: 'Фурри', human: 'Люди', objects: 'Предметы',
                popculture: 'Поп-культура', realistic: 'Реализм', scifi: 'Фантастика',
            },
            ownerLabel: 'Купленные аватары или образцы (ещё не купленные)',
            owners: { '': 'Все', owned: 'Купленные', sample: 'Образцы' },
            orderLabel: 'Сортировка',
            orders: {
                match: 'По совпадению', newest: 'Сначала новые', oldest: 'Сначала старые',
                ascending: 'Название A→Z', descending: 'Название Z→A',
            },
            tags: 'Теги',
        },
    });
    const UNKNOWN_VALUE = '—';
    const PENDING_VALUE = '…';
    const UNLOCKED_MARK = '\u{1F513}\uFE0E';

    // The first of the browser's preferred languages that has a translation.
    function pickLocale(languages) {
        for (const language of languages || []) {
            const base = String(language).toLowerCase().split(/[-_]/)[0];
            if (Object.hasOwn(MESSAGES, base)) return base;
        }
        return 'en';
    }

    const locale = pickLocale(globalThis.navigator?.languages);
    const text = MESSAGES[locale];

    // The browser can block the storage: then nothing is remembered.
    function readStorage(key) {
        try {
            return localStorage.getItem(key) || '';
        } catch {
            return '';
        }
    }

    function writeStorage(key, value) {
        try {
            localStorage.setItem(key, value);
        } catch (error) {
            console.debug('[VRChat Assets] Not stored:', error);
        }
    }

    function make(tag, className, parent = null, content = '') {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (content) element.textContent = content;
        parent?.append(element);
        return element;
    }

    function makeButton(className, parent = null, content = '') {
        const button = make('button', className, parent, content);
        button.type = 'button';
        return button;
    }

    function makeAsset(spec, id) {
        const match = String(id || '').match(spec.idPattern);
        if (!match || match[1] !== id) return null;
        return { kind: spec.kind, id, spec };
    }

    // For items that the user looks for by ID or title: they do not have to be in
    // the account's inventory. VRChat decides whether the account receives them,
    // as it does for worlds and avatars.
    function withoutInventoryCheck(asset) {
        return { ...asset, skipsInventory: true };
    }

    // The exact ID of an item, typed or pasted.
    function assetFromId(value) {
        const id = String(value || '').trim().toLowerCase();
        const asset = ID_SPECS.map(spec => makeAsset(spec, id)).find(Boolean);
        return asset ? withoutInventoryCheck(asset) : null;
    }

    function halfWidthOnly(value) {
        return String(value).replace(/[^\x21-\x7e]/g, '');
    }

    function assetFromValue(value) {
        const raw = String(value || '');
        for (const spec of LINKED_SPECS) {
            const match = raw.match(spec.idPattern);
            if (match) return makeAsset(spec, match[1]);
        }
        return null;
    }

    function assetKey(asset) {
        return `${asset.kind}:${asset.id}`;
    }

    function assetNoun(asset) {
        if (asset?.spec?.requiresInventory) return text.nouns.prop;
        return text.nouns[asset?.kind] || text.nouns.world;
    }

    // Comparable text from a field that can be missing.
    function lower(value) {
        return String(value || '').trim().toLowerCase();
    }

    class VrcwError extends Error {
        constructor(code, message, { status = 0, details = null } = {}) {
            super(message);
            this.name = 'VrcwError';
            this.code = code;
            this.status = status;
            this.details = details;
        }
    }

    // ------------------------------------------------------------------
    // Styling
    // ------------------------------------------------------------------

    document.getElementById(STYLE_ID)?.remove();
    const style = document.createElement('style');
    style.id = STYLE_ID;
    // Colors, radius and typography follow VRChat's own buttons and dropdowns:
    // primary #064B5C, neutral #333, panel #181B1F, highlight #6AE3F9.
    style.textContent = `
        .vrcw-row {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            align-items: stretch;
            margin: 12px;
            min-width: 0;
            cursor: default;
        }
        .vrcw-row.vrcw-detail { margin: 12px 0; }
        .vrcw-row.vrcw-launch { margin: 0; }
        .vrcw-dl-btn,
        .vrcw-ver-trigger {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            min-width: 0;
            min-height: 38px;
            margin: 0;
            padding: 5px 12px;
            box-sizing: border-box;
            font-family: inherit;
            font-size: 16px;
            font-weight: 400;
            line-height: 1.2;
            color: #fff;
            border: 2px solid transparent;
            border-radius: 4px;
            cursor: pointer;
            user-select: none;
            white-space: nowrap;
        }
        .vrcw-dl-btn {
            flex: 1 1 auto;
            background: #064b5c;
            border-color: #064b5c;
        }
        .vrcw-dl-btn:hover { background: #04333f; }
        .vrcw-dl-btn[disabled] { opacity: .72; cursor: wait; }
        .vrcw-dl-btn.err { background: #8f1d2c; border-color: #8f1d2c; }
        .vrcw-dl-btn.ok { background: #1c6b3c; border-color: #1c6b3c; }
        .vrcw-icon { flex: 0 0 auto; width: 1em; height: 1em; fill: currentColor; }
        .vrcw-dl-btn[data-busy] .vrcw-icon,
        .vrcw-dl-btn.err .vrcw-icon,
        .vrcw-dl-btn.ok .vrcw-icon { display: none; }
        .vrcw-lbl {
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        /* The rate limit: a line, or two where it is narrow, and the time centered below. */
        .vrcw-wait {
            display: inline-block;
            max-width: 100%;
            line-height: 1.4;
            white-space: normal;
            font-variant-numeric: tabular-nums;
        }
        .vrcw-wait > span { display: inline-block; white-space: nowrap; }
        .vrcw-wait > .vrcw-wait-until { display: block; text-align: center; }

        .vrcw-ver-trigger .vrcw-lbl > span { white-space: nowrap; }

        .vrcw-ver { position: relative; display: flex; flex: 0 1 auto; min-width: 0; }
        .vrcw-ver-trigger {
            flex: 1 1 auto;
            background: #333;
            border-color: #333;
        }
        .vrcw-ver-trigger::after {
            content: "";
            flex: 0 0 auto;
            border: 5px solid transparent;
            border-top-color: currentColor;
            border-bottom-width: 0;
        }
        .vrcw-ver-trigger:hover { border-color: #666; }
        /* The button takes the free space, but a picker that wraps onto its
           own line on a narrow screen still fills that line. */
        .vrcw-row:not(.vrcw-compact) .vrcw-dl-btn { flex-grow: 999; }
        .vrcw-row:not(.vrcw-compact) .vrcw-ver { flex-grow: 1; }
        .vrcw-ver-trigger[disabled] { opacity: .65; cursor: wait; }

        .vrcw-compact .vrcw-dl-btn,
        .vrcw-compact .vrcw-ver-trigger {
            min-height: 28px;
            padding: 3px 6px;
            gap: 5px;
            border-width: 1px;
            font-size: 12px;
        }
        .vrcw-compact .vrcw-dl-btn { flex: 0 1 auto; }
        .vrcw-row.vrcw-compact { margin: 6px 0; gap: 5px; }

        /* A tile of the world lists is only 224px wide, and everything has to
           fit on one line: the download button is therefore just its icon. */
        .vrcw-row.vrcw-overlay {
            position: absolute;
            top: 6px;
            left: 6px;
            max-width: calc(100% - 12px);
            flex-wrap: nowrap;
            margin: 0;
            gap: 3px;
            z-index: 20;
        }
        /* Avatar tiles are wider, with platform icons in the top right corner. */
        .vrcw-overlay[data-asset-kind="avatar"] { max-width: calc(100% - 44px); }
        /* On the same line as the unfavorite button, 34px by 32px, in the top
           right corner of a favorite world. */
        button ~ .vrcw-row.vrcw-overlay { top: 2px; left: 4px; max-width: calc(100% - 40px); }
        .vrcw-overlay .vrcw-dl-btn,
        .vrcw-overlay .vrcw-ver-trigger { padding: 3px 4px; gap: 3px; font-size: 11.5px; }
        /* No space around the text, as the tiles are narrow. If it is still not
           enough, the arrow wraps onto a second line, which is cut off. */
        .vrcw-overlay .vrcw-ver-trigger {
            flex-wrap: wrap;
            align-content: flex-start;
            justify-content: flex-start;
            height: 28px;
            padding: 0;
            gap: 0 2px;
            overflow: hidden;
        }
        /* Centers the capital letters themselves. With the line height alone,
           Chromium draws them more than 1px above the middle. */
        .vrcw-overlay .vrcw-dl-btn { padding-block: 0; }
        .vrcw-overlay .vrcw-lbl { line-height: 26px; }
        @supports (text-box: trim-both cap alphabetic) {
            .vrcw-overlay .vrcw-lbl {
                text-box: trim-both cap alphabetic;
                padding-block: calc((26px - 1cap) / 2);
            }
        }
        /* The platform is about half as wide: let both lose the same width, but
           only the version is ever shortened. */
        .vrcw-overlay .vrcw-ver:not(:last-child) { flex-shrink: 1.8; min-width: min-content; }
        .vrcw-overlay .vrcw-dl-btn { flex-shrink: 0; min-width: 26px; }
        .vrcw-overlay .vrcw-dl-btn:not([data-busy], .ok, .err) .vrcw-lbl { display: none; }
        .vrcw-overlay .vrcw-ver-trigger::after { border-width: 4px 4px 0; }
        /* A status needs the space of the pickers until it is over. After an
           error, another platform can be chosen at once. */
        .vrcw-overlay .vrcw-dl-btn:is([data-busy], .ok) ~ .vrcw-ver,
        .vrcw-overlay .vrcw-dl-btn.err ~ .vrcw-ver:last-child { display: none; }
        .vrcw-overlay .vrcw-dl-btn.err { flex-shrink: 1; }
        .vrcw-overlay .vrcw-dl-btn:has(.vrcw-wait) ~ .vrcw-ver { display: none; }
        .vrcw-overlay .vrcw-lbl:has(.vrcw-wait) { text-box: normal; padding-block: 2px; line-height: 1.4; }
        .vrcw-overlay .vrcw-dl-btn.err + .vrcw-ver:not(:last-child) { flex-shrink: 99; }

        /* The ID above a picture and the title below it. */
        .vrcw-caption { color: #fff; text-align: center; overflow-wrap: anywhere; }
        .vrcw-item-id {
            margin: 0 0 6px;
            color: #b5b5b5;
            font-size: 11px;
            line-height: 1.3;
            word-break: break-all;
            user-select: all;
        }
        .vrcw-item-title { margin: 6px 0 0; font-size: 16px; line-height: 1.3; }

        .vrcw-row.vrcw-inventory { margin: 8px 0 0; }
        .vrcw-inventory .vrcw-dl-btn,
        .vrcw-inventory .vrcw-ver-trigger { font-size: 13px; }
        .vrcw-inventory .vrcw-dl-btn { flex: 1 1 auto; }
        .vrcw-inventory .vrcw-ver:last-child { flex: 1 1 auto; }
        .vrcw-inventory .vrcw-ver + .vrcw-ver { flex-basis: 100%; }
        .vrcw-inventory .vrcw-ver:last-child .vrcw-lbl { white-space: normal; }
        /* A status text needs the width of the picker on the same line. */
        .vrcw-inventory .vrcw-dl-btn:is([data-busy], .ok, .err) + .vrcw-ver { display: none; }
        /* Leaves room for VRChat's "New" badge, which hangs below the card. */
        .vrcw-inventory:not(:last-child) { margin-bottom: 18px; }

        .vrcw-ver-menu {
            position: fixed;
            min-width: 145px;
            max-width: calc(100vw - 16px);
            max-height: min(480px, calc(100vh - 16px));
            overflow-y: auto;
            overscroll-behavior: contain;
            color: #fff;
            background: #181b1f;
            border: 2px solid #064b5c;
            border-radius: 4px;
            z-index: 2147483646;
            box-shadow: 0 6px 20px rgba(0,0,0,.55);
            font-size: 14px;
            line-height: 1.2;
        }
        .vrcw-ver-item,
        .vrcw-ver-msg {
            display: block;
            box-sizing: border-box;
            width: 100%;
            margin: 0;
            padding: 9px 12px;
            background: none;
            border: 0;
            color: #fff;
            font: inherit;
            text-align: left;
        }
        .vrcw-ver-item { cursor: pointer; white-space: nowrap; }
        .vrcw-ver-item:hover { background: #064b5c; }
        .vrcw-ver-item.active { color: #6ae3f9; background: rgba(6, 75, 92, .55); }
        .vrcw-ver-msg { max-width: 310px; }
        .vrcw-ver-msg:has(.vrcw-wait) { width: max-content; max-width: calc(100vw - 20px); }
        .vrcw-ver-msg.err { color: #ff9a9a; }
        button.vrcw-ver-msg { cursor: pointer; }
        button.vrcw-ver-msg:hover { background: #333; }

        .vrcw-ver-head,
        .vrcw-ver-entry {
            display: grid;
            grid-template-columns: minmax(112px, 1fr) 74px 92px 20px;
            gap: 12px;
            align-items: center;
            font-variant-numeric: tabular-nums;
        }
        .vrcw-ver-head {
            position: sticky;
            top: 0;
            padding: 7px 12px;
            color: #9c9c9c;
            background: #181b1f;
            border-bottom: 1px solid #464646;
            font-size: 12px;
        }
        .vrcw-ver-head > :nth-child(n+2),
        .vrcw-ver-entry > :nth-child(n+2) { text-align: right; }
        .vrcw-ver-entry > :last-child {
            color: #6ae3f9;
            font-size: 18px;
            line-height: 17px;
        }
        @media (max-width: 400px) {
            .vrcw-ver-head,
            .vrcw-ver-entry {
                grid-template-columns: minmax(88px, 1fr) 64px 92px 18px;
                gap: 6px;
                padding-right: 8px;
                padding-left: 8px;
            }
        }
        .vrcw-ver-foot {
            position: sticky;
            bottom: 0;
            display: flex;
            flex-wrap: wrap;
            justify-content: space-between;
            gap: 4px 12px;
            box-sizing: border-box;
            width: 100%;
            padding: 7px 12px;
            color: #9c9c9c;
            background: #181b1f;
            border-top: 1px solid #464646;
            font-size: 12px;
        }
        button.vrcw-ver-foot {
            border-width: 1px 0 0;
            color: #ff9a9a;
            font-family: inherit;
            text-align: left;
            cursor: pointer;
        }
        .vrcw-ver-tag {
            margin-left: 6px;
            padding: 1px 6px;
            color: #113637;
            background: #6ae3f9;
            border-radius: 999px;
            font-size: 11px;
        }
        /* Search box above the title of a page; its hits lie over the page. */
        .vrcw-search { position: relative; z-index: 30; margin: 0 0 12px; }
        /* Above the marks on the tabs. A click on one of the menus at the sides,
           which are on the same level (50), closes the list first. */
        .vrcw-search:has(.vrcw-search-list:not([hidden])) { z-index: 51; }
        /* Leaves room for the round button of the friends list. */
        @media (min-width: 768px) and (max-width: 1780px) {
            .vrcw-search { margin-right: 90px; }
        }
        .vrcw-search-bar {
            container-type: inline-size;
            display: flex;
            box-sizing: border-box;
            height: 44px;
            overflow: hidden;
            color: #fff;
            background: #181b1f;
            border: 2px solid #064b5c;
            border-radius: 8px;
            font-size: 14px;
            color-scheme: dark;
        }
        .vrcw-search-bar:focus-within { border-color: #6ae3f9; }
        .vrcw-search-pick {
            position: relative;
            flex: none;
            display: flex;
            align-items: center;
            border-right: 2px solid #064b5c;
        }
        .vrcw-search-pick::after {
            content: "";
            position: absolute;
            right: 10px;
            border: 5px solid transparent;
            border-top-color: currentColor;
            border-bottom-width: 0;
            pointer-events: none;
        }
        .vrcw-search-pick.chosen { color: #6ae3f9; }
        .vrcw-search-pick select {
            appearance: none;
            box-sizing: border-box;
            width: 100%;
            max-width: 180px;
            height: 100%;
            margin: 0;
            padding: 0 26px 0 12px;
            color: inherit;
            background: none;
            border: 0;
            border-radius: 0;
            outline: 0;
            font: inherit;
            text-overflow: ellipsis;
            cursor: pointer;
        }
        .vrcw-search-pick:hover,
        .vrcw-search-pick:focus-within { background: #20262c; }
        .vrcw-search-pick :is(option, optgroup) { color: #fff; background: #181b1f; }
        .vrcw-search-order .vrcw-icon { display: none; }
        .vrcw-search-input {
            flex: 1 1 0;
            min-width: 0;
            margin: 0;
            padding: 0 14px;
            color: inherit;
            background: none;
            border: 0;
            outline: 0;
            font-family: inherit;
            font-size: 16px;
            text-overflow: ellipsis;
        }
        .vrcw-search-input::placeholder { color: #9c9c9c; font-size: 14px; opacity: 1; }
        /* Leaves room for the text on a phone: the order is only an icon there. */
        @container (max-width: 560px) {
            .vrcw-search-pick select { max-width: 108px; padding-left: 10px; font-size: 13px; }
            .vrcw-search-order { justify-content: center; width: 42px; }
            .vrcw-search-order::after { display: none; }
            .vrcw-search-order .vrcw-icon { display: block; font-size: 16px; }
            .vrcw-search-order select { position: absolute; inset: 0; max-width: none; opacity: 0; }
            .vrcw-search-input { padding: 0 8px; }
            .vrcw-search-wide .vrcw-search-input { border-top: 2px solid #064b5c; }
            .vrcw-search-input::placeholder { font-size: 13px; }
        }
        /* With more than one filter, the field gets a line of its own on a phone. */
        .vrcw-search-wide { flex-wrap: wrap; height: auto; }
        .vrcw-search-wide > * { height: 40px; }
        .vrcw-search-wide .vrcw-search-pick { flex: 1 1 auto; }
        .vrcw-search-wide .vrcw-search-input { flex: 9999 1 240px; }
        .vrcw-search-list {
            position: absolute;
            top: calc(100% + 4px);
            right: 0;
            left: 0;
            /* Ends above the ID field in the corner. */
            max-height: min(640px, calc(100vh - 210px));
            overflow-y: auto;
            overscroll-behavior: contain;
            /* render() keeps the place. */
            overflow-anchor: none;
            color: #fff;
            background: #181b1f;
            border: 2px solid #064b5c;
            border-radius: 8px;
            box-shadow: 0 6px 20px rgba(0,0,0,.55);
            font-size: 14px;
            line-height: 1.4;
            text-align: left;
            container-type: inline-size;
        }
        .vrcw-search-list[hidden],
        .vrcw-search-more[hidden] { display: none; }
        .vrcw-hit {
            display: flex;
            align-items: center;
            gap: 6px 12px;
            padding: 8px 12px;
            border-bottom: 1px solid #333;
        }
        .vrcw-hit:hover,
        .vrcw-hit:focus-within { background: #20262c; }
        .vrcw-hit-picture {
            flex: none;
            display: flex;
            width: 56px;
            height: 56px;
            overflow: hidden;
            color: #9c9c9c;
            background: #0c0e10;
            border-radius: 4px;
            font-size: 11px;
            text-align: center;
            align-items: center;
            justify-content: center;
        }
        .vrcw-hit-picture:has(img) { display: block; }
        .vrcw-hit-picture img { display: block; max-width: none; object-fit: contain; }
        .vrcw-hit-text { flex: 1 1 0; min-width: 0; }
        .vrcw-hit-head,
        .vrcw-hit-id { display: flex; align-items: center; gap: 2px 8px; }
        .vrcw-hit-head { flex-wrap: wrap; }
        .vrcw-hit-id { gap: 4px; }
        .vrcw-hit-title { font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
        .vrcw-hit-title:empty { display: none; }
        .vrcw-hit-tag {
            flex: none;
            padding: 0 8px;
            color: #6ae3f9;
            border: 1px solid #086c84;
            border-radius: 999px;
            font-size: 11px;
        }
        .vrcw-hit-exact { color: #7fdca0; border-color: #1c6b3c; }
        .vrcw-hit:not(.exact) .vrcw-hit-exact { display: none; }
        .vrcw-hit .vrcw-item-id { margin: 0; font-size: 12px; text-align: left; }
        .vrcw-hit a.vrcw-item-id:hover { color: #6ae3f9; text-decoration: underline; }
        .vrcw-hit-tags {
            overflow: hidden;
            color: #9c9c9c;
            font-size: 11px;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .vrcw-hit-copy {
            flex: none;
            display: flex;
            margin: 0;
            padding: 5px;
            color: #b5b5b5;
            background: none;
            border: 0;
            border-radius: 4px;
            font-size: 14px;
            cursor: pointer;
        }
        .vrcw-hit-copy:hover { color: #fff; background: #333; }
        .vrcw-hit-copy.ok { color: #7fdca0; }
        .vrcw-hit .vrcw-row { flex: none; flex-wrap: nowrap; margin: 0; }
        .vrcw-hit .vrcw-dl-btn,
        .vrcw-hit .vrcw-ver-trigger { min-height: 34px; padding: 3px 9px; font-size: 14px; }
        /* In a narrow list, the controls have a line of their own. */
        @container (max-width: 720px) {
            .vrcw-hit { flex-wrap: wrap; }
            .vrcw-hit-text { flex-basis: calc(100% - 68px); }
            .vrcw-hit .vrcw-row { flex: 1 1 100%; }
            .vrcw-hit .vrcw-dl-btn { flex: 1 1 auto; }
            .vrcw-hit .vrcw-dl-btn,
            .vrcw-hit .vrcw-ver-trigger { min-height: 40px; }
            .vrcw-hit-copy { padding: 9px; font-size: 16px; }
        }
        .vrcw-search-more {
            display: block;
            width: 100%;
            margin: 0;
            padding: 10px 12px;
            color: #6ae3f9;
            background: none;
            border: 0;
            font: inherit;
            cursor: pointer;
        }
        .vrcw-search-more:hover { background: #20262c; }
        .vrcw-search-foot { position: sticky; bottom: 0; background: #181b1f; font-size: 12px; }
        .vrcw-search-status { padding: 7px 12px; color: #9c9c9c; }
        .vrcw-search-status:empty { display: none; }
        .vrcw-search-status.err { color: #ff9a9a; }
        .vrcw-search-status .vrcw-wait { display: block; width: fit-content; color: #ff9a9a; }
        .vrcw-search-community {
            display: flex;
            align-items: center;
            gap: 8px;
            margin: 0;
            padding: 8px 12px;
            color: #d0d0d0;
            border-top: 1px solid #333;
            cursor: pointer;
        }
        .vrcw-search-community input { flex: none; width: 16px; height: 16px; margin: 0; accent-color: #6ae3f9; }
        .vrcw-dock {
            position: fixed;
            right: 16px;
            bottom: 16px;
            /* Above the page, but below the dialogs of the site (from 1040). */
            z-index: 1035;
            display: flex;
            flex-direction: column;
            gap: 10px;
            width: 360px;
            max-width: calc(100vw - 32px);
            max-height: calc(100vh - 32px);
            /* The gaps between the boxes belong to the page. */
            pointer-events: none;
        }
        .vrcw-dock:has(.vrcw-news) { z-index: 2147483645; }
        /* Lets the end of the page scroll out from behind the ID field. */
        body:has(.vrcw-id:not([hidden])) .home-content::after {
            content: "";
            flex: none;
            height: 66px;
        }
        .vrcw-news,
        .vrcw-toast,
        .vrcw-id-box {
            flex: none;
            box-sizing: border-box;
            color: #fff;
            background: #181b1f;
            border: 2px solid #064b5c;
            border-radius: 8px;
            box-shadow: 0 6px 20px rgba(0,0,0,.55);
            font-size: 14px;
            line-height: 1.5;
            pointer-events: auto;
        }
        .vrcw-news {
            flex-shrink: 1;
            overflow-y: auto;
            padding: 14px 16px;
        }
        .vrcw-toast { order: 1; padding: 10px 16px; border-color: #1c6b3c; overflow-wrap: anywhere; }
        .vrcw-toast-title { color: #7fdca0; font-weight: 700; }
        .vrcw-id { order: 2; flex: none; display: flex; align-items: flex-end; }
        .vrcw-id[hidden] { display: none; }
        .vrcw-id-box { flex: 1 1 0; min-width: 0; overflow: hidden; }
        .vrcw-id-box:focus-within { border-color: #6ae3f9; }
        .vrcw-id-toggle { display: none; }
        /* The friends list of the site opens over this corner: hide the field at
           once, so that it cannot be clicked, and show it again when the list
           has slid away (0.5s). A download that is running continues. */
        .vrcw-id,
        .vrcw-toast { transition: opacity .15s .45s, visibility 0s .45s; }
        body:has(.rightbar.open) :is(.vrcw-id, .vrcw-toast) {
            visibility: hidden;
            opacity: 0;
            transition: none;
        }
        .vrcw-id-input {
            display: block;
            box-sizing: border-box;
            width: 100%;
            height: 38px;
            margin: 0;
            padding: 0 12px;
            color: #fff;
            background: none;
            border: 0;
            outline: 0;
            font-family: inherit;
            font-size: 13px;
        }
        .vrcw-id-input::placeholder { color: #9c9c9c; opacity: 1; }
        .vrcw-id-input:read-only { opacity: .6; }
        .vrcw-id-msg { padding: 8px 12px 0; color: #9c9c9c; font-size: 13px; }
        .vrcw-id-msg.err { color: #ff9a9a; }
        .vrcw-id-msg:empty { display: none; }
        .vrcw-id-result { position: relative; padding: 10px 10px 0; }
        .vrcw-id-picture {
            display: flex;
            align-items: center;
            justify-content: center;
            height: min(200px, 40vh);
            color: #9c9c9c;
            background: #0c0e10;
            border-radius: 4px;
            overflow-wrap: anywhere;
        }
        .vrcw-id-picture img { width: 100%; height: 100%; object-fit: contain; }
        .vrcw-id-close {
            position: absolute;
            top: 4px;
            right: 8px;
            width: 28px;
            height: 28px;
            padding: 0;
            color: #fff;
            background: rgba(24, 27, 31, .8);
            border: 0;
            border-radius: 4px;
            font-size: 20px;
            line-height: 1;
            cursor: pointer;
        }
        .vrcw-id-close:hover { background: #333; }
        .vrcw-id-close[disabled] { display: none; }
        .vrcw-id .vrcw-item-id { margin: 0 32px 8px 0; font-size: 12px; text-align: left; }
        .vrcw-id .vrcw-item-title:empty { display: none; }
        .vrcw-id .vrcw-row { margin: 8px 0 0; }
        .vrcw-id .vrcw-dl-btn,
        .vrcw-id .vrcw-ver-trigger { min-height: 34px; padding: 3px 9px; font-size: 14px; }
        .vrcw-id .vrcw-dl-btn { flex: 1 1 auto; }
        .vrcw-news-app { color: #9c9c9c; font-size: 12px; }
        .vrcw-news-title { color: #6ae3f9; font-size: 16px; font-weight: 700; }
        .vrcw-news ul { margin: 8px 0 12px; padding: 0 0 0 20px; list-style: disc; }
        .vrcw-news li { margin: 4px 0; }
        .vrcw-news p { margin: 8px 0 12px; }
        .vrcw-news-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
        .vrcw-news button {
            padding: 6px 16px;
            color: #fff;
            background: #064b5c;
            border: 2px solid #064b5c;
            border-radius: 4px;
            font: inherit;
            cursor: pointer;
        }
        .vrcw-news button:hover { border-color: #086c84; }
        /* Where the site has its layout for phones, the ID field is a drawer on
           the right side, and only its button is visible until it is opened. */
        @media (max-width: 768px) {
            .vrcw-dock { right: 0; width: 100%; max-width: 420px; }
            .vrcw-news,
            .vrcw-toast { margin: 0 12px; }
            .vrcw-id-toggle {
                flex: none;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                gap: 2px;
                box-sizing: border-box;
                width: 42px;
                height: 48px;
                margin: 0;
                padding: 0;
                color: #fff;
                background: #064b5c;
                border: 2px solid #086c84;
                border-right: 0;
                border-radius: 8px 0 0 8px;
                box-shadow: 0 6px 20px rgba(0,0,0,.55);
                font-size: 11px;
                font-weight: 700;
                line-height: 1;
                font-family: inherit;
                cursor: pointer;
                pointer-events: auto;
            }
            .vrcw-id-toggle .vrcw-icon { width: 16px; height: 16px; }
            .vrcw-id.open .vrcw-id-toggle > * { display: none; }
            .vrcw-id.open .vrcw-id-toggle::before {
                content: "";
                width: 9px;
                height: 9px;
                margin-left: -5px;
                border: solid currentColor;
                border-width: 3px 3px 0 0;
                transform: rotate(45deg);
            }
            .vrcw-id-box {
                min-height: 48px;
                border-right: 0;
                border-radius: 8px 0 0 0;
                visibility: hidden;
                transition: visibility 0s .25s;
            }
            .vrcw-id.open .vrcw-id-box { visibility: inherit; transition: none; }
            .vrcw-id {
                margin-left: 4px;
                transform: translateX(calc(100% - 42px));
                transition: transform .25s, opacity .15s .45s, visibility 0s .45s;
            }
            .vrcw-id.open { transform: none; }
            .vrcw-id-input { height: 44px; }
            .vrcw-id .vrcw-dl-btn,
            .vrcw-id .vrcw-ver-trigger { min-height: 40px; padding: 3px 7px; }
            /* The menu of the site takes the whole screen here as well. */
            body:has(.leftbar.leftOpen) :is(.vrcw-id, .vrcw-toast) {
                visibility: hidden;
                opacity: 0;
                transition: none;
            }
        }
        @media (prefers-reduced-motion: reduce) {
            .vrcw-id { transition: none; }
        }
        .vrcw-ver-tag.vrcw-ver-unity { color: #d0d0d0; background: #464646; }
        .vrcw-news button:focus-visible,
        .vrcw-id-close:focus-visible,
        .vrcw-id-toggle:focus-visible,
        .vrcw-hit-copy:focus-visible,
        .vrcw-search-more:focus-visible,
        .vrcw-dl-btn:focus-visible,
        .vrcw-ver-trigger:focus-visible,
        .vrcw-ver-item:focus-visible,
        .vrcw-ver-msg.err:focus-visible {
            outline: 2px solid #6ae3f9;
            outline-offset: -2px;
        }
    `;
    (document.head || document.documentElement).appendChild(style);

    // ------------------------------------------------------------------
    // API and caching
    // ------------------------------------------------------------------

    const assetCache = new Map();
    const accountCache = new Map();
    const fileCache = new Map();
    const versionCache = new Map();
    const historyCache = new Map();
    const fileInfoCache = new Map();

    // Showing a size takes up to two requests per asset. Background loading is
    // therefore queued, and it stops for a while once VRChat answers with 429.
    // Requests the user starts by clicking never wait in this queue.
    const preloadQueue = new Map();
    // Checks for the open version menu; these run before card preloads.
    const menuQueue = new Map();
    let preloadsRunning = 0;
    let preloadTimer = null;
    let apiPausedUntil = 0;
    let preloadLimit = PRELOADS_AT_ONCE;

    // seconds: what VRChat asks for, if it says so.
    function pauseApi(seconds = 0) {
        apiPausedUntil = Date.now() + Math.max(API_PAUSE_MS, seconds * 1000);
    }

    function isApiPaused() {
        return apiPausedUntil > Date.now();
    }

    // HTTP/2 and HTTP/3 (QUIC) carry many requests over one connection, so more of them
    // at once do not hold up those of the page. A rate limit ends that until a reload.
    function findPreloadLimit() {
        if (apiPausedUntil) return PRELOADS_AT_ONCE;
        if (preloadLimit === PRELOADS_AT_ONCE && performance.getEntriesByType('resource')
            .some(({ name, nextHopProtocol }) => name.startsWith(API_URL) && /^h[23]/.test(nextHopProtocol))) {
            preloadLimit = PRELOADS_AT_ONCE_MULTIPLEXED;
        }
        return preloadLimit;
    }

    function queuePreload(key, load, queue = preloadQueue) {
        queue.set(key, load);
        runPreloads();
    }

    function runPreloads() {
        clearTimeout(preloadTimer);
        const pause = apiPausedUntil - Date.now();
        if (pause > 0) {
            if (menuQueue.size || preloadQueue.size) preloadTimer = setTimeout(runPreloads, pause);
            return;
        }
        const limit = findPreloadLimit();
        while (preloadsRunning < limit && (menuQueue.size || preloadQueue.size)) {
            const queue = menuQueue.size ? menuQueue : preloadQueue;
            const [key, load] = queue.entries().next().value;
            queue.delete(key);
            preloadsRunning++;
            Promise.resolve().then(load).catch(error => {
                console.debug('[VRChat Assets] Preload failed:', error);
            }).finally(() => {
                preloadsRunning--;
                runPreloads();
            });
        }
    }

    // ------------------------------------------------------------------
    // Updates: installed by Tampermonkey or the browser without telling the user
    // ------------------------------------------------------------------

    const LAST_VERSION_KEY = 'lastVersion';
    const UPDATE_LATER_KEY = 'vrcwUpdateLater';
    // GitHub serves a file for up to five minutes before it looks for a new one.
    const UPDATE_CHECK_MS = 5 * 60 * 1000;
    const UPDATE_LATER_MS = 24 * 60 * 60 * 1000;
    const UPDATE_URL = 'https://raw.githubusercontent.com/mel1242/vrcw-download-script/main/vrcwDownloader.user.js';
    // Newest first. Every version needs an entry in every language.
    const RELEASE_NOTES = Object.freeze([
        {
            version: '6.3.0',
            en: ['The search of the inventory now knows the items of every shop listing that the wiki of VRChat names, also those that are no longer on sale, such as the permanent collection of the accessories. Type part of the name of an item, or of the maker that the wiki names: that listing is read at once, before anything else. What a bundle holds is found by the name of the bundle as well.',
                'Items that VRChat handed out without a listing, 28 props such as the Campfire or the Bigscreen Beyond 2e: VRChat Edition, are found by part of their name as well.'],
            ja: ['インベントリの検索で、VRChat公式Wikiが載せているショップの全販売アイテム（販売終了したものや、アクセサリーの常設コレクションなど）も探せるようになりました。アイテム名やWiki掲載の作者名の一部を入力すると、その販売アイテムを最初に読み込みます。セット（バンドル）の中身は、セット名でも見つかります。',
                '販売アイテムとして登録されずに配られたアイテム（キャンプファイヤー、Bigscreen Beyond 2e: VRChat Edition など28個）も、名前の一部で見つかります。'],
            zh: ['库存搜索现在涵盖 VRChat 官方 Wiki 列出的全部商店商品，包括已停售的和配饰常设系列。输入物品名称或 Wiki 所载作者名的一部分，会优先读取对应的商品；套装内的物品也可以通过套装名称找到。',
                'VRChat 以非商品形式发放的 28 个道具（如 Campfire、Bigscreen Beyond 2e: VRChat Edition）也可以通过名称的一部分找到。'],
            ru: ['Поиск в инвентаре теперь знает предметы каждой позиции магазина, которую называет вики VRChat, в том числе те, что больше не продаются, например постоянную коллекцию аксессуаров. Введите часть названия предмета или имени создателя из вики: эта позиция читается сразу, прежде всего остального. Содержимое набора находится и по названию набора.',
                'Предметы, которые VRChat выдавал без позиции в магазине, — 28 пропсов, например Campfire или Bigscreen Beyond 2e: VRChat Edition, — тоже находятся по части названия.'],
        },
        {
            version: '6.2.0',
            en: ['The search of the inventory now names the maker of an item (“by …”), and finds items by any part of that name.',
                'The search of the inventory now also knows the items that VRChat’s own store offers, which other people have made and that you do not own yet. They appear while the search is open, one after the other, with title, maker, ID and download.',
                'The page of the favorite avatars has the search box for public avatars as well.'],
            ja: ['インベントリの検索で、アイテムの作者名（「作者：〜」）を表示するようになり、その名前の一部でも検索できるようになりました。',
                'インベントリの検索で、VRChat公式ストアが販売している、他の人が作ったアイテム（まだ所持していないものも）も見つかるようになりました。検索欄を開いている間に順に読み込まれ、名前・作者・ID・ダウンロードが表示されます。',
                'お気に入りアバターのページにも、公開アバターの検索欄を表示するようにしました。'],
            zh: ['库存搜索现在会显示物品的作者（“作者：…”），并可通过作者名的任意部分找到物品。',
                '库存搜索现在也能找到 VRChat 官方商店出售的、由他人制作且尚未拥有的物品。打开搜索框时会依次加载，并显示名称、作者、ID 和下载按钮。',
                '收藏虚拟形象页面现在也显示公开虚拟形象的搜索框。'],
            ru: ['Поиск в инвентаре теперь называет создателя предмета («Автор: …») и находит предметы по любой части этого имени.',
                'Поиск в инвентаре теперь знает и предметы, которые предлагает собственный магазин VRChat, сделанные другими людьми и ещё не купленные. Они появляются, пока поиск открыт, один за другим, с названием, автором, ID и кнопкой скачивания.',
                'На странице избранных аватаров теперь тоже есть поиск публичных аватаров.'],
        },
        {
            version: '6.1.1',
            en: ['In the searches for public avatars and in the marketplace, the download button and the version menu now say “In preparation” if you have not bought the avatar or VRChat does not give your account its download URL.',
                'The searches for public avatars and in the marketplace now find a name by any part of it, even a single letter. For that, they also look through VRChat’s list, up to 10,000 avatars, while the search is open. Tags and authors are found by a single letter as well, also in the inventory.',
                'The searches show all their hits: scroll down to see the next ones.',
                'The platform menu always starts with PC. Another platform that you choose applies to that one item only, and no longer to all others after a reload or on the next page.',
                'If VRChat reports too many requests (429), a message counts down the seconds and shows the time from which access is possible again. Until then, no requests are sent to VRChat’s API.',
                'Errors with an unknown cause are now shown as “Error (114514)”.'],
            ja: ['公開アバターとMarketplaceの検索で、購入していないアバターや、VRChatがダウンロードURLを公開していないアバターの、ダウンロードボタンとバージョンのメニューの表示を「準備中」に変更しました。',
                '公開アバターとMarketplaceの検索で、名前の一部だけでも、1文字だけでも見つかるようになりました。そのために、検索欄を開いている間、VRChatの一覧も最大10,000体まで読み込んで探します。タグと作者名も1文字で見つかります（インベントリも同じです）。',
                '検索で見つかったものをすべて表示するようになりました。下にスクロールすると続きが出ます。',
                'プラットフォームの選択は、常にPCから始まるようになりました。ほかのプラットフォームを選んでも、そのアイテムだけに適用されます。ページの更新や移動の後に、ほかのアイテムまで変わることはありません。',
                'VRChatから「アクセスが多すぎる」（429）と返されたときに、残り時間のカウントダウンと、アクセス可能になる時刻を表示するようになりました。それまでは、VRChatのAPIに問い合わせません。',
                '原因が分からないエラーは「エラー(114514)」と表示するようになりました。'],
            zh: ['在公开虚拟形象和市场的搜索中，如果虚拟形象未购买，或 VRChat 未向当前账号提供下载链接，下载按钮和版本菜单现在显示“准备中”。',
                '在公开虚拟形象和市场的搜索中，现在只需输入名称的任意部分，甚至一个字符即可找到。为此，在搜索框打开期间，还会查找 VRChat 列表中的最多 10,000 个虚拟形象。标签和作者也可以用一个字符找到，库存搜索同样如此。',
                '搜索现在会显示全部结果：向下滚动即可查看后续结果。',
                '平台菜单现在始终从 PC 开始。选择其他平台只对该物品有效，刷新或切换页面后不会再影响其他物品。',
                '当 VRChat 返回访问过于频繁（429）时，会显示剩余时间的倒计时和可再次访问的时间。在此之前不会向 VRChat 的 API 发送请求。',
                '原因不明的错误现在显示为“错误(114514)”。'],
            ru: ['В поиске публичных аватаров и в маркетплейсе кнопка скачивания и меню версий теперь показывают «Готовится», если аватар не куплен или VRChat не даёт вашему аккаунту ссылку на скачивание.',
                'Поиск публичных аватаров и поиск в маркетплейсе теперь находят название по любой его части, даже по одной букве. Для этого, пока поиск открыт, просматривается и список VRChat, до 10 000 аватаров. Теги и авторы тоже находятся по одной букве, в том числе в инвентаре.',
                'Поиск показывает все результаты: прокрутите список вниз, чтобы увидеть следующие.',
                'В меню платформ сначала всегда выбран PC. Другая выбранная платформа действует только для этого предмета и больше не переносится на остальные после обновления или перехода на другую страницу.',
                'Если VRChat сообщает о слишком большом числе запросов (429), показываются обратный отсчёт и время, когда доступ снова откроется. До этого запросы к API VRChat не отправляются.',
                'Ошибки с неизвестной причиной теперь показываются как «Ошибка (114514)».'],
        },
        {
            version: '6.1.0',
            en: ['The inventory search answers faster while you type, above all in large inventories. Its core is now written in Rust.',
                'In Tampermonkey, large files are loaded in several parts at the same time. The extensions for Chrome and Opera do so if “Parallel downloading” is enabled in the browser’s flags. In the Firefox extension, switch it on in the popup.',
                'The sizes on the cards appear sooner.'],
            ja: ['インベントリの検索が、入力中により速く反応するようになりました。アイテムが多いほど効果があります。中心部分はRustで書き直しました。',
                'Tampermonkeyでは、大きいファイルを分割して同時に読み込むようになりました。ChromeとOperaの拡張機能では、ブラウザのflagsで「Parallel downloading」を有効にすると分割されます。Firefoxの拡張機能では、ポップアップでオンにできます。',
                'カードの容量が、より早く表示されるようになりました。'],
            zh: ['库存搜索在输入时响应更快，物品越多越明显。其核心部分已用 Rust 重写。',
                '在 Tampermonkey 中，大文件会分成多个部分同时下载。Chrome 和 Opera 扩展在浏览器 flags 中启用“Parallel downloading”后也会如此。Firefox 扩展可在弹出窗口中开启。',
                '卡片上的文件大小显示得更快。'],
            ru: ['Поиск в инвентаре быстрее отвечает во время ввода, особенно если предметов много. Его основа теперь написана на Rust.',
                'В Tampermonkey большие файлы загружаются несколькими частями одновременно. Расширения для Chrome и Opera делают это, если во флагах браузера включена «Parallel downloading». В расширении для Firefox это включается во всплывающем окне.',
                'Размеры на карточках появляются быстрее.'],
        },
        {
            version: '6.0.0',
            en: ['New search boxes above Inventory, Current Avatar, Marketplace, and Discover Worlds. Hits appear while you type, each with its image, its ID or URL with a copy icon, and the download controls. They can be sorted, and in the inventory and the marketplace also filtered.',
                'The inventory search finds emojis, stickers, items, cosmetics, and accessories by title, ID, or tag, including items that you do not own. The avatar search covers public avatars.',
                'The marketplace search covers the avatars for sale; those that you have bought can be downloaded. The world search covers private worlds: your own, and those among your favorite and recently visited worlds.',
                'The avatar search can also use PAW, a community database of public avatars. It is off until you switch it on, because the text that you search for is then sent to paw-api.amelia.fun. The Firefox extension does not have it.',
                'New field in the bottom right corner: enter a prop_, file_, aab_, or avp_ ID and press Enter to see its image and download it. VRChat decides whether your account may download it. On narrow screens, the ID button on the right edge opens the field.',
                'The inventory shows the ID of each item above its image, and the menu on the left has a link for redeeming codes.'],
            ja: ['Inventory、Current Avatar、Marketplace、Discover Worldsの見出しの上に検索欄を追加しました。入力中に候補を表示し、画像、IDまたはURL（アイコンでコピー可）、ダウンロードの操作が並びます。並べ替えができ、インベントリとMarketplaceでは絞り込みもできます。',
                'インベントリの検索では、絵文字、ステッカー、アイテム、コスメ、アクセサリーを、タイトル、ID、タグで探せます。所持していないアイテムも対象です。アバターの検索は公開アバターが対象です。',
                'Marketplaceの検索は、販売中のアバターが対象です。ダウンロードできるのは購入済みのアバターです。ワールドの検索は、自分のプライベートワールドと、お気に入りや最近訪れたワールドの中のプライベートワールドが対象です。',
                'アバターの検索では、公開アバターのコミュニティDB「PAW」も使えます。オンにすると検索した文字がpaw-api.amelia.funに送信されるため、初期設定ではオフです。Firefoxの拡張機能にはありません。',
                '画面右下に入力欄を追加しました。prop_、file_、aab_、avp_のIDを入力してEnterを押すと、画像を確認してダウンロードできます。ダウンロードできるかどうかはVRChatが判断します。狭い画面では、右端の「ID」ボタンで開きます。',
                'インベントリの画像の上に各アイテムのIDを表示し、左側のメニューにコード引き換えページへのリンクを追加しました。'],
            zh: ['Inventory、Current Avatar、Marketplace 和 Discover Worlds 标题上方新增搜索框。输入时即显示结果，包括图片、ID 或网址（可点击图标复制）和下载控件。结果可以排序，在库存和市场中还可以筛选。',
                '库存搜索可按名称、ID 或标签查找表情、贴纸、物品、装饰和配饰，包括你未拥有的物品。虚拟形象搜索的范围是公开虚拟形象。',
                '市场搜索的范围是正在出售的虚拟形象，已购买的可以下载。世界搜索的范围是私有世界：你自己的，以及收藏和最近访问过的世界中的私有世界。',
                '虚拟形象搜索还可以使用公开虚拟形象的社区数据库 PAW。开启后，搜索文字会发送到 paw-api.amelia.fun，因此默认关闭。Firefox 扩展不提供此功能。',
                '页面右下角新增输入框：输入 prop_、file_、aab_ 或 avp_ ID 并按 Enter，即可查看图片并下载。能否下载由 VRChat 决定。在窄屏上，点击右侧边缘的“ID”按钮即可展开。',
                '库存中每个物品的图片上方会显示其 ID，左侧菜单新增兑换码页面的链接。'],
            ru: ['Над заголовками Inventory, Current Avatar, Marketplace и Discover Worlds появились поля поиска. Результаты показываются во время ввода: картинка, ID или URL со значком копирования и кнопки скачивания. Их можно сортировать, а в инвентаре и маркетплейсе ещё и фильтровать.',
                'Поиск в инвентаре находит эмодзи, стикеры, предметы, косметику и аксессуары по названию, ID или тегу, в том числе те, которых у вас нет. Поиск аватаров охватывает публичные аватары.',
                'Поиск в маркетплейсе охватывает аватары на продажу; скачать можно купленные. Поиск миров охватывает приватные миры: ваши собственные, а также из избранных и недавно посещённых.',
                'Поиск аватаров может использовать и PAW, базу публичных аватаров от сообщества. По умолчанию это выключено, потому что текст запроса тогда отправляется на paw-api.amelia.fun. В расширении для Firefox этой функции нет.',
                'Новое поле в правом нижнем углу: введите ID prop_, file_, aab_ или avp_ и нажмите Enter, чтобы увидеть картинку и скачать файл. Разрешить ли скачивание, решает VRChat. На узких экранах поле открывает кнопка «ID» у правого края.',
                'В инвентаре над картинкой каждого предмета показан его ID, а в меню слева есть ссылка для активации кодов.'],
        },
        {
            version: '5.7.1',
            en: ['On the page for launching a world or joining an instance from a link, the controls are now as large as on the world page.'],
            ja: ['ワールドの簡易表示ページと招待ページで、操作ボタンをワールドページと同じゆったりした大きさで表示するようになりました。'],
            zh: ['在启动世界或通过链接加入实例的页面上，控件现在与世界页面上的一样大。'],
            ru: ['На странице запуска мира и входа в инстанс по ссылке кнопки теперь такие же крупные, как на странице мира.'],
        },
        {
            version: '5.7.0',
            en: [
                'While VRChat is open, the script looks for a new version every few minutes and offers it on the page.',
                'The Chrome, Edge, and Opera extensions can now replace their own files with a new version, and pages that are already open switch to it.',
            ],
            ja: [
                'VRChatを開いている間、数分ごとに新しいバージョンを確認し、見つかるとページ上でお知らせするようになりました。',
                'Chrome・Edge・Opera用の拡張機能は、自分のファイルを新しいバージョンに置き換えられるようになりました。開いているページもそのまま切り替わります。',
            ],
            zh: [
                '打开 VRChat 期间，脚本每隔几分钟检查一次新版本，发现后会在页面上提示。',
                'Chrome、Edge 和 Opera 扩展程序现在可以将自身文件替换为新版本，已打开的页面也会随之切换。',
            ],
            ru: [
                'Пока открыт VRChat, скрипт каждые несколько минут проверяет, есть ли новая версия, и предлагает её на странице.',
                'Расширения для Chrome, Edge и Opera теперь могут заменять свои файлы новой версией, и открытые страницы сразу переходят на неё.',
            ],
        },
    ]);

    function compareVersions(left, right) {
        const parts = value => String(value).split('.').map(part => Number.parseInt(part, 10) || 0);
        const [a, b] = [parts(left), parts(right)];
        for (let index = 0; index < Math.max(a.length, b.length); index++) {
            const difference = (a[index] || 0) - (b[index] || 0);
            if (difference) return difference;
        }
        return 0;
    }

    // The changes since the version that ran last. Without a known version,
    // only the current one is described.
    function releaseNotesSince(previous, notes = RELEASE_NOTES) {
        const changes = previous
            ? notes.filter(({ version }) => compareVersions(version, previous) > 0)
            : notes.slice(0, 1);
        return changes.flatMap(entry => entry[locale]);
    }

    function updateNews(previous) {
        const changes = releaseNotesSince(previous);
        if (!changes.length) return null;
        return {
            title: previous
                ? text.updatedVersion(SCRIPT_VERSION)
                : text.installedVersion(SCRIPT_VERSION),
            changes,
        };
    }

    // Returns the news once per version, and only in Tampermonkey. The
    // extensions keep track of it in their background script.
    function takeUpdateNews() {
        if (typeof GM_getValue !== 'function' || typeof GM_setValue !== 'function') return null;
        const previous = GM_getValue(LAST_VERSION_KEY, null);
        if (previous === SCRIPT_VERSION) return null;
        GM_setValue(LAST_VERSION_KEY, SCRIPT_VERSION);
        return updateNews(previous);
    }

    // Reads the version of the published script; the first lines are enough.
    async function readPublishedVersion() {
        const { responseText } = await requestWithGM(UPDATE_URL, {
            headers: { Range: 'bytes=0-1023' }, anonymous: true,
        });
        const version = String(responseText).match(/^\/\/ @version\s+([\d.]+)\s*$/m)?.[1];
        if (!version) throw new VrcwError('network', 'The published script has no version');
        return version;
    }

    // Returns the newer version that the user can install, and the version
    // from which an extension has just been updated.
    async function findUpdate() {
        const request = gmRequestFunction();
        if (request) {
            // The user can switch updates off for each script in Tampermonkey.
            const isAllowed = typeof GM_info !== 'object' || GM_info?.scriptWillUpdate !== false;
            return { version: isAllowed ? await readPublishedVersion() : null, updatedFrom: null };
        }
        if (extensionRuntime()) return askExtension({ type: 'VRCHAT_ASSET_UPDATE_CHECK' });
        return { version: null, updatedFrom: null };
    }

    function isUpdateWanted(version) {
        if (!version || compareVersions(version, SCRIPT_VERSION) <= 0) return false;
        const [postponed, until] = readStorage(UPDATE_LATER_KEY).split('|');
        return postponed !== version || !(Number(until) > Date.now());
    }

    function postponeUpdate(version) {
        writeStorage(UPDATE_LATER_KEY, `${version}|${Date.now() + UPDATE_LATER_MS}`);
    }

    function gmRequestFunction() {
        try {
            return typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
        } catch {
            return null;
        }
    }

    function gmDownloadFunction() {
        try {
            return typeof GM_download === 'function' ? GM_download : null;
        } catch {
            return null;
        }
    }

    async function requestJsonNative(url, isAnonymous) {
        try {
            const response = await fetch(url, {
                credentials: isAnonymous ? 'omit' : 'include',
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(API_TIMEOUT_MS),
            });
            if (!response.ok) {
                const { status, headers } = response;
                throw new VrcwError('http', `VRChat API returned HTTP ${status}`, {
                    status, details: { retryAfter: Number(headers?.get('Retry-After')) || 0 },
                });
            }
            return await response.json();
        } catch (error) {
            if (error instanceof VrcwError) throw error;
            const code = error?.name === 'TimeoutError' ? 'timeout' : 'network';
            throw new VrcwError(code, error?.message || 'VRChat API request failed', { details: error });
        }
    }

    // Loads a file with the user's session, unless it is requested anonymously.
    // Fails with http, timeout, or network. onProgress can stop the request.
    // timeout 0: no limit; Tampermonkey itself would take a 0 literally.
    function requestWithGM(url, { onProgress, timeout = API_TIMEOUT_MS, ...options } = {}) {
        return new Promise((resolve, reject) => {
            const fail = (code, message, details = {}) => reject(new VrcwError(code, message, details));
            const failNetwork = details => fail('network', 'GM_xmlhttpRequest failed', { details });
            try {
                const handle = gmRequestFunction()({
                    method: 'GET',
                    url,
                    ...(timeout && { timeout }),
                    anonymous: false,
                    withCredentials: !options.anonymous,
                    ...options,
                    onprogress: event => onProgress?.(event, () => {
                        handle?.abort?.();
                        failNetwork('stopped');
                    }),
                    onload(response) {
                        const status = Number(response.status) || 0;
                        if (status >= 200 && status < 300) resolve(response);
                        else fail('http', `HTTP ${status}`, { status });
                    },
                    onabort: failNetwork,
                    onerror: failNetwork,
                    ontimeout: () => fail('timeout', 'The request timed out'),
                });
            } catch (error) {
                failNetwork(error);
            }
        });
    }

    async function requestJsonWithGM(url, isAnonymous) {
        const { responseText } = await requestWithGM(url, {
            headers: { Accept: 'application/json' }, anonymous: isAnonymous,
        });
        try {
            return JSON.parse(responseText);
        } catch (error) {
            throw new VrcwError('network', 'VRChat returned invalid JSON', { details: error });
        }
    }

    function askExtension(message) {
        const runtime = extensionRuntime();
        if (!runtime) return Promise.reject(new VrcwError('network', 'No extension context'));
        return new Promise((resolve, reject) => {
            const fail = (details, status) => {
                reject(new VrcwError('network', 'Extension request failed', { details, status }));
            };
            try {
                runtime.sendMessage(message, response => {
                    const runtimeError = globalThis.chrome?.runtime?.lastError;
                    if (runtimeError || !response?.ok) fail(runtimeError || response?.error, response?.status);
                    else resolve(response);
                });
            } catch (error) {
                fail(error);
            }
        });
    }

    async function requestJsonWithExtension(url) {
        const { status, data } = await askExtension({ type: 'VRCHAT_API_GET', url });
        if (status < 200 || status >= 300) {
            throw new VrcwError('http', `VRChat API returned HTTP ${status}`, { status });
        }
        return data;
    }

    // path: relative to VRChat's API, or a complete URL. Only VRChat gets cookies.
    // Content blockers act on requests made by the page. When one of those
    // fails without an answer from the server, repeat it outside the page.
    async function requestJson(path) {
        const url = new URL(path, API_URL).href;
        const isAnonymous = !url.startsWith(API_URL);
        // Another refusal would only make the wait longer than what the user was told.
        if (!isAnonymous && isApiPaused()) {
            throw new VrcwError('http', 'Waiting for the rate limit to end', { status: 429 });
        }
        try {
            try {
                return await requestJsonNative(url, isAnonymous);
            } catch (error) {
                if (!['network', 'timeout'].includes(error?.code)) throw error;
                if (gmRequestFunction()) return await requestJsonWithGM(url, isAnonymous);
                if (extensionRuntime()) return await requestJsonWithExtension(url);
                throw error;
            }
        } catch (error) {
            if (error?.status === 429 && !isAnonymous) pauseApi(error.details?.retryAfter);
            throw error;
        }
    }

    // VRChat sends a page of a list bare, as "data" (inventory), or as "results" (search).
    async function readPage(path, size, offset) {
        const data = await requestJson(`${path}${path.includes('?') ? '&' : '?'}n=${size}&offset=${offset}`);
        const items = [data, data?.data, data?.results].find(Array.isArray) || [];
        return {
            items,
            hasNext: data?.hasNext ??
                (items.length >= size && !(offset + items.length >= Number(data.totalCount))),
        };
    }

    // Returns all the items, and hands over those of each page as soon as they are there.
    async function readPages(path, size, maxPages, onPage = () => {}) {
        const all = [];
        for (let page = 0, hasNext = true; hasNext && page < maxPages; page++) {
            const result = await readPage(path, size, all.length);
            all.push(...result.items);
            onPage(result.items);
            ({ hasNext } = result);
        }
        return all;
    }

    function memoized(map, key, loader) {
        const now = Date.now();
        const existing = map.get(key);
        if (existing && existing.expiresAt > now) return existing.promise;
        if (existing) map.delete(key);

        const entry = {
            expiresAt: now + CACHE_TTL_MS,
            promise: Promise.resolve().then(loader),
        };
        map.set(key, entry);
        entry.promise.catch(() => {
            if (map.get(key) === entry) map.delete(key);
        });

        while (map.size > CACHE_LIMIT) {
            map.delete(map.keys().next().value);
        }
        return entry.promise;
    }

    function packageAssetUrl(pkg) {
        const value = [
            pkg?.assetUrl,
            pkg?.assetUrl?.url,
            pkg?.assetUrlObject?.url,
            pkg?.unityPackageUrl,
            pkg?.unityPackageUrl?.url,
            pkg?.unityPackageUrlObject?.unityPackageUrl,
            pkg?.unityPackageUrlObject?.url,
        ].find(candidate => typeof candidate === 'string' && candidate.trim());
        return value ? value.trim() : '';
    }

    const PLATFORM_ALIASES = Object.freeze({ windows: 'standalonewindows', pc: 'standalonewindows', quest: 'android' });

    function normalizePlatformId(value) {
        const platform = lower(value);
        return PLATFORM_ALIASES[platform] || platform;
    }

    function packagesFor(packages, platform) {
        const wanted = normalizePlatformId(platform);
        return packages.filter(pkg => normalizePlatformId(pkg?.platform) === wanted);
    }

    function readPackages(data) {
        if (!data) return [];

        const packages = [];
        const entities = Array.isArray(data)
            ? data
            : [data, data.world, data.avatar];

        for (const entity of entities) {
            if (!entity || typeof entity !== 'object') continue;

            const nested = Array.isArray(entity.unityPackages)
                ? entity.unityPackages.filter(pkg => pkg && typeof pkg === 'object')
                : [];
            packages.push(...nested);

            if (entity.platform) packages.push(entity);

            // Avatar/world detail responses may expose the desktop bundle on the
            // entity even when its PC unityPackages entry has no URL.
            const topLevelUrl = packageAssetUrl(entity);
            if (!entity.platform && topLevelUrl) {
                const pcDescriptor = nested.find(pkg =>
                    normalizePlatformId(pkg.platform) === 'standalonewindows');
                packages.push({
                    ...(pcDescriptor || {}),
                    platform: 'standalonewindows',
                    assetUrl: topLevelUrl,
                });
            }
        }

        return packages;
    }

    const API_ERRORS = Object.freeze({
        401: ['auth', 'VRChat login is required'],
        403: ['forbidden', 'VRChat denied access'],
        429: ['rate_limit', 'VRChat rate limit reached'],
    });

    function mapApiError(error, asset = null) {
        const known = API_ERRORS[error?.status];
        if (!known) return error;
        return new VrcwError(...known, { status: error.status, details: { ...error.details, asset } });
    }

    async function fetchCurrentUser(asset = null) {
        let data;
        try {
            data = await requestJson('auth/user');
        } catch (error) {
            throw mapApiError(error, asset);
        }
        if (!USER_ID_RE.test(data?.id)) {
            throw new VrcwError('auth', 'VRChat did not return an authenticated user', {
                details: { asset },
            });
        }
        return data;
    }

    async function verifyInventoryItem(asset) {
        const held = asset.inventoryItem;
        const missing = () => new VrcwError('not_in_inventory', 'Item is not in the current inventory', {
            details: { asset },
        });
        if (!held?.id) throw missing();

        const currentUser = await fetchCurrentUser(asset);
        let item;
        try {
            if (held.isGlobal) {
                const items = await requestJson('inventory/global');
                item = Array.isArray(items) ? items.find(entry => entry?.id === held.id) : null;
            } else {
                item = await requestJson(`inventory/${encodeURIComponent(held.id)}`);
            }
        } catch (error) {
            if (error?.status === 404) throw missing();
            throw mapApiError(error, asset);
        }
        // Global items belong to every account and therefore carry no holder.
        if (!item || (!held.isGlobal && item.holderId !== currentUser.id)) throw missing();
        const assets = inventoryItemAssets(item);
        if (assets.length && !assets.some(entry => entry.id === asset.id)) throw missing();
    }

    async function verifyDownloadPermission(asset) {
        // Worlds, avatars, and items that the user looks for need no check here:
        // VRChat decides whether to return a URL.
        if (asset.spec.requiresInventory && !asset.skipsInventory) await verifyInventoryItem(asset);
    }

    // What VRChat says about an asset; everything that needs it shares one answer.
    function getAssetData(asset, suffix = '') {
        return memoized(assetCache, assetKey(asset) + suffix, () =>
            requestJson(`${asset.spec.apiCollection}/${encodeURIComponent(asset.id)}${suffix}`));
    }

    function forgetAssetData(asset) {
        for (const suffix of ['', '/files']) assetCache.delete(assetKey(asset) + suffix);
    }

    function readAssetPackages(asset, data) {
        const packages = readPackages(data);
        if (asset.kind !== 'cosmetic') return packages;
        // Only the bundle as a whole has a date.
        return packages.map(pkg => ({ created_at: data._updated_at, ...pkg }));
    }

    // Everyone may look at the avatars in the marketplace and try them on, but
    // their files are for the people who bought them, and for the seller.
    function isForSale(avatar) {
        return Boolean(avatar?.productId || avatar?.publishedListings?.length || avatar?.highestPrice > 0);
    }

    // The avatars that the account has bought, by ID.
    function getPurchases() {
        return memoized(accountCache, 'purchases', async () => new Map(
            (await readPages('avatars/licensed', LIST_SIZE, 10)).map(avatar => [avatar?.id, avatar])));
    }

    async function requirePurchase(asset, avatar) {
        if (!isForSale(avatar)) return;
        try {
            if ((await getPurchases()).has(asset.id)) return;
        } catch (error) {
            throw mapApiError(error, asset);
        }
        const user = await memoized(accountCache, 'user', () => fetchCurrentUser(asset));
        if (avatar.authorId === user.id) return;
        throw new VrcwError('not_purchased', 'The account has not bought this avatar', {
            details: { asset },
        });
    }

    async function getPackages(asset) {
        if (asset.kind === 'image') return [{ platform: IMAGE_PLATFORM.id, assetUrl: asset.url }];

        const errors = [];
        const suffixes = asset.kind === 'world' ? ['', '/files'] : [''];
        for (const suffix of suffixes) {
            const data = await getAssetData(asset, suffix).catch(error => { errors.push(error); });
            const packages = readAssetPackages(asset, data);
            if (!packages.length) continue;
            if (asset.kind === 'avatar') await requirePurchase(asset, data);
            return packages;
        }

        forgetAssetData(asset);
        const apiError = errors.find(error => API_ERRORS[error?.status]);
        if (apiError) throw mapApiError(apiError, asset);
        const transportError = errors.find(error => ['timeout', 'network'].includes(error?.code));
        if (transportError) throw transportError;
        // Without any answer about the asset, nobody knows whether it has bundles.
        const unknownError = errors.length === suffixes.length && errors.find(error => error?.status !== 404);
        if (unknownError) throw unknownError;
        throw new VrcwError('no_packages', 'No downloadable bundles were returned', {
            details: { asset },
        });
    }

    function platformLabel(platformId) {
        return [...PLATFORMS, IMAGE_PLATFORM].find(platform => platform.id === platformId)?.label ||
            platformId;
    }

    function isAllowedVrchatHost(hostname) {
        return /^(?:(?:www\.)?vrchat\.com|(?:[^.]+\.)+vrchat\.cloud)$/.test(hostname) || hostname === COSMETIC_HOST;
    }

    // The path of an address that needs no closer look, which almost all of them are.
    // Parsing each one in full would take most of the time that a long list needs.
    function plainPath(value) {
        return /^https:\/\/(?:api\.vrchat\.cloud|vrchat\.com)(\/[\w/-]+)$/.exec(value)?.[1];
    }

    function normalizeAssetUrl(value) {
        const path = plainPath(value);
        if (path) return `https://vrchat.com${path}`;
        let url;
        try {
            url = new URL(value, location.origin);
        } catch {
            throw new VrcwError('unsafe_url', 'Invalid asset URL');
        }
        if (url.protocol !== 'https:' || !isAllowedVrchatHost(url.hostname)) {
            throw new VrcwError('unsafe_url', `Unexpected asset host: ${url.hostname}`);
        }
        if (url.hostname === 'api.vrchat.cloud') {
            url.hostname = 'vrchat.com';
        }
        return url.href;
    }

    // Cosmetics have a host of their own, which has other addresses.
    function downloadPath({ hostname }) {
        return hostname === COSMETIC_HOST ? COSMETIC_PATH_RE : FILE_PATH_RE;
    }

    // The address of a VRChat file, or null if it is something else.
    function parseAssetUrl(value) {
        try {
            return new URL(normalizeAssetUrl(value));
        } catch {
            return null;
        }
    }

    function parsePackageAsset(pkg) {
        const url = parseAssetUrl(packageAssetUrl(pkg) || null);
        if (!url) return null;
        const isCosmetic = url.hostname === COSMETIC_HOST;
        const match = url.pathname.match(downloadPath(url));
        if (!match) return null;
        const assetVersion = Number(pkg.assetVersion) || 0;
        const pathVariant = isCosmetic ? '' : lower(match[3]);
        return {
            fileId: match[1],
            version: isCosmetic ? assetVersion || 1 : Number(match[2]),
            url: url.href,
            variant: pathVariant || lower(pkg.variant) || 'standard',
            hasVariantUrl: Boolean(pathVariant),
            assetVersion,
            createdAt: pkg.created_at || null,
            unityVersion: String(pkg.unityVersion || ''),
            hasFileRecord: !isCosmetic,
        };
    }

    function readSizeBytes(value) {
        const size = Number(value);
        return Number.isFinite(size) && size > 0 ? size : null;
    }

    function formatFileSize(value) {
        let size = readSizeBytes(value) / 1024;
        if (!size) return '';
        // VRChat's own "World Size" label also uses 1024-based units.
        const units = ['KB', 'MB', 'GB'];
        let unit = 0;
        for (; size >= 1024 && unit < units.length - 1; unit++) size /= 1024;
        return `${size.toFixed(unit)}${units[unit]}`;
    }

    function formatVersionDate(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        const pad = part => String(part).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }

    function versionValues(entry) {
        return [
            `v${entry.version}`,
            formatFileSize(entry.sizeBytes),
            formatVersionDate(entry.createdAt),
        ].filter(Boolean);
    }

    function describeVersion(entry) {
        return versionValues(entry).join(VALUE_SEPARATOR);
    }

    const VARIANTS = Object.freeze(['standard', 'security']);

    // Every usable package of a platform; the first one is the current version.
    function rankPackages(packages, platform) {
        const candidates = packagesFor(packages, platform).map(parsePackageAsset).filter(Boolean);
        const priority = ({ variant }) => VARIANTS.indexOf(variant) >>> 0;
        const known = candidates.filter(({ variant }) => VARIANTS.includes(variant));
        return (known.length ? known : candidates).sort((left, right) =>
            right.assetVersion - left.assetVersion ||
            priority(left) - priority(right) ||
            right.version - left.version);
    }

    function versionKey(entry) {
        return `${entry.fileId}:${entry.version}`;
    }

    function isUsableVersion({ deleted, status, file }) {
        return deleted !== true && lower(status) === 'complete' && lower(file?.status) === 'complete' &&
            typeof file.url === 'string' && Boolean(file.url);
    }

    function readFileVersions(data, fileId) {
        if (!Array.isArray(data?.versions)) return [];
        return data.versions.flatMap(entry => {
            const version = Number(entry?.version);
            if (!Number.isInteger(version) || version < 1 || !isUsableVersion(entry)) return [];
            const url = parseAssetUrl(entry.file.url);
            const match = url?.pathname.match(FILE_PATH_RE);
            if (match?.[1] !== fileId || Number(match[2]) !== version) return [];
            return [{
                version,
                url: url.href,
                fileId,
                sizeBytes: readSizeBytes(entry.file.sizeInBytes),
                createdAt: entry.created_at || null,
            }];
        });
    }

    function getFileMetadata(fileId) {
        return memoized(fileCache, fileId, () =>
            requestJson(`file/${encodeURIComponent(fileId)}`));
    }

    // Variant bundles (…/file/variant/security) differ in size from the base
    // file, and some sessions cannot read file metadata at all.
    async function fetchBundleSize(asset, entry) {
        // Pictures, accessories and cosmetics: ask the file host itself.
        if (asset.spec.looseExtension) return (await inspectFile(entry))?.size || null;
        if (!VARIANTS.includes(entry.variant)) return null;
        try {
            const analysis = await requestJson(
                `analysis/${encodeURIComponent(entry.fileId)}/${entry.version}/${entry.variant}`);
            return readSizeBytes(analysis?.fileSize);
        } catch (error) {
            console.debug('[VRChat Assets] Bundle size unavailable:', error);
            return null;
        }
    }

    function fileExtension(metadata) {
        return lower(metadata?.extension).replace(/^\./, '');
    }

    function validateFileType(asset, metadata) {
        const { looseExtension, mimeType, extension: expected } = asset.spec;
        if (looseExtension || mimeType && lower(metadata?.mimeType) === mimeType) return;
        const actual = fileExtension(metadata);
        if (actual !== expected) {
            throw new VrcwError('wrong_file_type', `Expected ${expected}, got ${actual || 'unknown'}`, {
                details: { asset },
            });
        }
    }

    function savedExtension(asset, metadata) {
        const actual = fileExtension(metadata);
        return asset.spec.looseExtension?.test(actual) ? actual : asset.spec.extension;
    }

    async function loadVersions(asset, platform) {
        const packages = await getPackages(asset);
        const [canonical] = rankPackages(packages, platform);
        const details = { platform, asset, packageCount: packagesFor(packages, platform).length };
        if (!canonical) {
            // A retry must fetch a fresh answer instead of reusing a successful
            // but incomplete package list for five minutes.
            forgetAssetData(asset);
            throw new VrcwError(details.packageCount ? 'bundle_url_unavailable' : 'no_platform',
                `No usable ${platformLabel(platform)} bundle`, { details });
        }

        const versions = new Map([[canonical.version, { ...canonical, sizeBytes: null }]]);
        // File metadata may be partial, so the exact unityPackages URL remains
        // usable unless VRChat explicitly marks that same version invalid.
        let extension = asset.spec.extension;
        try {
            const metadata = canonical.hasFileRecord ? await getFileMetadata(canonical.fileId) : null;
            validateFileType(asset, metadata);
            extension = savedExtension(asset, metadata);

            const listed = Array.isArray(metadata?.versions) &&
                metadata.versions.find(entry => Number(entry?.version) === canonical.version);
            if (listed && !isUsableVersion(listed)) versions.delete(canonical.version);
            else if (listed?.created_at) versions.get(canonical.version).createdAt = listed.created_at;

            for (const entry of readFileVersions(metadata, canonical.fileId)) {
                // A variant package exists only for the current version. Keep
                // it, and add the older versions that the file itself lists.
                if (canonical.hasVariantUrl && entry.version >= canonical.version) continue;
                versions.set(entry.version, {
                    ...entry,
                    variant: canonical.hasVariantUrl ? 'standard' : canonical.variant,
                    unityVersion: canonical.unityVersion,
                });
            }
        } catch (error) {
            if (error?.code === 'wrong_file_type') throw error;
            console.debug('[VRChat Assets] File metadata fallback:', error);
        }

        const current = versions.get(canonical.version);
        if (current && !current.sizeBytes) current.sizeBytes = await fetchBundleSize(asset, current);
        if (!versions.size) {
            throw new VrcwError('no_platform', `No ${platformLabel(platform)} bundle`, { details });
        }
        return [...versions.values()]
            .map(entry => ({ ...entry, extension }))
            .sort((a, b) => b.version - a.version);
    }

    function getVersions(asset, platform) {
        return memoized(versionCache, `${assetKey(asset)}:${platform}`, () =>
            loadVersions(asset, platform));
    }

    // An upload made with another Unity version is a separate file with its own
    // history, so older versions are often spread over several files.
    async function loadHistory(asset, platform) {
        const versions = await getVersions(asset, platform);
        const found = new Map(versions.map(entry => [versionKey(entry), entry]));
        const others = new Map();
        for (const pkg of rankPackages(await getPackages(asset), platform)) {
            if (pkg.fileId === versions[0].fileId) continue;
            if (!others.has(pkg.fileId)) others.set(pkg.fileId, []);
            others.get(pkg.fileId).push(pkg);
        }

        let complete = true;
        for (const [fileId, packages] of others) {
            const { unityVersion, hasFileRecord } = packages[0];
            const addPackages = () => {
                for (const pkg of packages) {
                    found.set(versionKey(pkg), { ...pkg, sizeBytes: null });
                }
            };
            if (!hasFileRecord) {
                addPackages();
                continue;
            }
            try {
                const metadata = await getFileMetadata(fileId);
                validateFileType(asset, metadata);
                for (const entry of readFileVersions(metadata, fileId)) {
                    found.set(versionKey(entry), {
                        ...entry,
                        variant: 'standard',
                        unityVersion,
                        extension: savedExtension(asset, metadata),
                    });
                }
            } catch (error) {
                console.debug('[VRChat Assets] Older file unavailable:', error);
                if (error?.code === 'wrong_file_type') continue;
                complete = false;
                addPackages();
            }
        }

        const [latest, ...older] = found.values();
        const time = entry => Date.parse(entry.createdAt || '') || 0;
        older.sort((left, right) => time(right) - time(left) || right.version - left.version);
        return { versions: [latest, ...older], complete };
    }

    function getHistory(asset, platform) {
        const key = `${assetKey(asset)}:${platform}`;
        return memoized(historyCache, key, async () => {
            const history = await loadHistory(asset, platform);
            // Do not remember a partial result, so that a retry asks again.
            if (!history.complete) historyCache.delete(key);
            return history;
        });
    }

    // ------------------------------------------------------------------
    // Encryption and size: read the first bytes of a file, never the file itself
    // ------------------------------------------------------------------

    async function readHeaderWithGM(url) {
        const { response, responseHeaders, status } = await requestWithGM(url, {
            headers: { Range: `bytes=0-${HEADER_BYTES - 1}` },
            responseType: 'arraybuffer',
            // The server ignored the range: stop instead of loading it all.
            onProgress: ({ loaded }, stop) => { if (loaded > 65536) stop(); },
        });
        const bytes = new Uint8Array(response);
        const total = /^content-range:.*\/(\d+)\s*$/im.exec(responseHeaders || '');
        return {
            header: String.fromCharCode(...bytes.subarray(0, HEADER_BYTES)),
            size: total ? total[1] : Number(status) === 200 && bytes.length,
        };
    }

    async function readFileHeader(url) {
        if (gmRequestFunction()) return readHeaderWithGM(url);
        return askExtension({ type: 'VRCHAT_ASSET_HEADER', url });
    }

    function isPlainBundle(header) {
        return /^Unity(?:FS|Web|Raw|Archive)\0/.test(header);
    }

    // The first bytes and the size of a file, or null if it is not readable.
    async function inspectFile(entry) {
        const url = validateDownloadUrl(entry.url);
        if (fileInfoCache.has(url)) return fileInfoCache.get(url);
        try {
            const { header, size } = await readFileHeader(url);
            const info = { header, size: readSizeBytes(size) };
            fileInfoCache.set(url, info);
            return info;
        } catch (error) {
            console.debug('[VRChat Assets] File check skipped:', error);
            if (error?.status === 429) pauseApi();
            return null;
        }
    }

    // true: standard Unity bundle, false: anything else, null: not readable.
    async function isUnencrypted(entry) {
        const info = await inspectFile(entry);
        return info && isPlainBundle(info.header);
    }

    // ------------------------------------------------------------------
    // Inventory: match the cards of the page with the items of the account
    // ------------------------------------------------------------------

    // Cards show no identifier, and emojis and stickers are drawn on a canvas
    // without even a name. The site's own code (React) keeps the ID of the item
    // as the key of its card, on a property of the element.
    function readCardItemId(card) {
        // Firefox hides the page's properties from scripts behind this one.
        const element = card.wrappedJSObject || card;
        const property = Object.keys(element).find(name => name.startsWith('__reactFiber$'));
        let node = property && element[property];
        for (let depth = 0; node && depth < 4; depth++, node = node.return) {
            if (INVENTORY_ITEM_ID_RE.test(node.key)) return node.key;
        }
        return '';
    }

    function cardItemId(card) {
        const itemId = readCardItemId(card);
        if (itemId || !extensionRuntime()) return itemId;
        // Content scripts of extensions do not see those properties, so
        // card-ids.js, which runs in the page itself, answers this event.
        card.dispatchEvent(new CustomEvent(IDENTIFY_EVENT, { bubbles: true }));
        const answer = card.getAttribute('data-vrcw-item') || '';
        return INVENTORY_ITEM_ID_RE.test(answer) ? answer : '';
    }

    function inventoryCardKey(imageUrl, name) {
        const image = String(imageUrl || '').trim();
        const label = String(name || '').trim();
        if (!image || !label) return '';
        const fileId = image.match(/file_[0-9a-f-]{36}/i)?.[0];
        return `${fileId ? fileId.toLowerCase() : image}|${label}`;
    }

    // type: one item type, or several separated by commas.
    async function fetchInventoryItems({ type, archived, maxPages = INVENTORY_MAX_PAGES }) {
        const query = new URLSearchParams({ types: type, archived: String(archived) });
        const items = await readPages(`inventory?${query}`, LIST_SIZE, maxPages).catch(error => {
            throw mapApiError(error);
        });
        if (!archived) {
            try {
                const globals = await requestJson('inventory/global');
                if (Array.isArray(globals)) {
                    items.push(...globals
                        .filter(item => type.split(',').includes(item?.itemType))
                        .map(item => ({ ...item, isGlobal: true })));
                }
            } catch (error) {
                console.debug('[VRChat Assets] Global inventory unavailable:', error);
            }
        }
        return items;
    }

    function makeImageAsset(value) {
        const path = value && (plainPath(value) || parseAssetUrl(value)?.pathname);
        const match = path && path.match(IMAGE_PATH_RE);
        const asset = match && makeAsset(ASSET_TYPES.image, match[1]);
        if (!asset) return null;
        asset.url = `https://vrchat.com/api/1/file/${asset.id}/${match[2]}/file`;
        return asset;
    }

    // Everything an item offers; the first one is what its card shows.
    function inventoryItemAssets(item) {
        const metadata = item?.metadata;
        const bundle = makeAsset(ASSET_TYPES.prop, metadata?.propId) ||
            makeAsset(ASSET_TYPES.accessory, metadata?.avatarpartId) ||
            makeAsset(ASSET_TYPES.cosmetic, metadata?.assetBundleId);
        const image = makeImageAsset(metadata?.imageUrl) || makeImageAsset(item?.imageUrl);
        // Emojis and stickers are pictures; some emojis have an effect as well.
        const isPicture = ['emoji', 'sticker'].includes(item?.itemType);
        if (!isPicture && bundle) return [bundle];
        return [image, bundle].filter(Boolean);
    }

    function indexInventoryItems(index, items) {
        for (const item of items) {
            if (typeof item?.id !== 'string') continue;
            const assets = inventoryItemAssets(item);
            if (!assets.length) continue;
            for (const asset of assets) {
                asset.inventoryItem = {
                    id: item.id,
                    name: String(item.name || '').trim(),
                    isGlobal: item.isGlobal === true,
                };
            }
            const [asset, effect] = assets;
            if (effect) asset.effect = effect;

            index.set(item.id, new Map([[asset.id, asset]]));
            const key = inventoryCardKey(item.metadata?.imageUrl || item.imageUrl, item.name);
            if (!key) continue;
            if (!index.has(key)) index.set(key, new Map());
            index.get(key).set(asset.id, asset);
        }
        return index;
    }

    function findInventoryAsset(index, { itemId, imageUrl, name }) {
        const matches = index.get(itemId || inventoryCardKey(imageUrl, name));
        // Never guess between two different items that look identical.
        return matches?.size === 1 ? matches.values().next().value : null;
    }

    // ------------------------------------------------------------------
    // IDs entered by the user: what VRChat has under that ID
    // ------------------------------------------------------------------

    const ITEM_TYPES = Object.freeze({
        prop: 'prop',
        accessory: 'accessory',
        cosmetic: 'droneskin,portalskin,warpeffect,loadingscreen,emoji',
        image: 'emoji,sticker',
    });
    const itemCache = new Map();

    function mapLookupError(error, asset) {
        if (error?.status !== 404) return mapApiError(error, asset);
        return new VrcwError('not_found', 'Nothing has this ID', { status: 404, details: { asset } });
    }

    function pictureUrls(...values) {
        return values.filter(value => /^https:\/\//.test(value || ''));
    }

    // pictures: the addresses of its picture, best first.
    function describeAsset(data) {
        return {
            name: String(data?.name || '').trim(),
            pictures: pictureUrls(data?.thumbnailImageUrl, data?.imageUrl),
            tags: readTags(data || {}),
            createdAt: data?._created_at || data?.created_at,
        };
    }

    // Returns the asset and what describeAsset() returns.
    async function lookUpAsset(asset) {
        if (asset.kind === 'image') return lookUpImage(asset);
        const data = await getAssetData(asset).catch(error => {
            throw mapLookupError(error, asset);
        });
        return { asset, ...describeAsset(data) };
    }

    async function lookUpImage(asset) {
        let metadata = null;
        try {
            metadata = await getFileMetadata(asset.id);
        } catch (error) {
            // VRChat keeps the details of its own files to itself but shows the
            // pictures. Emojis and stickers have a single version.
            if (![403, 404].includes(error?.status)) throw mapLookupError(error, asset);
        }
        let version = 1;
        if (metadata) {
            const type = fileExtension(metadata);
            if (!asset.spec.looseExtension.test(type) && !/^image\//.test(metadata.mimeType || '')) {
                throw new VrcwError('not_image', `Not a picture: ${type}`, { details: { asset } });
            }
            const versions = readFileVersions(metadata, asset.id).map(entry => entry.version);
            if (!versions.length) throw mapLookupError({ status: 404 }, asset);
            version = Math.max(...versions);
        }
        const url = `https://vrchat.com/api/1/file/${asset.id}/${version}/file`;
        return {
            asset: { ...asset, url },
            name: '',
            pictures: [`https://vrchat.com/api/1/image/${asset.id}/${version}/256`, url],
            // Nothing else shows that the file exists and is a picture.
            isUnconfirmed: !metadata,
            tags: readTags(metadata || {}),
            createdAt: metadata?.versions?.[0]?.created_at,
        };
    }

    // VRChat gives no picture for some items and no title for emojis and
    // stickers: the same item in the account's inventory has both.
    async function findInventoryItem(asset) {
        const type = ITEM_TYPES[asset.kind];
        for (const archived of [false, true]) {
            const items = await memoized(itemCache, `${type}:${archived}`,
                () => fetchInventoryItems({ type, archived }));
            const item = items.find(entry =>
                inventoryItemAssets(entry).some(({ id }) => id === asset.id));
            if (item) {
                return {
                    name: String(item.name || '').trim(),
                    pictures: pictureUrls(item.metadata?.imageUrl, item.imageUrl),
                };
            }
        }
        return { name: '', pictures: [] };
    }

    // ------------------------------------------------------------------
    // Search: the inventory items that VRChat lists by title, owned or not
    // ------------------------------------------------------------------

    const SEARCH_TYPES = Object.freeze(Object.values(INVENTORY_TYPES).join(',').split(','));
    const SEARCH_MAX_PAGES = 50;
    // Shorter parts would match almost every ID.
    const MIN_ID_QUERY = 3;
    // VRChat lists all its cosmetics. Of the other items that the account does not
    // own, it only lists the IDs of the templates that it has handed out ("drops"),
    // so each of them has to be read: slowly, and only once a month.
    const PUBLISHED_TYPES = Object.freeze(INVENTORY_TYPES.cosmetics.split(','));
    const TEMPLATE_ID_RE = new RegExp(`^invt_${UUID_PATTERN}$`);
    const TEMPLATE_INTERVAL_MS = 1000;
    // Every listing of the wiki and what it holds is about 700 requests; one
    // visit to the inventory page can read them all, in about a quarter hour.
    const TEMPLATE_LIMIT = 1000;
    const TEMPLATE_FAILURE_LIMIT = 3;
    const TEMPLATES_KEY = 'vrcwTemplates';
    // Changes whenever compactTemplate() or the stored lists keep something else.
    const TEMPLATES_FORMAT = 3;
    const TEMPLATES_TTL_MS = 30 * 24 * 60 * 60 * 1000;
    // The store of VRChat itself sells what other people have made as well. What is
    // for sale there is the only list of such items that VRChat gives to everyone.
    const HOUSE_STORE_ID = 'esto_00000000-0000-0000-0000-000000000000';
    const LISTING_ID_RE = /^prod_[0-9a-fA-F-]{36}$/;
    // The wiki of VRChat names every shop listing with its product ID, also the
    // ones that are no longer on a shelf, which VRChat's own lists leave out.
    // VRChat still answers what such a listing holds: [name, product ID].
    // BEGIN SHOP LISTINGS: written by tools/wiki-listings.cjs
    const SHOP_LISTINGS = Object.freeze([
        ['227 Series Train Plushie', 'prod_50c37a52-3d4d-4e2d-a390-b33afe6392dc', 'Gugenka'],
        ['227 Series Train x Mamehinata Sticker Pack', 'prod_bcf5a73e-0fdb-47a1-a0bf-188765c719ab', 'Gugenka'],
        ['4D Friends Bundle', 'prod_421ef00d-4608-4145-99ae-1d59c631dc60'],
        ['A Killer (Emoji) Bundle', 'prod_6366b9bf-bf1a-4b96-9bea-e6bf3498baa0'],
        ['A Magician\'s Bundle', 'prod_7d12437a-a64b-4d90-99e3-3556a93cea90'],
        ['A Magpie’s Gift', 'prod_85f35ffb-96f8-4e77-84c9-5a4ae831647f'],
        ['ALICE Full Set', 'prod_50b234e6-2ba8-4b78-ad18-d5f1831a671a'],
        ['ALICE Hug Bear', 'prod_f132b6c5-60a4-4a9e-9c1e-ffd793676d22'],
        ['ALICE Morpho Butterfly', 'prod_0373410e-6869-4327-9225-f6415fd7087b'],
        ['ALICE Ribbon Eyepatch', 'prod_17a2de7b-8c54-4db1-aa51-6a8d6c372df8'],
        ['ALICE Ribbon Halo', 'prod_b8133c99-d576-4545-9040-61b3dc1ddf67'],
        ['Across the Milky Way', 'prod_7b7fa03f-f8c1-47e8-8b8e-fe8bc8afb57f'],
        ['Afterglow', 'prod_6954ffe7-6470-4737-993d-ca359a977ceb'],
        ['Alpine Refuge', 'prod_46df1f84-ae3b-455d-b625-930d22787299'],
        ['Alpine Winter Vacation Bundle', 'prod_533a21b4-11da-41c5-9343-6a4c1cfbca91'],
        ['Altair’s Horns', 'prod_2cb0da4a-3af6-4f66-9c45-8b4cd470d04f'],
        ['Angel Wings', 'prod_153aae8a-be90-473e-9879-dfdaf729ff41', 'Darcy ❀'],
        ['Apres-ski Arrival', 'prod_f04f9879-6286-4254-9ec9-8402b3b2cdd8'],
        ['Artist\'s Specs', 'prod_66e23e6b-9b1d-4991-9da0-b3668645f3c9', 'Lestery✪'],
        ['Aviator Sunglasses', 'prod_12140ca7-f54f-4f0f-8f06-0f9fbcd289ac', 'Lestery✪'],
        ['B3-7A Portal', 'prod_62c97ce8-3541-4863-a97a-4f1e2afbdc30'],
        ['BWAAAA-rp Effect', 'prod_deb9cfb7-f9e2-4231-a8ce-0b6a0e1fa806'],
        ['Bamboo Palms', 'prod_38aca527-66f5-4b58-be34-f872b65d59db'],
        ['Baseball Hat', 'prod_6aee8f57-5ff0-4bff-87c1-b6bbb2ac123d', 'Lestery✪'],
        ['Basic Cube', 'prod_5412946a-88e1-419d-9a8a-2e7de5b38a04'],
        ['Basic Sphere', 'prod_77d6da3b-2485-4685-b033-14480e372e2b'],
        ['Basil Bunny', 'prod_f83c4c43-d31e-473b-a347-00593561bdd6'],
        ['Bat Wings', 'prod_3d041bca-d6e6-4d49-a63a-2324254e4b12', 'Aika ♡'],
        ['Beanie', 'prod_2c460c3f-26c5-4034-aecd-d439234596be', 'Lod\'sGalaxy'],
        ['Bear Plushie', 'prod_b14d09a8-81d1-4aa5-af49-205fef308064', 'ZinPia'],
        ['Beat the Heat Bundle', 'prod_9d973a59-4a90-4fbf-bb42-febd4708c898'],
        ['Beat the Heat Emoji Pack', 'prod_81013f25-5771-492e-b2f0-d75f25b3e6f1'],
        ['Big ol’ Floppy Beach Hat', 'prod_3e844138-523c-4477-820f-c49dcc9eb950', 'Nae the Loud'],
        ['Blazing Sparkler', 'prod_7b8282e5-5f2e-431c-8819-daae9cc55691'],
        ['Blow Up', 'prod_7300ac1c-afa5-474f-a19f-4dd6f9006d6e'],
        ['Bring the Party', 'prod_ad93222a-f61a-4704-893b-7a1e2317ea86'],
        ['Bucket Hat', 'prod_5ba7acfb-d413-442f-ac87-e5e3d62e72a2', 'Lestery✪'],
        ['Bug Sprout', 'prod_f46a4943-5f56-401a-8ae2-61ae45609860'],
        ['Bundle of Good Fortune', 'prod_308db9f3-6ca3-4d9e-84dc-391238392ced'],
        ['C4-T Uplink “EAR”', 'prod_494fbffa-a3e0-4eff-a702-1580a19bf4a4', 'Lestery✪'],
        ['Candy Codex', 'prod_335d7b23-00aa-4db2-8414-fc958f40d6a5'],
        ['Cardamom Capybara', 'prod_1e468553-a8d4-4849-a383-56a3f08da6b5'],
        ['Cat Ears', 'prod_8e0b1b06-daa1-46ab-9175-066c8534356b', 'ZinPia'],
        ['Cat Tail', 'prod_64b8a3a0-8f59-4fb9-ac6c-20ea7d5a4f5e', 'ZinPia'],
        ['Celebration Emoji Pack', 'prod_edb21c50-8ae7-4d0f-b490-36343cc0374a'],
        ['Celestial Emoji Pack', 'prod_5b67ca9e-dc6c-4b07-90e6-ee7ca9a1aa57'],
        ['Charm Barrette', 'prod_b4ce0e30-2ea2-4576-90b7-6be4f84819ce', 'Nae the Loud'],
        ['Circular Piercing', 'prod_2ed0ef3a-2418-4086-8ed9-3a7e824db8f1', 'ZinPia'],
        ['Classic Shades', 'prod_2e16fa77-4b43-4eba-8c76-3e99c6b2b70d', 'Lestery✪'],
        ['Collar', 'prod_736f0cba-da62-4243-a224-eca71f859d4e', 'ZinPia'],
        ['Companion Bundle', 'prod_366e0c7a-371e-4108-accf-1a788b9d1f97'],
        ['Constant Gale', 'prod_2cdd265e-cd4f-420b-ad5f-081b2d71e473'],
        ['Cosmic Princess Kaguya! Bundle', 'prod_efc9804b-d0d7-477b-ac4d-3b9663dca14b'],
        ['Cosmic Survival Kit', 'prod_0864f02b-5589-4318-a244-150ebf5d4585'],
        ['Cozy Snowman Pack', 'prod_b4d3d7bf-4f39-461b-b624-315f22df2750'],
        ['Crisis Text Line Support', 'prod_d7f4005c-eb96-4f6a-8721-501476f4384f'],
        ['Crystal Heart Lightstick', 'prod_26c25de1-cba0-458c-a1c8-39bc743aa0fa', 'Gugenka'],
        ['Cupid’s Bow', 'prod_fa026485-c3bc-45df-9581-ffffa4b4c68f'],
        ['Deliverance Dock', 'prod_8f51f92d-fbd1-41be-b89e-284be123b29c'],
        ['Devil Horns', 'prod_12d98b70-e3ec-4861-a6c9-d4b28de9d223', 'Aika ♡'],
        ['Didn\'t Read the Memo Bundle', 'prod_3b9cc5ec-4492-4bc9-9a4b-0d36aeddb547'],
        ['Dominator Mask', 'prod_e4b6f4f3-976c-4ff6-8df0-0a4137802f76'],
        ['Downtime at the Lodge', 'prod_d57cf5d6-24d5-436a-ad86-1c15ded34348'],
        ['Duck of Many Talents', 'prod_c0186b37-0ffd-433e-96b8-c0d3685ddc4d'],
        ['EDM Bundle', 'prod_41b386db-d887-46ad-84a0-bc7d59115aed'],
        ['Earth’s Embrace', 'prod_fef547e7-b86c-4254-88fc-20e7224f0831'],
        ['Echoing Screams', 'prod_7aff1492-f2ba-4295-81f0-853bff615b64'],
        ['Eclipse', 'prod_65328312-12cd-488b-8103-84ad5faf8fc1'],
        ['Electric Pulse', 'prod_8e4524fb-5a21-4ac5-b34a-7ab61b0490ef'],
        ['Emoji Grimoire Pack', 'prod_b44d9014-3e53-4385-8903-e6b5d7ac0154'],
        ['Feel the Drop', 'prod_4fdb3da4-b281-49b3-ac69-f4f3d0d1c39a'],
        ['Festival Gate', 'prod_86710d97-c260-4eeb-af9e-5165ae6c91be'],
        ['Festival Glasses', 'prod_43be5c87-94b4-4747-9a18-2e64a5cb23dd'],
        ['Firecrackers', 'prod_2bdb6a6f-0973-43e2-a9a7-b7d6d7924ee8'],
        ['Fire’s Touch', 'prod_aff1efad-0e67-4d88-99ab-29395f621327'],
        ['First Night at Camp', 'prod_658b7d6f-224e-43b3-8343-68dde3574e40'],
        ['Flask of Effervescence', 'prod_36d0d520-ae1c-48e1-869f-3c7f85be2995'],
        ['Flower Crown', 'prod_e31317c6-dc57-4635-bd41-9f723480bb1c'],
        ['Fluffy Bundle', 'prod_73419d85-ef97-4f67-b076-a9ab54aa239e', 'ZinPia'],
        ['Fluttering Tanzaku', 'prod_429eaa74-962a-4001-ba3d-020623c5fb51'],
        ['Flyswatter', 'prod_b75495f2-d14f-4b10-9195-256aa575ce0b'],
        ['Frosted Scribe', 'prod_a30099ff-72af-4d7a-a3e1-99fa0deded3e'],
        ['Frost’s Bite', 'prod_81e0541b-862c-41c0-b8b0-0a2e2c6c4892'],
        ['G-SHOCK DW5600 Aura', 'prod_4cc30088-a3c5-4691-ac87-d58d1e1983b4'],
        ['G-SHOCK DW5600 Black', 'prod_5c374ccc-4990-4663-af2d-2bdd3e9b2958'],
        ['G-SHOCK DW5600 Blue', 'prod_2330b213-fbc4-4cc9-8803-d4aba278ff13'],
        ['G-SHOCK DW5600 Iris', 'prod_a342c638-a6d7-4d8a-a3ca-8e5712a5cf79'],
        ['G-SHOCK DW5600 Octarine', 'prod_009e8b99-3d4c-444f-a1f2-a81b46557c65'],
        ['G-SHOCK DW5600 Red', 'prod_84d51b4c-4c11-4505-90f9-421988545a3a'],
        ['G-SHOCK DW5600 White', 'prod_50560b2c-e6a8-4437-b498-5b53bdb2db52'],
        ['G-SHOCK DW5600 Yellow', 'prod_c21d331c-1750-4774-aa5e-4672fc6d38d1'],
        ['Gaming Utility Pole', 'prod_47a60004-cb19-4de5-8060-0bb7e4d46dd9'],
        ['Garter', 'prod_fe2f7714-1ca4-43cc-9be0-48b47ff94174', 'ZinPia'],
        ['Glacial Construct', 'prod_52e12dbd-2052-4f2f-adfd-f51e2ca91ec2'],
        ['Glowstick', 'prod_cc626627-3d07-4dfe-b7b6-612807c98c0e'],
        ['Glowy Necklace', 'prod_91ac5bcc-29dc-4e3a-922f-a49cb411b0a1'],
        ['Goalie Mask', 'prod_ebce9c2c-8a52-4a4a-b874-a6b1fc8e277c'],
        ['Goetic Sacrifice', 'prod_3cf303d4-e353-4174-aaf9-4da8de0a9654'],
        ['Gold-plated Lighter', 'prod_c1c04228-db83-49c4-84d2-d2bdc7122da2'],
        ['Good & Evil Bundle', 'prod_bf4b5a74-7a6b-4ed3-b7bc-7f67319814f5'],
        ['Good Fortune Coin', 'prod_d32287e0-9e20-41de-9e24-ab54b9d5e2c9'],
        ['Googly Eyes', 'prod_1c38e3bc-7d64-4416-907e-c839a1c7393f', 'Nae the Loud'],
        ['Grand Assortment', 'prod_3ac965a3-3ed1-4ade-a726-3a33a5e93d24'],
        ['Guilty Kiss Blade', 'prod_e5934607-16bd-4c1d-b658-f4dfd608161d', 'Gugenka'],
        ['Guilty Kiss Musical Performance Bundle', 'prod_63cfcb75-0ad3-46e0-b8f1-29c7f283dcf5', 'Gugenka'],
        ['Guilty Kiss Profile Decoration', 'prod_f4d36759-cf5d-48e6-be13-51a692de1a8b', 'Gugenka'],
        ['Halloween Stickers', 'prod_e0485dc5-7ff2-4b57-95f6-8ba7a0211c07', 'VRChat'],
        ['Halo', 'prod_3c61072b-43d3-47bf-a6bf-bff444612d0b', 'Darcy ❀'],
        ['Hanami Bundle', 'prod_12716737-c6ce-457d-b1bd-706eb2d3597d'],
        ['Hanami Dango', 'prod_dfb2915d-e444-4190-9bfc-781bdf52aa1a'],
        ['Harajuku Bundle', 'prod_787b6819-6e4d-469a-8bdb-37951af5367c', 'Nae the Loud'],
        ['Hat of Unrelenting Joy', 'prod_9ec860e0-1447-4c47-abec-b0374fafdd81'],
        ['Hatsune Miku (Mikudayo)', 'prod_23bce454-99e0-4a18-806a-8cabbca51d59', 'Gugenka'],
        ['Hatsune Miku 2023 Hair Accessory', 'prod_8a7e4e5b-9d39-4736-9b95-2576e8fc4c81', 'Gugenka'],
        ['Hatsune Miku 2023 Hologram Stickers', 'prod_fb930719-bc0a-4ae2-80d9-80265ec4f16e', 'Gugenka'],
        ['Hatsune Miku 2024 Hair Accessory', 'prod_eee82f1d-76cc-4f5b-8475-80b7b69c0365', 'Gugenka'],
        ['Hatsune Miku 2024 Hologram Stickers', 'prod_df70b2b5-ad1d-4ff7-abcd-a2831a39cfc8', 'Gugenka'],
        ['Hatsune Miku 2025 Hologram Stickers', 'prod_3dd7a361-47fd-41a2-a1ad-8e1130553d98', 'Gugenka'],
        ['Hatsune Miku Lightstick 2023', 'prod_120e4f3f-e885-46a3-869d-6797d37f5bf2', 'Gugenka'],
        ['Hatsune Miku Lightstick 2024', 'prod_60177366-2081-42e0-b406-658a6724960f', 'Gugenka'],
        ['Hatsune Miku Lightstick 2025', 'prod_7a8f53ce-bdda-4474-85ce-4d1dd6de050c', 'Gugenka'],
        ['Hatsune Miku Lightstick 2026', 'prod_b47ee730-64e6-4169-bf93-78921d316ec9', 'Gugenka'],
        ['Hatsune Miku YOZORA Program 2026 Bundle', 'prod_aaceb491-8e96-4695-a75d-6b7f68d997a0', 'Gugenka'],
        ['Hatsune Miku YOZORA Program 2026 Revival Bundle', 'prod_63b4b66d-65e2-45de-807e-9489c7f4acbf', 'Gugenka'],
        ['Hatsune Miku YOZORA Program Profile Decoration Set', 'prod_50ca7cf2-d0f9-4aea-8c17-91e4e650ccba'],
        ['Hatsune Miku Yozora Program PLAYBACK LIVE Bundle', 'prod_4bd0a4da-9c4b-4482-b8bc-c2cccbcbc81f', 'Gugenka'],
        ['Hatsune Miku’s Emoji Bundle', 'prod_61cdfb33-d030-40a5-b1df-750b15b6a78d', 'Gugenka'],
        ['Hikoboshi’s Gate', 'prod_0d58046b-de95-4309-89f9-044a32df72d5'],
        ['Hoshimatsuri Bundle', 'prod_b10fd6cf-b109-4f72-8456-2b81cfc71647'],
        ['Hoshizora Gakuen Emblem', 'prod_b8d968af-5f76-44c2-a998-7ab9feabdc66', 'Gugenka'],
        ['I Love Camp!', 'prod_dac8a5a3-70c1-41ca-8589-76b10fbdc385'],
        ['Inflatable Pool', 'prod_3c6671a5-aa8c-4e4a-b775-da7bb3b8c5e7'],
        ['Innocent Music Box', 'prod_29267c39-ffd8-4e3a-9150-333108bc2dd9'],
        ['Instant Thermal Bath', 'prod_a900b514-a436-4d6d-8a6a-d1c1b51bcc3c'],
        ['InuDOGE Pen Cosmic Princess Kaguyaǃ', 'prod_91846956-a799-4977-9a86-d85f171aad07'],
        ['Iroha-Style Fox Ears', 'prod_4142a584-dc36-4401-9c89-df093a70714d'],
        ['Iroha-Style Fox Tail', 'prod_579cc4ed-2f21-4d4e-acca-ebb37ad130d2'],
        ['JR-WEST Cap with Mamehinata Ears', 'prod_92f63f9c-d7df-4d76-9356-cbd43d10400f', 'Gugenka'],
        ['JR-WEST Ticket Gate', 'prod_723d9b76-f341-4521-8746-33f0e66236ef', 'Gugenka'],
        ['Kaguya-Style Rabbit Ears', 'prod_7a00f53a-40d3-461e-ba18-12536f3b86a6'],
        ['Kaguya-Style Rabbit Tail', 'prod_1458eb78-5a56-44aa-9dfb-03c64609dc68'],
        ['Kath', 'prod_d40c435f-da09-48d1-8a17-d3a76a90e9fd'],
        ['L1-V3 Portal', 'prod_412d23bb-60ad-40a5-a457-ca3ecce90465'],
        ['Lace Bow', 'prod_690265fc-6874-430b-bd25-3773fbd57fb6', 'Nae the Loud'],
        ['Light stick Iroha Cosmic Princess Kaguyaǃ', 'prod_27cf4cb9-2559-48b0-a767-8e69c8d0ca8f'],
        ['Light stick Kaguya Cosmic Princess Kaguyaǃ', 'prod_6e0e12b6-5cb9-4650-a387-037419534dbc'],
        ['Light stick Yachiyo Cosmic Princess Kaguyaǃ', 'prod_fca099ee-cad1-4f8b-b8a5-2b5495d1511d'],
        ['Lightweight IVA Mask', 'prod_ca3bc880-01d3-4510-9d4a-aed005603d13', 'Lod\'sGalaxy'],
        ['Long-stemmed Rose', 'prod_cd68dee0-c6e6-4865-8950-9a72127ab709'],
        ['Love’s Passage', 'prod_b17da366-5828-480e-b41c-1611fda5a349'],
        ['Lucky Lantern', 'prod_18f6713d-1a0d-4181-931e-be403f370f0a'],
        ['Lunar New Year Emoji Bundle', 'prod_4054936c-a284-40aa-9949-464a6d96bea8'],
        ['Lunar New Year Sticker Pack', 'prod_e3bea13a-87ae-4965-871d-8156282b575a'],
        ['MEGABLASTER XTREME 1000', 'prod_d294d63a-7470-4c1d-bd7d-3692cc823d70'],
        ['Maid-style Headdress', 'prod_6856b2c9-435a-48fe-946c-24cbe381f361', 'Nae the Loud'],
        ['Make a Splash', 'prod_9af6098e-53b7-4aaa-984c-3df94e5383d6'],
        ['Mamehinata x Kipfel', 'prod_0077bc23-f880-4cb7-9e5f-88f99dbbfd2f', 'Gugenka'],
        ['Matching Ribbon', 'prod_791f9ea7-2905-4dab-8433-e9c56a605766', 'Gugenka'],
        ['Max EQ', 'prod_8abb08ff-5c4d-4392-97af-01b4442edc86'],
        ['Memorial Sparkler', 'prod_0c54100f-da6e-4500-8cae-adf8252d7549', 'Gugenka'],
        ['Meteor Shower', 'prod_9102db82-07a4-4418-b668-2f08e118e6ea'],
        ['Miniature Black Hole', 'prod_3b097c94-bc8c-46cf-9895-b67fa9fd1af4'],
        ['Misplaced Axe', 'prod_293628d5-1ba0-407b-914d-4eeabd2b7f31'],
        ['Mug of Holiday Joy', 'prod_bc9c8ca5-e4c2-43a8-be8b-f437f83c9fe5'],
        ['NYE Celebratory Bundle', 'prod_6abe9222-a7a6-47f0-9278-271a330585d6'],
        ['Neon Rain', 'prod_fc535393-8774-454e-b2af-e9024e7cec94'],
        ['New Year’s Sticker Pack', 'prod_8f6ad7d5-1b1e-4330-a242-28f175ba1045'],
        ['Ocean\'s Blessing', 'prod_f86a5c5e-7b49-47ab-ab3f-f5c8b35d0e5e'],
        ['Ohara Mari Costume Accessory Set', 'prod_a5946ea1-4845-4979-b094-5db375b207c2', 'Gugenka'],
        ['Orbital Drift', 'prod_0a4a38d8-ee74-4b64-80ca-da224bbe3cff'],
        ['PLAYBACK - Memories of the Night Sky -', 'prod_7c579944-79e2-4900-9e3b-106ead80667d', 'Gugenka'],
        ['Pancake & Flapjack Octopus', 'prod_4f46b264-528a-43a4-aa9a-b4f6b1b5323f'],
        ['Paprika Cat', 'prod_8b3d56fa-2a33-46a8-ba90-5b205540c58e'],
        ['Party Crab', 'prod_27b0f5e3-d113-4720-9efd-92b01b7bf14c'],
        ['Pellet Drum', 'prod_070f24f6-6ee6-44a2-a349-38c934065395'],
        ['Phantom Warp', 'prod_57f7d7ae-618d-42bc-ab52-c5646e18d8b1', 'Gugenka'],
        ['Photonic Slicer', 'prod_79e94e22-a75f-4a4e-8c52-40a0e6d488e0'],
        ['Pine Sledge Carrier', 'prod_b032e505-1fb4-41a6-b271-bf32ed800b67'],
        ['Playful Machete', 'prod_b65744a7-a41d-4001-a55b-3a0e6daedf0e'],
        ['Pool Tube', 'prod_52730c7d-d9d8-4e3f-abcb-f3c9996d2ef8', 'Nae the Loud'],
        ['Portable Cherry Tree', 'prod_3dd17d80-426d-4495-ab91-ae420b6e2756'],
        ['Portable Winterizer', 'prod_dcffbebb-cf86-4d09-93a8-c364dd3c95bb'],
        ['Portable Winterizer', 'prod_4623c70d-fc98-43cf-8b2e-99c1fb4c433f'],
        ['Premium Spookality Stickers', 'prod_4007cd14-7730-425e-8768-c0143286f5bc'],
        ['Profile Decoration Set Cosmic Princess Kaguyaǃ', 'prod_805e2685-8381-4797-8286-e85027b25658'],
        ['Punk Bundle', 'prod_84285ff2-6bfb-416f-84d6-371bb6a19349', 'ZinPia'],
        ['Rabbid Emoji Pack', 'prod_ba2785e1-50c7-4cb5-b343-9e5540c7abbd'],
        ['Rabbid Sticker Pack', 'prod_ed3d2f70-52ac-4b9a-a812-d565835dc7cc'],
        ['Rabbids x VRChat Bundle', 'prod_ffa3be63-50bb-4dc8-b240-a889bcdf24b7'],
        ['Rabbit Yukine', 'prod_4934150d-eecf-4ff8-bc0e-886bc0686d30', 'Gugenka'],
        ['Reference Cube Purple', 'prod_69ca7bc8-eb14-488a-b832-a7b6e7ed4a2f'],
        ['Reference Cube Teal', 'prod_f144b46a-c046-4dbf-bdba-40537d7f305a'],
        ['Ribbon & Frill Gate', 'prod_0f868149-c545-4a54-9e43-76bb417eabcb', 'Gugenka'],
        ['Ring of Fire', 'prod_1e77232d-bbbd-400f-ba0a-00d7e726973e'],
        ['Rock＆Paper＆Scissors Cosmic Princess Kaguyaǃ', 'prod_b2684ed6-b50e-48a0-b327-9ab1e85f60ce'],
        ['Roman Candle', 'prod_3527633d-542b-45f4-8e0d-d1ccda7e29fd'],
        ['Rosemary Wolf', 'prod_7529e103-621a-4518-8066-c26568cb9e58'],
        ['Royal Crown', 'prod_3eb80bc1-8811-4433-9497-4365c6243574', 'Lod\'sGalaxy'],
        ['Ruffled Wrist Cuff', 'prod_171a3ca5-23d6-48ca-8543-9fd561840cab', 'Nae the Loud'],
        ['Runic Gateway', 'prod_f074226d-8031-471e-a0c9-bd38fa52e04c'],
        ['SC-4N Reader', 'prod_398c9e29-4ac4-44fb-ab13-2d5c72a09beb'],
        ['Sakura Emoji Bundle', 'prod_72649acb-d5c9-40c0-a2d4-9c14362bda1c'],
        ['Sakura Hair Pin', 'prod_80797cc2-9dbf-4137-9aab-acf980a9fe3b'],
        ['Sakura Storm', 'prod_de67674f-ae48-4ab8-9a43-d09f71e8ecfa'],
        ['Sakurauchi Riko Costume Accessory Set', 'prod_9adb4ea7-15d4-469d-a841-57dc1fd965b4', 'Gugenka'],
        ['Shopping Cart', 'prod_296586c8-e822-4505-98ad-92fdeeb1fd13'],
        ['Sigil of Teleportation', 'prod_58016885-5aa1-4a25-8bf3-5b45d817f740'],
        ['Signal Bracelet', 'prod_8ebb5f98-2327-4c7d-a844-65b605200663'],
        ['Signal Full Set', 'prod_7ca32aa7-c8c6-424b-bbb4-5b6c02acb995'],
        ['Signal Glasses', 'prod_46d1a0fb-dfb8-4f92-be24-f54b2b30a3cc'],
        ['Signal Halo', 'prod_9f1b2b8f-6a11-4bba-b777-100c09fdafa0'],
        ['Signal Lanyard', 'prod_073ccc8d-33ac-4262-ba0b-7ce78fc5c340'],
        ['Single-Ear Headset Microphone', 'prod_c9a446e2-507e-4ef2-b42a-deef29b00fb7', 'Gugenka'],
        ['Singularity', 'prod_d182fe0a-c125-424c-b923-31f9cfc3fb15'],
        ['Snowfall & Cocoa', 'prod_f86f7efc-a8eb-4cb1-ba81-31adf1638d3d', 'Shyaong'],
        ['Snowman Kit', 'prod_2c19e211-e375-4219-bbc8-3c55d8b87d11'],
        ['Sparkling Hatsune Miku', 'prod_e10981da-e27c-4e1b-9ef0-61eb8c18337a', 'Gugenka'],
        ['Special Mi-Crepe', 'prod_91c6e969-0219-43b0-9022-e75e0cc6b3f6', 'Gugenka'],
        ['Spiked Cuff', 'prod_17c8d489-9094-4754-83db-1e7d1483620f', 'ZinPia'],
        ['Spookality 2026 Bundle', 'prod_576136dc-b52a-4605-91ef-39cd8be10de4'],
        ['Spookality Bundle', 'prod_d49ef96c-6bc0-471d-897c-03a1661c50a4'],
        ['Spookality Emoji', 'prod_5842df45-9328-4829-aec8-41410dc727b0'],
        ['Stardust & Notes Shooting Star', 'prod_c88fef21-d5fb-4f43-b699-6970d7c1c470', 'Gugenka'],
        ['Starlight Rowboat', 'prod_7ae00af8-ae3c-4a15-b604-7f28c67bbc82', 'Gugenka'],
        ['Stellar Conduit', 'prod_9dc3a45f-9c18-4d32-9310-be867fb7ff3c'],
        ['Storm\'s Embrace', 'prod_b18f68fa-666e-4e8b-a64b-c66ec6fcdf99'],
        ['Studded Belt', 'prod_ff52042c-b835-4a90-9e92-31f9c01830be', 'ZinPia'],
        ['Subtle Frames', 'prod_2b6dd6e2-0fd5-43f2-b31f-a64a16f8f4b6', 'Lod\'sGalaxy'],
        ['TSUKUYOMI KANSHA-SAI Cosmic Princess Kaguya! Bundle', 'prod_5701361e-0b82-45ab-9aa7-b48553ca5079'],
        ['TSUKUYOMI KANSHA-SAI Official Sticker', 'prod_c5229aee-0ce1-46a2-938b-b328eb440c22'],
        ['Taiyaki Ice Cream', 'prod_1fd57fd1-a36d-4aba-8a03-f922a09d7200'],
        ['Tanabata Emoji Pack', 'prod_fedc3478-c600-4340-a0cd-89377fed4573'],
        ['Tanabata Fukinagashi', 'prod_5c4df980-38e6-48b3-b4fc-d89bd25870a0'],
        ['The Dub Sub', 'prod_81f2e7fd-1bbc-42fc-9e9a-6a3a2c66d320'],
        ['The Hat Pack', 'prod_fe4f77da-7fad-4f33-97aa-470e85d6700a', 'Lod\'sGalaxy'],
        ['The Plunger', 'prod_547c3101-9bf4-47ba-8e55-56b8aae8bfbf'],
        ['The Vision Bundle', 'prod_f945c617-5f51-4aa1-ae6d-d2ed312b5d10', 'Lestery✪'],
        ['Time Washing Machine', 'prod_cec90f88-8851-46a7-aaa6-36de654acaaa'],
        ['To the Moon!', 'prod_74ff20c9-be78-42db-9f68-ef239c384709', 'Shyaong'],
        ['Toasty Earmuffs', 'prod_c4447195-ce84-4434-b3fa-c0b728c26d03'],
        ['Torii Gate', 'prod_2a458f96-8563-4c82-82fb-6af60d45b26b'],
        ['Trapper Hat', 'prod_389a5c8f-0221-4c53-91bf-14c785619b95'],
        ['Treats', 'prod_7863f596-87d2-4334-9899-97fdac1029bf'],
        ['Tropical Breeze', 'prod_bef711ff-9811-4499-a5cf-603a1cfb2499'],
        ['Tsukuyomi-Style Login ＆ Logout Cosmic Princess Kaguyaǃ', 'prod_3306d1e4-8453-496a-af3a-77e33054c735'],
        ['Tsushima Yoshiko Costume Accessory Set', 'prod_5c1059df-6d16-4df8-94fd-d5a30ed107f7', 'Gugenka'],
        ['Unstable Reference Cube', 'prod_40bee8e4-939c-4db7-a4b2-db6037d5ff66'],
        ['VDJ-8000', 'prod_403d0e7b-94db-4646-b7f4-0cfa2a91331b'],
        ['VRCatJam', 'prod_a4eae089-3c91-4dac-9cd3-9fa613a6ff49'],
        ['VRCat’s Spring Vacation', 'prod_bb4f6bbf-fce5-48f3-9c7e-5bd92174c7fb'],
        ['VRChat Penlight', 'prod_47028480-5214-4e2a-9ddd-3a08950fc419'],
        ['Valentine’s Emoji Bundle', 'prod_f99789bc-aa8f-461f-98e9-65e32b561724'],
        ['Valentine’s Invitation', 'prod_a49424cd-ec2e-40c2-91fd-fa30e6575c1c'],
        ['Valentine’s Sticker Pack', 'prod_110b38e1-4d47-4e0e-8978-0e7cafbc6d13'],
        ['Valentine’s Ultimate Gift', 'prod_b338bf31-dfbe-4936-b52d-6528da714755'],
        ['Vega’s Tiara', 'prod_d7a0343f-d965-4d03-9dba-a7fb5603b67f'],
        ['Virtual HIROSHIMA Station 2.u × Mamehinata Bundle', 'prod_0641bb46-be2b-41a4-9f54-8b3e1e5415b1', 'Gugenka'],
        ['Vket 2026W Glasses', 'prod_d6c10975-b633-404f-b82d-60ad78674335', 'Virtual Market'],
        ['Vket Complete Bundle 2026S', 'prod_ab08caf2-8fc9-4c52-9d61-daecb4acfd2a', 'Virtual Market'],
        ['Vket Complete Bundle 2026W', 'prod_ff8b1300-0618-4466-90bc-25d057578ce9', 'Virtual Market'],
        ['Vket Core Heat Profile Kit', 'prod_0e637a6c-994f-4a8f-bb16-caf7e6700a31', 'Virtual Market'],
        ['Vket Ignition Portal', 'prod_bf7b274b-d81b-4ab0-9b2f-3f21140cc892', 'Virtual Market'],
        ['Vket Ignition Warp', 'prod_c17677f9-8026-49de-957d-5d4c79f17a0e', 'Virtual Market'],
        ['VketChan 01 Beret', 'prod_3a9796d9-c8a6-42fd-96f2-3673d9fd8fa2', 'Virtual Market'],
        ['VketChan Arm-Hugging Plushie', 'prod_4d42d749-51b1-4b46-964b-2da2703c919a', 'Virtual Market'],
        ['VketChan Sticker Pack', 'prod_13eb07a9-2bff-4566-aeea-c037d721178a', 'Virtual Market'],
        ['Vketchan Bundle 2025 Winter', 'prod_678ec13a-beae-4bb5-931b-9258872dd48f'],
        ['Vketchan Emoji Pack', 'prod_bfba6e9b-812a-49b5-abdc-fd70cb050ea2'],
        ['Vketchan Photo Frame', 'prod_a8f00599-04fd-4964-844f-66bd585eefb7'],
        ['Vketchan Sticker Pack', 'prod_8bcda5a4-f269-4d16-868a-7eaa2578f46f'],
        ['Wagasa', 'prod_8170fecf-7c7c-4dce-8799-315140096843'],
        ['Wanted Ghost Portal', 'prod_83d706fb-a3d4-47d7-9602-10168ccb5ccf', 'Gugenka'],
        ['Warm Up!!!', 'prod_e43ef97f-c81c-40fa-9670-30deca197623'],
        ['Winter Emoji Pack', 'prod_85e487d3-b66e-448d-85a5-59decea3f4e0'],
        ['Winter’s Blessing', 'prod_e9177cb3-53fd-4a48-b7c4-f840521adaae'],
        ['Wish-strung Bamboo', 'prod_038701e9-322f-4623-ba9f-bfd3774ee6b9'],
        ['Wizard Sticker Pack', 'prod_49af3bfe-2870-4b9d-bf50-20dd74c11780'],
        ['Wooden Fortune Box', 'prod_6bd8e979-5410-4315-a670-851dbf57b682'],
    ]);
    // END SHOP LISTINGS
    // Items that VRChat handed out without a listing: [name as VRChat gives it,
    // prop ID, name in the archive of the user if that differs]. No list of
    // VRChat names them, so they are looked for by their ID when the text
    // looks for them. Read from props/{id} on 2026-12-28.
    const KNOWN_PROPS = Object.freeze([
        ['2026 Glasses on a Stick', 'prop_bd6395d2-8bf9-4aa8-bda9-954f355f332d', '2026 Glasses'],
        ['Bigscreen Beyond 2e: VRChat Edition', 'prop_dae2be6b-9c3b-4783-948b-4ff46d3a14e5'],
        ['Blazing Sparkler', 'prop_c7f8c49f-f982-4d8c-8ab2-549b2fe8b4f8'],
        ['Bubble Blaster', 'prop_5c54ccdb-cafb-461b-b07f-91d189fc7b72'],
        ['Campfire', 'prop_49fec698-f0cb-475c-9bc3-8f24e1bcc4eb'],
        ['Candy Codex', 'prop_213156fd-eb54-4c2c-8e12-cc840581ec73'],
        ['Consumable Cube', 'prop_81ce8d80-72d8-4f60-9d6b-689a8340f55d'],
        ['SnowPen', 'prop_062e8001-d338-4dd1-b3c7-ecfb4f30eb1c', 'Frosted Scribe'],
        ['Rainbow Ribbon', 'prop_89be973f-9e1a-4260-8deb-211e32da8196', 'Gay Wand'],
        ['Gold-plated Lighter', 'prop_fb94d182-ff62-4290-835c-8a2e4944fb5d', 'Gold Plated Lighter'],
        ['VRChat Penlight', 'prop_3e81ff20-b64a-4ecb-9429-bd076a96fcf8', 'Green Penlight'],
        ['Groan Tube', 'prop_0fd9deb0-6ca8-4c69-acbe-17035f93792b'],
        ['Kath', 'prop_57484479-1f1b-4a9c-986b-b0c86e1c0dda'],
        ['Flask of Effervescence', 'prop_e9d0bc1f-f7fd-4886-abec-d299745b2264', 'Magic Potion'],
        ['Marshmallow on a Stick', 'prop_fb4e6b9e-ddd2-464c-8e44-cdba7f77eb5d', 'Marshmallow Stick'],
        ['Mori Calliope Penlight', 'prop_79789b58-e020-4b2e-aa25-ba21a1938eec'],
        ['Party Popper', 'prop_d974e56d-443e-4409-99c2-f5c9e5705d5b'],
        ['Portable Winterizer', 'prop_b121c206-666e-4a61-ba8b-5315d2303276'],
        ['TEST Global Item 2', 'prop_829ba6f6-b837-49d9-b9a9-056b82103b58', 'Reference Cube'],
        ['Roman Candle', 'prop_ce118c16-53d9-4d56-bcb2-717057eca102'],
        ['Fiery Sky Fireworks Show', 'prop_cb3cad70-5354-4ce6-810b-9e0364264e2f', 'Sky Fireworks'],
        ['Treats', 'prop_0b5e9595-e9e6-4f11-bd59-5ae6abe34f67', 'Treat'],
        ['Snow Blaster', 'prop_036389b7-3c9d-4e0d-96d1-f23cb195e76b', 'Winter Cheerizer'],
        ['Fortune Box', 'prop_a1573c82-9767-4b42-a45d-4050e42a92b9', 'Wooden Fortune Box'],
        ['PropRoseTest', 'prop_3cd4e1ac-dd76-4bb2-bb64-9caa64e2fa28', 'Rose'],
        ['Flyswatter', 'prop_6cda1bd0-11a6-440a-93a0-6fa423252f97'],
        ['Pellet Drum', 'prop_cfa88cde-520a-4e28-83f4-bb40dadda5c2'],
        ['WIP Daisy', 'prop_ee4d580d-358c-49d7-87a6-1d191e295ef9', 'Loves Me Not'],
    ]);
    const archiveRead = new Set();
    // An account that uploaded an item: a current ID, or one of the old names.
    const AUTHOR_ID_RE = /^(?:usr_[0-9a-fA-F-]{36}|[0-9A-Za-z]{8,12})$/;
    const authorCache = new Map();
    // Found in public sources (item.md), in case no list has them.
    const KNOWN_TEMPLATES = Object.freeze([
        'invt_616b68bc-59b7-43cc-94cb-2c05d2305775',
        'invt_aee7eecb-69c4-48f1-a6d9-0c76fac88db3',
        'invt_7839a7a2-644e-4e6e-bdee-b745650c14be',
        'invt_e5398be4-2ef9-4fcc-849c-1e9dc771664a',
        'invt_08e50f24-8807-4ec2-a0f9-9e008371280b',
        'invt_1f11aa73-8f05-4d50-a1a8-c59074d03ce2',
    ]);

    // As on the pages of the inventory: these categories consist of several.
    const CATEGORY_GROUPS = Object.freeze({
        item: ['companion', 'prop', 'item'],
        cosmetic: [...PUBLISHED_TYPES, 'cosmetic'],
    });

    // Upper case, full-width letters, and extra spaces make no difference.
    function searchableText(value) {
        return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    }

    function searchableTag(value) {
        return searchableText(String(value || '').replace(/_/g, ' '));
    }

    // What VRChat attaches to an item: its tags and collections, and VRC+.
    function readTags({ tags, collections, flags }) {
        const list = value => Array.isArray(value) ? value : [];
        return [...new Set([
            ...list(tags).map(tag => String(tag).replace(/^author_tag_/, '')),
            ...list(collections).map(String),
            ...(list(flags).includes('vrc_plus_exclusive') ? ['VRC+'] : []),
        ])].filter(tag => tag.trim());
    }

    // The [key, name] pairs of some of the names.
    function namesOf(names, ...keys) {
        return keys.map(key => [key, names[key]]);
    }

    // The category counts as a tag as well, in the language of the user and in English.
    function categoryNames(category) {
        const group = Object.keys(CATEGORY_GROUPS).find(name => CATEGORY_GROUPS[name].includes(category));
        return [category, group].filter(Boolean)
            .flatMap(name => [text.categories[name], MESSAGES.en.categories[name]]);
    }

    function readQuery(value) {
        const query = searchableText(value);
        const tag = searchableTag(query.replace(/^#/, ''));
        return {
            query,
            tag,
            hasTag: query.startsWith('#') || Boolean(tag),
            hasId: query.length >= MIN_ID_QUERY,
        };
    }

    // 0: the whole title or ID, 1: start of the title, 2: part of the title,
    // 3: part of a tag, 4: part of the ID, -1: no match. #… does not search the IDs.
    // 5: VRChat's own search lists it, for example because of its description.
    // wasm/src/lib.rs does the same for many entries at once.
    function matchRank(entry, { query, tag, hasTag, hasId }) {
        // Without a text, everything.
        if (!query) return 1;
        if (entry.title === query || entry.id === query || entry.aliases.includes(query)) return 0;
        if (entry.title.startsWith(query)) return 1;
        if (entry.title.includes(query)) return 2;
        if (hasTag && entry.tagTexts.some(value => value.includes(tag))) return 3;
        return hasId && entry.id.includes(query) ? 4 : -1;
    }

    const { compare: compareText } = new Intl.Collator(undefined, { numeric: true });
    // Items without a title or a date come last, whatever the direction.
    const byTitle = (a, b, direction = 1) => !a.title - !b.title ||
        direction * compareText(a.title, b.title) || compareText(a.id, b.id);
    const SEARCH_ORDERS = Object.freeze({
        newest: (a, b) => b.createdAt - a.createdAt || byTitle(a, b),
        oldest: (a, b) => !a.createdAt - !b.createdAt || a.createdAt - b.createdAt || byTitle(a, b),
        ascending: (a, b) => byTitle(a, b),
        descending: (a, b) => byTitle(a, b, -1),
    });

    // Returns the hits as { entry, rank }. sorted: the entries in the order that is asked
    // for, or by title for the best match, which only has to be grouped by rank.
    function collectHits(sorted, rankOf, order) {
        const groups = Array.from({ length: 6 }, () => []);
        for (const entry of sorted) {
            const rank = rankOf(entry);
            if (rank >= 0) groups[order === 'match' ? rank : 0].push({ entry, rank });
        }
        return groups.flat();
    }

    function searchEntries(entries, value, { order = 'match', listed = null } = {}) {
        const query = readQuery(value);
        const ranks = new Map();
        for (const entry of entries) {
            const rank = matchRank(entry, query);
            if (rank >= 0 || listed?.has(entry)) ranks.set(entry, rank < 0 ? 5 : rank);
        }
        const compare = SEARCH_ORDERS[order === 'match' ? 'ascending' : order];
        return collectHits([...ranks.keys()].sort(compare), entry => ranks.get(entry), order);
    }

    // Built from wasm/ by "npm run wasm". The extensions have a file, search.wasm, instead,
    // because browser stores refuse encoded code.
    const SEARCH_MODULE = 'AGFzbQEAAAABHwRgBH9/f38Bf2AIf39/f39/f38AYAABf2ADf39/AX8DBQQAAQIDBQMBAAEGCAF/AUGAgAELBx8EBm1lbW9yeQIAA2FkZAAABHJhbmsAAQVzdGFydAACCuoUBLwBAQl/IABBDGoiBCACQQR0aiIFIANqIQYgAkECdCEHQQAhCEEAIQkDfyAIIQoCQAJAIAUgBkYNACAKQQFqIQggBS0AACELIAVBAWoiDCEFIAsNAiAJIAdHDQFBAA8LAkAgCSAHRg0AQQAPCyAAIAI2AgQgACABNgIAIAAgAyACQQR0akEMaiIFIANBA3EiCGtBBGogBSAIGyIFNgIIIAUPCyAEIAlBAnRqIAo2AgAgCUEBaiEJIAwhBQwACwvSEgMafwJ7A38CQCAAIAFPDQAgBkECcSEIIAZBAXEhCSAEIAVqQX9qIQogAiADakF/aiELA0ACQCAAKAIEIgxFDQAgAEEMaiINIAxBBHQiBmohDiAHIAAoAgBqIQ8gACAGaiIQQQ1qIREgEEEMaiESQQAhE0EAIRQDQCANIBNBBHRqIgYoAgghFSAGKAIMIRYgBigCBCEXIA4gFGohGAJAAkAgBigCACIZIBRrIhogA0cNACAYIAIgAxCDgICAAA0AQQAhBgwBCyAOIBdBAWoiG2ohHAJAIBUgG2siHSADRw0AIBwgAiADEIOAgIAADQBBACEGDAELIA4gFUEBaiIeaiEGAkACQCAWIB5rIh4NAEEAIR8MAQsgDiAWaiEgA0AgHiEfIAYhHkEAIQYCQANAIB4gBmotAABBAUYNASAeIAZBAWoiBmogIEcNAAsgHiEGDAILAkAgBiADRw0AIB4gAiADEIOAgIAADQBBACEGDAMLIB4gBkEBaiIhaiEGIB4gH2ohICAfICFrIh4NAAtBACEfCwJAIB8gA0cNACAGIAIgAxCDgICAAA0AQQAhBgwBCwJAAkACQCAaIANJDQACQCACIBggAxCDgICAAA0AQQEhBgwECwJAIANBAUsNACADDQJBAiEGDAQLIBogA2shGiAL/QcAACEiIAL9BwAAISNBACEUQQAhBgNAAkAgBiAUaiIgIAZPDQBBASEfDAQLQQEhH0EBISEgICEUAkACQCAgIBpLICAgGklrQf8BcQ4CAQUACyAgQQFqIRRBACEhCwJAAkAgGCAgaiIG/QAAACAj/SMgBiADakF/av0AAAAgIv0j/U79ZCIGRQ0AA0AgICAGaGoiHiAaSw0GIBggHmogAiADEIOAgIAARQ0CIAZBf2ogBnEiBkH//wNxDQALC0EPIQYgISAUIBpLcg0EDAELC0ECIQYMAwtBASEfIANBAUsNAQsgAi0AACEeAkAgGkEHSw0AQQAhHyAZIBRGDQEDQAJAIBgtAAAgHkcNAEECIQYMBAsgGEEBaiEYIBpBf2oiGg0ADAILCwJAAkACQCAYQQNqQXxxIgYgGEYNACAGIBhrISQgEiAUaiAGayEgIBghBgNAAkAgBi0AACAeRw0AQQIhBgwGCyAGQQFqIQYgIEEBaiIgDQALICQgGkF4aiIlSw0CDAELIBpBeGohJUEAISQLIBAgFGohISAkQQxqIQYgHkGBgoQIbCEgA0ACQEGAgoQIICEgBmoiFCgCACAgcyIfayAfckGAgoQIIBRBBGooAgAgIHMiFGsgFHJxQYCBgoR4cUGAgYKEeEYNACAGQXRqISQMAgsgBkF8aiEUIAZBCGoiHyEGIBQgJU0NAAsgH0F0aiEkC0EAIR8gGiAkRg0AIBogJGshICAYICRqIQYDQAJAIAYtAAAgHkcNAEECIQYMAwsgBkEBaiEGICBBf2oiIA0ACwsCQAJAAkACQCAJRQ0AIBcgGUEBaiIgayEYIA4gIGohHgJAAkACQAJAAkAgBUEBSw0AQQMhBiAFRQ0JIAQtAAAhGgJAIBhBB0sNACAXICBGDQYDQCAeLQAAIBpGDQsgHkEBaiEeIBhBf2oiGA0ADAcLCyAeQQNqQXxxIiAgHkYNASAgIB5rISEgESAZaiAgayEUIB4hIANAICAtAAAgGkYNCiAgQQFqISAgFEEBaiIUDQALICEgGEF4aiImSw0DDAILIBggBU8NAwwECyAYQXhqISZBACEhCyAQIBlqISQgIUENaiEgIBpBgYKECGwhFANAAkBBgIKECCAkICBqIiEoAgAgFHMiJWsgJXJBgIKECCAhQQRqKAIAIBRzIiFrICFycUGAgYKEeHFBgIGChHhGDQAgIEFzaiEhDAILICBBe2ohISAgQQhqIiUhICAhICZNDQALICVBc2ohIQsCQCAYICFGDQAgHiAhaiEeICEgGWogF2tBAWohIANAIB4tAAAgGkYNByAeQQFqIR4gIEEBaiIgDQALCyAIDQIMAwsgGCAFayEaIAr9BwAAISIgBP0HAAAhI0EAIRRBACEGA0AgBiAUaiIYIAZJDQFBASEZIBghFAJAAkAgGCAaSyAYIBpJa0H/AXEOAgEDAAsgGEEBaiEUQQAhGQsCQAJAIB4gGGoiBv0AAAAgI/0jIAYgBWpBf2r9AAAAICL9I/1O/WQiBkUNAANAIBggBmhqIiAgGksNBCAeICBqIAQgBRCDgICAAEUNAiAGQX9qIAZxIgZB//8DcQ0ACwtBDyEGIBkgFCAaS3INAgwBCwtBAyEGDAQLIAhFDQELAkACQAJAAkAgHw0AIAMNAQwFCyAdIANJDQMgHSADayEaIAv9BwAAISIgAv0HAAAhI0EAIRRBACEeDAELIAItAAAhHiAdQQdLDQFB/wEhBiAVIBtGDQQDQCAcLQAAIB5GDQQgHEEBaiEcIB1Bf2oiHQ0ADAULCwNAIB4gFGoiGCAeSQ0CQf8BIQZBASEfIBghFAJAAkAgGCAaSyAYIBpJa0H/AXEOAgEGAAsgGEEBaiEUQQAhHwsCQCAcIBhqIh79AAAAICP9IyAeIANqQX9q/QAAACAi/SP9Tv1kIh5FDQADQCAYIB5oaiIgIBpLDQYgHCAgaiACIAMQg4CAgABFDQUgHkF/aiAecSIeQf//A3ENAAsLQQ8hHiAfIBQgGktyDQQMAAsLAkACQAJAAkACQCAcQQNqQXxxIgYgHEYNACAGIBxrISBBACEGA0AgHCAGai0AACAeRg0EICAgBkEBaiIGRw0ACyAgIB1BeGoiH0sNAgwBCyAdQXhqIR9BACEgCyAQIBdqIRQgIEENaiEGIB5BgYKECGwhIANAAkBBgIKECCAUIAZqIhgoAgAgIHMiGmsgGnJBgIKECCAYQQRqKAIAICBzIhhrIBhycUGAgYKEeHFBgIGChHhGDQAgBkFzaiEgDAILIAZBe2ohGCAGQQhqIhohBiAYIB9NDQALIBpBc2ohIAsCQCAdICBHDQBBACEGDAILIB0gIGshGCAcICBqISBBACEGA0AgICAGai0AACAeRg0BIBggBkEBaiIGRw0AC0EAIQYMAQtBASEGCyAGDQELQf8BIQYMAQtBBCEGCyAWQQFqIRQgDyATaiAGOgAAIBNBAWoiEyAMRw0ACwsgACAAKAIIaiIAIAFJDQALCwsLAEGPgIGAAEFwcQtKAQN/QQAhAwJAIAJFDQACQANAIAAtAAAiBCABLQAAIgVHDQEgAEEBaiEAIAFBAWohASACQX9qIgJFDQIMAAsLIAQgBWshAwsgAws=';

    async function readSearchModule() {
        if (SEARCH_MODULE) return Uint8Array.from(atob(SEARCH_MODULE), character => character.charCodeAt(0));
        return Uint8Array.from((await askExtension({ type: 'VRCHAT_ASSET_SEARCH_MODULE' })).bytes);
    }

    // The search written in Rust, or null where the page's rules forbid WebAssembly,
    // as they can for scripts in Tampermonkey.
    async function loadRustSearch(readModule = readSearchModule) {
        const HEADER_NUMBERS = 3;
        const FIELDS = 4;
        const NO_MATCH = 255;
        const PADDING = 16;
        let code;
        let encoder;
        try {
            const { instance } = await WebAssembly.instantiate(await readModule());
            code = instance.exports;
            encoder = new TextEncoder();
        } catch (error) {
            console.debug('[VRChat Assets] Searching without WebAssembly:', error);
            return null;
        }
        const start = code.start();
        let end = start;
        return { add, rank };

        // The memory from there on. Growing it replaces the buffer.
        function reserve(size) {
            const missing = end + size + PADDING - code.memory.buffer.byteLength;
            if (missing > 0) code.memory.grow(Math.ceil(Math.max(missing, end) / 65536));
            return new Uint8Array(code.memory.buffer, end);
        }

        // Takes entries with the numbers from first on; the latest entry with a number
        // counts. Returns false if one of the texts contains the separator.
        function add(entries, first) {
            const text = entries.map(({ title, tagTexts, id, aliases }) =>
                `${title}\0${tagTexts.join('\x01')}\0${id}\0${aliases.join('\x01')}\0`).join('');
            const textAt = 4 * (HEADER_NUMBERS + FIELDS * entries.length);
            // A character takes up to three bytes.
            const memory = reserve(textAt + 3 * text.length);
            const { written } = encoder.encodeInto(text, memory.subarray(textAt));
            const size = code.add(end, first, entries.length, written);
            end += size;
            return size > 0;
        }

        // The ranks of the entries 0 to count - 1, valid until the next call.
        function rank(count, { query, tag, hasTag, hasId }) {
            const memory = reserve(3 * (query.length + tag.length) + 2 * PADDING + count);
            const queryLength = encoder.encodeInto(query, memory).written;
            const tagAt = queryLength + PADDING;
            const tagLength = encoder.encodeInto(tag, memory.subarray(tagAt)).written;
            const ranksAt = tagAt + tagLength + PADDING;
            code.rank(start, end, end, queryLength, end + tagAt, tagLength, hasTag | hasId << 1, end + ranksAt);
            const ranks = memory.subarray(ranksAt, ranksAt + count);
            return number => ranks[number] === NO_MATCH ? -1 : ranks[number];
        }
    }

    // Searches a growing map without sorting it again for each letter typed.
    // Entries keep their title and tags; changed() reports new aliases. Until the Rust
    // code is there, and wherever it is not allowed, JavaScript does the work.
    function createSearchIndex(entries, loading = loadRustSearch()) {
        let rust = null;
        let count = 0;
        const sorted = new Map();
        const ready = loading.then(loaded => {
            rust = loaded;
            if (count) addToRust([...entries.values()].slice(0, count), 0);
        });
        return { search, changed, ready };

        function addToRust(added, first) {
            if (rust && !rust.add(added, first)) rust = null;
        }

        function changed(entry) {
            if (entry.number < count) addToRust([entry], entry.number);
        }

        function takeNewEntries() {
            if (count === entries.size) return;
            const added = [...entries.values()].slice(count);
            added.forEach((entry, index) => { entry.number = count + index; });
            addToRust(added, count);
            count = entries.size;
        }

        // Sorting takes little time when only the new entries are out of order.
        function inOrder(order) {
            const known = sorted.get(order) || [];
            if (known.length === entries.size) return known;
            const all = [...known, ...[...entries.values()].slice(known.length)].sort(SEARCH_ORDERS[order]);
            sorted.set(order, all);
            return all;
        }

        function search(value, { category = '', order = 'match' } = {}) {
            takeNewEntries();
            const query = readQuery(value);
            const rankOf = query.query && rust?.rank(count, query);
            const categories = CATEGORY_GROUPS[category] || [category];
            return collectHits(
                inOrder(order === 'match' ? 'ascending' : order),
                entry => category && !categories.includes(entry.category) ? -1
                    : rankOf ? rankOf(entry.number) : matchRank(entry, query),
                order,
            );
        }
    }

    // Columns of the grid in the picture of an animated emoji or sticker.
    function pictureColumns(metadata) {
        const frames = metadata?.animated ? Number(metadata.frames) || 1 : 1;
        return frames === 1 ? 1 : frames <= 4 ? 2 : frames <= 16 ? 4 : 8;
    }

    function readStoredTemplates() {
        try {
            const stored = JSON.parse(readStorage(TEMPLATES_KEY));
            if (stored?.format === TEMPLATES_FORMAT && stored.until > Date.now()) return stored;
        } catch {
            // Nothing is stored yet, or it is damaged: read the templates again.
        }
        return { format: TEMPLATES_FORMAT, until: Date.now() + TEMPLATES_TTL_MS, items: {}, listings: {} };
    }

    // The name that VRChat gives to the maker of an item. Many items name only the
    // account that uploaded them: its display name is read from users/{id}.
    function itemAuthor({ attribution }) {
        const name = attribution?.creator?.customName || attribution?.publisher?.customName;
        return String(name || '').trim();
    }

    // The parts of a template that the search needs.
    function compactTemplate(id, template) {
        const { name, itemType, itemTypeLabel, imageUrl, metadata, tags, collections, flags, authorId } = template;
        const { propId, propKind, avatarpartId, assetBundleId, animated, frames } = metadata || {};
        return {
            id, name, itemType, itemTypeLabel, imageUrl, tags, collections, flags,
            authorId: typeof authorId === 'string' ? authorId : '',
            author: itemAuthor(template),
            created_at: template.created_at,
            metadata: {
                propId, propKind, avatarpartId, assetBundleId, animated, frames,
                imageUrl: metadata?.imageUrl,
                inventoryItemsToInstantiate: metadata?.inventoryItemsToInstantiate,
            },
        };
    }

    // Collects the items while the user searches, and calls onChange after each step.
    // A request holds what the search box asks for: value, category, order, and limit.
    function createCatalog() {
        const entries = new Map();
        const index = createSearchIndex(entries);
        const catalog = {
            entries, onChange: null, isLoading: false, error: null, progress: null,
            loadLists, loadTemplates, lookUp, view, search: index.search,
            work: (readRequest, isWanted) => loadTemplates(isWanted, readRequest),
        };
        const templates = new Set();
        // The listings of the store whose items are not read yet.
        const listings = new Set();
        // What each listing is called, as the store or the wiki gives it: its name
        // and its maker. The items that a listing holds are found by these as
        // well: a bundle's items have names of their own.
        const listingNames = new Map();
        const listingTags = new Map();
        // The listings that VRChat did not answer this time.
        const failedListings = new Set();
        // The accounts whose display names are waited for, and the entries that need them.
        const wantedAuthors = new Map();
        let isResolvingAuthors = false;
        const finished = new Set();
        const stored = readStoredTemplates();
        stored.listings ||= {};
        // What the listings held is known already; the items themselves may not be.
        for (const ids of Object.values(stored.listings)) addTemplateIds(ids);
        let lists = null;
        let listsExpireAt = 0;
        let isReadingTemplates = false;
        let requestCount = 0;
        let failureCount = 0;
        return catalog;

        function view(request) {
            const { value, limit } = request;
            const found = index.search(value, request);
            const elsewhere = !found.length && request.category && index.search(value).length;
            return {
                hits: found.slice(0, limit),
                more: found.length > limit && text.searchMore(found.length - limit),
                count: text.searchCount(found.length),
                nothing: elsewhere ? text.searchElsewhere(elsewhere) : text.inventorySearch.none,
            };
        }

        function addEntry({
            asset, effect, name, category, pictures, columns = 1, aliases = [],
            tags = [], typeLabel = '', createdAt, author = '', alsoKnownAs = [],
        }) {
            const key = assetKey(asset);
            const known = entries.get(key);
            if (known) {
                const all = [...new Set([...known.aliases, ...aliases])];
                const names = [...new Set([...known.alsoKnownAs, ...alsoKnownAs.map(searchableTag)])];
                if (all.length === known.aliases.length && names.length === known.alsoKnownAs.length) return;
                known.aliases = all;
                known.alsoKnownAs = names;
                addAuthor(known, known.author);
                index.changed(known);
                return;
            }
            const searched = withoutInventoryCheck(asset);
            if (effect) searched.effect = withoutInventoryCheck(effect);
            const entry = {
                id: asset.id, asset: searched, name, title: searchableText(name),
                category, author: '', labels: [text.categories[category]], pictures, columns, aliases,
                alsoKnownAs: alsoKnownAs.map(searchableTag), tags,
                keywords: [tags, typeLabel, ...categoryNames(category)].map(searchableTag),
                tagTexts: [],
                createdAt: Date.parse(createdAt) || 0,
            };
            addAuthor(entry, author);
            entries.set(key, entry);
        }

        // The author is a label, and is searched like a tag.
        function addAuthor(entry, author) {
            entry.author = author;
            entry.labels = [text.categories[entry.category], author && text.author(author)].filter(Boolean);
            entry.tagTexts = [...entry.keywords, ...entry.alsoKnownAs,
                ...(author ? [searchableTag(author)] : [])];
        }

        function addItems(items, alsoKnownAs = []) {
            for (const item of items) {
                if (!SEARCH_TYPES.includes(item?.itemType)) continue;
                const [asset, effect] = inventoryItemAssets(item);
                if (!asset) continue;
                const author = itemAuthor(item);
                const key = assetKey(asset);
                const entry = entries.get(key);
                // Without a name, the account that uploaded the item is asked for it.
                if (!author && !entry?.author && AUTHOR_ID_RE.test(item.authorId || '')) {
                    if (!wantedAuthors.has(item.authorId)) wantedAuthors.set(item.authorId, new Set());
                    wantedAuthors.get(item.authorId).add(key);
                }
                addEntry({
                    asset,
                    effect,
                    name: String(item.name || '').trim(),
                    category: item.itemType === 'prop'
                        ? ['prop', 'companion'][item.metadata?.propKind] || 'item' : item.itemType,
                    pictures: pictureUrls(item.imageUrl, item.metadata?.imageUrl),
                    columns: pictureColumns(item.metadata),
                    aliases: [item.id, item.templateId, effect?.id].filter(Boolean),
                    alsoKnownAs,
                    tags: readTags(item),
                    typeLabel: item.itemTypeLabel,
                    author,
                    // When the item was created, not when the account received it.
                    // The user's own images share one template.
                    createdAt: !item.flags?.includes('ugc') && item.template_created_at || item.created_at,
                });
            }
            catalog.onChange?.();
        }

        // Asks VRChat for the display names of the accounts that uploaded items
        // without a named maker. One at a time, and never while VRChat is paused.
        async function resolveAuthors() {
            if (isResolvingAuthors) return;
            isResolvingAuthors = true;
            let waited = false;
            try {
                for (const [authorId, keys] of wantedAuthors) {
                    if (isApiPaused()) break;
                    // Like the templates: not more than one request a second.
                    if (waited) await new Promise(resolve => setTimeout(resolve, TEMPLATE_INTERVAL_MS));
                    waited = true;
                    let displayName = '';
                    try {
                        const user = await memoized(authorCache, authorId,
                            () => requestJson(`users/${encodeURIComponent(authorId)}`));
                        displayName = String(user?.displayName || '').trim();
                    } catch (error) {
                        if (error?.status === 429 || error?.code === 'rate_limit') break;
                        console.debug('[VRChat Assets] Author unavailable:', error);
                    }
                    wantedAuthors.delete(authorId);
                    if (!displayName) continue;
                    for (const key of keys) {
                        const entry = entries.get(key);
                        if (!entry) continue;
                        // An item that names its maker needs no account.
                        if (!entry.author) addAuthor(entry, displayName);
                        index.changed(entry);
                    }
                    catalog.onChange?.();
                }
            } finally {
                isResolvingAuthors = false;
            }
        }

        function addTemplateIds(ids) {
            for (const id of Array.isArray(ids) ? ids : []) {
                if (TEMPLATE_ID_RE.test(id)) templates.add(id);
            }
        }

        async function readList(path) {
            const data = await requestJson(path);
            return Array.isArray(data) ? data : [];
        }

        async function readOwned() {
            const type = SEARCH_TYPES.join(',');
            for (const archived of [false, true]) {
                addItems(await fetchInventoryItems({ type, archived, maxPages: SEARCH_MAX_PAGES }));
            }
        }

        async function readPublished(type) {
            const items = await readList(`cosmetics/index/${type}`);
            const isComplete = item => Boolean(item?.metadata?.assetBundleId);
            addItems(items.filter(isComplete));
            addTemplateIds(items.filter(item => !isComplete(item)).map(item => item?.id));
        }

        // Items made with VRChat's own tools, as far as VRChat lists them.
        async function readProps() {
            for (const prop of (await readPages('props', LIST_SIZE, 5)).filter(isIntact)) {
                const asset = makeAsset(ASSET_TYPES.prop, prop.id);
                if (asset) addEntry({ asset, ...describeAsset(prop), category: 'item' });
            }
        }

        async function readDrops() {
            const start = drop => Date.parse(drop?.startDropDate) || 0;
            const drops = (await readList('inventory/drops'))
                // What VRChat has not handed out yet stays a surprise.
                .filter(drop => drop && !drop.isDisabled && start(drop) <= Date.now())
                .sort((a, b) => start(b) - start(a));
            for (const drop of drops) addTemplateIds(drop.templateIds);
        }

        // The shelves of VRChat's own store. Each listing is read later, one at a
        // time, to learn which items it contains.
        async function readStore() {
            const shelves = await requestJson(
                `economy/store/shelves?storeId=${HOUSE_STORE_ID}&hydrateListings=true`);
            for (const listing of (Array.isArray(shelves) ? shelves : [])
                .flatMap(shelf => Array.isArray(shelf?.listings) ? shelf.listings : [])) {
                const types = listing?.productTypes;
                // Avatars are for the marketplace; what else is for sale holds items.
                if (LISTING_ID_RE.test(listing?.id || '') && (!Array.isArray(types) || types.includes('inventory'))) {
                    listingNames.set(listing.id, [searchableText(listing.displayName)]);
                    if (!Object.hasOwn(stored.listings, listing.id)) listings.add(listing.id);
                }
            }
        }

        // What the wiki of VRChat names: most of it is no longer on a shelf, so
        // VRChat's own lists do not have it, but VRChat still tells what it holds.
        function readShop() {
            for (const [name, id, maker] of SHOP_LISTINGS) {
                listingNames.set(id, [searchableText(name), searchableTag(maker)].filter(Boolean));
                if (!Object.hasOwn(stored.listings, id)) listings.add(id);
            }
        }

        // These lists are the same for everyone and hardly change. The search
        // also works without them, so a failure is no reason for a message.
        async function readPublic(owned) {
            const steps = [
                ...PUBLISHED_TYPES.map(type => [type, () => readPublished(type)]),
                ['drops', readDrops],
                ['store', readStore],
                ['shop', readShop],
                // What the inventory says about the same item is more precise.
                ['props', () => owned.then(readProps)],
            ];
            for (const [name, read] of steps) {
                if (finished.has(name)) continue;
                try {
                    await read();
                    finished.add(name);
                } catch (error) {
                    console.debug(`[VRChat Assets] List unavailable: ${name}`, error);
                }
            }
            addTemplateIds(KNOWN_TEMPLATES);
        }

        function loadLists() {
            if (lists && Date.now() < listsExpireAt) return lists;
            listsExpireAt = Infinity;
            catalog.isLoading = true;
            catalog.error = null;
            const owned = readOwned().catch(error => {
                logControlError(error);
                catalog.error = error;
            });
            lists = Promise.all([owned, readPublic(owned)]).then(() => {
                catalog.isLoading = false;
                listsExpireAt = catalog.error?.code === 'rate_limit' ? apiPausedUntil
                    : Date.now() + (catalog.error ? INVENTORY_RETRY_MS : CACHE_TTL_MS);
                void resolveAuthors();
                catalog.onChange?.();
            });
            return lists;
        }

        // What a listing of the store contains, as template IDs. Stored with the
        // templates: a product keeps its items.
        async function readListing(id) {
            let listing = null;
            try {
                listing = await requestJson(`listing/${encodeURIComponent(id)}?hydrate=true`);
            } catch (error) {
                if (error?.status !== 404) throw error;
            }
            const products = Array.isArray(listing?.hydratedProducts) ? listing.hydratedProducts : [];
            const ids = products.map(product => product?.inventoryItemTemplateId)
                .filter(templateId => TEMPLATE_ID_RE.test(templateId || ''));
            stored.listings[id] = ids;
            writeStorage(TEMPLATES_KEY, JSON.stringify(stored));
            addTemplateIds(ids);
            for (const templateId of ids) {
                if (!listingTags.has(templateId)) listingTags.set(templateId, new Set());
                for (const name of listingNames.get(id) || []) listingTags.get(templateId).add(name);
            }
        }

        async function readTemplate(id) {
            if (!Object.hasOwn(stored.items, id)) {
                let item = null;
                try {
                    item = compactTemplate(id, await requestJson(`inventory/template/${id}`));
                } catch (error) {
                    if (error?.status !== 404) throw error;
                }
                stored.items[id] = item;
                writeStorage(TEMPLATES_KEY, JSON.stringify(stored));
            }
            finished.add(id);
            const item = stored.items[id];
            if (!item) return false;
            addTemplateIds(item.metadata.inventoryItemsToInstantiate);
            addItems([item], [...(listingTags.get(id) || [])]);
            return true;
        }

        // Runs only as long as the user is searching, and continues next time.
        async function loadTemplates(isWanted, readRequest = () => ({})) {
            void resolveAuthors();
            if (isReadingTemplates) return;
            isReadingTemplates = true;
            try {
                await loadLists();
                while (!catalog.error && isWanted()) {
                    // The set grows whenever a listing or a bundle turns out to hold other items.
                    const unreadListings = [...listings].filter(id => !Object.hasOwn(stored.listings, id) && !failedListings.has(id));
                    const unread = [...templates].filter(id => !finished.has(id));
                    // What is looked for comes before all the rest: the listing of
                    // that name, then what it holds. A bundle's items have names of
                    // their own, so the name of the listing is what tells them.
                    const { query } = readQuery(readRequest().value);
                    // An item that no list names is looked for by its ID.
                    const archived = query && !query.startsWith('#') && KNOWN_PROPS
                        .find(([first, id, ...more]) => !archiveRead.has(id) && [first, ...more].some(name => searchableText(name).includes(query)));
                    if (archived) {
                        archiveRead.add(archived[1]);
                        if (requestCount >= TEMPLATE_LIMIT || failureCount >= TEMPLATE_FAILURE_LIMIT) return;
                        requestCount++;
                        await new Promise(resolve => setTimeout(resolve, Math.max(TEMPLATE_INTERVAL_MS, apiPausedUntil - Date.now())));
                        try {
                            await lookUp({ value: archived[1] });
                        } catch (error) {
                            if (error?.status === 429) continue;
                            console.debug('[VRChat Assets] Item unavailable:', error);
                            failureCount++;
                        }
                        continue;
                    }
                    const isSought = id => query && !query.startsWith('#') &&
                        (listingNames.get(id) || []).some(name => name.includes(query)) ||
                        [...(listingTags.get(id) || [])].some(name => name.includes(query));
                    const soughtListing = unreadListings.find(isSought);
                    const sought = unread.find(isSought);
                    // A template that is stored needs no request and goes first. The
                    // items that a listing holds come before the next listing.
                    const storedId = unread.find(name => Object.hasOwn(stored.items, name));
                    const rest = storedId || unread[0] ? null : unreadListings[0];
                    const listing = soughtListing && !sought ? soughtListing : rest;
                    const template = listing ? null : sought || storedId || unread[0];
                    if (!storedId && !listing && !template) return;
                    if (!storedId) {
                        if (requestCount >= TEMPLATE_LIMIT || failureCount >= TEMPLATE_FAILURE_LIMIT) return;
                        requestCount++;
                        catalog.progress = {
                            done: templates.size + listings.size - unread.length - unreadListings.length,
                            total: templates.size + listings.size,
                        };
                        catalog.onChange?.();
                        const wait = Math.max(TEMPLATE_INTERVAL_MS, apiPausedUntil - Date.now());
                        await new Promise(resolve => setTimeout(resolve, wait));
                    }
                    try {
                        if (listing) await readListing(listing);
                        else await readTemplate(template);
                    } catch (error) {
                        // After a rate limit, the same one is read again later.
                        if (error?.status === 429) continue;
                        console.debug('[VRChat Assets] Template unavailable:', error);
                        failureCount++;
                        if (listing) {
                            // Read again next time; a product keeps its items.
                            failedListings.add(listing);
                        } else {
                            finished.add(template);
                        }
                    }
                    void resolveAuthors();
                }
            } finally {
                isReadingTemplates = false;
                catalog.progress = null;
                catalog.onChange?.();
            }
        }

        // Finds a complete ID that is in none of the lists.
        async function lookUp({ value }) {
            const id = searchableText(value);
            const asset = assetFromId(id);
            const isTemplate = TEMPLATE_ID_RE.test(id);
            if (!asset && !isTemplate) return;
            await loadLists();
            if (index.search(id)[0]?.rank === 0) return;
            if (isTemplate) {
                try {
                    await readTemplate(id);
                } catch (error) {
                    throw mapApiError(error);
                }
                return;
            }
            const found = await lookUpAsset(asset);
            const { tags } = found;
            if (tags.includes('gallery') || (found.isUnconfirmed && !await loadPicture(found.pictures))) return;
            const pictureType = ['emoji', 'sticker'].find(type => tags.some(tag => tag.startsWith(type)));
            const category = asset.kind === 'prop' ? 'item' : asset.kind === 'image' && pictureType || asset.kind;
            addEntry({ ...found, category });
            catalog.onChange?.();
        }
    }

    // ------------------------------------------------------------------
    // Search: avatars and worlds, as far as VRChat lists them
    // ------------------------------------------------------------------

    const CHECKS_AT_ONCE = 3;
    const CONNECTION_ERRORS = Object.freeze(['auth', 'rate_limit', 'network', 'timeout']);
    // A database of public avatars that players keep, not VRChat. It learns what
    // the user searches for, so nothing is sent to it until the user agrees.
    const COMMUNITY_URL = 'https://paw-api.amelia.fun/vrcx_search?n=50&search=';
    const COMMUNITY_KEY = 'vrcwCommunitySearch';

    function isFirefoxExtension() {
        return Boolean(globalThis.chrome?.runtime?.getURL?.('').startsWith('moz-extension:'));
    }

    // Add-ons for Firefox that send a text to a third party need a consent dialog
    // of the browser, which a page cannot open. There, the search does without it.
    function isCommunityWanted() {
        return !isFirefoxExtension() && readStorage(COMMUNITY_KEY) === 'on';
    }

    const listOf = (path, maxPages, size = LIST_SIZE) => onPage => readPages(path, size, maxPages, onPage);

    // VRChat keeps what its author or the moderation deleted as "hidden".
    function isIntact(data) {
        return ['public', 'private'].includes(data?.releaseStatus) && !data.pendingUpload &&
            !/^[\s?]*$/.test(data.name || '');
    }

    const isPublic = data => isIntact(data) && data.releaseStatus === 'public';
    const isPrivate = data => isIntact(data) && data.releaseStatus === 'private';

    // VRChat's search can miss parts of words. So its list is read as well, a page at a
    // time, to find every name that contains the text.
    const BROWSE_MAX_PAGES = 200;
    const PAGE_INTERVAL_MS = 500;

    // What the search boxes look through:
    //   lists         read as a whole, as soon as the user opens the search
    //   searchPath    VRChat's own search for a text, or '' if it is of no use;
    //                 isSearchOptional: a refusal is not worth a message
    //   browsePath    the list to read for hits that VRChat's own search does not have
    //   isListed      whether something belongs to the hits of a text
    //   isAvailable   whether it may be shown to those who enter its ID or URL
    const PUBLIC_AVATARS = Object.freeze({
        type: ASSET_TYPES.avatar,
        messages: text.avatarSearch,
        lists: [
            listOf('avatars?featured=true&releaseStatus=public&sort=updated&order=descending', 3),
            listOf('avatars?user=me&releaseStatus=public&sort=updated&order=descending', 3),
            listOf('avatars/favorites?sort=updated', 10, 50),
        ],
        searchPath: query => query &&
            `avatars?marketplace=free&releaseStatus=public&metadata=true&sort=relevance&${query}`,
        browsePath: 'avatars?marketplace=free&releaseStatus=public&metadata=true&sort=listingDate&order=descending',
        maxPages: 40,
        isListed: isPublic,
        isAvailable: isPublic,
        hasUrl: true,
        hasCommunity: true,
    });
    // Avatars for sale are "private" everywhere except in the marketplace.
    const MARKETPLACE_ORDERS = Object.freeze({
        match: 'relevance', newest: 'listingDate&order=descending', oldest: 'listingDate&order=ascending',
        ascending: 'name&order=ascending', descending: 'name&order=descending',
    });
    const MARKETPLACE = Object.freeze({
        type: ASSET_TYPES.avatar,
        messages: text.marketplaceSearch,
        lists: [async onPage => onPage([...(await getPurchases()).values()])],
        // Without a text, the marketplace is read in the order in which it is shown.
        searchPath: (query, { order, owner }) => owner === 'owned' ? ''
            : `avatars?marketplace=paid&metadata=true&sort=${
                MARKETPLACE_ORDERS[query || order !== 'match' ? order : 'ascending']}${query && `&${query}`}`,
        browsePath: `avatars?marketplace=paid&metadata=true&sort=${MARKETPLACE_ORDERS.ascending}`,
        maxPages: 40,
        isListed: data => isPrivate(data) || isIntact(data) && isForSale(data),
        isAvailable: isIntact,
        getOwned: getPurchases,
    });
    const PRIVATE_WORLDS = Object.freeze({
        type: ASSET_TYPES.world,
        messages: text.worldSearch,
        lists: [
            listOf('worlds?user=me&releaseStatus=private&sort=updated&order=descending', 5),
            listOf('worlds/recent?releaseStatus=private', 3),
            listOf('worlds/favorites', 4),
        ],
        // VRChat decides whose private worlds it names, if any.
        searchPath: query => query && `worlds?releaseStatus=private&sort=relevance&${query}`,
        isSearchOptional: true,
        maxPages: 4,
        isListed: isPrivate,
        isAvailable: isIntact,
        hasUrl: true,
    });

    function styleKey(name) {
        const key = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
        return Object.hasOwn(text.styles, key) ? key : '';
    }

    // An impostor is a substitute that VRChat makes, not the avatar.
    function bundlesOf(data) {
        return readPackages(data).filter(pkg => !/impostor/i.test(pkg.variant || '') &&
            PLATFORM_IDS.includes(normalizePlatformId(pkg.platform)));
    }

    // Whether VRChat says that the file is gone. A file that it does not talk
    // about, or whose URL it withholds, is no reason to hide the avatar.
    async function isBundleMissing(packages) {
        const bundles = PLATFORM_IDS.map(id => rankPackages(packages, id)[0])
            .filter(bundle => bundle?.hasFileRecord);
        for (const { fileId } of bundles) {
            try {
                const metadata = await getFileMetadata(fileId);
                if (!Array.isArray(metadata?.versions) || readFileVersions(metadata, fileId).length) return false;
            } catch (error) {
                if ([401, 429].includes(error?.status)) throw error;
                if (error?.status !== 404) return false;
            }
        }
        return bundles.length > 0;
    }

    // The lists of VRChat can be out of date. So each entry is read once more before
    // it is shown. entry.state is empty until then, and "shown" or "dropped" after it,
    // or "failed" if VRChat did not answer: such an entry is asked for again later.
    function createListedCatalog(source) {
        const { type, messages } = source;
        const entries = new Map();
        const catalog = {
            entries, onChange: null, isLoading: false, error: null, progress: null,
            loadLists, lookUp, view, work, forgetSearches: () => searches.clear(),
        };
        // What VRChat's search has answered so far, for each request.
        const searches = new Map();
        let owned = new Map();
        let ownedReading = null;
        let lists = null;
        let listsExpireAt = 0;
        let listError = null;
        let lastWork = null;
        let isWorking = false;
        let wake = null;
        return catalog;

        function describe(data) {
            const name = String(data.name || '').trim();
            const author = String(data.authorName || '').trim();
            const tags = readTags(data).filter(tag => !/^(?:system|admin)_/.test(tag));
            const styles = [data.styles?.primary, data.styles?.secondary].map(styleKey).filter(Boolean);
            const styleNames = styles.map(key => text.styles[key]);
            return {
                name, title: searchableText(name), styles, tags: [...styleNames, ...tags],
                labels: [
                    author && text.author(author), owned.has(data.id) && text.owners.owned,
                ].filter(Boolean),
                tagTexts: [
                    ...tags, author, ...styleNames, ...styles.map(key => MESSAGES.en.styles[key]),
                ].map(searchableTag),
                pictures: pictureUrls(data.thumbnailImageUrl, data.imageUrl),
                createdAt: Date.parse(data.listingDate || data.created_at) || 0,
                isListed: source.isListed(data),
            };
        }

        // Returns the entry; a new one waits for its check.
        function addEntry(data) {
            const asset = makeAsset(type, String(data?.id || '').toLowerCase());
            if (!asset) return null;
            if (!entries.has(asset.id)) {
                const { id, kind } = asset;
                entries.set(id, {
                    id, asset, url: source.hasUrl && `https://vrchat.com/home/${kind}/${id}`,
                    aliases: [], state: '', ...describe(data),
                });
            }
            return entries.get(asset.id);
        }

        function addEntries(items) {
            const added = items.filter(source.isListed).map(addEntry).filter(Boolean);
            catalog.onChange?.();
            return added;
        }

        function loadLists() {
            if (lists && Date.now() < listsExpireAt) return lists;
            listsExpireAt = Infinity;
            catalog.isLoading = true;
            const errors = [];
            const load = read => read(addEntries).catch(error => {
                console.debug('[VRChat Assets] List unavailable:', error);
                errors.push(error);
            });
            ownedReading = source.getOwned?.().then(found => { owned = found; }, () => {});
            lists = Promise.all([ownedReading, ...source.lists.map(load)]).then(() => {
                // The search works with some of the lists as well.
                listError = errors.length === source.lists.length ? mapApiError(errors[0]) : null;
                catalog.error = listError?.code === 'auth' ? listError : null;
                catalog.isLoading = false;
                listsExpireAt = errors.some(({ status }) => status === 429) ? apiPausedUntil
                    : Date.now() + (errors.length ? INVENTORY_RETRY_MS : CACHE_TTL_MS);
                catalog.onChange?.();
                resume();
            });
            return lists;
        }

        // A pasted URL or ID, in upper or lower case.
        function idIn(value) {
            return String(value || '').toLowerCase().match(type.idPattern)?.[1] || '';
        }

        function queryOf({ value }) {
            return searchableText(value).replace(/^#/, '');
        }

        function searchPath(request) {
            const query = queryOf(request);
            // The profile of an author: what this person has made.
            const author = query.match(USER_ID_RE);
            if (author) return source.searchPath(`userId=${author[0]}`, request);
            // An address would match nothing.
            if (/(?:avtr|wrld)_|vrchat\.com|^https?:/.test(query)) return '';
            return source.searchPath(query && `search=${encodeURIComponent(query)}`, request);
        }

        // First what VRChat finds for the text, then the list in which to look for it.
        function nextPage(request) {
            const path = searchPath(request);
            const search = searches.get(path);
            if (!search) return null;
            const query = queryOf(request);
            const maxPages = query ? source.maxPages : BROWSE_MAX_PAGES;
            if (search.hasNext && search.pages < maxPages) return { path, needsPause: search.pages > 0 };
            if (!source.browsePath || !query || USER_ID_RE.test(query)) return null;
            const browsed = searches.get(source.browsePath);
            return !browsed || browsed.hasNext && browsed.pages < BROWSE_MAX_PAGES
                ? { path: source.browsePath, isBrowsing: true, needsPause: browsed?.pages > 0 } : null;
        }

        // A text needs all its hits, to have the best ones first. Without a text, VRChat
        // sends the avatars in order: as many as the user wants to see are enough.
        function missingPage(request, found) {
            return queryOf(request) || found.length < request.limit ? nextPage(request) : null;
        }

        async function searchNextPage(request) {
            const { path, isBrowsing } = nextPage(request) || { path: searchPath(request) };
            if (!path) return;
            const query = queryOf(request);
            // One Latin letter is no text to search for everywhere: VRChat may refuse it.
            const isLetter = /^[\x20-\x7e]$/.test(query);
            if (!searches.has(path)) {
                searches.set(path, { listed: new Set(), pages: 0, offset: 0, hasNext: true, reading: null });
                if (source.hasCommunity && isCommunityWanted() && !isBrowsing && !isLetter &&
                    !USER_ID_RE.test(query)) {
                    void searchCommunity(query, searches.get(path));
                }
            }
            const search = searches.get(path);
            search.reading ||= (isBrowsing ? browse(path, search)
                : readSearchPage(path, search, source.isSearchOptional || isLetter))
                .finally(() => { search.reading = null; });
            await search.reading;
        }

        // An addition to the search, so that a failure is not worth a message.
        async function browse(path, search) {
            try {
                await readSearchPage(path, search);
            } catch (error) {
                console.debug('[VRChat Assets] List not read further:', error);
                // work() waits until VRChat accepts requests again; lookUp() tries the rest.
                searches.set(path, search);
                search.hasNext = error?.code === 'rate_limit';
                search.isInterrupted = !search.hasNext;
            }
        }

        async function readSearchPage(path, search, isOptional) {
            try {
                const { items, hasNext } = await readPage(path, LIST_SIZE / 2, search.offset);
                for (const entry of addEntries(items)) search.listed.add(entry);
                search.hasNext = hasNext;
                search.offset += items.length;
                search.pages++;
            } catch (error) {
                search.hasNext = false;
                const mapped = mapApiError(error);
                const isRefused = !CONNECTION_ERRORS.includes(mapped?.code);
                if (isRefused && isOptional) return;
                // Typing the same text later asks again.
                if (!search.pages && !search.community) searches.delete(path);
                throw isRefused ? new VrcwError('search_failed', 'VRChat did not search', { details: { error } })
                    : mapped;
            }
        }

        async function searchCommunity(query, search) {
            search.community = 'busy';
            try {
                const items = await requestJson(COMMUNITY_URL + encodeURIComponent(query));
                const added = addEntries(Array.isArray(items) ? items : []);
                for (const entry of added) search.listed.add(entry);
                search.community = 'done';
            } catch (error) {
                console.debug('[VRChat Assets] Community database unavailable:', error);
                search.community = 'failed';
            }
            catalog.onChange?.();
            resume();
        }

        async function lookUp(request) {
            for (const entry of entries.values()) {
                if (entry.state === 'failed') entry.state = '';
            }
            const browsed = searches.get(source.browsePath);
            if (browsed?.isInterrupted) Object.assign(browsed, { hasNext: true, isInterrupted: false });
            const id = idIn(request.value);
            if (id) addEntry({ id });
            else if (!searches.has(searchPath(request))) await searchNextPage(request);
            catalog.onChange?.();
            resume();
        }

        function select(request) {
            const { value, category, owner } = request;
            const id = idIn(value);
            const candidates = [...entries.values()].filter(entry => id ? entry.id === id
                : entry.isListed && (!category || entry.styles.includes(category)) &&
                    (!owner || (owner === 'owned') === owned.has(entry.id)));
            // A tag is looked for in the tags alone.
            const listed = /^\s*[#＃]/.test(value) ? null : searches.get(searchPath(request))?.listed;
            return searchEntries(candidates, id || value, { order: request.order, listed });
        }

        function isCandidate({ entry }) {
            return !entry.state || entry.state === 'shown';
        }

        function view(request) {
            const all = select(request);
            const found = all.filter(isCandidate);
            const isWaiting = found.slice(0, request.limit).some(({ entry }) => !entry.state);
            const hits = found.filter(({ entry }) => entry.state === 'shown').slice(0, request.limit);
            const hasNext = Boolean(nextPage(request));
            const hasMore = found.length > hits.length || hasNext;
            const search = searches.get(searchPath(request));
            return {
                hits,
                isBusy: isWaiting || Boolean(missingPage(request, found)) ||
                    Boolean(search?.reading) || search?.community === 'busy',
                error: all.find(({ entry }) => entry.state === 'failed')?.entry.error || listError,
                more: hasMore && hits.length >= request.limit && text.searchNext,
                count: hasMore ? text.searchShown(hits.length, `${found.length}${hasNext ? '+' : ''}`)
                    : text.searchCount(hits.length),
                nothing: idIn(request.value) ? messages.unavailable : messages.none,
                note: search?.community === 'failed' && text.communityFailed,
            };
        }

        async function check(entry) {
            let shown = null;
            try {
                const data = await getAssetData(entry.asset);
                await ownedReading;
                const description = describe(data);
                const bundles = bundlesOf(data);
                if (source.isAvailable(data) && description.pictures.length && bundles.length &&
                    !(type === ASSET_TYPES.avatar && await isBundleMissing(bundles))) shown = description;
            } catch (error) {
                if (![403, 404].includes(error?.status)) throw mapApiError(error, entry.asset);
            }
            Object.assign(entry, shown, { state: shown ? 'shown' : 'dropped' });
        }

        // Resolves to false if something else has to be done first.
        function rest() {
            return new Promise(resolve => {
                wake = () => resolve(false);
                setTimeout(() => resolve(true), PAGE_INTERVAL_MS);
            }).finally(() => { wake = null; });
        }

        // Checks the entries that the user is about to see, the best hits first.
        async function work(readRequest, isWanted) {
            lastWork = [readRequest, isWanted];
            if (isWorking) {
                wake?.();
                return;
            }
            isWorking = true;
            let isRested = false;
            try {
                while (isWanted()) {
                    const pause = apiPausedUntil - Date.now();
                    if (pause > 0) {
                        catalog.onChange?.();
                        await new Promise(resolve => setTimeout(resolve, pause));
                    }
                    const request = readRequest();
                    const found = select(request).filter(isCandidate);
                    const page = missingPage(request, found);
                    const waiting = found.slice(0, request.limit)
                        .filter(({ entry }) => !entry.state).slice(0, CHECKS_AT_ONCE);
                    if (waiting.length) {
                        await Promise.all(waiting.map(({ entry }) => check(entry).catch(error => {
                            if (error?.code === 'rate_limit') return;
                            if (error?.code === 'auth') catalog.error = error;
                            console.debug('[VRChat Assets] Not checked:', error);
                            Object.assign(entry, { state: 'failed', error });
                        })));
                    } else if (page) {
                        if (page.needsPause && !isRested) {
                            isRested = await rest();
                            continue;
                        }
                        isRested = false;
                        await searchNextPage(request).catch(error => {
                            console.debug('[VRChat Assets] Search stopped:', error);
                        });
                    } else {
                        return;
                    }
                    catalog.onChange?.();
                }
            } finally {
                isWorking = false;
            }
        }

        // A list or a search has brought new entries.
        function resume() {
            if (lastWork) void work(...lastWork);
        }
    }

    // ------------------------------------------------------------------
    // Downloads: Tampermonkey, native Manifest V3 extension, then fallback
    // ------------------------------------------------------------------

    function validateDownloadUrl(value) {
        const url = new URL(normalizeAssetUrl(value));
        if (!downloadPath(url).test(url.pathname)) {
            throw new VrcwError('unsafe_url', 'Unexpected VRChat download path');
        }
        return url.href;
    }

    // ID_platform_version, with the complete ID of the world, avatar, or item.
    function makeFilename(asset, platform, { version, extension }) {
        const platformName = platformLabel(platform).replace(/[^a-z0-9_-]+/gi, '_');
        return `${asset.id}_${platformName}_v${version}.${extension || asset.spec.extension}`;
    }

    const DOWNLOAD_ERRORS = Object.freeze([
        [/not_enabled|not_supported|disabled/, 'download_not_enabled'],
        [/whitelist/, 'download_not_whitelisted'],
        [/not_permitted|permission/, 'download_not_permitted'],
        [/timeout/, 'timeout'],
        [/^/, 'download_failed'],
    ]);

    function mapDownloadError(reason, asset) {
        const raw = String(reason?.error || reason?.code || reason?.name || reason?.message || '').toLowerCase();
        const status = Number(reason?.status || reason?.statusCode) || 0;
        if (status === 429) {
            pauseApi();
            return mapApiError({ status, details: { reason } }, asset);
        }
        const isRefused = status === 403 || /403|forbidden/.test(raw);
        const [, code] = isRefused && ['avatar', 'prop', 'accessory', 'cosmetic'].includes(asset.kind)
            ? [null, 'client_verification_required']
            : DOWNLOAD_ERRORS.find(([pattern]) => pattern.test(raw));
        return new VrcwError(code, `Download failed: ${raw || status}`, { status, details: { asset, reason } });
    }

    function reportProgress({ loaded, total } = {}, onProgress) {
        if (total > 0) onProgress?.(Math.max(0, Math.min(100, Math.round((loaded / total) * 100))));
    }

    function downloadWithGM(url, filename, onProgress, asset) {
        return new Promise((resolve, reject) => {
            const fail = reason => reject(mapDownloadError(reason, asset));
            try {
                gmDownloadFunction()({
                    url,
                    name: filename,
                    saveAs: false,
                    conflictAction: 'uniquify',
                    onprogress: event => reportProgress(event, onProgress),
                    onload: () => resolve({ state: 'complete' }),
                    onerror: fail,
                    ontimeout: () => fail({ error: 'timeout' }),
                });
            } catch (error) {
                fail(error);
            }
        });
    }

    // Chromium can load a file in parts ("Parallel downloading" in its flags), but only
    // in a download of its own, as the extensions start it. Firefox cannot, however many
    // connections it may open. So Tampermonkey, and the extension for Firefox if the user
    // wants it, ask for the parts here. The browser decides how many connections they take.
    const FIRST_PART_BYTES = 1024 * 1024;
    const PART_COUNT = 16;
    const PARTS_AT_ONCE = 8;
    const PART_ATTEMPTS = 3;

    function readHeaderLine(headers, name) {
        return new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'im').exec(headers || '')?.[1] || '';
    }

    // Reads a part: { status, blob, total, etag }. The first one follows VRChat to the
    // place of the file; the others go there directly.
    function createPartReader(url) {
        if (!gmRequestFunction()) {
            return (from, to) => askExtension({ type: 'VRCHAT_ASSET_PART', url, from, to });
        }
        let source = url;
        return async (from, to, onLoaded) => {
            const { response, responseHeaders, status, finalUrl } = await requestWithGM(source, {
                headers: { Range: `bytes=${from}-${to}` },
                responseType: 'blob',
                // Requests for the same address would wait for each other in the cache.
                nocache: true,
                timeout: 0,
                onProgress: onLoaded,
            });
            if (finalUrl && isAllowedVrchatHost(new URL(finalUrl).hostname)) source = finalUrl;
            const total = Number(readHeaderLine(responseHeaders, 'content-range').split('/')[1]);
            return { status: Number(status), blob: response, total, etag: readHeaderLine(responseHeaders, 'etag') };
        };
    }

    // In Firefox, a blob from the extension can lose its data after a while and still
    // tell its old size, so the page needs a copy at once.
    async function keepPart(part) {
        const { size, type } = part.blob;
        const blob = new Blob([await part.blob.arrayBuffer()], { type });
        if (blob.size !== size) throw new Error('The data of a part is gone');
        return { ...part, blob };
    }

    // Returns the file, or null if its parts do not fit together.
    async function loadInParts(readPart, onProgress) {
        const first = await keepPart(await readPart(0, FIRST_PART_BYTES - 1, event => {
            if (event.total > FIRST_PART_BYTES) reportProgress(event, onProgress);
        }));
        const { status, total, etag } = first;
        // The server has sent the whole file.
        if (status !== 206) return first.blob;
        if (first.blob.size === total) return first.blob;
        if (!(total > FIRST_PART_BYTES) || first.blob.size !== FIRST_PART_BYTES) return null;

        const size = Math.max(FIRST_PART_BYTES, Math.ceil((total - FIRST_PART_BYTES) / PART_COUNT));
        const starts = [];
        for (let from = FIRST_PART_BYTES; from < total; from += size) starts.push(from);
        const blobs = [];
        const loaded = starts.map(() => 0);
        let next = 0;
        let isBroken = false;

        function report(index, bytes) {
            loaded[index] = bytes;
            const sum = loaded.reduce((left, right) => left + right, FIRST_PART_BYTES);
            reportProgress({ loaded: sum, total }, onProgress);
        }

        async function readNextParts() {
            while (next < starts.length && !isBroken) {
                const index = next++;
                const from = starts[index];
                const to = Math.min(from + size, total) - 1;
                for (let attempt = 1; !blobs[index]; attempt++) {
                    try {
                        const part = await keepPart(
                            await readPart(from, to, ({ loaded: bytes }) => report(index, bytes)),
                        );
                        if (part.status !== 206 || part.etag !== etag || part.blob.size !== to - from + 1) {
                            isBroken = true;
                            return;
                        }
                        blobs[index] = part.blob;
                        report(index, part.blob.size);
                    } catch (error) {
                        // An answer from the server would be the same again.
                        if (!error?.status && attempt < PART_ATTEMPTS) continue;
                        console.debug('[VRChat Assets] Part not loaded:', error);
                        isBroken = true;
                        return;
                    }
                }
            }
        }

        await Promise.all(Array.from({ length: PARTS_AT_ONCE }, readNextParts));
        return isBroken ? null : new Blob([first.blob, ...blobs], { type: first.blob.type });
    }

    // GM_download refuses file extensions that are not in Tampermonkey's own
    // list, which has none of VRChat's. Load the file and save it from the page.
    async function downloadWithRequest(url, filename, onProgress, asset) {
        try {
            const blob = await loadInParts(createPartReader(url), onProgress) ||
                (await requestWithGM(url, {
                    responseType: 'blob',
                    timeout: 0,
                    onProgress: event => reportProgress(event, onProgress),
                })).response;
            saveBlob(blob, filename);
            return { state: 'complete' };
        } catch (error) {
            throw mapDownloadError(error, asset);
        }
    }

    // Switched on in the popup of the extension for Firefox. Such a download does
    // not appear in the browser's list until it is complete.
    async function isParallelWanted() {
        if (!isFirefoxExtension()) return false;
        const { parallelDownloads } = await chrome.storage.local.get('parallelDownloads');
        return parallelDownloads === true;
    }

    // Returns null if the browser has to do it.
    async function downloadInPartsWithExtension(url, filename, onProgress) {
        try {
            if (!await isParallelWanted()) return null;
            const blob = await loadInParts(createPartReader(url), onProgress);
            if (!blob) return null;
            saveBlob(blob, filename);
            return { state: 'complete' };
        } catch (error) {
            console.debug('[VRChat Assets] Not loaded in parts:', error);
            return null;
        }
    }

    function clickLink(properties) {
        const link = Object.assign(make('a', '', document.body), properties);
        link.click();
        link.remove();
    }

    function saveBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        clickLink({ href: url, download: filename });
        // The browser may still be asking where to save the file.
        setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    }

    function extensionRuntime() {
        const runtime = globalThis.chrome?.runtime;
        return runtime?.id && typeof runtime.sendMessage === 'function' ? runtime : null;
    }

    function downloadWithExtension(url, filename, asset) {
        const runtime = extensionRuntime();
        if (
            !runtime ||
            typeof runtime.onMessage?.addListener !== 'function' ||
            typeof runtime.onMessage?.removeListener !== 'function'
        ) return null;

        return new Promise((resolve, reject) => {
            const requestId = makeUniqueId();
            let settled = false;
            const timeout = setTimeout(() => {
                finish(reject, new VrcwError('timeout', 'Extension download status timed out'));
            }, 4 * 60 * 60 * 1000);

            function cleanup() {
                clearTimeout(timeout);
                runtime.onMessage.removeListener(onStatus);
            }

            function finish(callback, value) {
                if (settled) return;
                settled = true;
                cleanup();
                callback(value);
            }

            function onStatus(message) {
                if (
                    message?.type !== 'VRCW_DOWNLOAD_STATUS' ||
                    message.requestId !== requestId
                ) return;

                if (message.state === 'complete') {
                    finish(resolve, { state: 'complete' });
                    return;
                }
                if (message.state === 'interrupted') {
                    finish(reject, mapDownloadError({ error: message.error }, asset));
                }
            }

            runtime.onMessage.addListener(onStatus);
            try {
                runtime.sendMessage({
                    type: 'VRCHAT_ASSET_DOWNLOAD',
                    url,
                    filename,
                    requestId,
                    assetKind: asset.kind,
                    entityId: asset.id,
                }, response => {
                    const runtimeError = globalThis.chrome?.runtime?.lastError;
                    if (runtimeError) {
                        finish(reject, new VrcwError('download_failed', runtimeError.message, {
                            details: runtimeError,
                        }));
                        return;
                    }
                    if (!response?.ok) {
                        finish(reject, mapDownloadError(response?.error || response, asset));
                    }
                });
            } catch (error) {
                finish(reject, mapDownloadError(error, asset));
            }
        });
    }

    function downloadNatively(url, filename) {
        clickLink({
            href: url, download: filename, target: '_blank',
            rel: 'noopener noreferrer', referrerPolicy: 'no-referrer',
        });
        return { state: 'opened' };
    }

    // Refusals that say nothing about the file: another way can still work.
    const SETUP_ERRORS = Object.freeze([
        'download_not_enabled', 'download_not_whitelisted', 'download_not_permitted',
    ]);

    async function downloadBundle(entry, asset, platform, onProgress) {
        await verifyDownloadPermission(asset);
        const url = validateDownloadUrl(entry.url);
        const filename = makeFilename(asset, platform, entry);
        if (!gmRequestFunction() && !gmDownloadFunction()) {
            return await downloadInPartsWithExtension(url, filename, onProgress) ||
                downloadWithExtension(url, filename, asset) || downloadNatively(url, filename);
        }

        let setupError = null;
        // For file types that it knows, such as .png, Tampermonkey first asks for
        // one more permission. Pictures are small, so save them from the page.
        if (gmDownloadFunction() && !(asset.kind === 'image' && gmRequestFunction())) {
            try {
                return await downloadWithGM(url, filename, onProgress, asset);
            } catch (error) {
                if (!SETUP_ERRORS.includes(error.code)) throw error;
                setupError = error;
            }
        }
        if (!gmRequestFunction()) throw setupError;
        try {
            return await downloadWithRequest(url, filename, onProgress, asset);
        } catch (error) {
            if (error.code !== 'download_failed' || error.status) throw error;
            // Tampermonkey blocks redirects to hosts it does not know. The
            // browser follows them, but opens the link only right after the
            // click; later, only the Tampermonkey setting helps.
            if (navigator.userActivation?.isActive) return downloadNatively(url, filename);
            throw setupError || error;
        }
    }

    // For each error the user can do something about: a short text and a full one.
    const ERROR_TEXTS = Object.freeze({
        auth: () => [text.loginShort, text.login],
        forbidden: ({ noun }) => [text.accessShort, text.access(noun)],
        client_verification_required: ({ noun, label }) =>
            [text.clientOnlyShort(label), text.clientOnly(noun)],
        not_in_inventory: () => [text.notInInventoryShort, text.notInInventory],
        not_purchased: () => [text.notPurchasedShort, text.notPurchased],
        not_found: () => [text.idNotFound],
        not_image: () => [text.idNotImage],
        rate_limit: () => [text.rate],
        no_packages: ({ noun }) => [text.noPackagesShort, text.noPackages(noun)],
        bundle_url_unavailable: ({ noun, platform, isItem }) => [
            text.bundleUrlHiddenShort(platform),
            text.bundleUrlHidden(noun, platform) + (isItem ? '' : text.uploaderHint),
        ],
        no_platform: ({ noun, platform }) => [text.noPlatformShort(platform), text.noPlatform(noun, platform)],
        wrong_file_type: ({ extension }) => [text.fileTypeShort, text.fileType(extension)],
        download_not_enabled: () => [text.downloadDisabledShort, text.downloadDisabled],
        download_not_whitelisted: ({ extension }) => [text.whitelistShort(extension), text.whitelist(extension)],
        download_not_permitted: () => [text.permissionShort, text.permission],
    });
    const UNEXPECTED_ERROR_TEXTS = Object.freeze({
        timeout: () => [text.timeoutShort, text.timeout],
        network: () => [text.networkShort, text.network],
        unsafe_url: () => [text.unsafeShort, text.unsafe],
        generic: () => [text.generic],
    });

    function humanError(error) {
        const { asset, platform } = error?.details || {};
        const extension = asset?.spec?.extension || 'vrcw';
        const describe = ERROR_TEXTS[error?.code] || UNEXPECTED_ERROR_TEXTS[error?.code] ||
            UNEXPECTED_ERROR_TEXTS.generic;
        const [short, full = short] = describe({
            extension,
            noun: assetNoun(asset),
            label: asset?.spec?.label || extension,
            platform: platformLabel(platform),
            isItem: asset?.spec?.requiresInventory,
        });
        return { short, full };
    }

    function logControlError(error) {
        const isExpected = Object.hasOwn(ERROR_TEXTS, error?.code || '') || error?.code === 'search_failed';
        console[isExpected ? 'info' : 'error']('[VRChat Assets]', error);
    }

    // ------------------------------------------------------------------
    // Controls
    // ------------------------------------------------------------------

    let activeMenuCloser = null;
    let activeMenuTrigger = null;
    let menuSequence = 0;
    // Remember failed preloads, so that a page that keeps re-rendering cannot
    // repeat the same rejected request.
    const preloadFailures = new Map();
    // Cards load their size only once they are actually on screen.
    const cardPreloaders = new WeakMap();
    const cardVisibility = new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            const load = cardPreloaders.get(target);
            if (isIntersecting && load) queuePreload(target, load);
            else preloadQueue.delete(target);
        }
    }, { rootMargin: '200px 0px' });
    const DOWNLOAD_ICON = 'M7 1h2v7.6l2.8-2.8 1.4 1.4L8 12.4 2.8 7.2l1.4-1.4L7 8.6V1zM2 13h12v2H2v-2z';
    // Two sheets of paper, the usual sign for copying.
    const COPY_ICON = 'M5 5h9v10H5zM6.5 6.5v7h6v-7zM2 1h9v2.5H9.5v-1h-6V11H2z';
    const CHECK_ICON = 'M6.2 12.6 1.8 8.2l1.4-1.4 3 3 6.6-6.6 1.4 1.4z';
    // An arrow up and an arrow down, the usual sign for sorting.
    const SORT_ICON = 'M4 2h2v8.2l1.6-1.6L9 10l-4 4-4-4 1.4-1.4L4 10.2zM10 14V5.8L8.4 7.4 7 6l4-4 4 4-1.4 1.4L12 5.8V14z';

    function makeIcon(path) {
        const namespace = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(namespace, 'svg');
        icon.setAttribute('class', 'vrcw-icon');
        icon.setAttribute('viewBox', '0 0 16 16');
        icon.setAttribute('aria-hidden', 'true');
        const shape = document.createElementNS(namespace, 'path');
        shape.setAttribute('d', path);
        icon.appendChild(shape);
        return icon;
    }

    function makeLabel() {
        return make('span', 'vrcw-lbl');
    }

    // Counts down to the end of the rate limit, and shows the time on the clock of the
    // user. onEnd is only called if the message is still in its place by then.
    function makeWait(onEnd) {
        const wait = make('span', 'vrcw-wait');
        make('span', '', wait, text.rate);
        wait.append(' ');
        const left = make('span', '', wait);
        // Nobody wants to hear every second.
        left.setAttribute('aria-live', 'off');
        const until = make('span', 'vrcw-wait-until', wait);
        show();
        return wait;

        function show() {
            const rest = Math.max(0, apiPausedUntil - Date.now());
            left.textContent = text.rateLeft(Math.ceil(rest / 1000));
            until.textContent = text.rateUntil(new Date(apiPausedUntil).toLocaleTimeString());
            setTimeout(() => {
                if (!wait.parentNode) return;
                if (isApiPaused()) show();
                else onEnd();
            }, rest % 1000 || 1000);
        }
    }

    function mustWait(error) {
        return error?.code === 'rate_limit' && isApiPaused();
    }

    function swallow(event) {
        event.preventDefault();
        event.stopPropagation();
    }

    function stopPropagation(event) {
        event.stopPropagation();
    }

    // Typing there must not trigger the keyboard shortcuts of the page.
    function keepKeys(element) {
        for (const type of ['keydown', 'keyup', 'keypress']) element.addEventListener(type, stopPropagation);
    }

    // A field for names and IDs, which nothing should complete or correct.
    function makeInput(className, parent, placeholder, label) {
        const input = make('input', className, parent);
        input.placeholder = placeholder;
        input.setAttribute('aria-label', label);
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('autocapitalize', 'off');
        input.enterKeyHint = 'search';
        return input;
    }

    // onStatus receives 'busy', then 'done' or 'error', for every download.
    function makeControls(asset, { compact = false, placement = 'flow', onStatus = null } = {}) {
        const row = make('div', compact ? 'vrcw-row vrcw-compact' : 'vrcw-row');
        row.lang = text.languageTag;
        row.dataset.assetKind = asset.kind;
        row.dataset.assetId = asset.id;
        row.dataset.placement = placement;
        row.dataset.scriptInstance = INSTANCE_ID;
        row.addEventListener('click', swallow);
        row.addEventListener('mousedown', stopPropagation);
        row.addEventListener('pointerdown', stopPropagation);
        row.addEventListener('keydown', stopPropagation);

        // null follows the newest version; otherwise the chosen version entry.
        let selected = null;
        const platforms = asset.kind !== 'image'
            ? PLATFORMS
            : [IMAGE_PLATFORM, ...(asset.effect ? PLATFORMS : [])];
        // The choice of another platform is for this asset alone.
        let platform = platforms[0].id;
        const versionsByPlatform = new Map();
        const pickerTriggers = [];
        let loadGeneration = 0;
        let onPlatformChange = null;
        let versionTrigger = null;

        function readLocalVersions(platformId) {
            const cached = versionsByPlatform.get(platformId);
            if (!cached || cached.expiresAt <= Date.now()) {
                versionsByPlatform.delete(platformId);
                return null;
            }
            return cached.list;
        }

        function storeLocalVersions(platformId, list, hasHistory = false) {
            versionsByPlatform.set(platformId, {
                list,
                hasHistory,
                expiresAt: Date.now() + CACHE_TTL_MS,
            });
        }

        row.append(makeDownloadButton());
        if (platforms.length > 1) row.append(makePlatformPicker());
        row.append(makeVersionPicker());
        refreshVersionTrigger();
        if (placement === 'detail' || placement === 'panel') {
            void preloadVersions();
        } else {
            cardPreloaders.set(row, preloadVersions);
            cardVisibility.observe(row);
        }
        return row;

        // The searches for public avatars and in the marketplace give no reason
        // for a file that VRChat keeps from this account.
        function explainError(error) {
            return placement === 'search' && asset.kind === 'avatar' &&
                ['not_purchased', 'bundle_url_unavailable'].includes(error?.code)
                ? { short: text.inPreparation, full: text.inPreparation }
                : humanError(error);
        }

        // An emoji can have an effect: its picture and that bundle are two assets.
        function chosenAsset() {
            return asset.effect && platform !== IMAGE_PLATFORM.id ? asset.effect : asset;
        }

        function platformText(id) {
            return id === IMAGE_PLATFORM.id ? text.image : platformLabel(id);
        }

        function selectedEntry(list) {
            return selected || list[0];
        }

        function preloadKey() {
            return `${assetKey(chosenAsset())}:${platform}`;
        }

        function recentPreloadFailure() {
            const failure = preloadFailures.get(preloadKey());
            return failure && failure.expiresAt > Date.now() ? failure : null;
        }

        // Newest version: "Latest 76.3MB". Any other: "v9 · 66.4MB · 2025-04-27".
        function refreshVersionTrigger() {
            const list = readLocalVersions(platform);
            const entry = selected || list?.[0] || null;
            const failure = entry ? null : recentPreloadFailure();
            const description = entry ? describeVersion(entry)
                : failure ? explainError(failure.error).full : text.loading;

            if (!selected) {
                const size = entry
                    ? formatFileSize(entry.sizeBytes) || UNKNOWN_VALUE
                    : failure ? UNKNOWN_VALUE : PENDING_VALUE;
                setTriggerLabel(versionTrigger, [compact ? text.latestShort : text.latest, size], ' ');
            } else {
                // Some places are too narrow for the date; the tooltip has it.
                const values = versionValues(entry);
                const isNarrow = ['overlay', 'panel', 'search'].includes(placement);
                setTriggerLabel(versionTrigger, isNarrow ? values.slice(0, 2) : values);
            }
            versionTrigger.title = description;
            versionTrigger.setAttribute(
                'aria-label',
                `${text.versionPicker}: ${versionTrigger.textContent} (${description})`,
            );
        }

        async function preloadVersions() {
            if (recentPreloadFailure() || readLocalVersions(platform)) {
                cardVisibility.unobserve(row);
                return;
            }
            const requestedPlatform = platform;
            const key = preloadKey();
            try {
                const list = await getVersions(chosenAsset(), requestedPlatform);
                if (!list[0].sizeBytes && isApiPaused()) {
                    // Only the size request was rate-limited; load it again later.
                    versionCache.delete(key);
                    throw new VrcwError('rate_limit', 'Size request was rate-limited');
                }
                storeLocalVersions(requestedPlatform, list);
            } catch (error) {
                console.debug('[VRChat Assets] Version preload skipped:', error);
                if (error?.code === 'rate_limit') {
                    if (row.isConnected) queuePreload(row, preloadVersions);
                    return;
                }
                preloadFailures.set(key, {
                    error,
                    expiresAt: Date.now() + CACHE_TTL_MS,
                });
            }
            cardVisibility.unobserve(row);
            if (requestedPlatform === platform) refreshVersionTrigger();
        }

        function makeDownloadButton() {
            const button = makeButton('vrcw-dl-btn');
            const label = makeLabel();
            label.setAttribute('aria-live', 'polite');
            button.append(makeIcon(DOWNLOAD_ICON), label);
            let statusTimer = null;
            showIdle();

            function showIdle() {
                const { kind, spec } = chosenAsset();
                if (kind === 'image') {
                    label.textContent = text.image;
                    button.title = text.downloadImageTitle(spec.extension);
                } else {
                    label.textContent = compact
                        ? spec.label || spec.extension.toUpperCase()
                        : text.download(spec.extension);
                    button.title = text.downloadTitle(platformLabel(platform), spec.extension);
                }
                button.setAttribute('aria-label', button.title);
            }

            function clearStatusTimer() {
                if (statusTimer) clearTimeout(statusTimer);
                statusTimer = null;
            }

            function setBusy(busy) {
                button.disabled = busy;
                button.setAttribute('aria-busy', String(busy));
                for (const trigger of pickerTriggers) trigger.disabled = busy;
                if (busy) button.dataset.busy = '1';
                else delete button.dataset.busy;
            }

            function reset() {
                clearStatusTimer();
                setBusy(false);
                button.classList.remove('err', 'ok');
                delete row.dataset.error;
                showIdle();
            }

            function showSuccess(message) {
                setBusy(false);
                button.classList.remove('err');
                button.classList.add('ok');
                label.textContent = message;
                statusTimer = setTimeout(reset, 3200);
            }

            function showError(error) {
                setBusy(false);
                button.classList.remove('ok');
                button.classList.add('err');
                const message = explainError(error);
                row.dataset.error = error?.code || 'unknown';
                if (mustWait(error)) {
                    label.replaceChildren(makeWait(reset));
                    button.removeAttribute('aria-label');
                    button.title = message.full;
                    return;
                }
                label.textContent = compact ? message.short : `${message.short} — ${text.menuErrorRetry}`;
                button.title = message.full;
                button.setAttribute('aria-label', `${message.full} ${text.menuErrorRetry}`);
                // On a tile the message takes the place of the version picker.
                if (placement !== 'flow') statusTimer = setTimeout(reset, 8000);
            }

            button.addEventListener('mousedown', stopPropagation);
            button.addEventListener('click', async event => {
                swallow(event);
                if (button.dataset.busy || label.querySelector('.vrcw-wait')) return;

                clearStatusTimer();
                button.classList.remove('err', 'ok');
                const requestedPlatform = platform;
                const requestedAsset = chosenAsset();
                setBusy(true);
                onStatus?.('busy');

                try {
                    label.textContent = text.fetching;
                    let list = readLocalVersions(requestedPlatform);
                    if (!list) {
                        list = await getVersions(requestedAsset, requestedPlatform);
                        storeLocalVersions(requestedPlatform, list);
                        refreshVersionTrigger();
                    }

                    const entry = selectedEntry(list);

                    label.textContent = text.downloading(null);
                    const result = await downloadBundle(
                        entry,
                        requestedAsset,
                        requestedPlatform,
                        percent => {
                            label.textContent = compact ? `${percent}%` : text.downloading(percent);
                        },
                    );

                    if (result.state === 'complete') {
                        showSuccess(text.downloaded(entry.version));
                    } else {
                        showSuccess(text.opened(entry.version));
                    }
                    onStatus?.('done', { ...result, version: entry.version, platform: requestedPlatform });
                } catch (error) {
                    logControlError(error);
                    showError(error);
                    onStatus?.('error', error);
                }
            });

            onPlatformChange = () => {
                // An error belongs to the platform that produced it. Clear it
                // immediately when the user switches platforms so an Android
                // result can never remain painted while the picker says PC
                // (or vice versa).
                reset();
            };
            return button;
        }

        function setTriggerLabel(trigger, values, separator = VALUE_SEPARATOR) {
            // One span per value, so that a narrow card wraps between values:
            // never inside a date, and never leaving a separator on its own line.
            trigger.querySelector('.vrcw-lbl').replaceChildren(
                ...values.flatMap((value, index) => {
                    const isLast = index === values.length - 1;
                    const part = make('span', '', null, isLast ? value : value + separator.trimEnd());
                    return isLast ? [part] : [part, ' '];
                }),
            );
        }

        function makeDropdown({ triggerText, ariaLabel, buildItems }) {
            const picker = make('div', 'vrcw-ver');
            const trigger = makeButton('vrcw-ver-trigger', picker);
            trigger.append(makeLabel());
            setTriggerLabel(trigger, [triggerText]);
            trigger.setAttribute('aria-label', ariaLabel);
            trigger.setAttribute('aria-haspopup', 'menu');
            trigger.setAttribute('aria-expanded', 'false');
            pickerTriggers.push(trigger);

            let menu = null;

            const closeOnOutside = event => {
                if (menu && !menu.contains(event.target) && !trigger.contains(event.target)) close(false);
            };
            const onScroll = event => {
                if (menu && !menu.contains(event.target)) close(false);
            };
            const onResize = () => close(false);

            function open() {
                activeMenuCloser?.(false);
                menu = make('div', 'vrcw-ver-menu', document.body);
                menu.id = `vrcw-menu-${++menuSequence}`;
                menu.lang = text.languageTag;
                menu.setAttribute('role', 'menu');
                menu.addEventListener('click', stopPropagation);
                menu.addEventListener('mousedown', stopPropagation);
                menu.addEventListener('keydown', onMenuKeydown);

                activeMenuCloser = close;
                activeMenuTrigger = trigger;
                trigger.setAttribute('aria-expanded', 'true');
                trigger.setAttribute('aria-controls', menu.id);
                document.addEventListener('click', closeOnOutside, true);
                window.addEventListener('scroll', onScroll, true);
                window.addEventListener('resize', onResize);

                try {
                    buildItems(menu, { showMessage, reposition, close, trigger });
                    reposition();
                } catch (error) {
                    logControlError(error);
                    showMessage(humanError(error).full, true);
                }
            }

            function close(restoreFocus = false) {
                if (!menu) return;
                menu.remove();
                menu = null;
                menuQueue.clear();
                trigger.setAttribute('aria-expanded', 'false');
                trigger.removeAttribute('aria-controls');
                document.removeEventListener('click', closeOnOutside, true);
                window.removeEventListener('scroll', onScroll, true);
                window.removeEventListener('resize', onResize);
                if (activeMenuCloser === close) {
                    activeMenuCloser = null;
                    activeMenuTrigger = null;
                }
                if (restoreFocus && trigger.isConnected) trigger.focus();
            }

            function reposition() {
                if (!menu?.isConnected) return;
                const rect = trigger.getBoundingClientRect();
                const margin = 8;
                const menuWidth = menu.offsetWidth;
                const menuHeight = menu.offsetHeight;
                const left = Math.max(
                    margin,
                    Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - margin),
                );
                let top = rect.bottom + 4;
                if (top + menuHeight > window.innerHeight - margin) {
                    top = Math.max(margin, rect.top - menuHeight - 4);
                }
                menu.style.left = `${left}px`;
                menu.style.top = `${top}px`;
            }

            function showMessage(message, isError = false, retry = null) {
                if (!menu) return;
                menu.textContent = '';
                const className = 'vrcw-ver-msg' + (isError ? ' err' : '');
                const status = retry ? makeButton(className, menu) : make('div', className, menu);
                status.append(message);
                status.setAttribute('role', isError ? 'alert' : 'status');
                if (retry) {
                    status.addEventListener('click', event => {
                        swallow(event);
                        retry();
                    });
                }
                reposition();
            }

            function onMenuKeydown(event) {
                if (!menu) return;
                if (event.key === 'Escape') {
                    swallow(event);
                    close(true);
                    return;
                }

                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                const items = [...menu.querySelectorAll('button:not([disabled])')];
                if (!items.length) return;
                swallow(event);

                const current = items.indexOf(document.activeElement);
                let next = 0;
                if (event.key === 'End') next = items.length - 1;
                else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
                else if (event.key === 'ArrowDown') next = current >= items.length - 1 ? 0 : current + 1;
                items[next].focus();
            }

            trigger.addEventListener('mousedown', stopPropagation);
            trigger.addEventListener('click', event => {
                swallow(event);
                menu ? close(false) : open();
            });
            trigger.addEventListener('keydown', event => {
                if (event.key === 'Escape' && menu) {
                    swallow(event);
                    close(true);
                } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !menu) {
                    swallow(event);
                    open();
                    queueMicrotask(() => menu?.querySelector('button:not([disabled])')?.focus());
                }
            });

            return { picker, trigger, close };
        }

        function makePlatformPicker() {
            const { picker, trigger } = makeDropdown({
                triggerText: platformText(platform),
                ariaLabel: text.platformPicker,
                buildItems(menu, { reposition, close }) {
                    menu.textContent = '';

                    for (const option of platforms) {
                        const className = 'vrcw-ver-item' + (option.id === platform ? ' active' : '');
                        const item = makeButton(className, menu, platformText(option.id));
                        item.setAttribute('role', 'menuitemradio');
                        item.setAttribute('aria-checked', String(option.id === platform));
                        item.addEventListener('click', event => {
                            swallow(event);
                            if (option.id !== platform) {
                                platform = option.id;
                                selected = null;
                                loadGeneration++;
                                setTriggerLabel(trigger, [platformText(platform)]);
                                refreshVersionTrigger();
                                onPlatformChange?.();
                                void preloadVersions();
                            }
                            close(true);
                        });
                    }
                    reposition();
                },
            });
            return picker;
        }

        function makeVersionPicker() {
            let encryptionChecks = null;
            const { picker, trigger } = makeDropdown({
                triggerText: text.latest,
                ariaLabel: text.versionPicker,
                buildItems(menu, helpers) {
                    const cached = readLocalVersions(platform);
                    if (cached) render(cached, menu, helpers);
                    else helpers.showMessage(text.loading);
                    if (!versionsByPlatform.get(platform)?.hasHistory) load(menu, helpers);
                },
            });
            versionTrigger = trigger;
            return picker;

            function addCells(line, values) {
                for (const value of values) make('span', '', line, value);
                return line;
            }

            function describeItem(item, entry, isLatest, unlocked) {
                const description = [
                    describeVersion(entry) + (isLatest ? ` (${text.latest})` : ''),
                    entry.unityVersion && `Unity ${entry.unityVersion}`,
                    unlocked && text.notEncrypted,
                ].filter(Boolean).join(VALUE_SEPARATOR);
                item.title = description;
                item.setAttribute('aria-label', description);
            }

            // Only rows that are scrolled into view are checked.
            function watchEncryption(menu) {
                encryptionChecks?.disconnect();
                menuQueue.clear();
                const checks = new Map();
                encryptionChecks = new IntersectionObserver(rows => {
                    for (const { target, isIntersecting } of rows) {
                        if (!isIntersecting) {
                            menuQueue.delete(target);
                            continue;
                        }
                        queuePreload(target, async () => {
                            if (!target.isConnected) return;
                            encryptionChecks.unobserve(target);
                            await checks.get(target)();
                        }, menuQueue);
                    }
                }, { root: menu });
                return (item, check) => {
                    checks.set(item, check);
                    encryptionChecks.observe(item);
                };
            }

            function render(list, menu, { reposition, close }, retry = null) {
                // The list is drawn again once older versions arrive: keep the
                // reader's scroll position and keyboard focus.
                const { scrollTop } = menu;
                const focusedKey = menu.contains(document.activeElement)
                    ? document.activeElement.dataset.key
                    : null;
                menu.textContent = '';
                addCells(make('div', 'vrcw-ver-head', menu), [...text.versionColumns, ''])
                    .setAttribute('aria-hidden', 'true');

                const watch = watchEncryption(menu);
                const activeKey = versionKey(selectedEntry(list));
                list.forEach((entry, index) => {
                    const isLatest = index === 0;
                    const isActive = versionKey(entry) === activeKey;
                    const item = addCells(makeButton('vrcw-ver-item vrcw-ver-entry', menu), [
                        `v${entry.version}`,
                        formatFileSize(entry.sizeBytes) || UNKNOWN_VALUE,
                        formatVersionDate(entry.createdAt) || UNKNOWN_VALUE,
                        '',
                    ]);
                    item.dataset.key = versionKey(entry);
                    item.classList.toggle('active', isActive);
                    if (isLatest) make('span', 'vrcw-ver-tag', item.firstChild, text.latest);
                    else if (entry.fileId !== list[0].fileId && entry.unityVersion) {
                        // Numbering restarts in another file; its Unity version
                        // tells two entries with the same number apart.
                        const unity = `Unity ${entry.unityVersion.split('.')[0]}`;
                        make('span', 'vrcw-ver-tag vrcw-ver-unity', item.firstChild, unity);
                    }
                    item.setAttribute('role', 'menuitemradio');
                    item.setAttribute('aria-checked', String(isActive));
                    describeItem(item, entry, isLatest, false);
                    // The mark is about bundles; a picture is never encrypted.
                    if (platform !== IMAGE_PLATFORM.id) watch(item, async () => {
                        if (await isUnencrypted(entry) !== true) return;
                        item.lastChild.textContent = UNLOCKED_MARK;
                        describeItem(item, entry, isLatest, true);
                    });
                    item.addEventListener('click', event => {
                        swallow(event);
                        // Choosing the newest keeps following new uploads.
                        selected = isLatest ? null : entry;
                        refreshVersionTrigger();
                        close(true);
                    });
                });

                menu.append(makeFooter(list, retry));
                menu.scrollTop = scrollTop;
                if (focusedKey) {
                    [...menu.querySelectorAll('.vrcw-ver-entry')]
                        .find(item => item.dataset.key === focusedKey)?.focus({ preventScroll: true });
                }
                reposition();
            }

            function makeFooter(list, retry) {
                if (retry) {
                    const foot = makeButton('vrcw-ver-foot', null, text.olderFailed);
                    foot.addEventListener('click', event => {
                        swallow(event);
                        retry();
                    });
                    return foot;
                }
                const foot = make('div', 'vrcw-ver-foot');
                make('span', '', foot, versionsByPlatform.get(platform)?.hasHistory
                    ? text.versionCount(list.length)
                    : text.searchingOlder).setAttribute('role', 'status');
                if (platform !== IMAGE_PLATFORM.id) {
                    make('span', '', foot, `${UNLOCKED_MARK} ${text.notEncrypted}`);
                }
                return foot;
            }

            async function load(menu, helpers) {
                const requestedPlatform = platform;
                const requestedAsset = chosenAsset();
                const generation = ++loadGeneration;
                const isStale = () => generation !== loadGeneration ||
                    requestedPlatform !== platform ||
                    !menu.isConnected;
                try {
                    if (!readLocalVersions(requestedPlatform)) {
                        const list = await getVersions(requestedAsset, requestedPlatform);
                        if (isStale()) return;
                        storeLocalVersions(requestedPlatform, list);
                        refreshVersionTrigger();
                        render(list, menu, helpers);
                    }
                    const { versions, complete } = await getHistory(requestedAsset, requestedPlatform);
                    if (isStale()) return;
                    storeLocalVersions(requestedPlatform, versions, complete);
                    render(versions, menu, helpers, complete ? null : () => {
                        render(versions, menu, helpers);
                        load(menu, helpers);
                    });
                } catch (error) {
                    logControlError(error);
                    if (isStale()) return;
                    const retry = () => {
                        if (!menu.isConnected) return;
                        versionsByPlatform.delete(requestedPlatform);
                        helpers.close(false);
                        trigger.click();
                    };
                    helpers.showMessage(mustWait(error) ? makeWait(retry) : explainError(error).full, true, retry);
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // Placement and SPA lifecycle
    // ------------------------------------------------------------------

    function currentAsset() {
        for (const spec of LINKED_SPECS) {
            const match = location.pathname.match(spec.routePattern);
            if (match) return makeAsset(spec, match[1]);
        }
        return null;
    }

    let assetCountCache = new WeakMap();
    function countAssets(element) {
        const cached = assetCountCache.get(element);
        if (cached != null) return cached;

        const ids = new Set();
        for (const anchor of element.querySelectorAll(ASSET_LINK)) {
            const asset = assetFromValue(anchor.getAttribute('href'));
            if (asset) ids.add(assetKey(asset));
            if (ids.size > 1) break;
        }
        assetCountCache.set(element, ids.size);
        return ids.size;
    }

    function isFramed(element) {
        const computed = getComputedStyle(element);
        const border = Number.parseFloat(computed.borderTopWidth) || 0;
        const outline = Number.parseFloat(computed.outlineWidth) || 0;
        return (border > 0 && computed.borderTopStyle !== 'none') ||
            (outline > 0 && computed.outlineStyle !== 'none');
    }

    function findCard(anchor, asset) {
        const labelledCard = anchor.closest(asset.spec.cardSelector);
        if (labelledCard) {
            let framed = isFramed(labelledCard) ? labelledCard : null;
            if (!framed) {
                let element = anchor.parentElement;
                while (element && element !== labelledCard) {
                    if (isFramed(element)) {
                        framed = element;
                        break;
                    }
                    element = element.parentElement;
                }
            }
            return { card: labelledCard, framed };
        }

        let card = anchor;
        let framed = null;
        while (card.parentElement && card.parentElement !== document.body) {
            if (countAssets(card.parentElement) > 1) break;
            card = card.parentElement;
            if (!framed && isFramed(card)) framed = card;
        }
        return { card, framed };
    }

    function overlayTile(anchor, asset) {
        if (asset.kind === 'avatar') {
            const card = anchor.closest(asset.spec.cardSelector);
            const imageLink = card?.querySelector(
                'a[aria-label="Avatar Image"][href*="/home/avatar/avtr_"]',
            );
            if (imageLink) return imageLink;
        }

        let element = anchor.parentElement;
        while (element && element !== document.body && countAssets(element) <= 1) {
            if (isFramed(element)) return element;
            element = element.parentElement;
        }
        return anchor.parentElement;
    }

    function placeInFlow(card, framed, controls, asset) {
        if (framed) {
            framed.appendChild(controls);
            return;
        }

        const links = [...card.querySelectorAll(asset.spec.linkSelector)];
        const title = links.find(anchor => !anchor.querySelector('img')) || links[0];
        if (title?.parentElement && card.contains(title.parentElement)) {
            title.parentElement.insertAdjacentElement('afterend', controls);
        } else {
            card.appendChild(controls);
        }
    }

    function placeOverlay(tile, controls) {
        if (getComputedStyle(tile).position === 'static') tile.style.position = 'relative';
        controls.classList.add('vrcw-overlay');
        tile.appendChild(controls);
    }

    function useCompactControls(card, framed, asset) {
        if (!framed) return true;
        if (card.getAttribute('aria-label') === asset.spec.cardAriaLabel) return true;
        if (card.closest('[role="dialog"]')) return true;
        const width = card.getBoundingClientRect().width;
        return width > 0 && width < 380;
    }

    // Rows of an earlier copy of the script do not work any more.
    function isRowOf(row, asset) {
        return row.dataset.assetId === asset.id && row.dataset.scriptInstance === INSTANCE_ID;
    }

    let controlHostSequence = 0;
    function controlHostId(container) {
        let id = container.dataset.vrcwControlHost;
        if (!/^vrcw-host-\d+$/.test(id || '')) {
            id = `vrcw-host-${++controlHostSequence}`;
            container.dataset.vrcwControlHost = id;
        }
        return id;
    }

    function reconcileControls(container, asset, placement, compact, create) {
        const hostId = controlHostId(container);
        const existing = [...container.querySelectorAll('.vrcw-row:not(.vrcw-detail)')]
            .filter(row => row.dataset.controlHost === hostId);
        const matching = existing.find(row => isRowOf(row, asset) && row.dataset.placement === placement);

        for (const row of existing) {
            if (row !== matching) row.remove();
        }

        if (matching) {
            matching.classList.toggle('vrcw-compact', compact);
            return matching;
        }
        const controls = create();
        controls.dataset.controlHost = hostId;
        return controls;
    }

    function addToCards(root) {
        const pageAsset = currentAsset();
        root.querySelectorAll(ASSET_LINK).forEach(anchor => {
            const asset = assetFromValue(anchor.getAttribute('href'));
            if (!asset || (pageAsset && assetKey(asset) === assetKey(pageAsset))) return;

            const labelledCard = anchor.closest(asset.spec.cardSelector);
            const avatarOverlay = asset.kind === 'avatar' && labelledCard;
            if (avatarOverlay || getComputedStyle(anchor).position === 'absolute') {
                const tile = overlayTile(anchor, asset);
                if (!tile) return;
                reconcileControls(tile, asset, 'overlay', true, () => {
                    const controls = makeControls(asset, { compact: true, placement: 'overlay' });
                    placeOverlay(tile, controls);
                    return controls;
                });
            } else {
                const { card, framed } = findCard(anchor, asset);
                const hasVisual = labelledCard || card.querySelector(
                    'img, video, [style*="background-image"], [class*="image" i]',
                );
                if (!hasVisual) return;
                const launch = LAUNCH_ROUTE_RE.test(location.pathname);
                const compact = !launch && useCompactControls(card, framed, asset);
                reconcileControls(framed || card, asset, 'flow', compact, () => {
                    const controls = makeControls(asset, { compact, placement: 'flow' });
                    controls.classList.toggle('vrcw-launch', launch);
                    placeInFlow(card, framed, controls, asset);
                    return controls;
                });
            }
        });
    }

    function findDetailTarget(asset) {
        if (asset.kind === 'avatar') {
            const content = document.querySelector('.home-content') || document.querySelector('main');
            if (!content) return null;

            const divider = content.querySelector('hr.tw\\:my-5') || content.querySelector('hr');
            if (divider?.parentElement) {
                return { element: divider.parentElement, after: divider, rank: 3 };
            }

            const infoHeading = [...content.querySelectorAll('h4')]
                .find(heading => /^(?:avatar|listing) info$/i.test(heading.textContent.trim()));
            const before = infoHeading?.parentElement || infoHeading;
            if (before?.parentElement) {
                return { element: before.parentElement, before, rank: 2 };
            }
            return { element: content, rank: 0 };
        }

        const info = document.querySelector(asset.spec.infoSelector);
        if (info?.parentElement) return { element: info.parentElement, rank: 2 };

        // The World Store tab has no info region; use the tab bar instead.
        const tab = document.querySelector(`.home-content a[href$="/${asset.id}/info"]`);
        const tabBar = tab?.parentElement?.parentElement;
        if (tabBar?.parentElement) {
            return { element: tabBar.parentElement, after: tabBar, rank: 1 };
        }
        return null;
    }

    function targetContainsControls(target, controls) {
        if (controls.parentElement !== target.element) return false;
        if (target.after) return target.after.nextElementSibling === controls;
        if (target.before) return target.before.previousElementSibling === controls;
        return true;
    }

    function placeDetailControls(target, controls) {
        if (target.after) {
            target.after.insertAdjacentElement('afterend', controls);
        } else if (target.before) {
            target.element.insertBefore(controls, target.before);
        } else {
            target.element.appendChild(controls);
        }
    }

    function addToDetailPage() {
        const asset = currentAsset();
        const existing = [...document.querySelectorAll('.vrcw-detail')];

        if (!asset) {
            existing.forEach(row => row.remove());
            return;
        }

        const matching = existing.find(row => isRowOf(row, asset));
        existing.forEach(row => {
            if (row !== matching) row.remove();
        });

        const target = findDetailTarget(asset);
        if (!target) return;
        if (matching) {
            const previousRank = Number(matching.dataset.detailTargetRank ?? -1);
            if (target.rank >= previousRank && !targetContainsControls(target, matching)) {
                placeDetailControls(target, matching);
                matching.dataset.detailTargetRank = String(target.rank);
            }
            return;
        }

        const controls = makeControls(asset, { placement: 'detail' });
        controls.classList.add('vrcw-detail');
        controls.dataset.detailTargetRank = String(target.rank);
        placeDetailControls(target, controls);
    }

    const inventoryIndex = new Map();
    const inventoryLoads = new Map();
    const unknownItems = new Set();

    function currentInventory() {
        const match = location.pathname.match(INVENTORY_ROUTE_RE);
        if (!match) return null;
        return {
            type: INVENTORY_TYPES[match[1].toLowerCase()],
            archived: String(match[2] || '').toLowerCase() === 'archived',
        };
    }

    // Returns true once the items are known, and loads them if necessary.
    function ensureInventory(inventory, reload = false) {
        const key = `${inventory.type}:${inventory.archived}`;
        const known = inventoryLoads.get(key);
        if (known?.expiresAt > Date.now() && !(reload && known.isLoaded)) return known.isLoaded;

        const load = { expiresAt: Date.now() + CACHE_TTL_MS, isLoaded: false };
        inventoryLoads.set(key, load);
        fetchInventoryItems(inventory).then(items => {
            indexInventoryItems(inventoryIndex, items);
            load.isLoaded = true;
            scheduleRefresh(0);
        }).catch(error => {
            load.expiresAt = Date.now() + INVENTORY_RETRY_MS;
            logControlError(error);
        });
        return false;
    }

    function makeCaption(className, content) {
        const caption = make('div', `vrcw-caption ${className}`, null, content);
        caption.dataset.scriptInstance = INSTANCE_ID;
        return caption;
    }

    // The ID goes above the picture, the title below it. VRChat writes the title
    // on most pictures itself; only emojis and stickers have none.
    function addCaptions(card, button, asset) {
        card.querySelectorAll(':scope > .vrcw-caption').forEach(caption => caption.remove());
        button.before(makeCaption('vrcw-item-id', asset.id));
        const { name } = asset.inventoryItem;
        if (name && !button.textContent.includes(name)) {
            button.after(makeCaption('vrcw-item-title', name));
        }
    }

    function addToInventory() {
        const inventory = currentInventory();
        if (!inventory) return;
        const isLoaded = ensureInventory(inventory);
        let hasNewItem = false;

        const content = document.querySelector('.home-content') || document.body;
        content.querySelectorAll('button canvas, button img[alt][src]').forEach(picture => {
            const button = picture.closest('button');
            const card = button.parentElement;
            if (!card || button.closest('.vrcw-row')) return;
            const itemId = cardItemId(card);
            const asset = findInventoryAsset(inventoryIndex, {
                itemId,
                imageUrl: picture.getAttribute('src'),
                name: picture.getAttribute('alt'),
            });
            if (!asset) {
                // For example an emoji that was uploaded a moment ago: ask once.
                if (isLoaded && itemId && !unknownItems.has(itemId)) {
                    unknownItems.add(itemId);
                    hasNewItem = true;
                }
                return;
            }
            reconcileControls(card, asset, 'inventory', true, () => {
                const controls = makeControls(asset, { compact: true, placement: 'inventory' });
                controls.classList.add('vrcw-inventory');
                button.after(controls);
                addCaptions(card, button, asset);
                return controls;
            });
        });
        if (hasNewItem) ensureInventory(inventory, true);
    }

    // ------------------------------------------------------------------
    // Search box above the first heading of the inventory, the avatars, and so on
    // ------------------------------------------------------------------

    const COPIED_MS = 2000;
    // VRChat is asked for each text and each hit: wait until the user pauses.
    const listedSearch = (path, source, filters) => ({
        path, filters, messages: source.messages, hasCommunity: source.hasCommunity,
        createCatalog: () => createListedCatalog(source),
        asksForEachText: true, delay: 450, pageSize: 10,
    });
    // filters: the name in the request, its label, and its options, which are
    // [value, label], or [label, options] for a group.
    const SEARCHES = Object.freeze([
        {
            path: SEARCH_PATHS.inventory,
            messages: text.inventorySearch,
            createCatalog,
            filters: [['category', text.categoryLabel, [
                ['', text.allCategories.all], ...namesOf(text.categories, 'emoji', 'sticker'),
                [text.categories.item, [
                    ['item', text.allCategories.item], ...namesOf(text.categories, 'companion', 'prop'),
                ]],
                [text.categories.cosmetic, [
                    ['cosmetic', text.allCategories.cosmetic], ...namesOf(text.categories, ...PUBLISHED_TYPES),
                ]],
                ...namesOf(text.categories, 'accessory'),
            ]]],
            delay: 120,
            pageSize: 30,
            // Reads the rest of the store while the page is open, before a search.
            warm: true,
        },
        listedSearch(SEARCH_PATHS.avatars, PUBLIC_AVATARS),
        listedSearch(SEARCH_PATHS.marketplace, MARKETPLACE, [
            ['category', text.categoryLabel, [['', text.allCategories.all], ...Object.entries(text.styles)]],
            ['owner', text.ownerLabel, Object.entries(text.owners)],
        ]),
        listedSearch(SEARCH_PATHS.worlds, PRIVATE_WORLDS),
    ]);
    const catalogs = new Map();
    let searchBox = null;
    let shownSearch = null;
    // A hit keeps its element, and with it the state of its download.
    const hitElements = new WeakMap();

    function addSearch() {
        const search = SEARCHES.find(({ path }) => path.test(location.pathname)) || null;
        if (search !== shownSearch) {
            searchBox?.remove();
            searchBox = null;
            shownSearch = search;
        }
        if (!search) return;
        const content = document.querySelector('.home-content');
        if (!content || searchBox && content.contains(searchBox)) return;
        let block = content.querySelector('h2');
        while (block && block.parentElement !== content) block = block.parentElement;
        if (!block) return;
        searchBox ||= makeSearchBox(search);
        block.before(searchBox);
    }

    function makeSearchBox(search) {
        const { messages, filters = [] } = search;
        const box = make('div', 'vrcw-search');
        box.lang = text.languageTag;
        box.dataset.scriptInstance = INSTANCE_ID;
        const bar = make('div', 'vrcw-search-bar', box);
        bar.classList.toggle('vrcw-search-wide', filters.length > 1);
        const choices = filters.map(([name, ...rest]) => [name, makeSelect(...rest)]);
        const order = makeSelect(text.orderLabel, Object.entries(text.orders));
        order.parentElement.classList.add('vrcw-search-order');
        order.before(makeIcon(SORT_ICON));
        const input = makeInput('vrcw-search-input', bar, messages.placeholder, messages.label);
        input.type = 'search';
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', 'vrcw-search-list');
        const list = make('div', 'vrcw-search-list', box);
        list.id = 'vrcw-search-list';
        list.hidden = true;
        const hits = make('div', 'vrcw-search-hits', list);
        const more = makeButton('vrcw-search-more', list);
        const foot = make('div', 'vrcw-search-foot', list);
        const status = make('div', 'vrcw-search-status', foot);
        status.setAttribute('role', 'status');
        if (search.hasCommunity && !isFirefoxExtension()) foot.append(makeCommunitySwitch());

        if (!catalogs.has(search)) catalogs.set(search, search.createCatalog());
        const catalog = catalogs.get(search);
        catalog.onChange = render;
        let limit = search.pageSize;
        let timer = null;
        // What VRChat is being asked for, and what went wrong.
        let lookedUp = '';
        let isLookingUp = false;
        let lookUpError = null;

        function render() {
            if (list.hidden) return;
            const view = catalog.view(readRequest());
            const elements = view.hits.map(({ entry, rank }) => {
                if (!hitElements.has(entry)) hitElements.set(entry, makeHit(entry));
                const element = hitElements.get(entry);
                element.classList.toggle('exact', rank === 0);
                return element;
            });
            if (elements.length !== hits.children.length ||
                elements.some((element, index) => element !== hits.children[index])) placeHits(elements);
            more.hidden = !view.more;
            more.textContent = view.more || '';

            const { error: listError, progress } = catalog;
            const hitError = lookUpError || !elements.length && view.error;
            // Only a problem with the connection says more than that the list is missing.
            const isUnnamed = listError ? !CONNECTION_ERRORS.includes(listError.code)
                : ['http', 'search_failed'].includes(hitError?.code);
            const error = isUnnamed ? messages.failed
                : (listError || hitError) && humanError(listError || hitError).full;
            const isBusy = catalog.isLoading || isLookingUp || view.isBusy;
            const hasToWait = isApiPaused() && (isBusy || progress) || mustWait(listError || hitError);
            status.classList.toggle('err', Boolean(error) && !hasToWait);
            status.textContent = [
                !hasToWait && error,
                elements.length ? view.count : !error && !isBusy && !hasToWait && view.nothing,
                !hasToWait && (isBusy ? text.loading
                    : progress && text.searchProgress(progress.done, progress.total)),
                view.note,
            ].filter(Boolean).join(VALUE_SEPARATOR);
            if (hasToWait) status.append(makeWait(goOn));
        }

        // The rate limit is over.
        function goOn() {
            if (list.hidden || !box.isConnected) return;
            if (lookUpError) lookedUp = '';
            void catalog.loadLists();
            startSearch();
        }

        // New hits can belong above those that the user has scrolled to: these stay in view.
        function placeHits(elements) {
            const { scrollTop } = list;
            const first = scrollTop > 0 && [...hits.children]
                .find(({ offsetTop, offsetHeight }) => offsetTop + offsetHeight > scrollTop);
            const distance = first && first.offsetTop - scrollTop;
            // Moving an element takes the focus away from it.
            const { activeElement } = document;
            const wanted = new Set(elements);
            for (const element of [...hits.children]) {
                if (!wanted.has(element)) element.remove();
            }
            elements.forEach((element, index) => {
                if (hits.children[index] !== element) hits.insertBefore(element, hits.children[index] || null);
            });
            if (hits.contains(activeElement)) activeElement.focus({ preventScroll: true });
            if (first && hits.contains(first)) list.scrollTop = first.offsetTop - distance;
        }

        async function lookUp() {
            const request = readRequest();
            const key = JSON.stringify({ ...request, limit: 0 });
            if (key === lookedUp) return;
            lookedUp = key;
            lookUpError = null;
            isLookingUp = true;
            render();
            try {
                await catalog.lookUp(request);
            } catch (error) {
                logControlError(error);
                if (key === lookedUp) lookUpError = error;
            }
            if (key !== lookedUp) return;
            isLookingUp = false;
            render();
        }

        function setOpen(isOpen) {
            list.hidden = !isOpen;
            input.setAttribute('aria-expanded', String(isOpen));
            const method = isOpen ? 'addEventListener' : 'removeEventListener';
            document[method]('click', closeFromOutside, true);
            document[method]('focusin', closeFromOutside, true);
        }

        function closeFromOutside({ target, isTrusted }) {
            // A download can be saved with a click that the script makes itself.
            if (!isTrusted) return;
            // The menus of the hits are outside of the box.
            const isInside = box.contains(target) || target.closest?.('.vrcw-ver-menu');
            if (!box.isConnected || !isInside) setOpen(false);
        }

        // A filter or an order is enough to look through the items.
        function isSearching() {
            return Boolean(input.value.trim()) || order.value !== 'match' ||
                choices.some(([, select]) => select.value);
        }

        function readRequest() {
            const chosen = choices.map(([name, select]) => [name, select.value]);
            return { ...Object.fromEntries(chosen), value: input.value.trim(), order: order.value, limit };
        }

        function work() {
            // The search of the inventory reads on while the page is open, before
            // anything is looked for, so that everything is at hand later on.
            const wanted = () => box.isConnected && !disposed &&
                (Boolean(search.warm) || !list.hidden && isSearching());
            void catalog.work(readRequest, wanted);
        }

        function startSearch() {
            setOpen(isSearching());
            if (list.hidden) return;
            render();
            void lookUp();
            work();
        }

        function searchAnew() {
            limit = search.pageSize;
            list.scrollTop = 0;
            startSearch();
        }

        input.addEventListener('focus', () => {
            void catalog.loadLists();
            startSearch();
        });
        input.addEventListener('click', startSearch);
        function searchSoon({ isComposing = false } = {}) {
            clearTimeout(timer);
            // Text that an input method still converts is no search for VRChat.
            if (isComposing && search.asksForEachText) return;
            timer = setTimeout(searchAnew, search.delay);
        }

        input.addEventListener('input', searchSoon);
        input.addEventListener('compositionend', () => searchSoon());
        for (const select of [order, ...choices.map(([, choice]) => choice)]) {
            select.addEventListener('change', () => {
                select.parentElement.classList.toggle('chosen', select.selectedIndex > 0);
                searchAnew();
            });
        }
        function showMore() {
            limit += search.pageSize;
            render();
            work();
        }

        // Scrolling to the end of the hits shows the next ones.
        const endObserver = new IntersectionObserver(changes => {
            if (!changes.at(-1).isIntersecting) return;
            showMore();
            // Reports again, even if the end is still in view.
            endObserver.unobserve(more);
            endObserver.observe(more);
        }, { root: list, rootMargin: '0px 0px 100px 0px' });
        endObserver.observe(more);
        more.addEventListener('click', () => {
            const next = hits.children.length;
            showMore();
            const hit = hits.children[next] || hits.lastElementChild;
            hit?.querySelector('.vrcw-dl-btn').focus({ preventScroll: true });
        });
        // The controls of a hit keep their key events to themselves: listen first.
        box.addEventListener('keydown', event => {
            if (event.isComposing || event.keyCode === 229) return;
            // An open menu of a hit closes first.
            if (event.key === 'Escape' && !list.hidden && !activeMenuCloser) {
                event.preventDefault();
                input.focus();
                setOpen(false);
            } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
                // Between the field and the download buttons.
                const stops = [input, ...hits.querySelectorAll('.vrcw-dl-btn')];
                const position = stops.indexOf(event.target);
                if (position < 0) return;
                event.preventDefault();
                if (list.hidden) startSearch();
                stops[position + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
            }
        }, true);
        keepKeys(box);
        if (search.warm) work();
        return box;

        function makeSelect(label, options) {
            const frame = make('div', 'vrcw-search-pick', bar);
            const select = make('select', '', frame);
            select.title = label;
            select.setAttribute('aria-label', label);
            (function add(entries, parent) {
                for (const [value, content] of entries) {
                    if (Array.isArray(content)) {
                        const group = make('optgroup', '', parent);
                        group.label = value;
                        add(content, group);
                    } else {
                        make('option', '', parent, content).value = value;
                    }
                }
            })(options, select);
            return select;
        }

        // Says what is sent to whom, right where the user switches it on.
        function makeCommunitySwitch() {
            const label = make('label', 'vrcw-search-community');
            const toggle = make('input', '', label);
            toggle.type = 'checkbox';
            toggle.checked = isCommunityWanted();
            make('span', '', label, text.communitySearch);
            toggle.addEventListener('change', () => {
                writeStorage(COMMUNITY_KEY, toggle.checked ? 'on' : '');
                catalog.forgetSearches();
                lookedUp = '';
                searchAnew();
            });
            return label;
        }

        function makeHit(entry) {
            const hit = make('div', 'vrcw-hit');
            const frame = make('div', 'vrcw-hit-picture', hit);
            showIcon(frame, entry);
            const about = make('div', 'vrcw-hit-text', hit);
            const head = make('div', 'vrcw-hit-head', about);
            make('span', 'vrcw-hit-title', head, entry.name);
            for (const label of entry.labels) make('span', 'vrcw-hit-tag', head, label);
            make('span', 'vrcw-hit-tag vrcw-hit-exact', head, text.exactMatch);
            const line = make('div', 'vrcw-hit-id', about);
            const address = make(entry.url ? 'a' : 'span', 'vrcw-item-id', line, entry.url || entry.id);
            if (entry.url) {
                address.href = entry.url;
                address.target = '_blank';
                address.rel = 'noopener';
            }
            line.append(makeCopyButton(address, entry.url ? text.copyUrl : text.copyId));
            if (entry.tags.length) {
                const tags = `${text.tags}: ${entry.tags.join(', ')}`;
                make('div', 'vrcw-hit-tags', about, tags).title = tags;
            }
            hit.append(makeControls(entry.asset, { compact: true, placement: 'search' }));
            return hit;
        }

        function showIcon(frame, { pictures, columns = 1 }) {
            const [first, ...others] = pictures;
            if (!first) {
                frame.textContent = text.noImage;
                return;
            }
            const picture = make('img', '');
            picture.alt = '';
            picture.loading = 'lazy';
            // Shows only the first picture of an animation.
            picture.style.width = picture.style.height = `${columns * 100}%`;
            picture.addEventListener('error', () => {
                frame.replaceChildren();
                showIcon(frame, { pictures: others, columns });
            });
            picture.src = first;
            frame.append(picture);
        }

        function makeCopyButton(source, label) {
            const button = makeButton('vrcw-hit-copy');
            let timer = null;
            const show = isCopied => {
                button.replaceChildren(makeIcon(isCopied ? CHECK_ICON : COPY_ICON));
                button.classList.toggle('ok', isCopied);
                button.title = isCopied ? text.copied : label;
                button.setAttribute('aria-label', button.title);
            };
            show(false);
            button.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(source.textContent);
                    show(true);
                    clearTimeout(timer);
                    timer = setTimeout(show, COPIED_MS, false);
                } catch (error) {
                    // Without permission: select the text, so that Ctrl+C copies it.
                    console.debug('[VRChat Assets] Clipboard unavailable:', error);
                    getSelection().selectAllChildren(source);
                }
            });
            return button;
        }
    }

    // ------------------------------------------------------------------
    // Menu on the left: a link to VRChat's page for redeeming codes
    // ------------------------------------------------------------------

    const REDEEM_PATH = '/home/redeem';
    // VRChat has no icon for that page. This is the one it uses for gifts:
    // Font Awesome Free 6, https://fontawesome.com, license CC BY 4.0.
    const GIFT_ICON = 'M190.5 68.8L225.3 128l-1.3 0-72 0c-22.1 0-40-17.9-40-40s17.9-40 40-40l2.2 0c14.9 0 28.8 7.9 36.3 20.' +
        '8zM64 88c0 14.4 3.5 28 9.6 40L32 128c-17.7 0-32 14.3-32 32l0 64c0 17.7 14.3 32 32 32l448 0c17.7 0 32' +
        '-14.3 32-32l0-64c0-17.7-14.3-32-32-32l-41.6 0c6.1-12 9.6-25.6 9.6-40c0-48.6-39.4-88-88-88l-2.2 0c-31' +
        '.9 0-61.5 16.9-77.7 44.4L256 85.5l-24.1-41C215.7 16.9 186.1 0 154.2 0L152 0C103.4 0 64 39.4 64 88zm3' +
        '36 0c0 22.1-17.9 40-40 40l-72 0-1.3 0 34.8-59.2C329.1 55.9 342.9 48 357.8 48l2.2 0c22.1 0 40 17.9 40' +
        ' 40zM32 288l0 176c0 26.5 21.5 48 48 48l144 0 0-224L32 288zM288 512l144 0c26.5 0 48-21.5 48-48l0-176-' +
        '192 0 0 224z';

    // Opens a page of the site as its own links do, without loading it anew:
    // the router of the site reads the address after a popstate event.
    function openPage(path) {
        if (location.pathname === path) return;
        history.pushState(null, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
    }

    function addRedeemLink() {
        const menu = document.querySelector('.leftbar');
        const helpDesk = menu?.querySelector('a[href^="https://help.vrchat.com"]');
        // Nothing to do either if VRChat adds such a link itself.
        if (!helpDesk || menu.querySelector(`a[href="${REDEEM_PATH}"]`)) return;

        // A copy of another link looks like the rest of the menu.
        const link = (menu.querySelector('a[href="/home/help-articles"]') || helpDesk).cloneNode(true);
        const icon = link.querySelector('svg');
        const shape = icon?.querySelector('path');
        const label = link.querySelector('div');
        if (!shape || !label) return;
        icon.setAttribute('viewBox', '0 0 512 512');
        icon.setAttribute('data-icon', 'gift');
        shape.setAttribute('d', GIFT_ICON);
        label.textContent = 'Redeem';
        link.title = 'redeem';
        link.href = REDEEM_PATH;
        link.removeAttribute('target');
        link.classList.add('vrcw-redeem');
        link.dataset.scriptInstance = INSTANCE_ID;
        link.addEventListener('click', event => {
            // Other clicks open a new tab or window.
            if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            openPage(REDEEM_PATH);
            // On narrow screens, the menu lies over the page until it is closed.
            if (menu.matches('.leftOpen')) document.querySelector('.left-nav > button')?.click();
        });
        helpDesk.after(link);
    }

    // ------------------------------------------------------------------
    // Bottom right corner: news, finished downloads, and the ID field
    // ------------------------------------------------------------------

    const TOAST_MS = 6000;
    let dock = null;
    let idPanel = null;

    function getDock() {
        if (!dock) {
            dock = make('div', 'vrcw-dock');
            dock.lang = text.languageTag;
            dock.dataset.scriptInstance = INSTANCE_ID;
            keepKeys(dock);
        }
        if (!dock.isConnected) document.body.appendChild(dock);
        return dock;
    }

    function showToast(title, detail) {
        // A download can outlast this copy of the script.
        if (disposed) return;
        dock?.querySelector('.vrcw-toast')?.remove();
        const toast = make('div', 'vrcw-toast', getDock());
        toast.setAttribute('role', 'status');
        make('div', 'vrcw-toast-title', toast, title);
        make('div', '', toast, detail);
        // The time only counts while the message can be read: it is hidden as
        // long as the friends list is open.
        let remaining = TOAST_MS;
        const timer = setInterval(() => {
            if (getComputedStyle(toast).visibility === 'hidden') return;
            remaining -= 500;
            if (remaining > 0) return;
            clearInterval(timer);
            toast.remove();
        }, 500);
    }

    async function loadPicture(urls) {
        for (const url of urls) {
            const picture = make('img', '');
            const isLoaded = await new Promise(resolve => {
                picture.addEventListener('load', () => resolve(true));
                picture.addEventListener('error', () => resolve(false));
                picture.src = url;
            });
            if (isLoaded) return picture;
        }
        return null;
    }

    function updateIdPanel() {
        const isWanted = ID_ROUTE_RE.test(location.pathname);
        if (isWanted) idPanel ||= makeIdPanel();
        if (idPanel) idPanel.hidden = !isWanted;
        if (isWanted && !idPanel.isConnected) getDock().append(idPanel);
    }

    // Enter an ID, look at the picture, download, and start again.
    function makeIdPanel() {
        const panel = make('div', 'vrcw-id');
        // Only on narrow screens: opens and closes the drawer.
        const toggle = makeButton('vrcw-id-toggle', panel);
        const box = make('div', 'vrcw-id-box', panel);
        const message = make('div', 'vrcw-id-msg', box);
        message.setAttribute('role', 'status');
        const input = makeInput('vrcw-id-input', box, text.idPlaceholder, text.idLabel);
        input.type = 'text';
        input.title = text.idLabel;
        input.inputMode = 'url';
        toggle.title = text.idLabel;
        toggle.setAttribute('aria-label', text.idLabel);
        toggle.setAttribute('aria-expanded', 'false');
        const toggleLabel = makeLabel();
        toggleLabel.textContent = 'ID';
        toggle.append(makeIcon(DOWNLOAD_ICON), toggleLabel);
        toggle.addEventListener('click', () => {
            const isOpen = panel.classList.toggle('open');
            toggle.setAttribute('aria-expanded', String(isOpen));
            if (isOpen) input.focus({ preventScroll: true });
        });

        let result = null;
        // Rises with every new search, so that a late answer is ignored.
        let search = 0;

        function showMessage(content, isError = false) {
            message.replaceChildren(content);
            message.classList.toggle('err', isError);
        }

        function showError(error) {
            showMessage(mustWait(error) ? makeWait(() => showMessage('')) : humanError(error).full, true);
        }

        function clearResult() {
            search++;
            result?.remove();
            result = null;
            showMessage('');
        }

        function setBusy(isBusy) {
            input.readOnly = isBusy;
            const close = result?.querySelector('.vrcw-id-close');
            if (close) close.disabled = isBusy;
        }

        function startAgain() {
            // Leave the focus where it is if the user has moved on.
            const { activeElement } = document;
            const isHere = !activeElement || activeElement === document.body ||
                panel.contains(activeElement);
            clearResult();
            input.value = '';
            if (isHere) input.focus();
        }

        function showResult({ asset, name, pictures }) {
            result = make('div', 'vrcw-id-result');
            const frame = make('div', 'vrcw-id-picture', null, text.loading);
            const title = makeCaption('vrcw-item-title', name);
            const close = makeButton('vrcw-id-close', null, '×');
            close.title = text.close;
            close.setAttribute('aria-label', text.close);
            close.addEventListener('click', startAgain);
            result.append(makeCaption('vrcw-item-id', asset.id), close, frame, title, makeControls(asset, {
                compact: true,
                placement: 'panel',
                onStatus(status, detail) {
                    setBusy(status === 'busy');
                    if (status === 'error') showError(detail);
                    else showMessage('');
                    if (status !== 'done') return;
                    const { state, version, platform } = detail;
                    showToast(
                        state === 'complete' ? text.downloadComplete : text.opened(version),
                        [
                            title.textContent || asset.id,
                            platform === IMAGE_PLATFORM.id ? text.image : platformLabel(platform),
                            `v${version}`,
                        ].join(VALUE_SEPARATOR),
                    );
                    startAgain();
                },
            }));
            box.prepend(result);
            void showPicture(frame, title, asset, pictures);
        }

        async function showPicture(frame, title, asset, pictures) {
            const lookUp = () => findInventoryItem(asset).catch(error => {
                console.debug('[VRChat Assets] Item not found in the inventory:', error);
                return { name: '', pictures: [] };
            });
            if (!title.textContent) {
                void lookUp().then(({ name }) => { title.textContent = name; });
            }
            let picture = await loadPicture(pictures);
            if (!picture && frame.isConnected) {
                picture = await loadPicture((await lookUp()).pictures);
            }
            // The title is right below.
            if (picture) picture.alt = '';
            frame.replaceChildren(picture || text.noImage);
        }

        async function submit() {
            if (input.readOnly || !input.value) return;
            clearResult();
            const asset = assetFromId(input.value);
            if (!asset) {
                showMessage(text.idInvalid, true);
                return;
            }
            const current = search;
            showMessage(text.loading);
            try {
                const found = await lookUpAsset(asset);
                if (found.isUnconfirmed && !await loadPicture(found.pictures)) {
                    throw mapLookupError({ status: 404 }, asset);
                }
                if (current !== search) return;
                showMessage('');
                showResult(found);
            } catch (error) {
                logControlError(error);
                if (current === search) showError(error);
            }
        }

        // Runs after every change, but not while an input method (IME) is still
        // composing: its text is only final afterwards.
        function onInput(event) {
            if (event.isComposing) return;
            clearResult();
            const { value, selectionStart } = input;
            const clean = halfWidthOnly(value);
            if (clean === value) return;
            const caret = halfWidthOnly(value.slice(0, selectionStart)).length;
            input.value = clean;
            input.setSelectionRange(caret, caret);
            // Spaces around a pasted ID are no mistake.
            if (/[^\s\x21-\x7e]/.test(value)) showMessage(text.idHalfWidth, true);
        }

        input.addEventListener('input', onInput);
        input.addEventListener('compositionend', () => onInput({}));
        input.addEventListener('keydown', event => {
            // Enter also confirms the text of an input method.
            if (event.isComposing || event.keyCode === 229) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                void submit();
            } else if (event.key === 'Escape' && !input.readOnly) {
                startAgain();
            }
        });
        return panel;
    }

    // ------------------------------------------------------------------
    // News after an update, and the offer of a new version
    // ------------------------------------------------------------------

    const APP_NAME = 'VRChat Asset Downloader';
    let updateTimer = null;
    let lastUpdateCheck = 0;
    let offeredVersion = null;

    function showPanel({ title, changes = [], note = '', actions }) {
        dock?.querySelector('.vrcw-news')?.remove();
        const panel = make('div', 'vrcw-news');
        panel.setAttribute('role', 'status');
        make('div', 'vrcw-news-app', panel, APP_NAME);
        make('div', 'vrcw-news-title', panel, title);
        if (note) make('p', '', panel, note);
        if (changes.length) {
            const list = make('ul', '', panel);
            for (const change of changes) make('li', '', list, change);
        }
        const buttons = make('div', 'vrcw-news-actions', panel);
        for (const [label, action] of actions) {
            makeButton('', buttons, label).addEventListener('click', () => {
                panel.remove();
                action?.();
            });
        }
        getDock().prepend(panel);
    }

    function announceUpdate(news) {
        if (!news) return;
        showPanel({ ...news, actions: [[text.close]] });
        if (typeof GM_notification === 'function') {
            GM_notification({
                title: `${APP_NAME}: ${news.title}`,
                text: news.changes.map(change => `・${change}`).join('\n'),
                tag: 'vrcw-update',
                silent: true,
                timeout: 20000,
            });
        }
    }

    // Tampermonkey shows its confirmation in a tab of its own. The new version
    // runs from the next time the page loads, so reload when the user returns.
    function installWithTampermonkey() {
        window.open(UPDATE_URL, '_blank', 'noopener');
        const reload = () => {
            if (document.hidden) return;
            document.removeEventListener('visibilitychange', reload);
            if (!disposed && !document.querySelector('.vrcw-dl-btn[data-busy]')) location.reload();
        };
        document.addEventListener('visibilitychange', reload);
    }

    function offerUpdate(version) {
        if (offeredVersion === version || !isUpdateWanted(version)) return;
        offeredVersion = version;
        const isTampermonkey = Boolean(gmRequestFunction());
        const isFirefox = extensionRuntime()?.getURL('').startsWith('moz-extension:');
        showPanel({
            title: text.updateAvailable(version),
            note: isTampermonkey
                ? text.updateWithTampermonkey
                : (isFirefox ? text.updateWithFirefox : text.updateWithExtension),
            actions: [
                [text.later, () => postponeUpdate(version)],
                [text.update, () => {
                    if (isTampermonkey) installWithTampermonkey();
                    else askExtension({ type: 'VRCHAT_ASSET_UPDATE_PAGE' }).catch(logControlError);
                }],
            ],
        });
    }

    async function checkForUpdate() {
        if (disposed || document.hidden || Date.now() - lastUpdateCheck < UPDATE_CHECK_MS) return;
        lastUpdateCheck = Date.now();
        try {
            const { version, updatedFrom } = await findUpdate();
            if (disposed) return;
            if (updatedFrom) announceUpdate(updateNews(updatedFrom));
            offerUpdate(version);
        } catch (error) {
            // The next check comes in a few minutes.
            console.debug('[VRChat Assets] Update check failed:', error);
        }
    }

    let observer = null;
    let refreshTimer = null;
    let disposed = false;

    function observePage() {
        if (disposed || !document.body) return;
        observer?.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['href', 'data-scrollkey', 'aria-label'],
        });
    }

    function refreshNow() {
        if (disposed) return;
        observer?.disconnect();
        try {
            if (activeMenuTrigger && !activeMenuTrigger.isConnected) {
                activeMenuCloser?.(false);
            }
            assetCountCache = new WeakMap();
            addToCards(document);
            addToDetailPage();
            addToInventory();
            addSearch();
            addRedeemLink();
            updateIdPanel();
        } finally {
            observePage();
        }
    }

    function scheduleRefresh(delay = 90) {
        if (disposed) return;
        if (refreshTimer) clearTimeout(refreshTimer);
        refreshTimer = setTimeout(() => {
            refreshTimer = null;
            refreshNow();
        }, delay);
    }

    observer = new MutationObserver(mutations => {
        const relevant = mutations.some(mutation => {
            const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement;
            return !target?.closest('.vrcw-row, .vrcw-ver-menu, .vrcw-dock, .vrcw-search');
        });
        if (relevant) scheduleRefresh();
    });

    let lastObservedUrl = location.href;
    function detectLocationChange() {
        if (location.href === lastObservedUrl) return;
        lastObservedUrl = location.href;
        scheduleRefresh(0);
    }

    const locationTimer = setInterval(detectLocationChange, 500);
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;
    const pushStateWrapper = function (...args) {
        const result = originalPushState.apply(this, args);
        detectLocationChange();
        return result;
    };
    const replaceStateWrapper = function (...args) {
        const result = originalReplaceState.apply(this, args);
        detectLocationChange();
        return result;
    };
    history.pushState = pushStateWrapper;
    history.replaceState = replaceStateWrapper;

    window.addEventListener('popstate', detectLocationChange);
    window.addEventListener('hashchange', detectLocationChange);

    function dispose() {
        disposed = true;
        observer?.disconnect();
        activeMenuCloser?.(false);
        cardVisibility.disconnect();
        preloadQueue.clear();
        menuQueue.clear();
        clearTimeout(preloadTimer);
        if (refreshTimer) clearTimeout(refreshTimer);
        clearInterval(locationTimer);
        clearInterval(updateTimer);
        document.removeEventListener('visibilitychange', checkForUpdate);
        window.removeEventListener('popstate', detectLocationChange);
        window.removeEventListener('hashchange', detectLocationChange);
        if (history.pushState === pushStateWrapper) history.pushState = originalPushState;
        if (history.replaceState === replaceStateWrapper) history.replaceState = originalReplaceState;
        const added = '.vrcw-row, .vrcw-caption, .vrcw-search, .vrcw-redeem, .vrcw-dock';
        document.querySelectorAll(added).forEach(row => {
            if (row.dataset.scriptInstance === INSTANCE_ID) row.remove();
        });
    }
    document.addEventListener(DISPOSE_EVENT, dispose, { once: true });

    function start() {
        refreshNow();
        announceUpdate(takeUpdateNews());
        checkForUpdate();
        updateTimer = setInterval(checkForUpdate, UPDATE_CHECK_MS);
        document.addEventListener('visibilitychange', checkForUpdate);
    }

    if (document.body) {
        start();
    } else {
        window.addEventListener('DOMContentLoaded', start, { once: true });
    }
})();
