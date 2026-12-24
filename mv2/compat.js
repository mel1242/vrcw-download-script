'use strict';

// Gives the shared scripts the two Chrome APIs that Manifest V2 lacks. Runs
// before them in the background page and in the update page.

// Values that last until the browser closes: they live in the background page,
// which a persistent extension keeps open for that long.
chrome.storage.session = (() => {
    const background = chrome.extension.getBackgroundPage();
    if (background && background !== window) return background.chrome.storage.session;
    const values = new Map();
    return {
        async get(key) {
            const entries = [...values].filter(([name]) => key === null || name === key);
            return structuredClone(Object.fromEntries(entries));
        },
        async set(entries) {
            for (const [name, value] of Object.entries(entries)) values.set(name, structuredClone(value));
        },
        async remove(key) { values.delete(key); },
    };
})();

chrome.scripting = {
    async executeScript({ target, files }) {
        for (const file of files) {
            await new Promise((resolve, reject) => {
                chrome.tabs.executeScript(target.tabId, { file }, () => {
                    const error = chrome.runtime.lastError;
                    if (error) reject(new Error(error.message));
                    else resolve();
                });
            });
        }
    },
};
