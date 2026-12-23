// Builds data/ from every daily dive: data/index.json (all prompts) and data/<date>/p<n>.json (every answer, by tier).
// A day with Krillion's own sheet (official/<date>.json.gz, saved by this while it's public) uses only that sheet's
// answers and tiers; the fan sources then only give wording and order.
// Other days: fan sources, merged per prompt:
//   krillion.run      full answer lists (main source; it stopped after 2026-11-30 and answers {"prompts":[]} since)
//   thewordfinder.com    used for a day krillion.run doesn't have
//   minutecryptic.today  fills answers and gems the others are missing (its lists are cut short), or stands in for them
// Downloads go to .cache/ and are reused; the newest 2 days are always downloaded again because the sheets can still change.
// A day over a week old stays as the last build has it (node update.js --all builds every day again).
// Run: node update.js. node update.js --check only checks data/: it fails when today's or a recent dive is missing.
// node update.js --next prints the seconds until the next dive starts (midnight in New York).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { TIERS, norm, score } = require('./match.js');
const KrLive = require('./live.js');

const ROOT = __dirname, CACHE = path.join(ROOT, '.cache'), OUT = path.join(ROOT, 'data');
const FIRST_DAY = '2026-07-16'; // dive #1
const UA = { 'User-Agent': 'Mozilla/5.0 (krillion-solver data update)' };
const IDS = TIERS.map(t => t.id);

const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const todayET = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
function secondsToNext(now = new Date()) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(now), n = t => +p.find(x => x.type === t).value;
  return 86400 - n('hour') * 3600 - n('minute') * 60 - n('second');
}
const diveOf = d => Math.round((Date.parse(d) - Date.parse(FIRST_DAY)) / 864e5) + 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const refusals = {}; // host -> times it said no (403, 429) this run
// Cached download. Returns the text, or null when the source doesn't have that day.
// keep(text) false: don't cache it, so the next run asks again.
async function get(file, url, fresh, keep = () => true) {
  const p = path.join(CACHE, file);
  if (fs.existsSync(p) && !keep(fs.readFileSync(p, 'utf8'))) fs.rmSync(p);
  if (!fresh && fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
  const host = new URL(url).host;
  let res;
  if (refusals[host] >= 5) res = { ok: false, status: 'skipped, it keeps refusing' };
  else {
    await sleep(300); // be polite to the sources
    try { res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) }); } catch (e) { res = { ok: false, status: String(e.message || e) }; }
    if (res.status === 403 || res.status === 429) refusals[host] = (refusals[host] || 0) + 1;
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    // A refresh that fails keeps the copy we already have.
    if (fresh && fs.existsSync(p)) { console.warn(`  ${url}: ${res.status}, using the cached copy`); return fs.readFileSync(p, 'utf8'); }
    throw new Error(`${url}: HTTP ${res.status}`);
  }
  const text = await res.text();
  if (!keep(text)) return fresh && fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : text; // a good copy beats an empty new one
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return text;
}

// ---- parsing ----
const MC_TIER = { 'One in a Krillion': 'krillion', 'Deep Cut': 'deepcut', 'Rare': 'rare', 'Schooler': 'schooler', 'Too Clever': 'tooclever', 'Plankton': 'plankton' };
const unescape = s => s.replace(/<[^>]+>/g, '').replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();

// krillion.run's file -> [{ text, tiers }], or null when it has no answers: a day it lacks is a 200 with {"prompts":[]}.
function runPrompts(text) {
  try {
    const ps = JSON.parse(text).prompts;
    return ps.length === 7 && ps.every(p => p.text && Object.values(p.tiers || {}).some(l => l.length)) ? ps.map(p => ({ text: p.text, tiers: p.tiers })) : null;
  } catch { return null; }
}

// The day's main list: the first source that has all 7 prompts, or null. partial: the lists stop after the best-known answers.
function pickMain({ run, twf, twfFull, mc }) {
  const has = l => !!l && l.length === 7;
  return has(run) ? { main: run, partial: false } : has(twf) ? { main: twf, partial: !twfFull } : has(mc) ? { main: mc, partial: true } : null;
}

// Days from the first dive to `to` that don't have 7 prompts in the index.
function missingDays(index, to) {
  const n = new Map(), out = [];
  for (const e of index) n.set(e.d, (n.get(e.d) || 0) + 1);
  for (let d = FIRST_DAY; d <= to; d = addDays(d, 1)) if (n.get(d) !== 7) out.push(d);
  return out;
}

// minutecryptic page -> [{ text, tiers }]
function parseMc(html) {
  const re = /<h3[^>]*>([\s\S]*?)<\/h3>|data-answer-scroll="true"[^>]*aria-label="([^"]+) answers"[^>]*>([\s\S]*?)<\/ul>/g;
  const out = [];
  let cur = null, m;
  while ((m = re.exec(html))) {
    if (m[1] !== undefined) {
      const t = unescape(m[1]);
      if (/^name /i.test(t)) out.push(cur = { text: t, tiers: {} });
      continue;
    }
    const tier = MC_TIER[m[2]];
    if (cur && tier) cur.tiers[tier] = [...m[3].matchAll(/<li>([\s\S]*?)(?:<small>[\s\S]*?<\/small>)?<\/li>/g)].map(x => unescape(x[1]));
  }
  return out;
}

// thewordfinder page + its deep-cut sheet -> [{ text, tiers }]
function parseTwf(html, sheetText) {
  const m = html.match(/<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('thewordfinder: no ng-state');
  const day = Object.values(JSON.parse(m[1])).find(v => v && v.b && v.b.prompts);
  if (!day) throw new Error('thewordfinder: no prompts in ng-state');
  const sheet = sheetText ? JSON.parse(sheetText).prompts : [];
  return day.b.prompts.map(p => ({
    text: p.text,
    tiers: {
      ...p.tiers,
      krillion: [p.gem && p.gem.answer, ...(p.otherGems || []).map(g => g.answer || g)].filter(Boolean),
      deepcut: (sheet.find(s => s.id === p.id) || {}).deepcut || [],
    },
  }));
}

// The most-typed answers per prompt (top 10, from thewordfinder, recent days only) -> [Map(norm(answer) -> count)].
function parseTwfPopular(html) {
  const m = html && html.match(/<script id="ng-state" type="application\/json">([\s\S]*?)<\/script>/);
  const day = m && Object.values(JSON.parse(m[1])).find(v => v && v.b && v.b.prompts);
  return day ? day.b.prompts.map(p => new Map((p.popular || []).map(x => [norm(x.answer), x.count]))) : [];
}

// ---- ordering: most common first ----
// How familiar an answer's words are, from an English word-frequency list (the same kind of data Krillion uses to set
// tiers). The rarest word counts most, so "Air cut-off tool" ranks above "Powder-actuated tool".
const SKIP = new Set('the a an of and in on at to for by de la le el los las des du da di do der von van'.split(' '));
function familiarity(freq) {
  return answer => {
    const words = norm(answer).split(' ').filter(w => w && !SKIP.has(w) && !/^\d+$/.test(w));
    if (!words.length) return 0;
    const s = words.map(w => Math.log10((freq.get(w) || 0) + 1));
    const brackets = /[([]/.test(answer) ? 1.5 : 0; // "It! (1967)": a year or note in brackets marks the lesser-known one of that name
    return 0.6 * Math.min(...s) + 0.4 * s.reduce((a, b) => a + b, 0) / s.length - 0.15 * (words.length - 1) - brackets;
  };
}
// Real "most typed" counts first, then familiarity.
const rankWith = (freq, popular) => {
  const fam = familiarity(freq);
  return a => { const n = popular && popular.get(norm(a)); return n ? 100 + Math.log10(n) : fam(a); };
};

// ---- merging ----
// Main source wins; the other only adds answers the main one lacks. A gem from either source is kept as a gem.
// Each tier is sorted by rank (highest first) when given one, else A to Z.
function merge(main, extra, rank) {
  const tiers = Object.fromEntries(IDS.map(id => [id, []]));
  const seen = new Map(); // norm(answer) -> tier id
  const add = (id, a) => {
    const k = norm(a);
    if (!k) return;
    const had = seen.get(k);
    if (had === undefined) { seen.set(k, id); tiers[id].push(a.trim()); return; }
    if (id === 'krillion' && had !== 'krillion') { // promote to gem
      tiers[had] = tiers[had].filter(x => norm(x) !== k);
      seen.set(k, id);
      tiers.krillion.push(a.trim());
    }
  };
  for (const id of IDS) for (const a of main[id] || []) add(id, a);
  if (extra) for (const id of IDS) for (const a of extra[id] || []) add(id, a);
  const abc = new Intl.Collator('en', { sensitivity: 'base', numeric: true }).compare;
  for (const id of IDS) {
    if (!rank) { tiers[id].sort(abc); continue; }
    const r = new Map(tiers[id].map(a => [a, rank(a)]));
    tiers[id].sort((a, b) => r.get(b) - r.get(a) || abc(a, b));
  }
  return tiers;
}

const TWF_FIRST = '2026-10-28'; // thewordfinder's archive starts here

// ---- Krillion's own answer sheet ----
// krillion.io gives the full sheet (answers, tiers, aliases) for today only, so the day's first run saves it to
// official/<date>.json.gz (tracked, gzipped): { date, prompts: [{ id, t, tiers, aliases }] }; aliases are kept for later,
// without Deep Cut's (most of the file).
// The tiers it starts the day with are a guess: once people have played, the game moves answers between tiers and adds some.
// So every run that day reads the sheet again, and what differs from the saved one goes to official/<date>.moves.json (small,
// so git doesn't keep a new copy of the whole sheet each time): { prompts: [{ answer: its tier now, "" when it's gone }] }.
// How many players typed each answer goes to official/<date>.counts.json, the top answers of each tier: { at, prompts:
// [{ answer: players }] }. It grows all day, so later runs that day read it again every few hours.
// Any failure leaves the day to the fan sources; the next run tries again.
const OFFICIAL = path.join(ROOT, 'official');
const TOP = 40, RECOUNT = 3 * 3600e3; // counts kept per tier; time between two reads
const readSaved = d => { const f = path.join(OFFICIAL, `${d}.json.gz`); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))).prompts : null; };
const readMoves = d => { const f = path.join(OFFICIAL, `${d}.moves.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).prompts : null; };
const readCounts = d => { const f = path.join(OFFICIAL, `${d}.counts.json`); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const readOfficial = d => { const ps = readSaved(d), m = readMoves(d); return ps && m ? ps.map((p, i) => ({ ...p, tiers: withMoves(p.tiers, m[i]) })) : ps; };
// What changed from one sheet's tiers to another's: { answer: new tier, "" for gone }; and the same changes made to a sheet.
function movesBetween(was, now) {
  const at = new Map(IDS.flatMap(id => was[id].map(a => [a, id]))), out = {};
  for (const id of IDS) for (const a of now[id]) { if (at.get(a) !== id) out[a] = id; at.delete(a); }
  for (const a of at.keys()) out[a] = '';
  return out;
}
const withMoves = (tiers, moves) => Object.fromEntries(IDS.map(id => [id, [...tiers[id].filter(a => !Object.hasOwn(moves, a)), ...Object.keys(moves).filter(a => moves[a] === id)]]));
function topCounts(tiers, counts, top = TOP) {
  return Object.fromEntries(IDS.flatMap(id => tiers[id].filter(a => Object.hasOwn(counts, a)).sort((a, b) => counts[b] - counts[a]).slice(0, top)).map(a => [a, counts[a]]));
}
async function saveOfficial(today) {
  // Up to 3 tries each, a moment apart. A 404 goes straight back: the client has its own answer to that.
  const live = KrLive.client(async (url, opts = {}) => {
    for (let tries = 1; ; tries++) {
      await sleep(tries * 400);
      try {
        const r = await fetch(url, { ...opts, headers: { 'User-Agent': 'krillion-solver', ...opts.headers }, signal: AbortSignal.timeout(60000) });
        if (r.ok || r.status === 404 || tries >= 3) return r;
      } catch (e) { if (tries >= 3) throw e; }
    }
  }, 'https://krillion.io');
  try {
    const { date, prompts: asked } = await live.today();
    if (date !== today && date !== addDays(today, -1)) throw new Error(`its today is ${date}, ours is ${today}`);
    const prompts = [], size = ps => ps.reduce((s, p) => s + IDS.reduce((n, id) => n + p.tiers[id].length, 0), 0);
    for (const [i, p] of asked.entries()) {
      const answers = await live.round(date, i + 1);
      if (!answers) throw new Error(`p${i + 1}: no answers`);
      const aliases = {};
      for (const a of answers) if (a.aliases.length && a.tier !== 'deepcut') aliases[a.answer] = [...(aliases[a.answer] || []), ...a.aliases];
      prompts.push({ id: p.id, t: p.text.trim(), tiers: KrLive.toTiers(answers), aliases });
    }
    const saved = readSaved(date);
    let moved = 0;
    if (!saved) {
      fs.mkdirSync(OFFICIAL, { recursive: true });
      fs.writeFileSync(path.join(OFFICIAL, `${date}.json.gz`), zlib.gzipSync(JSON.stringify({ date, prompts }), { level: 9 }));
      console.log(`official/${date}.json.gz: Krillion's own answer sheet saved`);
    } else {
      if (size(prompts) < size(saved) * 0.9) throw new Error(`it has ${size(prompts)} answers now, ${size(saved)} before; keeping the saved one`);
      const moves = prompts.map((p, i) => movesBetween(saved[i].tiers, p.tiers)), n = moves.reduce((s, m) => s + Object.keys(m).length, 0);
      if (JSON.stringify(moves) !== JSON.stringify(readMoves(date) || moves.map(() => ({})))) {
        fs.writeFileSync(path.join(OFFICIAL, `${date}.moves.json`), JSON.stringify({ prompts: moves }));
        console.log(`official/${date}.moves.json: ${n} answers changed tier, came or went since the first save`);
        moved = n;
      }
    }
    const had = readCounts(date);
    if (had && !moved && Date.now() - Date.parse(had.at) < RECOUNT) return;
    const counts = await live.counts(date);
    fs.writeFileSync(path.join(OFFICIAL, `${date}.counts.json`), JSON.stringify({ at: new Date().toISOString(), prompts: prompts.map(p => topCounts(p.tiers, counts[p.id] || {})) }));
    console.log(`official/${date}.counts.json: most-typed counts saved`);
  } catch (e) { console.warn(`  Krillion's answer sheet: ${e.message}${readOfficial(today) ? '' : '; using the fan sources'}`); }
}

// A day with Krillion's own sheet: its answers and tiers, most typed first by its own counts, else The Word Finder's (without
// either, the last build's order). fan = buildDay's list, for wording; prev = the last build.
async function officialDay(date, freq, sheet, fan, prev) {
  const counts = readCounts(date);
  let popular = counts ? counts.prompts.map(c => new Map(Object.entries(c).map(([a, n]) => [norm(a), n]))) : [];
  if (!counts && date >= TWF_FIRST) {
    try { popular = parseTwfPopular(await get(`twf/${date}.html`, `https://www.thewordfinder.com/misc-solvers/krillion-answers/${date}/`)); } catch (e) {}
    if (popular.length !== 7) console.warn(`  ${date}: no most-typed counts; ${prev ? "keeping the last build's order" : 'ordered by familiarity'}`);
  }
  const fam = rankWith(freq, null);
  return sheet.map(o => {
    const i = +o.id.slice(1) - 1, f = fan && fan.length === 7 ? fan[i] : null;
    if (f && score(f.t, o.t) < 0.6) console.warn(`  ${date} ${o.id}: check wording: "${o.t}" vs fan "${f.t}"`);
    const pos = prev && new Map(IDS.flatMap(id => prev[i].tiers[id].map((a, j) => [norm(a), j])));
    const rank = popular.length === 7 || date < TWF_FIRST ? rankWith(freq, popular[i]) // most-typed counts, then familiarity
      : pos ? a => pos.has(norm(a)) ? 1e6 - pos.get(norm(a)) : fam(a) : fam;
    const tiers = merge(o.tiers, null, rank);
    const alt = f && [f.t, f.alt].find(x => x && norm(x) !== norm(o.t));
    return { t: o.t, ...(alt ? { alt } : {}), tiers };
  });
}

// One day -> [{ t, alt?, tiers }] (7 prompts), or null when no source has it yet. A source that fails is skipped.
async function buildDay(date, fresh, freq) {
  const tryGet = async (...a) => { try { return await get(...a); } catch (e) { console.warn(`  ${date}: ${e.message}`); return null; } };
  const run = runPrompts(await tryGet(`run/${date}.json`, `https://krillion.run/data/answers/${date}.json`, fresh, t => !!runPrompts(t)));
  const mcHtml = await tryGet(`mc/${date}.html`, `https://minutecryptic.today/krillion-answers/${date}`, fresh);
  const mc = mcHtml ? parseMc(mcHtml) : [];
  // The Word Finder's archive: the most-typed counts, and the answers when krillion.run has none.
  const html = date >= TWF_FIRST ? await tryGet(`twf/${date}.html`, `https://www.thewordfinder.com/misc-solvers/krillion-answers/${date}/`, fresh) : null;
  const sheet = path.join(CACHE, 'twf', `${date}.sheet.json`), twfFull = fs.existsSync(sheet); // its whole Deep Cut list, saved for Nov 3 only
  let twf = null, popular = [];
  if (html && html.includes(`"date":"${date}"`)) {
    try { if (!run) twf = parseTwf(html, twfFull ? fs.readFileSync(sheet, 'utf8') : null); } catch (e) { console.warn(`  ${date}: ${e.message}`); }
    try { popular = parseTwfPopular(html); } catch (e) { console.warn(`  ${date}: no most-typed counts (${e.message})`); }
  }
  const best = pickMain({ run, twf, twfFull, mc });
  if (!best) return null;
  const { main, partial } = best;
  const list = main.map((p, i) => {
    // Same day, same slot: the same prompt, even when a source words it a little differently.
    const other = main !== mc && mc.length === main.length ? mc[i] : null;
    if (other && score(other.text, p.text) < 0.6) console.warn(`  ${date} p${i + 1}: check wording: "${p.text}" vs "${other.text}"`);
    const out = { t: p.text, tiers: merge(p.tiers, other && other.tiers, rankWith(freq, popular.length === main.length ? popular[i] : null)) };
    if (other && norm(other.text) !== norm(p.text)) out.alt = other.text; // the game may show either wording
    return out;
  });
  list.missingCounts = date >= TWF_FIRST && popular.length !== main.length; // ordered without the most-typed counts
  list.partial = partial;
  return list;
}

async function main() {
  const today = todayET();
  await saveOfficial(today);
  const index = [];
  // English word counts from subtitles (github.com/hermitdave/FrequencyWords, CC BY-SA 4.0): "word count" per line.
  const freqText = await get('freq/en_50k.txt', 'https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt');
  if (!freqText) throw new Error('word frequency list not found');
  const freq = new Map(freqText.split('\n').map(l => l.trim().split(' ')).filter(x => x.length === 2).map(([w, n]) => [w, +n]));
  // Build into a side folder and swap it in at the end, so a failed run never leaves data/ half written.
  const TMP = OUT + '.new';
  fs.rmSync(TMP, { recursive: true, force: true });
  // The last build, so a day never goes backwards when a source is down or blocks us.
  const prevIndex = fs.existsSync(path.join(OUT, 'index.json')) ? JSON.parse(fs.readFileSync(path.join(OUT, 'index.json'), 'utf8')) : [];
  const previous = d => {
    const es = prevIndex.filter(e => e.d === d);
    if (es.length !== 7) return null;
    return Object.assign(es.map(e => ({ ...JSON.parse(fs.readFileSync(path.join(OUT, d, `p${e.p}.json`), 'utf8')), ...(e.a ? { alt: e.a } : {}) })), { partial: !!es[0].x });
  };
  const total = ps => ps.reduce((s, p) => s + IDS.reduce((n, id) => n + p.tiers[id].length, 0), 0);
  for (let d = FIRST_DAY; d <= today; d = addDays(d, 1)) {
    const fresh = d >= addDays(today, -1), prev = previous(d), done = prev && d < addDays(today, -7) && !process.argv.includes('--all');
    let prompts = null;
    if (!done) try { prompts = await buildDay(d, fresh, freq); } catch (e) { console.warn(`  ${d}: ${e.message}`); }
    const official = readOfficial(d);
    if (done) prompts = prev;
    else if (official) prompts = await officialDay(d, freq, official, prompts, prev); // the source of truth: no fallback needed
    else if (prev && (!prompts || total(prompts) < total(prev))) {
      console.warn(`  ${d}: sources gave ${prompts ? total(prompts) : 'no'} answers, the last build had ${total(prev)}; keeping the last build`);
      prompts = prev;
    } else if (prev && prompts.missingCounts && total(prompts) === total(prev)) {
      console.warn(`  ${d}: no most-typed counts this time; keeping the last build's order`);
      prompts = prev;
    }
    if (!prompts || prompts.length !== 7) { console.warn(`  ${d}: no source has it`); continue; }
    fs.mkdirSync(path.join(TMP, d), { recursive: true });
    prompts.forEach((p, i) => {
      if (!p.tiers.krillion.length) console.warn(`  ${d} p${i + 1}: no One in a Krillion answer in any source`);
      fs.writeFileSync(path.join(TMP, d, `p${i + 1}.json`), JSON.stringify({ t: p.t, tiers: p.tiers }));
      index.push({ d, n: diveOf(d), p: i + 1, t: p.t, ...(p.alt ? { a: p.alt } : {}), c: IDS.map(id => p.tiers[id].length), g: p.tiers.krillion, ...(prompts.partial ? { x: 1 } : {}) }); // x: partial lists
    });
  }
  if (!index.length) throw new Error('no days built; data/ left as it was');
  fs.writeFileSync(path.join(TMP, 'index.json'), JSON.stringify(index));
  for (const f of ['party.json', 'words.txt', 'classic.json']) { // made by party.js, build.js and classic.js, not by this
    if (fs.existsSync(path.join(OUT, f))) fs.copyFileSync(path.join(OUT, f), path.join(TMP, f));
  }
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.renameSync(TMP, OUT);
  const answers = index.reduce((s, e) => s + e.c.reduce((a, b) => a + b, 0), 0);
  console.log(`wrote ${index.length} prompts from ${index.length / 7} days (${answers.toLocaleString('en')} answers) to data/`);
}

// The update job runs this last, so a day that didn't make it turns the run red instead of passing unnoticed.
function check() {
  const today = todayET(), since = addDays(today, -7);
  const gone = missingDays(JSON.parse(fs.readFileSync(path.join(OUT, 'index.json'), 'utf8')), today).filter(d => d >= since);
  if (gone.length) { console.error(`data/ is missing ${gone.join(', ')}`); process.exit(1); }
  console.log(`data/ has every dive of the last week, today's (${today}) included${readOfficial(today) ? ", from Krillion's own sheet" : ''}.`);
}

module.exports = { parseMc, parseTwf, parseTwfPopular, merge, familiarity, rankWith, runPrompts, pickMain, topCounts, missingDays, movesBetween, withMoves, secondsToNext };
if (require.main === module && process.argv.includes('--next')) console.log(secondsToNext());
else if (require.main === module) (process.argv.includes('--check') ? Promise.resolve().then(check) : main()).catch(e => { console.error(e); process.exit(1); });
