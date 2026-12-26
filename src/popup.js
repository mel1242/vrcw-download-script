'use strict';

// popup.html already contains the English text.
messagesPromise.then(localizePage).catch(error => console.error('[VRChat Assets]', error));

document.getElementById('version').textContent = chrome.runtime.getManifest().version;

// The other browsers can do this themselves ("Parallel downloading" in their flags).
if (chrome.runtime.getURL('').startsWith('moz-extension:')) {
    const parallel = document.getElementById('parallelDownloads');
    chrome.storage.local.get('parallelDownloads').then(({ parallelDownloads }) => {
        parallel.checked = parallelDownloads === true;
        document.getElementById('parallel').hidden = false;
    }).catch(error => console.error('[VRChat Assets]', error));
    parallel.addEventListener('change', () => {
        void chrome.storage.local.set({ parallelDownloads: parallel.checked });
    });
}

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
