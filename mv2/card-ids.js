'use strict';

// Generated from src/card-ids.js.
const script = document.createElement('script');
script.textContent = "'use strict';\n\n// Runs in the page itself (world: MAIN), because content scripts cannot see the\n// properties that the site's own code sets on its elements. It does one thing:\n// when the content script asks for an inventory card, it writes the ID of that\n// card's item to an attribute. The answer is only used to find the item in the\n// account's own inventory, so a wrong one leads nowhere.\n// Keep in step with readCardItemId in vrcwDownloader.user.js.\ndocument.addEventListener('vrcw-downloader:identify', ({ target }) => {\n    if (!(target instanceof Element)) return;\n    const property = Object.keys(target).find(name => name.startsWith('__reactFiber$'));\n    let node = property && target[property];\n    for (let depth = 0; node && depth < 4; depth++, node = node.return) {\n        if (/^invt?_[0-9a-f-]{36}$/i.test(node.key)) {\n            target.setAttribute('data-vrcw-item', node.key);\n            return;\n        }\n    }\n});\n";
document.documentElement.append(script);
script.remove();
