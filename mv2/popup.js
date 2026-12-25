'use strict';

// popup.html already contains the English text.
messagesPromise.then(localizePage).catch(error => console.error('[VRChat Assets]', error));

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
