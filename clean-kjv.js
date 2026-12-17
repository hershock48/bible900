// Take the translators' margin notes out of bible-data.js, in place.
//
// The KJV source we started from marks two different things with {braces}:
//   {it was}                        a word the 1611 translators supplied, which
//                                   is part of the verse (italic in print)
//   {the light from...: Heb. ...}   a note from the margin, which is not
// The reader strips punctuation before it shows a word, so both looked like
// scripture: Genesis 1:4 ran straight on into "the light from Heb between the
// light and between the darkness". 6,600 verses read that way.
//
// So this drops the notes, keeps the supplied words, and drops the «postscripts»
// after the epistles, which are later additions about where a letter was sent
// from. bible-data-kjv.js, an independent KJV already in this repo, settles the
// braces that could be either: {tarry: for} looks like a note and is a verse.
//
// The same comparison found chapters in the source with a verse missing and
// everything after it numbered one too low (Matthew 2 had no 2:16). Those
// chapters come whole from the other copy.
//
// Nothing is written unless every verse is within a few letters of the other
// copy or is listed below. Spelling differs between the two (Beersheba and
// Beer-sheba), which is what the allowance is for.
//
// Run: node clean-kjv.js          (add --check to compare without writing)

const fs = require('fs');

const FILE = 'bible-data.js';
const ALLOWANCE = 6; // letters a verse may differ by before a person looks at it

function load(file) {
    const source = fs.readFileSync(file, 'utf8');
    const name = source.match(/const (\w+)\s*=/)[1];
    const data = new Function(`${source}; return ${name};`)();
    return { source, name, data };
}

// Verses the two rules below cannot decide, each checked by eye against the
// other copy. Filled in from this script's own report.
const BY_HAND = {
    // The other copy repeats a phrase in these two. Ours is the KJV reading.
    '1 Chronicles 11:2': 'And moreover in time past, even when Saul was king, thou wast he that leddest out and broughtest in Israel: and the LORD thy God said unto thee, Thou shalt feed my people Israel, and thou shalt be ruler over my people Israel.',
    'Ezekiel 17:24': 'And all the trees of the field shall know that I the LORD have brought down the high tree, have exalted the low tree, have dried up the green tree, and have made the dry tree to flourish: I the LORD have spoken and have done it.',
    // The psalm title was missing the brackets every other title has.
    'Psalms 132:1': '[A Song of degrees.] LORD, remember David, and all his afflictions:',
    // Notes with no colon in them, and one with a stray brace.
    'Luke 10:22': 'All things are delivered to me of my Father: and no man knoweth who the Son is, but the Father; and who the Father is, but the Son, and he to whom the Son will reveal him.',
    'Luke 17:36': 'Two men shall be in the field; the one shall be taken, and the other left.',
    'Hebrews 10:34': 'For ye had compassion of me in my bonds, and took joyfully the spoiling of your goods, knowing in yourselves that ye have in heaven a better and an enduring substance.',
    // The source dropped the first clause.
    'Revelation 13:1': 'And I stood upon the sand of the sea, and saw a beast rise up out of the sea, having seven heads and ten horns, and upon his horns ten crowns, and upon his heads the name of blasphemy.',
};

// Chapters the source numbered wrongly or left a verse out of.
const WHOLE_CHAPTERS = [
    '1 Samuel 20', '1 Kings 22', 'Matthew 2', 'Matthew 22', 'Matthew 26', 'Mark 4', 'Mark 7', 'Mark 8',
];

function cleanVerse(text, reference) {
    const known = letters(reference || '');
    let out = text.replace(/«[^»]*»/g, ' ');
    // A supplied word can sit inside a note, so unwrap nested braces first.
    out = out.replace(/\{([^{}]*)\{([^{}]*)\}/g, '{$1$2');
    // Split on the braces: even pieces are plain text, odd ones were inside.
    // Built left to right so an undecided brace is judged against the words
    // already kept before it.
    let kept = '';
    out.split(/\{([^{}]*)\}/).forEach((piece, i) => {
        const undecided = i % 2 && /[:;]|\.\.\.|\bor,|\bHeb\b|\bGr\b/.test(piece);
        if (undecided && !known.includes(letters(kept).slice(-8) + letters(piece))) kept += ' ';
        else kept += piece;
    });
    return kept.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

// Function declaration, not const: cleanVerse above uses it too.
function letters(text) {
    return text.replace(/\[[^\]]*\]/g, ' ').toLowerCase().replace(/[^a-z]/g, '');
}

const main = load(FILE);
const other = load('bible-data-kjv.js');
const cleaned = {};
const suspect = [];
const replaced = [];
let changed = 0;

for (const book of Object.keys(main.data)) {
    cleaned[book] = {};
    for (const chapter of Object.keys(main.data[book])) {
        const reference = (other.data[book] || {})[chapter] || {};
        const takeWhole = WHOLE_CHAPTERS.includes(`${book} ${chapter}`);
        const verses = takeWhole ? reference : main.data[book][chapter];
        if (takeWhole) replaced.push(`${book} ${chapter}`);
        if (Object.keys(reference).length > Object.keys(verses).length) {
            suspect.push([`${book} ${chapter}`, '(short a verse)', '', '']);
        }
        cleaned[book][chapter] = {};
        for (const verse of Object.keys(verses).sort((a, b) => a - b)) {
            const ref = `${book} ${chapter}:${verse}`;
            const before = verses[verse];
            const after = BY_HAND[ref] || cleanVerse(before, reference[verse]);
            if (after !== before.trim()) changed++;
            cleaned[book][chapter][verse] = after;
            if (!after || /[{}«»]/.test(after)) suspect.push([ref, before, after, '(markup or empty)']);
            else if (reference[verse] && !BY_HAND[ref]) {
                const gap = letters(after).length - letters(reference[verse]).length;
                if (Math.abs(gap) > ALLOWANCE) suspect.push([ref, before, after, reference[verse]]);
            }
        }
    }
}

console.log(`verses changed: ${changed}`);
console.log(`chapters taken from the other copy: ${replaced.join(', ') || 'none'}`);
if (suspect.length) {
    console.log(`\n${suspect.length} verses need a person:`);
    for (const [ref, before, after, reference] of suspect) {
        console.log(`\n${ref}\n  was:   ${before}\n  now:   ${after}\n  other: ${reference.replace(/\s+/g, ' ')}`);
    }
    console.error('\nNothing written.');
    process.exit(1);
}

if (process.argv.includes('--check')) process.exit(0);

const header = main.source.slice(0, main.source.indexOf(`const ${main.name}`));
fs.writeFileSync(FILE, `${header}const ${main.name} = ${JSON.stringify(cleaned, null, 2)};\n`);
console.log(`wrote ${FILE}`);
