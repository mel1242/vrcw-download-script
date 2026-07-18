'use strict';

const manifest = chrome.runtime.getManifest();
document.getElementById('version').textContent = `Versión ${manifest.version}`;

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
