// node test.js: matching, merging and parsing, then checks every data file.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { TIERS, norm, search, tierOf } = require('./match.js');
const { parseMc, merge, familiarity, rankWith, runPrompts, pickMain, topCounts, missingDays, movesBetween, withMoves, secondsToNext } = require('./update.js');
const KrLive = require('./live.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok', name); };
const okAsync = async (name, fn) => { await fn(); n++; console.log('ok', name); };

ok('norm', () => {
  assert.strictEqual(norm('  Ça Va & Rock’n’Roll! '), 'ca va and rocknroll');
  assert.strictEqual(norm('São Tomé and Príncipe'), norm('sao tome & principe'));
});

const index = [
  { d: '2026-09-30', n: 77, p: 4, t: 'Name a power tool', c: [1, 0, 0, 0, 0, 0], g: [] },
  { d: '2026-07-16', n: 1, p: 3, t: 'Name a pasta shape', c: [1, 0, 0, 0, 0, 0], g: [] },
  { d: '2026-07-16', n: 1, p: 4, t: 'Name a Pixar feature film', c: [1, 0, 0, 0, 0, 0], g: [] },
  { d: '2026-11-01', n: 109, p: 2, t: 'Name a movie from Pixar, DreamWorks Animation, Illumination, Disney Animation, Sony Pictures Animation or Blue Sky Studios', c: [1, 0, 0, 0, 0, 0], g: [] },
  { d: '2026-08-26', n: 42, p: 7, t: 'Name a holiday from anywhere in the world', a: 'Name a holiday celebrated around the world', c: [0, 0, 0, 0, 0, 0], g: [] },
];
ok('search: exact, partial, typo, alt wording', () => {
  assert.strictEqual(search(index, 'Name a power tool')[0].s, 1);
  assert.strictEqual(search(index, 'power tool')[0].e.p, 4);
  assert.strictEqual(search(index, 'pow')[0].e.p, 4);
  assert.strictEqual(search(index, 'name a powr tool')[0].e.p, 4);
  assert.strictEqual(search(index, 'holiday celebrated around the world')[0].s, 1);
  assert.strictEqual(search(index, 'zzzz qqqq').length, 0);
  assert.strictEqual(search(index, 'name a pixar movie')[0].e.t, 'Name a Pixar feature film'); // spoken: movie = film
});

ok('tierOf', () => {
  const tiers = { krillion: ['Kouprey'], plankton: ['Koala'], rare: ['Kudu'] };
  assert.strictEqual(tierOf(tiers, 'koala').tier.id, 'plankton');
  assert.strictEqual(tierOf(tiers, ' KOUPREY ').tier.score, 100);
  assert.strictEqual(tierOf(tiers, 'Kangaroo'), null);
});

ok('merge: main wins, extras add, gems promote, dupes drop', () => {
  const m = merge(
    { krillion: [], rare: ['Taiwan', 'Peru', 'peru'], plankton: ['Chile'] },
    { krillion: ['Peru'], deepcut: ['Macau', 'Taiwan'], plankton: ['Chile', 'Cuba'] });
  assert.deepStrictEqual(m.krillion, ['Peru']);
  assert.deepStrictEqual(m.rare, ['Taiwan']);
  assert.deepStrictEqual(m.deepcut, ['Macau']);
  assert.deepStrictEqual(m.plankton, ['Chile', 'Cuba']);
  assert.deepStrictEqual(Object.keys(m), TIERS.map(t => t.id));
});

ok('most common first: typed counts, then familiar words', () => {
  const freq = new Map([['drill', 10000], ['saw', 300000], ['air', 50000], ['tool', 40000], ['powder', 10000], ['it', 9e6]]);
  const fam = familiarity(freq);
  assert(fam('Saw') > fam('Drill'));
  assert(fam('Air tool') > fam('Powder-actuated tool'), 'an unknown word sinks the answer');
  assert(fam('It') > fam('It (1967)'), 'a bracketed year marks the lesser-known one');
  const rank = rankWith(freq, new Map([['drill', 500]]));
  assert.deepStrictEqual(merge({ schooler: ['Air tool', 'Saw', 'Drill', 'Zzzyx'] }, null, rank).schooler, ['Drill', 'Saw', 'Air tool', 'Zzzyx']);
});

ok('parseMc', () => {
  const html = `<h3 class="x">Name a <b>K</b> animal</h3>
    <div data-answer-scroll="true" role="region" aria-label="One in a Krillion answers"><ul><li>Kouprey<small>wild ox</small></li></ul></div>
    <div data-answer-scroll="true" role="region" aria-label="Plankton answers"><ul><li>Koala</li><li>Kangaroo &amp; joey</li></ul></div>
    <h3>Not a prompt</h3>`;
  assert.deepStrictEqual(parseMc(html), [{ text: 'Name a K animal', tiers: { krillion: ['Kouprey'], plankton: ['Koala', 'Kangaroo & joey'] } }]);
});

// krillion.run answers a day it doesn't have with 200 and {"prompts":[]}. That once counted as a day and published nothing.
ok('an empty krillion.run day counts as missing, so the next source is used', () => {
  assert.strictEqual(runPrompts('{"prompts":[]}'), null);
  assert.strictEqual(runPrompts('<html>'), null);
  assert.strictEqual(runPrompts(null), null);
  const seven = tier => Array.from({ length: 7 }, (_, i) => ({ text: `Name a thing ${i}`, tiers: { [tier]: ['x'] } }));
  assert.strictEqual(runPrompts(JSON.stringify({ prompts: seven('rare') })).length, 7);
  const mc = seven('rare'), twf = seven('schooler'), run = seven('plankton');
  assert.deepStrictEqual(pickMain({ run, twf, mc }), { main: run, partial: false });
  assert.deepStrictEqual(pickMain({ run: null, twf, mc }), { main: twf, partial: true });
  assert.deepStrictEqual(pickMain({ run: null, twf, twfFull: true, mc }), { main: twf, partial: false });
  assert.deepStrictEqual(pickMain({ run: null, twf: [], mc }), { main: mc, partial: true });
  assert.strictEqual(pickMain({ run: null, twf: null, mc: mc.slice(1) }), null);
});

ok('missing days are reported', () => {
  const idx = ['2026-07-16', '2026-07-18'].flatMap(d => [1, 2, 3, 4, 5, 6, 7].map(p => ({ d, p })));
  assert.deepStrictEqual(missingDays(idx, '2026-07-19'), ['2026-07-17', '2026-07-19']);
  assert.deepStrictEqual(missingDays(idx.slice(1), '2026-07-18'), ['2026-07-16', '2026-07-17']); // 6 of 7 prompts is not a day
});
ok('time until the next dive: midnight in New York, winter and summer', () => {
  assert.strictEqual(secondsToNext(new Date('2026-12-24T03:37:00Z')), 83 * 60);
  assert.strictEqual(secondsToNext(new Date('2026-12-24T05:00:00Z')), 86400);
  assert.strictEqual(secondsToNext(new Date('2026-08-01T03:59:59Z')), 1);
});

// A cut-down copy of what krillion.io's results page gets back for one prompt.
const ROUND = `2:I[845247,["/_next/static/chunks/a.js?dpl=dpl_1"],"default"]
0:{"a":"$@1","f":"","q":"","i":false}
1:["$","$L2",null,{"answers":[{"answer":"Giraffe's hooves","displayAnswer":"$undefined","aliases":["giraffe hoof"],"tier":"krillion","score":100,"quip":"$undefined"},{"answer":"$$$$ Sale $$$","aliases":"$undefined","tier":"deepcut","score":85},{"answer":"Hedge","aliases":["hedges"," "],"tier":"schooler","score":30}],"promptId":"p2","playerAnswer":null}]
`;
ok("Krillion's live sheet: parsing", () => {
  const a = KrLive.parseRound(ROUND);
  assert.deepStrictEqual(a, [
    { answer: "Giraffe's hooves", tier: 'krillion', aliases: ['giraffe hoof'] },
    { answer: '$$$ Sale $$$', tier: 'deepcut', aliases: [] }, // "$" is doubled at the start of a string
    { answer: 'Hedge', tier: 'schooler', aliases: ['hedges'] },
  ]);
  assert.deepStrictEqual(Object.keys(KrLive.toTiers(a)), TIERS.map(t => t.id));
  assert.deepStrictEqual(KrLive.toTiers(a).schooler, ['Hedge']);
  const rare = ['Ant', 'Bee', 'Cat'].map(answer => ({ answer, tier: 'rare', aliases: [] }));
  assert.deepStrictEqual(KrLive.toTiers(rare).rare, ['Ant', 'Bee', 'Cat']);
  assert.deepStrictEqual(KrLive.toTiers(rare, { Cat: 9, Bee: 2, toString: 1 }).rare, ['Cat', 'Bee', 'Ant'], 'most typed first');
  assert.strictEqual(KrLive.parseRound('0:{"a":"$@1"}\n1:null\n'), null, 'a past day answers null');
  assert.throws(() => KrLive.parseRound(ROUND.replace('"tier":"schooler"', '"tier":"whale"')), /bad answer/);
});
ok("Krillion's live sheet: finding the call in the page's scripts", () => {
  const id = '782aaac201654e596eb0a216e94530be8af5562517';
  assert.strictEqual(KrLive.findAction(`s=(0,a.createServerReference)("60085e5c3662497692c93c2f380cfa6ff284723d36",a.callServer,void 0,a.findSourceMapURL,"getDailyResultSummary"),r=(0,a.createServerReference)("${id}",a.callServer,void 0,a.findSourceMapURL,"renderDailyAnswerRound");`), id);
  assert.strictEqual(KrLive.findAction('nothing here'), null);
  assert.deepStrictEqual(KrLive.chunkUrls('<script src="/_next/static/chunks/a.js?dpl=dpl_1"></script><script src="/_next/static/chunks/b.js"></script>"/_next/static/chunks/b.js"'),
    ['/_next/static/chunks/a.js?dpl=dpl_1', '/_next/static/chunks/b.js']);
});

ok('top counts: the most typed of each tier', () => {
  const tiers = { ...Object.fromEntries(TIERS.map(t => [t.id, []])), rare: ['a', 'b', 'c'], plankton: ['d'] };
  assert.deepStrictEqual(topCounts(tiers, { a: 1, b: 9, c: 5, d: 2, gone: 99 }, 2), { b: 9, c: 5, d: 2 });
});

// The game moves answers between tiers during the day; only the changes are saved again.
ok('a changed sheet: the changes, and putting them back in', () => {
  const T = o => ({ ...Object.fromEntries(TIERS.map(t => [t.id, []])), ...o });
  const was = T({ plankton: ['Bush', 'Hair', '0'], schooler: ['Hedge'], deepcut: ['Lace', 'Typo'] }), now = T({ plankton: ['Hair', '0'], schooler: ['Bush', 'Hedge'], rare: ['Lace', 'New one'] });
  const m = movesBetween(was, now), sorted = t => Object.fromEntries(Object.entries(t).map(([k, l]) => [k, [...l].sort()]));
  assert.deepStrictEqual(m, { Lace: 'rare', 'New one': 'rare', Bush: 'schooler', Typo: '' });
  assert.deepStrictEqual(sorted(withMoves(was, m)), sorted(now));
  assert.deepStrictEqual(movesBetween(was, was), {});
});

// Anyone can post to the collector, and auto answer types what it returns into public games.
const collected = rows => { // collector/Code.gs's doGet over these sheet rows
  const ctx = { ContentService: { createTextOutput: s => ({ setMimeType: () => s }), MimeType: {} },
    SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheets: () => [{ getDataRange: () => ({ getValues: () => rows }) }] }) } };
  return JSON.parse(require('vm').runInNewContext(fs.readFileSync(path.join(__dirname, 'collector', 'Code.gs'), 'utf8') + '\ndoGet()', ctx));
};
ok('collector: repeats in one request count once', () => {
  const row = (ms, answer) => [new Date(ms), 'Name a drink', answer, 'plankton'];
  assert.deepStrictEqual(collected([['time', 'prompt', 'answer', 'tier'], row(1, 'Tea'), row(2, 'tea'), ...Array.from({ length: 100 }, () => row(3, 'Junk'))]),
    { 'Name a drink': ['Tea/P', 'Junk/P'] });
});
ok('party.js: rude collected answers are skipped', () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'party-'));
  try {
    for (const f of ['party.js', 'match.js', 'block.js']) fs.copyFileSync(path.join(__dirname, f), path.join(dir, f));
    for (const d of ['data', 'collector']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'collector', 'sheet.json'), JSON.stringify({ 'Name a drink': ['holy shit/P', 'Tea/P', 'Basement brew/R'], 'Name a dance': ['Porn/K'] }));
    require('child_process').execFileSync(process.execPath, [path.join(dir, 'party.js')]);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'data', 'party.json'), 'utf8')), [{ t: 'Name a drink', tiers: { rare: ['Basement brew'], plankton: ['Tea'] } }]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The download on the website has the extension's current code (node build.js --zip makes it).
ok('krillion-solver-extension.zip is up to date', () => {
  const z = fs.readFileSync(path.join(__dirname, 'krillion-solver-extension.zip')), has = new Map();
  for (let i = 0; z.readUInt32LE(i) === 0x04034b50;) {
    const size = z.readUInt32LE(i + 18), n = z.readUInt16LE(i + 26), data = i + 30 + n;
    has.set(z.toString('utf8', i + 30, data).split('/').slice(1).join('/'), require('zlib').inflateRawSync(z.subarray(data, data + size)));
    i = data + size;
  }
  for (const f of ['manifest.json', 'sw.js', 'content.js', 'match.js', 'live.js']) {
    const src = path.join(__dirname, /^(match|live)/.test(f) ? '' : 'extension', f);
    assert(has.has(f) && has.get(f).equals(fs.readFileSync(src)), `${f} in the zip is old: run node build.js --zip`);
  }
  assert(!has.has('data/local.json'));
});

// Every file update.js wrote: 7 prompts a day, counts match the files, no answer in two tiers.
const DATA = path.join(__dirname, 'data');
if (fs.existsSync(path.join(DATA, 'index.json'))) ok('data files', () => {
  const idx = JSON.parse(fs.readFileSync(path.join(DATA, 'index.json'), 'utf8'));
  const days = new Map();
  for (const e of idx) days.set(e.d, (days.get(e.d) || 0) + 1);
  for (const [d, c] of days) assert.strictEqual(c, 7, `${d} has ${c} prompts`);
  // No holes up to here: days that built nothing used to go unnoticed. No source has Dec 1. Newer days are left to
  // node update.js --check, which runs after the data is published, so one lost day can't hold back the ones after it.
  assert.deepStrictEqual(missingDays(idx, '2026-12-23').filter(d => d !== '2026-12-01'), [], 'days missing from data/');
  for (const e of idx) {
    const f = JSON.parse(fs.readFileSync(path.join(DATA, e.d, `p${e.p}.json`), 'utf8'));
    assert.strictEqual(f.t, e.t);
    assert.deepStrictEqual(TIERS.map(t => f.tiers[t.id].length), e.c, `${e.d} p${e.p} counts`);
    assert.deepStrictEqual(f.tiers.krillion, e.g);
    const seen = new Set();
    for (const t of TIERS) for (const a of f.tiers[t.id]) { const k = norm(a); assert(!seen.has(k), `${e.d} p${e.p}: "${a}" twice`); seen.add(k); }
  }
  console.log(`   ${idx.length} prompts, ${days.size} days`);
});
// A new version of the game changes the call's id: the old one gets a 404, and the client looks it up again.
okAsync("Krillion's live sheet: finds the call again after the game updates", async () => {
  let id = '1'.repeat(42), home = 0;
  const res = (status, body) => ({ ok: status === 200, status, text: async () => body, json: async () => JSON.parse(body) });
  const live = KrLive.client(async (url, o = {}) => {
    if (o.method === 'POST') return o.headers['Next-Action'] === id ? res(200, ROUND) : res(404, 'Server action not found.');
    if (url === 'https://k/') { home++; return res(200, '<script src="/_next/static/chunks/a.js"></script><script src="/_next/static/chunks/b.js"></script>'); }
    if (url.endsWith('a.js')) return res(200, 'nothing');
    if (url.endsWith('b.js')) return res(200, `x("${id}",a.callServer,void 0,a.findSourceMapURL,"renderDailyAnswerRound")`);
    return res(500, '');
  }, 'https://k');
  assert.strictEqual((await live.round('2026-12-23', 2)).length, 3);
  assert.strictEqual((await live.round('2026-12-23', 3)).length, 3);
  assert.strictEqual(home, 1, 'looked up once');
  id = '2'.repeat(42);
  assert.strictEqual((await live.round('2026-12-23', 4)).length, 3);
  assert.strictEqual(home, 2, 'and once more after the update');
}).then(() => console.log(`${n} checks passed`), e => { console.error(e); process.exit(1); });
