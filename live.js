// Krillion's own answer sheet for today, loaded the way its results page loads it. Shared by update.js (which saves it) and
// the extension (which asks for it on the game's page when the website doesn't have today yet). Used with Krillion's permission.
//   /api/today                    today's date and 7 prompts
//   renderDailyAnswerRound        a Next.js server action: one prompt's answers, tiers and aliases. Today only; other days answer null.
//   /api/answer-popularity?date=  how many players gave each answer. Today only.
// The action is called by an id that changes when the game updates, so it's looked up in the page's scripts.
(() => {
  const { TIERS } = globalThis.KrMatch || require('./match.js');
  const IDS = TIERS.map(t => t.id);

  const chunkUrls = html => [...new Set(html.match(/\/_next\/static\/[^"'\\\s]+?\.js(?:\?[^"'\\\s]*)?(?=["'\\\s])/g) || [])];
  const findAction = js => (js.match(/"([0-9a-f]{40,64})",[^"]{0,200},"renderDailyAnswerRound"/) || [])[1] || null;

  // The answer to the call -> [{ answer, tier, aliases }], or null when there's no sheet (not today). It's React's own format:
  // one "id:json" per line, with "$undefined" for nothing and "$$" for a text that starts with "$".
  function parseRound(text) {
    const str = v => (typeof v !== 'string' || v === '$undefined' ? '' : v.startsWith('$$') ? v.slice(1) : v[0] === '$' ? '' : v).trim();
    for (const line of text.split('\n')) {
      const m = line.match(/^[0-9a-f]+:(?=\[)/);
      if (!m) continue;
      const row = JSON.parse(line.slice(m[0].length)), list = row && row[3] && row[3].answers;
      if (!Array.isArray(list) || !list.length) continue;
      return list.map(a => {
        const answer = str(a && a.answer);
        if (!answer || !IDS.includes(a.tier)) throw new Error(`bad answer ${JSON.stringify(a)}`);
        return { answer, tier: a.tier, aliases: (Array.isArray(a.aliases) ? a.aliases : []).map(str).filter(Boolean) };
      });
    }
    return null;
  }
  // counts ({ answer: players }): each tier most typed first. Without them it stays in the sheet's order, A to Z.
  const toTiers = (answers, counts = {}) => {
    const tiers = Object.fromEntries(IDS.map(id => [id, []])), n = a => (Object.hasOwn(counts, a) ? counts[a] : 0);
    for (const a of answers) tiers[a.tier].push(a.answer);
    for (const id of IDS) tiers[id].sort((a, b) => n(b) - n(a));
    return tiers;
  };

  // get: fetch, or something like it. base: the game's origin.
  function client(get, base) {
    const ok = async (url, opts) => {
      const r = await get(base + url, opts);
      if (!r.ok) throw Object.assign(new Error(`${base}${url}: HTTP ${r.status}`), { status: r.status });
      return r;
    };
    let action = null; // the lookup, shared by calls made at the same time
    const lookUp = async () => {
      const urls = chunkUrls(await (await ok('/')).text());
      const ids = await Promise.all(urls.map(u => ok(u).then(r => r.text()).then(findAction, () => null)));
      const id = ids.find(Boolean);
      if (!id) throw new Error(`the answer sheet call is not in any of the page's ${urls.length} scripts`);
      return id;
    };
    async function call(date, p) {
      action = action || lookUp();
      const mine = action;
      try {
        return await (await ok('/', {
          method: 'POST', headers: { 'Next-Action': await mine, Accept: 'text/x-component', 'Content-Type': 'text/plain;charset=UTF-8' },
          body: JSON.stringify([date, `p${p}`, null, 'web']),
        })).text();
      } catch (e) {
        if (action === mine) action = null; // look it up again next time
        throw e;
      }
    }
    return {
      // { date, prompts: [{ id: "p1", text }] }
      today: async () => {
        const t = await (await ok('/api/today')).json();
        if (!t || !/^\d{4}-\d\d-\d\d$/.test(t.date) || !Array.isArray(t.prompts) || t.prompts.length !== 7 || !t.prompts.every((p, i) => p && p.id === `p${i + 1}` && typeof p.text === 'string'))
          throw new Error('/api/today: not 7 prompts');
        return t;
      },
      // One prompt's answers (p = 1 to 7), or null when the day isn't today.
      round: async (date, p) => parseRound(await call(date, p).catch(e => { if (e.status !== 404) throw e; return call(date, p); })),
      // { p1: { answer: players } }
      counts: async date => {
        const c = await (await ok(`/api/answer-popularity?date=${date}`)).json();
        if (!c || c.date !== date || !c.prompts || typeof c.prompts !== 'object') throw new Error('/api/answer-popularity: bad shape');
        return c.prompts;
      },
    };
  }

  const api = { chunkUrls, findAction, parseRound, toTiers, client };
  if (typeof module !== 'undefined') module.exports = api;
  globalThis.KrLive = api;
})();
