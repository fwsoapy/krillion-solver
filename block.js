// Slurs, sexual terms and strong profanity, kept out of the word list (build.js) and the collected party answers (party.js):
// auto answer types into public games. Stems match anywhere in the word; ^ and $ pin the short ones that are inside
// innocent words (basement, therapist).
const { norm } = require('./match.js');
const BLOCK = /fuck|shit|cunt|bitch|bastard|whore|slut|cocksuck|^dick|^cocks?$|^twat|^wank|prick|bollock|asshole|^arse(s|d|holes?)?$|^ass$|^asses$|jackass|dumbass|piss|nigg|chink|^spics?$|kike|gook|wetback|raghead|towelhead|beaner|^coons?$|^pakis?$|^japs?$|^wops?$|^yids?$|dago|tranny|fag|dyke|^homos?$|retard|spaz|spastic|mongoloid|midget|porn|puss|penis|vagina|dildo|orgasm|orgy|orgies|blowjob|handjob|^anal$|^anus$|boob|tits|titties|clit|^cums?$|^semen|sperm|^horny|masturbat|ejaculat|^rap(e|ed|es|ing|ist|ists)$|erotic|sexy|sexual|^sex|bdsm|fetish|nude|naked|hooker|^hoes?$|^skank|scrotum|testicle|^nazi|hitler/;
// An answer with any such word in it.
const rude = a => norm(a).split(' ').some(w => BLOCK.test(w));
module.exports = { BLOCK, rude };
