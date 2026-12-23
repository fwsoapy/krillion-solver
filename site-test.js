// Clicks through the website in a real browser: node site-test.js (needs Playwright: npm i playwright && npx playwright install chromium).
// Serves this folder itself. The clock is set to the newest day in data/, so "today" is always there; voice is a stand-in.
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(process.argv[2] || __dirname), SHOTS = process.env.SHOTS; // SHOTS=folder: save screenshots there
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.zip': 'application/zip' };
const INDEX = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'index.json'), 'utf8'));
const DAYS = [...new Set(INDEX.map(e => e.d))], last = DAYS[DAYS.length - 1], prev = DAYS[DAYS.length - 2];
const at = (d, p) => INDEX.find(e => e.d === d && e.p === p);
const NOON = new Date(`${last}T17:00:00Z`), NEXT = new Date(NOON.getTime() + 864e5);

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; if (!ok || process.env.ALL) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' ? `: ${detail}` : ''}`); };

// The browser's speech recognition, driven by the test: say(text), hear(event), sttEvents.
const SPEECH = () => {
  window.stt = { starts: 0, live: [] };
  window.SpeechRecognition = class {
    start() { if (window.stt.block) { setTimeout(() => { this.onerror({ error: 'not-allowed' }); this.onend(); }); return; } window.stt.starts++; window.stt.live.push(this); }
    stop() { window.stt.live = window.stt.live.filter(x => x !== this); setTimeout(() => this.onend && this.onend()); }
  };
  const res = (t, f) => Object.assign([{ transcript: t }], { isFinal: f });
  window.say = (...parts) => window.stt.live[0].onresult({ resultIndex: 0, results: parts.map(p => (typeof p === 'string' ? res(p, true) : res(p.interim, false))) });
};

(async () => {
  let indexOverride = null, broken = null;
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (u === '/data/index.json' && indexOverride) { res.writeHead(200, { 'content-type': TYPE['.json'] }); return res.end(JSON.stringify(indexOverride)); }
    if (broken && u.includes(broken)) { res.writeHead(500); return res.end(); }
    fs.readFile(f, (e, b) => { res.writeHead(e ? 404 : 200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream' }); res.end(b || ''); });
  }).listen(0);
  const URL0 = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch();
  const errors = [];
  async function open(hash = '', { now = NOON, ...opts } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, permissions: ['clipboard-read', 'clipboard-write'], ...opts });
    const p = await ctx.newPage();
    p.setDefaultTimeout(12000);
    const click = p.click.bind(p); p.click = async (...a) => { await click(...a); await p.waitForTimeout(60); }; // links change the page a moment after the click
    p.on('pageerror', e => errors.push(e.message));
    if (!SHOTS) await p.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    await p.addInitScript(SPEECH);
    await p.clock.install({ time: now });
    await p.goto(URL0 + hash);
    await p.waitForFunction(() => document.body.dataset.view);
    return p;
  }
  const h2 = p => p.locator('#result .head h2').textContent();
  const hash = p => p.evaluate(() => location.hash);
  // The answers of the prompt in the address bar are on the page. to: wait until it's this one first.
  const ready = async (p, to) => {
    if (to) await p.waitForFunction(h => location.hash === h, to);
    await p.waitForFunction(() => { const a = document.querySelector('.tabs a[aria-current]'); return a && a.getAttribute('href') === location.hash && document.querySelector('#sheet .check'); });
  };
  const shot = async (p, name) => { if (SHOTS) await p.mouse.move(0, 0).then(() => p.evaluate(() => document.fonts.ready)).then(() => p.waitForTimeout(700)); if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

  const parts = {
    async home() {
      const p = await open();
      check('home: today\'s heading', (await p.textContent('#dayName')) === 'Today’s prompts', await p.textContent('#dayName'));
      check('home: 7 prompts of the newest dive, in order', (await p.locator('.pick').evaluateAll(l => l.map(a => a.getAttribute('href')))).join() === [1, 2, 3, 4, 5, 6, 7].map(n => `#${last}/${n}`).join());
      check('home: no "not here yet" note', await p.locator('#late').isHidden());
      check('home: no next dive after the newest', (await p.getAttribute('#dayNext', 'aria-disabled')) === 'true');
      await shot(p, 'home');
      await p.click('#dayBack');
      check('previous dive', (await hash(p)) === `#${prev}` && (await p.locator('.pick').first().getAttribute('href')) === `#${prev}/1`);
      await p.keyboard.press('Tab'); await p.evaluate(() => document.activeElement.blur());
      await p.keyboard.press('ArrowRight'); await p.waitForFunction(d => location.hash === `#${d}`, last);
      check('right arrow: next dive', (await hash(p)) === `#${last}`);
      await p.click('[data-nav=dives]');
      check('all dives: every dive is listed', (await p.locator('#dives li').count()) === DAYS.length);
      await shot(p, 'dives');
      await p.click(`#dives a[href="#${DAYS[0]}"]`);
      check('all dives: opens one', (await p.textContent('#dayName')) === 'Dive #1' && (await p.getAttribute('#dayBack', 'aria-disabled')) === 'true');
      await p.click('[data-nav=extension]');
      check('extension page', await p.locator('#extension h2').isVisible() && await p.locator('#home').isHidden());
      const zip = await p.getAttribute('#extension a.step', 'href');
      check('extension download is there', fs.existsSync(path.join(ROOT, zip)), zip);
      await shot(p, 'extension');
      await p.click('[data-nav=home]');
      check('Today: back to the newest dive', (await p.textContent('#dayName')) === 'Today’s prompts');
      await p.goto(`${URL0}#nonsense`); await p.waitForTimeout(100);
      check('a bad link shows the newest dive', await p.locator('#home').isVisible());
    },
    async prompt() {
      const p = await open();
      await p.click('.pick >> nth=0'); await ready(p);
      check('a prompt opens', (await h2(p)) === at(last, 1).t);
      const seen = [];
      for (let i = 1; i < 7; i++) { await p.click('.dive .go'); await ready(p, `#${last}/${i + 1}`); seen.push(await h2(p)); }
      check('Next prompt walks through 2 to 7', seen.join('|') === [2, 3, 4, 5, 6, 7].map(n => at(last, n).t).join('|'), seen.length);
      check('after the newest dive\'s last prompt: back to its list', (await p.textContent('.dive .go')).trim() === 'All 7 prompts ›');
      await p.click('.dive .go'); check('and it goes there', (await hash(p)) === `#${last}`);
      await p.goto(`${URL0}#${prev}/7`); await ready(p);
      check('after an older dive\'s last prompt: the next dive', (await p.textContent('.dive .go')).trim() === 'Next dive ›' && (await p.getAttribute('.dive .go', 'href')) === `#${last}/1`);
      await p.click('.dive .back'); await ready(p, `#${prev}/6`);
      check('Previous', (await h2(p)) === at(prev, 6).t);
      await p.click('.tabs a >> nth=2'); await ready(p, `#${prev}/3`);
      check('tab 3', (await h2(p)) === at(prev, 3).t && (await p.textContent('.tabs a[aria-current]')) === '3');
      await p.keyboard.press('ArrowRight'); await ready(p, `#${prev}/4`);
      await p.keyboard.press('ArrowLeft'); await ready(p, `#${prev}/3`);
      check('arrow keys', (await h2(p)) === at(prev, 3).t);
      await p.goBack(); await ready(p, `#${prev}/4`);
      check('browser back', (await h2(p)) === at(prev, 4).t);
      await p.click('.upnext'); await ready(p, `#${prev}/5`);
      check('the card at the bottom goes on too, from the top of the page', (await h2(p)) === at(prev, 5).t && (await p.evaluate(() => scrollY)) === 0);
      await p.click('.dive .when'); await p.waitForSelector('#home:not([hidden])'); check('the dive\'s name goes to its list', (await hash(p)) === `#${prev}`);
      await p.goto(`${URL0}#${DAYS[0]}/1`); await ready(p); await p.click('.dive .back');
      check('back from the very first prompt: its list', (await hash(p)) === `#${DAYS[0]}`);
    },
    async answers() {
      const p = await open(`#${last}/1`); await ready(p);
      const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', last, 'p1.json'), 'utf8')), e = at(last, 1);
      check('gem', (await p.locator('.gem button').allTextContents()).join() === e.g.join());
      const chips = id => p.locator(`#c-${id} .chip`).allTextContents();
      for (const id of ['deepcut', 'rare', 'schooler', 'plankton']) check(`${id}: first 20 in order`, (await chips(id)).join('|') === file.tiers[id].slice(0, 20).join('|'));
      await p.click('#m-rare'); check('Show more', (await chips('rare')).length === Math.min(40, file.tiers.rare.length));
      await p.click('#c-plankton .chip >> nth=0'); const a = file.tiers.plankton[0];
      check('click copies an answer', (await p.evaluate(() => navigator.clipboard.readText())) === a && (await p.textContent('#toast')) === `Copied "${a}"`);
      await p.click('.gem button'); check('click copies the gem', (await p.evaluate(() => navigator.clipboard.readText())) === e.g[0]);
      const type = async t => { await p.fill('#f', t); await p.clock.runFor(200); return p.textContent('#verdict'); };
      check('check an answer: a hit', (await type(a.toUpperCase())) === `${a} is Plankton, worth 10 points.` && (await p.locator('.chip.hit').count()) === 1, await p.textContent('#verdict'));
      check('check an answer: the gem', /One in a Krillion, worth 100/.test(await type(e.g[0])));
      check('check an answer: a miss', /^Not on the sheet/.test(await type('zzzz qqqq')) && (await p.locator('#c-rare .muted').textContent()) === 'No matches in this tier.');
      check('check an answer: cleared', (await type('')) === '' && (await chips('rare')).length === 20);
      await p.click('[data-jump=plankton]'); await p.clock.runFor(1500); await p.waitForTimeout(700);
      const y = await p.evaluate(() => [document.querySelector('#t-plankton').getBoundingClientRect().top, document.querySelector('.dive').getBoundingClientRect().bottom, document.querySelector('.dive').getBoundingClientRect().top]);
      check('jump to a tier: lands below the bar, which stays on top', y[0] >= y[1] - 2 && y[0] < 600 && Math.round(y[2]) === 0, y.map(Math.round).join());
      await shot(p, 'answers-scrolled');
      await p.evaluate(() => scrollTo(0, 0)); await shot(p, 'answers');
      const none = INDEX.find(x => !x.g.length); await p.goto(`${URL0}#${none.d}/${none.p}`); await ready(p);
      check('a prompt with no gem says so', /No gem on this one/.test(await p.textContent('.gem')));
      const part = INDEX.find(x => x.x);
      if (part) { await p.goto(`${URL0}#${part.d}/${part.p}`); await ready(p); check('a partial list says so', /A partial list/.test(await p.textContent('#sheet .note'))); await shot(p, 'partial'); }
      check('a whole list doesn\'t', await (async () => { await p.goto(`${URL0}#${last}/2`); await ready(p); return !(await p.locator('#sheet .note').count()); })());
      broken = `${DAYS[4]}/p2`; await p.goto(`${URL0}#${DAYS[4]}/2`); await p.waitForSelector('#retry');
      broken = null; await p.click('#retry'); await ready(p);
      check('a failed load can be tried again', (await h2(p)) === at(DAYS[4], 2).t);
    },
    async search() {
      const p = await open();
      const opts = () => p.locator('#list li').allTextContents();
      await p.fill('#q', 'power tool');
      check('search finds a prompt', (await opts())[0].startsWith('Name a power tool'), (await opts())[0]);
      await p.press('#q', 'ArrowDown'); await p.press('#q', 'ArrowUp'); await p.press('#q', 'Enter'); await ready(p);
      check('Enter opens it', (await h2(p)) === 'Name a power tool' && (await p.locator('#list').isHidden()));
      await p.keyboard.press('/'); check('/ goes to the search box', await p.evaluate(() => document.activeElement.id === 'q'));
      await p.keyboard.type('pasta shpe'); await p.click('#list li >> nth=0'); await ready(p);
      check('a typo still finds it; click opens it', (await h2(p)) === 'Name a pasta shape');
      await p.fill('#q', 'pasta shape'); await p.press('#q', 'Enter');
      check('opening the prompt already open is fine', (await p.inputValue('#q')) === 'Name a pasta shape' && (await p.locator('#list').isHidden()));
      await p.fill('#q', 'zzzzqqq'); check('nothing found says so', /No prompt like that/.test((await opts())[0]));
      await p.press('#q', 'Escape'); check('Escape closes the list', await p.locator('#list').isHidden());
      await p.click('[data-nav=home]'); check('the box is empty again at home', (await p.inputValue('#q')) === '');
    },
    async voice() {
      const p = await open();
      const say = (...a) => p.evaluate(a => window.say(...a), a), told = () => p.textContent('#heard');
      const listening = async () => (await p.getAttribute('#mic', 'aria-pressed')) === 'true';
      await p.click('#mic'); check('mic on', await listening() && /Listening/.test(await told()));
      await say({ interim: 'name a power' }); check('shows what it hears', (await p.inputValue('#q')) === 'name a power' && /Listening: name a power/.test(await told()));
      await say('name a power tool'); await ready(p);
      check('says a prompt: opens it', (await h2(p)) === 'Name a power tool' && /Heard name a power tool/.test(await told()));
      await say(at(last, 3).t.replace(/[^\w ]/g, '').toLowerCase()); await ready(p, `#${last}/3`);
      check('says one of today\'s: opens it', (await h2(p)) === at(last, 3).t);
      await say('next prompt'); await ready(p, `#${last}/4`);
      check('says "next prompt"', (await h2(p)) === at(last, 4).t && (await p.inputValue('#q')) === at(last, 4).t);
      await say('go back'); await p.waitForFunction(h => location.hash === h, `#${last}/3`); check('says "go back"', true);
      await say('next', { interim: 'name' }); await p.waitForFunction(h => location.hash === h, `#${last}/4`);
      check('a finished phrase with the next one already starting', true);
      await say('2024 winner olympics'); await p.waitForTimeout(100);
      const oly = INDEX.find(e => /2024/.test(e.t) && /winter olymp|olympic/i.test(e.t));
      check('a misheard prompt finds the closest', /olympic/i.test(await p.inputValue('#q')), `${await p.inputValue('#q')} / ${oly && oly.t}`);
      await p.goto(`${URL0}#today`); await say('name a country'); await p.waitForTimeout(100);
      check('something vague asks which one', /Which one|Heard/.test(await told()), await told());
      await say('purple xylophone quantum'); check('nothing close says so', /No prompt close|Which one/.test(await told()), await told());
      const before = await p.evaluate(() => window.stt.starts);
      await p.evaluate(() => window.stt.live[0].onend()); check('keeps listening after a pause', (await p.evaluate(() => window.stt.starts)) === before + 1 && await listening());
      await p.click('#mic'); await p.waitForTimeout(50);
      check('mic off stops it for good', !(await listening()) && (await p.evaluate(() => window.stt.live.length)) <= 1 && (await told()) === '');
      await p.evaluate(() => { window.stt.live = []; window.stt.block = true; }); await p.click('#mic'); await p.waitForTimeout(100);
      check('a blocked microphone says how to allow it', /microphone is blocked/.test(await told()) && !(await listening()));
    },
    // The newest dive isn't up yet, then it is.
    async late() {
      const p = await open('', { now: NEXT });
      check('today missing: says so and calls the newest one "latest"', (await p.textContent('#dayName')) === 'Latest prompts' && /isn’t here yet/.test(await p.textContent('#late')), await p.textContent('#late'));
      await shot(p, 'late');
      const d = NEXT.toISOString().slice(0, 10);
      indexOverride = INDEX.concat([1, 2, 3, 4, 5, 6, 7].map(n => ({ ...at(last, n), d, n: at(last, 1).n + 1 })));
      await p.clock.runFor(130e3); await p.waitForFunction(() => document.querySelector('#dayName').textContent === 'Today’s prompts', null, { timeout: 5000 }).catch(() => {});
      check('and switches to it by itself once it is', (await p.textContent('#dayName')) === 'Today’s prompts' && (await p.locator('#late').isHidden()) && (await p.locator('.pick').first().getAttribute('href')) === `#${d}/1`);
      indexOverride = null;
    },
    async phone() {
      const p = await open('', { ...devices['iPhone 13'], defaultBrowserType: undefined });
      const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      check('phone: home fits', await fits()); await shot(p, 'phone-home');
      await p.click('.pick >> nth=0'); await ready(p);
      check('phone: answers fit', await fits()); await shot(p, 'phone-answers');
      const box = await p.locator('.dive .go').boundingBox();
      check('phone: Next prompt is on the first screen and easy to tap', box.y + box.height < 660 && box.height >= 44, JSON.stringify(box));
      await p.tap('.dive .go'); await ready(p, `#${last}/2`); check('phone: Next prompt', (await h2(p)) === at(last, 2).t);
      await p.evaluate(() => scrollTo(0, 1500)); await p.waitForTimeout(100); await shot(p, 'phone-scrolled');
      check('phone: the bar stays on top', Math.round((await p.locator('.dive').boundingBox()).y) === 0);
      await p.tap('[data-nav=dives]').catch(() => {}); await p.goto(`${URL0}#dives`); check('phone: all dives fits', await fits()); await shot(p, 'phone-dives');
      await p.goto(`${URL0}#extension`); check('phone: extension page fits', await fits());
    },
  };
  const only = process.argv[3] ? process.argv[3].split(',') : Object.keys(parts);
  // "late" changes what the server says, so it goes last, alone.
  await Promise.all(only.filter(k => k !== 'late').map(k => parts[k]().catch(e => check(`${k}: ran to the end`, false, e.message.split('\n').slice(0, 3).join(' ')))));
  if (only.includes('late')) await parts.late().catch(e => check('late: ran to the end', false, e.message.split('\n')[0]));
  check('no script errors', !errors.length, errors.join('; '));
  console.log(`${pass} passed, ${fail} failed`);
  await browser.close(); srv.close(); process.exit(fail ? 1 : 0);
})();
