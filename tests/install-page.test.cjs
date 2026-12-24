'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const docs = path.join(__dirname, '..', 'docs');
const html = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
const script = fs.readFileSync(path.join(docs, 'install.js'), 'utf8');
const userscript = fs.readFileSync(path.join(__dirname, '..', 'vrcwDownloader.user.js'), 'utf8');
const scriptUrl = userscript.match(/^\/\/ @downloadURL\s+(\S+)/m)[1];

function openPage({ languages = ['en-US'], navigationType = 'navigate' } = {}) {
    const visited = [];
    const listeners = {};
    const elements = {};
    for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) elements[id] = { textContent: '', href: scriptUrl };
    const listen = (type, callback) => { listeners[type] = callback; };
    const document = {
        addEventListener: listen,
        documentElement: { lang: 'en' },
        getElementById: id => elements[id],
        visibilityState: 'visible',
    };
    vm.runInNewContext(script, {
        addEventListener: listen,
        document,
        location: {
            assign: url => visited.push(['assign', url]),
            replace: url => visited.push(['replace', url]),
        },
        navigator: { languages },
        performance: { getEntriesByType: () => [{ type: navigationType }] },
        setTimeout: callback => callback(),
    });
    return { document, elements, listeners, visited };
}

const vrchat = ['replace', 'https://vrchat.com/home'];

test('the install page opens the script that Tampermonkey also updates from', () => {
    assert.ok(html.includes(`href="${scriptUrl}"`));
    const { listeners, visited } = openPage();
    listeners.pageshow({ persisted: false });
    assert.deepEqual(visited, [['assign', scriptUrl]]);
});

test('coming back from Tampermonkey continues to VRChat', () => {
    const cached = openPage();
    cached.listeners.pageshow({ persisted: true });
    assert.deepEqual(cached.visited, [vrchat]);

    const reloaded = openPage({ navigationType: 'back_forward' });
    reloaded.listeners.pageshow({ persisted: false });
    assert.deepEqual(reloaded.visited, [vrchat]);

    // Tampermonkey opened its page in another tab.
    const { document, listeners, visited } = openPage();
    listeners.visibilitychange();
    assert.deepEqual(visited, [], 'nothing has been installed yet');
    listeners.pageshow({ persisted: false });
    document.visibilityState = 'hidden';
    listeners.visibilitychange();
    assert.equal(visited.length, 1);
    document.visibilityState = 'visible';
    listeners.visibilitychange();
    assert.deepEqual(visited.at(-1), vrchat);
});

test('the install page follows the browser language', () => {
    for (const [languages, lang, pattern] of [
        [['ja-JP', 'en'], 'ja', /インストール/],
        [['zh-CN'], 'zh', /安装/],
        [['ru'], 'ru', /установки/],
        [['de', 'ja'], 'ja', /インストール/],
        [['en-GB', 'ja'], 'en', /^$/],
    ]) {
        const { document, elements } = openPage({ languages });
        assert.equal(document.documentElement.lang, lang, languages.join());
        assert.match(elements.status.textContent, pattern, languages.join());
    }
});
