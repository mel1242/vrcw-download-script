'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');

function harness() {
    let messageListener;
    const downloads = [];
    const context = {
        URL,
        console,
        chrome: {
            downloads: {
                download(options, callback) {
                    downloads.push(options);
                    callback(17);
                },
                onChanged: { addListener() {} },
            },
            runtime: {
                lastError: null,
                onMessage: { addListener(listener) { messageListener = listener; } },
            },
            storage: { session: { async set() {}, async get() { return {}; }, async remove() {} } },
            tabs: { sendMessage() {} },
        },
    };
    vm.runInNewContext(source, context, { filename: 'background.js' });
    return { downloads, messageListener };
}

function request(listener, message) {
    return new Promise(resolve => {
        const keepAlive = listener(message, {
            url: 'https://vrchat.com/home/avatar/avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
            tab: { id: 9 },
            frameId: 0,
        }, resolve);
        if (keepAlive === false) queueMicrotask(() => resolve(undefined));
    });
}

test('accepts the supplied avatar and a matching safe VRCA filename', async () => {
    const { downloads, messageListener } = harness();
    const response = await request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://vrchat.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
        filename: 'VRChat_Avatar_aaaaaaaa_PC_v7.vrca',
        requestId: 'request_aaaaaaaa',
        assetKind: 'avatar',
        entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    assert.equal(response.ok, true);
    assert.equal(downloads.length, 1);
});

test('rejects foreign hosts and mismatched filenames', async () => {
    const { downloads, messageListener } = harness();
    const response = await request(messageListener, {
        type: 'VRCHAT_ASSET_DOWNLOAD',
        url: 'https://example.com/api/1/file/file_11111111-2222-3333-4444-555555555555/7/file',
        filename: 'VRChat_Avatar_deadbeef_PC_v7.vrca',
        requestId: 'request_deadbeef',
        assetKind: 'avatar',
        entityId: 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });
    assert.equal(response.ok, false);
    assert.equal(downloads.length, 0);
});
