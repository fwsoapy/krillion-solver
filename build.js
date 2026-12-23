// Copies what the extension shares with the site into extension/: match.js, live.js and the answer data.
// Run after node update.js: node build.js. Then reload the extension in chrome://extensions.
// node build.js --zip also writes krillion-solver-extension.zip, the download on the website: the extension without the daily
// answers, which it gets from the website, and without anything local. Run it, and commit the zip, when extension/, match.js or
// live.js changed (node test.js fails while it's out of date).
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ext = path.join(__dirname, 'extension');
if (!fs.existsSync(path.join(__dirname, 'data', 'index.json'))) throw new Error('no data yet: run node update.js first');
// The word list for letter-pattern prompts ("Name an English word containing “bio”"): a-z words of 3+ letters with a vowel,
// most common first, kept in data/words.txt (tracked) and rebuilt here when the frequency list is cached.
// The list comes from film subtitles, so it drops slurs, sexual terms and strong profanity: auto answer types into public
// games. Stems match anywhere in the word; ^ and $ pin the short ones that are inside innocent words (basement, therapist).
const BLOCK = /fuck|shit|cunt|bitch|bastard|whore|slut|cocksuck|^dick|^cocks?$|^twat|^wank|prick|bollock|asshole|^arse(s|d|holes?)?$|^ass$|^asses$|jackass|dumbass|piss|nigg|chink|^spics?$|kike|gook|wetback|raghead|towelhead|beaner|^coons?$|^pakis?$|^japs?$|^wops?$|^yids?$|dago|tranny|fag|dyke|^homos?$|retard|spaz|spastic|mongoloid|midget|porn|puss|penis|vagina|dildo|orgasm|orgy|orgies|blowjob|handjob|^anal$|^anus$|boob|tits|titties|clit|^cums?$|^semen|sperm|^horny|masturbat|ejaculat|^rap(e|ed|es|ing|ist|ists)$|erotic|sexy|sexual|^sex|bdsm|fetish|nude|naked|hooker|^hoes?$|^skank|scrotum|testicle|^nazi|hitler/;
const freq = path.join(__dirname, '.cache', 'freq', 'en_50k.txt');
if (fs.existsSync(freq)) {
  const all = fs.readFileSync(freq, 'utf8').split('\n').map(l => l.split(' ')[0]).filter(w => /^[a-z]{3,}$/.test(w) && /[aeiouy]/.test(w));
  const words = all.filter(w => !BLOCK.test(w));
  fs.writeFileSync(path.join(__dirname, 'data', 'words.txt'), words.join('\n'));
  console.log(`data/words.txt: ${words.length} words (${all.length - words.length} blocked).`);
}
for (const f of ['match.js', 'live.js']) fs.copyFileSync(path.join(__dirname, f), path.join(ext, f));
fs.rmSync(path.join(ext, 'data'), { recursive: true, force: true });
fs.cpSync(path.join(__dirname, 'data'), path.join(ext, 'data'), { recursive: true });
if (!fs.existsSync(path.join(ext, 'data', 'words.txt'))) console.log('No data/words.txt and no .cache/freq/en_50k.txt (node update.js downloads it): skipped the word list.');
// Party answers (data/party.json, from node party.js) came along with data/.
if (fs.existsSync(path.join(ext, 'data', 'party.json'))) console.log(`extension/data/party.json: ${JSON.parse(fs.readFileSync(path.join(ext, 'data', 'party.json'), 'utf8')).length} party prompts.`);
else console.log('No data/party.json (node party.js makes it): skipped party answers.');
// Extra prompts (extra.js): data/classic.json, then the local unlicensed dump. The extension reads extra.json, not classic.json.
const extra = require('./extra.js');
fs.rmSync(path.join(ext, 'data', 'classic.json'), { force: true });
if (process.argv.includes('--zip')) {
  extra(false);
  const files = ['manifest.json', 'sw.js', 'content.js', 'match.js', 'live.js', ...fs.readdirSync(path.join(ext, 'icons')).sort().map(f => `icons/${f}`),
    ...['words.txt', 'party.json', 'extra.json'].map(f => `data/${f}`).filter(f => fs.existsSync(path.join(ext, f)))];
  const out = path.join(__dirname, 'krillion-solver-extension.zip');
  fs.writeFileSync(out, zip(files.map(f => [`krillion-solver-extension/${f}`, fs.readFileSync(path.join(ext, f))])));
  console.log(`krillion-solver-extension.zip: ${files.length} files, ${Math.round(fs.statSync(out).size / 1024)} KB.`);
}
extra();
// Owner-only Test mode switch: on when the gitignored marker .cache/local-test-mode exists. extension/data/ is gitignored too.
const local = path.join(ext, 'data', 'local.json');
if (fs.existsSync(path.join(__dirname, '.cache', 'local-test-mode'))) fs.writeFileSync(local, JSON.stringify({ testMode: true }));
else fs.rmSync(local, { force: true });
const n = JSON.parse(fs.readFileSync(path.join(ext, 'data', 'index.json'), 'utf8')).length;
console.log(`extension/ ready: ${n} prompts. Load it unpacked from chrome://extensions.`);

// A zip file from [name, bytes] pairs. Every file is dated the same, so the same files give the same zip.
function zip(files) {
  const parts = [], dir = [], DATE = 0x5c21; // 2026-01-01
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), z = zlib.deflateRawSync(data, { level: 9 }), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(8, 4); h.writeUInt16LE(DATE, 8); // version, deflate, date
    h.writeUInt32LE(zlib.crc32(data), 10); h.writeUInt32LE(z.length, 14); h.writeUInt32LE(data.length, 18); h.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04'), h, n, z);
    dir.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), h, tail.subarray(0, 14), n);
    at += 30 + n.length + z.length;
  }
  const end = Buffer.alloc(18), size = dir.reduce((s, b) => s + b.length, 0);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(size, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, ...dir, Buffer.from('PK\x05\x06'), end]);
}
