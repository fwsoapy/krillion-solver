// Service worker: serves answer data to the panel and opens the panel from the toolbar icon.
// Daily answers come from the website, which the update job refreshes every few hours, so new dives show up without
// rebuilding the extension. A copy bundled with it (data/, made by ../build.js) is used for what hasn't changed since, and
// when the website can't be reached. A day neither has yet: content.js asks the game itself (live.js).
const SITE = 'https://fwsoapy.github.io/krillion-solver/data/';
const INDEX_MS = 10 * 60e3, FRESH_MS = 60e3; // how long the website's prompt list is good for; the same when a prompt isn't on it
// The collector's Apps Script web app URL (see collector/README.md). Empty: "Contribute answers" sends nothing.
const CONTRIBUTE_URL = 'https://script.google.com/macros/s/AKfycbz0n0fWcs1GwbZi0MFAOv7ymTW-v5jEgY8n0lRvlymPF8ueUirg96Ecfdu8PsIxHpVE/exec';

const getJSON = async (url, opts) => { const r = await fetch(url, opts); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
const mine = f => chrome.runtime.getURL(`data/${f}`);

let bundled = null, site = null, askedAt = 0, asking = null; // index.json: the extension's copy, the website's, when it was last asked, and a request under way
async function index(fresh) {
  bundled = bundled || await getJSON(mine('index.json')).catch(() => []);
  if (Date.now() - askedAt > (fresh || !site ? FRESH_MS : INDEX_MS)) asking = asking || getJSON(`${SITE}index.json`, { cache: 'no-cache', signal: AbortSignal.timeout(10000) })
    .then(j => { if (Array.isArray(j) && j.length && j.every(e => e && e.d && e.p && e.t)) site = j; }, () => {})
    .finally(() => { askedAt = Date.now(); asking = null; });
  if (asking) await asking;
  const last = l => (l && l.length ? l[l.length - 1].d : '');
  return last(site) >= last(bundled) && site ? site : bundled;
}

// One prompt's answers: the bundled file when the website's has the same answers (its counts match), else the website's.
async function prompt(d, p) {
  await index(); // Chrome may have stopped this worker since the panel asked for the list
  const at = l => (l || []).find(e => e.d === d && e.p === p), b = at(bundled), s = at(site);
  const web = () => getJSON(`${SITE}${d}/p${p}.json`, { cache: 'no-cache', signal: AbortSignal.timeout(20000) }), own = () => getJSON(mine(`${d}/p${p}.json`));
  return b && (!s || String(s.c) === String(b.c)) ? own().catch(web) : web().catch(own);
}

// The word list (data/words.txt) as one string. The panel asks once per page and keeps it.
async function wordList() {
  const r = await fetch(mine('words.txt'));
  if (!r.ok) throw new Error(`words.txt: ${r.status}`);
  return r.text();
}

// Party prompts the archive lacks, with answers (data/party.json, made by ../party.js). The website's copy is refreshed
// every few hours from the collector, so that comes first, at most every 6 hours; on any error the last list or the bundled copy.
let partyList = null, partyAt = 0;
const party = async () => {
  if (partyList && Date.now() - partyAt < 6 * 3600e3) return partyList;
  partyAt = Date.now();
  return partyList = await fetch(`${SITE}party.json`, { cache: 'no-cache' }).then(r => r.ok ? r.json() : Promise.reject(new Error(`party.json: ${r.status}`)))
    .then(j => Array.isArray(j) && j.length && j.every(p => p && typeof p.t === 'string') ? j : Promise.reject(new Error('bad party.json')))
    .catch(() => partyList || getJSON(mine('party.json')).catch(() => []));
};

// Extra prompts bundled only in a local build (data/extra.json, made by ../extra.js). Missing: none.
let extraList = null;
const extra = async () => extraList = extraList || await getJSON(mine('extra.json')).catch(() => []);
// Local build flags (data/local.json, from build.js). Missing: none.
const local = () => getJSON(mine('local.json')).catch(() => ({}));

// Sends { items: [{ prompt, answers: [{ answer, tier }] }] }. text/plain skips the CORS preflight Apps Script can't answer.
async function contribute(items) {
  if (!CONTRIBUTE_URL) throw new Error('no collector URL set');
  const r = await fetch(CONTRIBUTE_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ items }) });
  const j = r.ok ? await r.json() : null;
  if (!j || !j.ok) throw new Error(`collector: ${r.status} ${j ? j.error : ''}`);
  return true;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // "sleep": the panel's timer while its tab is hidden (Chrome slows a hidden tab's own timers, not this worker's).
  const job = msg.type === 'index' ? index(msg.fresh) : msg.type === 'prompt' ? prompt(msg.d, msg.p)
    : msg.type === 'contribute' ? contribute(msg.items) : msg.type === 'words' ? wordList() : msg.type === 'party' ? party() : msg.type === 'extra' ? extra() : msg.type === 'local' ? local()
    : msg.type === 'sleep' ? new Promise(r => setTimeout(() => r(true), Math.min(Math.max(+msg.ms || 0, 0), 10000))) : null;
  if (!job) return false;
  job.then(data => reply({ data }), err => reply({ error: String(err) }));
  return true; // reply comes later
});

const SITES = /^https:\/\/([a-z0-9-]+\.)?krillion\.io\//i;
chrome.action.onClicked.addListener(async tab => {
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
  } catch {
    // Tab was open before the extension loaded: add the panel now.
    if (!SITES.test(tab.url || '')) return;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['match.js', 'live.js', 'content.js'] });
  }
});
