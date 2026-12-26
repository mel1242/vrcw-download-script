'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scriptPath = path.join(__dirname, '..', 'vrcwDownloader.user.js');
const source = fs.readFileSync(scriptPath, 'utf8');
const injectionPoint = '    // Controls';
assert.ok(source.includes(injectionPoint), 'test injection point missing');

const instrumented = source.replace(injectionPoint, `    globalThis.__VRCW_TEST_API__ = {
        avatarSpec: ASSET_TYPES.avatar,
        downloadBundle,
        loadVersions,
        makeAsset,
        mapDownloadError,
        readPackages,
        rankPackages,
    };
    return;

${injectionPoint}`);

const avatarId = 'avtr_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const ownerId = 'usr_11111111-2222-3333-4444-555555555555';
const otherId = 'usr_aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const fileId = 'file_11111111-2222-3333-4444-555555555555';

function assetUrl(version = 7, variant = '') {
    const suffix = variant ? `/variant/${variant}` : '';
    return `https://api.vrchat.cloud/api/1/file/${fileId}/${version}/file${suffix}`;
}

function pcPackage(overrides = {}) {
    return {
        platform: 'standalonewindows',
        assetUrl: assetUrl(),
        assetVersion: 7,
        variant: 'standard',
        ...overrides,
    };
}

function response(body, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        async json() { return body; },
    };
}

function createHarness({ avatar, file }) {
    const requests = [];
    const gmDownloads = [];
    const context = {
        AbortSignal,
        Event: class Event {},
        URL,
        clearTimeout,
        console: { debug() {}, error() {}, info() {}, warn() {} },
        document: {
            createElement() { return {}; },
            dispatchEvent() {},
            getElementById() { return null; },
            head: { appendChild() {} },
        },
        async fetch(url) {
            const value = String(url);
            requests.push(value);
            const answer = data => (typeof data === 'number' ? response({}, data) : response(data));
            if (value.includes(`/api/1/avatars/${avatarId}`)) return answer(avatar);
            if (value.includes(`/api/1/file/${fileId}`)) return answer(file);
            throw new Error(`Unexpected request: ${value}`);
        },
        GM_download(options) {
            gmDownloads.push(options);
            options.onload?.();
        },
        location: { origin: 'https://vrchat.com', pathname: '/' },
        setTimeout,
    };
    vm.runInNewContext(instrumented, context, { filename: scriptPath });
    return { api: context.__VRCW_TEST_API__, gmDownloads, requests };
}

function makeAvatar(api) {
    return api.makeAsset(api.avatarSpec, avatarId);
}

test('uses the top-level URL when the target PC descriptor omits assetUrl', async () => {
    const harness = createHarness({
        avatar: {
            id: avatarId,
            authorId: ownerId,
            assetUrl: assetUrl(),
            unityPackages: [pcPackage({ assetUrl: null })],
        },
        file: { extension: '.vrca', versions: [] },
    });
    const versions = await harness.api.loadVersions(makeAvatar(harness.api), 'PC');
    assert.equal(versions.length, 1);
    assert.equal(versions[0].version, 7);
});

test('prefers the newest package, and of the same age the standard one', () => {
    const { api } = createHarness({ avatar: {} });
    const pkg = (assetVersion, version, variant) => pcPackage({
        assetVersion, variant, assetUrl: assetUrl().replace('/7/', `/${version}/`),
    });
    const ranked = (...packages) => [...api.rankPackages(packages, 'PC')]
        .map(({ assetVersion, variant, version }) => `${assetVersion} ${variant} ${version}`);
    assert.deepEqual(
        ranked(pkg(4, 9, 'security'), pkg(3, 12, 'standard'), pkg(4, 8, 'standard'), pkg(4, 9, 'impostor')),
        ['4 standard 8', '4 security 9', '3 standard 12'],
    );
    assert.deepEqual(ranked(pkg(4, 2, 'impostor'), pkg(4, 3, 'impostor')), ['4 impostor 3', '4 impostor 2']);
});

test('keeps a canonical URL when file metadata is merely partial', async () => {
    const harness = createHarness({
        avatar: { id: avatarId, authorId: ownerId, unityPackages: [pcPackage()] },
        file: { extension: '.vrca', versions: [] },
    });
    const versions = await harness.api.loadVersions(makeAvatar(harness.api), 'standalonewindows');
    assert.equal(versions[0].url, assetUrl().replace('api.vrchat.cloud', 'vrchat.com'));
});

test('rejects a canonical version explicitly marked deleted', async () => {
    const harness = createHarness({
        avatar: { id: avatarId, authorId: ownerId, unityPackages: [pcPackage()] },
        file: {
            extension: '.vrca',
            versions: [{
                version: 7,
                deleted: true,
                status: 'complete',
                file: { status: 'complete', url: assetUrl() },
            }],
        },
    });
    await assert.rejects(
        harness.api.loadVersions(makeAvatar(harness.api), 'standalonewindows'),
        error => error?.code === 'no_platform',
    );
});

test('distinguishes an existing package whose URL is hidden', async () => {
    const harness = createHarness({
        avatar: {
            id: avatarId,
            authorId: ownerId,
            unityPackages: [
                pcPackage({ assetUrl: null, variant: 'security' }),
                pcPackage({ platform: 'android', assetUrl: null, variant: 'security' }),
            ],
        },
        file: { extension: '.vrca', versions: [] },
    });
    await assert.rejects(
        harness.api.loadVersions(makeAvatar(harness.api), 'standalonewindows'),
        error => error?.code === 'bundle_url_unavailable' && error?.details?.packageCount === 1,
    );
});

test("downloads another author's avatar when VRChat exposes the URL", async () => {
    // Public avatars are attempted like worlds: VRChat decides by returning a URL.
    const harness = createHarness({
        avatar: {
            id: avatarId,
            authorId: otherId,
            releaseStatus: 'public',
            unityPackages: [pcPackage()],
        },
        file: { extension: '.vrca', versions: [] },
    });
    const asset = makeAvatar(harness.api);
    const versions = await harness.api.loadVersions(asset, 'standalonewindows');
    const result = await harness.api.downloadBundle(versions[0], asset, 'standalonewindows');
    assert.equal(result.state, 'complete');
    assert.equal(harness.gmDownloads.length, 1);
    assert.equal(harness.gmDownloads[0].name, `${avatarId}_PC_v7.vrca`);
});

test("reports a hidden URL for another author's public avatar", async () => {
    // The common case: VRChat lists the bundle but withholds its download URL.
    const harness = createHarness({
        avatar: {
            id: avatarId,
            authorId: otherId,
            releaseStatus: 'public',
            unityPackages: [pcPackage({ assetUrl: null })],
        },
        file: { extension: '.vrca', versions: [] },
    });
    await assert.rejects(
        harness.api.loadVersions(makeAvatar(harness.api), 'standalonewindows'),
        error => error?.code === 'bundle_url_unavailable',
    );
    assert.equal(harness.gmDownloads.length, 0);
    // A withheld URL is final: nothing but the avatar itself was requested.
    assert.deepEqual(harness.requests, [`https://vrchat.com/api/1/avatars/${avatarId}`]);
});

test("downloads another author's avatar when only its file metadata is refused", async () => {
    for (const status of [401, 403, 404]) {
        const harness = createHarness({
            avatar: { id: avatarId, authorId: otherId, unityPackages: [pcPackage()] },
            file: status,
        });
        const asset = makeAvatar(harness.api);
        const versions = await harness.api.loadVersions(asset, 'standalonewindows');
        const result = await harness.api.downloadBundle(versions[0], asset, 'standalonewindows');
        assert.equal(result.state, 'complete', `file metadata ${status}`);
    }
});

test("reports an error when VRChat refuses another author's private avatar", async () => {
    for (const [status, code] of [[401, 'auth'], [403, 'forbidden'], [404, 'no_packages']]) {
        const harness = createHarness({ avatar: status, file: 404 });
        await assert.rejects(
            harness.api.loadVersions(makeAvatar(harness.api), 'standalonewindows'),
            error => error?.code === code,
            `avatar ${status}`,
        );
        assert.equal(harness.gmDownloads.length, 0);
    }
});

test('downloads an owner-visible VRCA using the exact validated URL', async () => {
    const harness = createHarness({
        avatar: { id: avatarId, authorId: ownerId, unityPackages: [pcPackage()] },
        file: { extension: '.vrca', versions: [] },
    });
    const asset = makeAvatar(harness.api);
    const versions = await harness.api.loadVersions(asset, 'standalonewindows');
    const result = await harness.api.downloadBundle(versions[0], asset, 'standalonewindows');
    assert.equal(result.state, 'complete');
    assert.equal(harness.gmDownloads.length, 1);
    assert.equal(harness.gmDownloads[0].url, versions[0].url);
    assert.equal(harness.gmDownloads[0].name, `${avatarId}_PC_v7.vrca`);
});

test('maps an avatar HTTP 403 to the verified-client diagnostic', () => {
    const harness = createHarness({
        avatar: { id: avatarId, authorId: ownerId, unityPackages: [] },
        file: {},
    });
    const error = harness.api.mapDownloadError({ status: 403, error: 'SERVER_FORBIDDEN' }, makeAvatar(harness.api));
    assert.equal(error.code, 'client_verification_required');
});
