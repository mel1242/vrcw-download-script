'use strict';

// Runs in the page itself (world: MAIN), because content scripts cannot see the
// properties that the site's own code sets on its elements. It does one thing:
// when the content script asks for an inventory card, it writes the ID of that
// card's item to an attribute. The answer is only used to find the item in the
// account's own inventory, so a wrong one leads nowhere.
// Keep in step with readCardItemId in vrcwDownloader.user.js.
document.addEventListener('vrcw-downloader:identify', ({ target }) => {
    if (!(target instanceof Element)) return;
    const property = Object.keys(target).find(name => name.startsWith('__reactFiber$'));
    let node = property && target[property];
    for (let depth = 0; node && depth < 4; depth++, node = node.return) {
        if (/^invt?_[0-9a-f-]{36}$/i.test(node.key)) {
            target.setAttribute('data-vrcw-item', node.key);
            return;
        }
    }
});
