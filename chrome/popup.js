'use strict';

// Folder in _locales for each supported language.
const LOCALE_FOLDERS = { en: 'en', ja: 'ja', zh: 'zh_CN', ru: 'ru' };

// Same rule as the controls on the website: the first of the browser's
// preferred languages that has a translation.
const locale = navigator.languages
    .map(language => language.toLowerCase().split('-')[0])
    .find(language => Object.hasOwn(LOCALE_FOLDERS, language)) || 'en';

async function localize() {
    const folder = LOCALE_FOLDERS[locale];
    const response = await fetch(chrome.runtime.getURL(`_locales/${folder}/messages.json`));
    const messages = await response.json();
    document.documentElement.lang = folder.replace('_', '-');
    for (const element of document.querySelectorAll('[data-i18n]')) {
        element.textContent = messages[element.dataset.i18n].message;
    }
}

// popup.html already contains the English text.
if (locale !== 'en') localize().catch(error => console.error('[VRChat Assets]', error));

document.getElementById('version').textContent = chrome.runtime.getManifest().version;

function openVrchat(url) {
    chrome.tabs.create({ url });
    window.close();
}

document.getElementById('openWorlds').addEventListener('click', () => {
    openVrchat('https://vrchat.com/home/worlds');
});

document.getElementById('openAvatars').addEventListener('click', () => {
    openVrchat('https://vrchat.com/home/favorites/avatar/avatars1');
});

document.getElementById('openInventory').addEventListener('click', () => {
    openVrchat('https://vrchat.com/home/inventory/items');
});
