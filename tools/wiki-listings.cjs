'use strict';

// Writes the list of shop listings that the VRChat wiki names with their product
// ID into vrcwDownloader.user.js, between the SHOP_LISTINGS markers.
//
//   node tools/wiki-listings.cjs            read the wiki and update the list
//   node tools/wiki-listings.cjs --check   fail if the list in the script differs
//
// VRChat's own lists only show what is on a shelf today. The wiki keeps every
// listing, with its ID, so a listing that is no longer on a shelf can still be
// read with listing/{id}?hydrate=true. Avatar and credit listings hold no items
// and are left out.

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const scriptFile = path.join(root, 'vrcwDownloader.user.js');
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0 Safari/537.36' };
const BEGIN = '    // BEGIN SHOP LISTINGS: written by tools/wiki-listings.cjs';
const END = '    // END SHOP LISTINGS';
const OMITTED_TYPES = ['Avatar', 'CreditBundle'];
const ID = /^prod_[0-9a-f-]{36}$/;

const read = async url => {
    const response = await fetch(url, { headers: UA });
    if (!response.ok) throw new Error(`${response.status} ${url}`);
    return response.text();
};

async function collect() {
    const titles = [];
    let more = '';
    do {
        const query = new URLSearchParams({
            action: 'query', list: 'embeddedin', eititle: 'Template:InventoryContentDisplay',
            eilimit: '100', format: 'json', ...(more ? { eicontinue: more } : {}),
        });
        const { query: { embeddedin }, continue: next } = JSON.parse(await read(`https://wiki.vrchat.com/api.php?${query}`));
        titles.push(...embeddedin.map(page => page.title));
        more = next ? next.eicontinue : '';
    } while (more);
    const rows = new Map();
    for (const title of new Set(titles)) {
        const wiki = await read(`https://wiki.vrchat.com/index.php?title=${encodeURIComponent(title)}&action=raw`);
        for (const [, body] of wiki.matchAll(/\{\{InventoryContentDisplay\s*\|([^{}]*)\}\}/gs)) {
            const fields = {};
            for (const part of body.split(/\n\s*\|/)) {
                const match = part.match(/^\s*([A-Za-z_]+)\s*=\s*([\s\S]*)$/);
                if (match) fields[match[1]] = match[2].trim();
            }
            const { name, productID: id, type } = fields;
            // The maker, for a search by maker; the seller VRChat itself names no one.
            const maker = (fields.author || '').trim();
            if (!name || !ID.test(id) || OMITTED_TYPES.includes(type) || rows.has(id)) continue;
            rows.set(id, maker ? [name, id, maker] : [name, id]);
        }
    }
    return [...rows.values()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
}

const quote = value => `'${value.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')}'`;

const render = rows => [
    BEGIN,
    '    const SHOP_LISTINGS = Object.freeze([',
    ...rows.map(([name, id, maker]) => `        [${quote(name)}, '${id}'${maker ? `, ${quote(maker)}` : ''}],`),
    '    ]);',
    END,
].join('\n');

if (require.main === module) {
    (async () => {
        const source = fs.readFileSync(scriptFile, 'utf8');
        const begin = source.indexOf(BEGIN);
        const end = source.indexOf(END);
        if (begin < 0 || end < begin) throw new Error('SHOP LISTINGS markers missing');
        const rows = await collect();
        const list = render(rows);
        if (process.argv.includes('--check')) {
            const current = source.slice(begin, end + END.length);
            if (current !== list) throw new Error('The shop listings differ; run node tools/wiki-listings.cjs');
            console.log(`Shop listings are current (${rows.length} listings).`);
            return;
        }
        fs.writeFileSync(scriptFile, source.slice(0, begin) + list + source.slice(end + END.length));
        console.log(`Wrote ${rows.length} listings.`);
    })().catch(error => { console.error(error.message); process.exit(1); });
}

module.exports = { collect, render };
