'use strict';

// Shared by the extension's own pages.

// Folder in _locales for each supported language.
const LOCALE_FOLDERS = { en: 'en', ja: 'ja', zh: 'zh_CN', ru: 'ru' };

// Same rule as the controls on the website: the first of the browser's
// preferred languages that has a translation.
const localeFolder = LOCALE_FOLDERS[navigator.languages
    .map(language => language.toLowerCase().split('-')[0])
    .find(language => Object.hasOwn(LOCALE_FOLDERS, language)) || 'en'];

const messagesPromise = fetch(chrome.runtime.getURL(`_locales/${localeFolder}/messages.json`))
    .then(response => response.json());

function localizePage(messages) {
    document.documentElement.lang = localeFolder.replace('_', '-');
    for (const element of document.querySelectorAll('[data-i18n]')) {
        element.textContent = messages[element.dataset.i18n].message;
    }
}
