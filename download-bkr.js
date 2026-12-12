// Build bible-data-bkr.js: the Czech Bible kralická, 1613 edition.
//
//   node download-bkr.js                    downloads the source, then builds
//   node download-bkr.js path/to/CzeBKR.json  builds from a copy already on disk
//
// Source: https://github.com/scrollmapper/bible_databases
//         formats/json/CzeBKR.json ("CzeBKR: Czech Bible Kralicka")
// The Bible kralická of 1613 is public domain. eBible.org publishes the same
// text as ces1613 and marks it "public domain"; Genesis 1:1, Psalm 23:1 and
// John 3:16 there match this source word for word (checked 2026-12-12).
//
// Three things this does to the source, and why:
//
// 1. Book names become the names bible-data.js (KJV) uses. The source says
//    "I Samuel" and "Revelation of John"; every other file in this app says
//    "1 Samuel" and "Revelation". The books are in the same order with the
//    same chapter counts, and the script refuses to write if that stops
//    being true.
// 2. Words in {braces} are dropped. They are alternate readings set beside
//    the text, such as "přední kněží {biskupy}". A speed reader flashes one
//    word at a time, so a gloss would read as part of the verse.
// 3. Everything is checked before the file is written: 66 books, 1,189
//    chapters, 31,102 verses, no empty verse, and three known verses.
//
// The source is parsed as JSON and never run as code.

const fs = require('fs');
const https = require('https');

const SOURCE_URL = 'https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/CzeBKR.json';
const OUT_FILE = 'bible-data-bkr.js';

const BOOK_NAMES = [
    'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth',
    '1 Samuel', '2 Samuel', '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra',
    'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs', 'Ecclesiastes', 'Song of Solomon',
    'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
    'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah',
    'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians',
    '2 Corinthians', 'Galatians', 'Ephesians', 'Philippians', 'Colossians',
    '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon',
    'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation'
];

// The source's own names, with the roman numerals turned into digits, must
// match BOOK_NAMES. That is the proof the two lists line up.
function sourceNameAsOurs(name) {
    return name
        .replace(/^III /, '3 ')
        .replace(/^II /, '2 ')
        .replace(/^I /, '1 ')
        .replace(/^Revelation of John$/, 'Revelation');
}

const KNOWN_VERSES = [
    ['Genesis', '1', '1', 'Na počátku stvořil Bůh nebe a zemi.'],
    ['Psalms', '23', '1', 'Žalm Davidův. Hospodin jest můj pastýř, nebudu míti nedostatku.'],
    ['John', '3', '16', 'Nebo tak Bůh miloval svět, že Syna svého jednorozeného dal, aby každý, kdož věří v něho, nezahynul, ale měl život věčný.']
];

function fail(message) {
    console.error(`Stopped, nothing written: ${message}`);
    process.exit(1);
}

function download(url) {
    return new Promise((resolve, reject) => {
        https.get(url, (res) => {
            if (res.statusCode !== 200) {
                reject(new Error(`HTTP ${res.statusCode} from ${url}`));
                return;
            }
            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        }).on('error', reject);
    });
}

function build(source) {
    if (!source || !Array.isArray(source.books)) fail('the source has no books list');
    if (source.books.length !== BOOK_NAMES.length) fail(`expected 66 books, found ${source.books.length}`);

    const bible = {};
    const glosses = {};
    let chapterCount = 0;
    let verseCount = 0;

    source.books.forEach((book, bookIndex) => {
        const name = BOOK_NAMES[bookIndex];
        if (sourceNameAsOurs(book.name) !== name) fail(`book ${bookIndex + 1} is "${book.name}", expected "${name}"`);

        bible[name] = {};
        book.chapters.forEach((chapter, chapterIndex) => {
            if (chapter.chapter !== chapterIndex + 1) fail(`${name}: chapter ${chapter.chapter} is out of order`);
            const chapterKey = String(chapter.chapter);
            bible[name][chapterKey] = {};
            chapterCount++;

            chapter.verses.forEach((verse, verseIndex) => {
                if (verse.verse !== verseIndex + 1) fail(`${name} ${chapterKey}: verse ${verse.verse} is out of order`);
                if (typeof verse.text !== 'string') fail(`${name} ${chapterKey}:${verse.verse} is not text`);

                const text = verse.text
                    .replace(/\s*\{([^{}]*)\}/g, (match, gloss) => {
                        glosses[gloss] = (glosses[gloss] || 0) + 1;
                        return '';
                    })
                    .replace(/\s+/g, ' ')
                    .trim();

                if (!text) fail(`${name} ${chapterKey}:${verse.verse} is empty`);
                if (/[{}<>]/.test(text)) fail(`${name} ${chapterKey}:${verse.verse} still has markup: ${text}`);

                bible[name][chapterKey][String(verse.verse)] = text;
                verseCount++;
            });
        });
    });

    if (chapterCount !== 1189) fail(`expected 1,189 chapters, found ${chapterCount}`);
    if (verseCount !== 31102) fail(`expected 31,102 verses, found ${verseCount}`);
    KNOWN_VERSES.forEach(([book, chapter, verse, expected]) => {
        if (bible[book][chapter][verse] !== expected) fail(`${book} ${chapter}:${verse} does not match the known text`);
    });

    return { bible, glosses, chapterCount, verseCount };
}

async function main() {
    const localCopy = process.argv[2];
    const raw = localCopy ? fs.readFileSync(localCopy, 'utf8') : await download(SOURCE_URL);
    const source = JSON.parse(raw.replace(/^﻿/, ''));
    const { bible, glosses, chapterCount, verseCount } = build(source);

    const fileContent = `// Complete Bible Data (Czech - BKR, Bible kralická 1613, public domain)
// Format: bibleData[bookName][chapterNumber][verseNumber] = verse text
// Source: https://github.com/scrollmapper/bible_databases (formats/json/CzeBKR.json)
// Generated by download-bkr.js - do not edit manually

const bibleDataBKR = ${JSON.stringify(bible, null, 2)};

`;

    fs.writeFileSync(OUT_FILE, fileContent);

    console.log(`Wrote ${OUT_FILE}: ${Object.keys(bible).length} books, ${chapterCount} chapters, ${verseCount} verses.`);
    console.log('Glosses dropped:', glosses);
}

main().catch((error) => fail(error.message));
