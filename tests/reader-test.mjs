// End-to-end checks for the bible900 reader and plan page.
// usage: node tests/reader-test.mjs <folder holding node_modules/playwright-core> <base url>
//   e.g. node tests/reader-test.mjs C:/Users/hersh/Glazedweb/glazedweb https://www.bible900.com
// The sign-up call on the plan page is intercepted, so no email is sent.
// Takes about three minutes. Not deployed (.vercelignore).
import { pathToFileURL } from 'node:url';
const [root, BASE] = process.argv.slice(2);
const { chromium } = await import(pathToFileURL(root + '/node_modules/playwright-core/index.mjs').href);

const results = [];
const check = (name, ok, got) => {
  results.push(ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got)));
};
const b = await chromium.launch();

async function open(opts = {}) {
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 1280, height: 900 } });
  if (opts.init) await ctx.addInitScript(opts.init);
  const p = await ctx.newPage();
  p.errors = []; p.dialogs = [];
  p.on('pageerror', e => p.errors.push(e.message));
  p.on('dialog', d => { p.dialogs.push(d.message()); d.dismiss(); });
  await p.goto(BASE + (opts.path || '/'));
  if (!opts.path) await p.waitForFunction(() => typeof bibleReader === 'object' && bibleReader, null, { timeout: 60000 });
  return p;
}
const ready = p => p.waitForFunction(() => typeof bibleReader === 'object' && bibleReader, null, { timeout: 60000 });
const state = p => p.evaluate(() => ({
  playing: bibleReader.isPlaying, book: bibleReader.currentBook, chapter: bibleReader.currentChapter,
  index: bibleReader.currentIndex, shown: bibleReader.shownIndex, total: bibleReader.currentWords.length, word: bibleReader.wordDisplay.textContent,
  lang: bibleReader.languageSelect.value, version: bibleReader.currentVersion,
  words: bibleReader.stats.totalWordsRead, time: bibleReader.stats.totalTimeSpent, chapters: bibleReader.stats.chaptersCompleted,
  open: bibleReader.readerContainer.style.display !== 'none',
  button: bibleReader.startBtn.textContent, note: bibleReader.startNote.textContent,
}));
const pick = (p, book, chapter, speed) => p.evaluate(([book, chapter, speed]) => {
  const r = bibleReader;
  r.bookSelect.value = book; r.bookSelect.dispatchEvent(new Event('change'));
  r.chapterSelect.value = chapter; r.chapterSelect.dispatchEvent(new Event('change'));
  r.speedSelect.value = speed; r.speedSelect.dispatchEvent(new Event('change'));
}, [book, chapter, String(speed)]);
// The reader drops taps in the half second after it opens or closes (the
// double-tap guard), so every tap here waits that out, as a person would.
const settle = p => p.waitForTimeout(560);
const start = async p => { await settle(p); await p.click('#start-btn'); await settle(p); };
const stop = async p => { await p.keyboard.press('Escape'); await settle(p); };
const save = (p, pos) => p.evaluate(pos => localStorage.setItem('bibleReader_lastPosition', JSON.stringify({ timestamp: Date.now(), counted: 2, ...pos })), pos);
const visible = (p, sel) => p.isVisible(sel);

// ---- 0. the opening screen ---------------------------------------------------
{
  const p = await open();
  let s = await state(p);
  check('first visit: one button, "Start Genesis 1"', s.button === 'Start Genesis 1' && await visible(p, '#start-btn') && !(await p.isDisabled('#start-btn')), s.button);
  check('first visit: the note names the Bible and the speed', s.note === 'King James Version, 300 words a minute', s.note);
  check('first visit: the eight fields are folded away', !(await visible(p, '#book-select')) && !(await visible(p, '#search-input')) && !(await visible(p, '#language-select')), '');
  check('first visit: no "0 words read" line', !(await visible(p, '#stats-bar')), '');
  check('first visit: KJV, no errors', s.version === 'KJV' && p.errors.length === 0, p.errors);
  await start(p);
  s = await state(p);
  check('Start opens Genesis 1 on its first words', s.playing && s.open && s.book === 'Genesis' && s.chapter === '1' && s.index >= 1 && s.index <= 6, s);
  check('reading: the start card, plan link and stats line are gone', !(await visible(p, '#start-panel')) && !(await visible(p, '.plan-link')) && !(await visible(p, '#stats-bar')), '');
  check('reading: the keyboard is on Pause', await p.evaluate(() => document.activeElement.id) === 'pause-btn', '');
  await p.waitForFunction(() => bibleReader.currentIndex >= 12);
  await stop(p);
  s = await state(p);
  check('after Stop the button offers the place', s.button === 'Continue Genesis 1' && !s.open && await visible(p, '#start-btn'), s.button);
  check('after Stop the keyboard is on the Start button', await p.evaluate(() => document.activeElement.id) === 'start-btn', '');
  check('after Stop the words-read line shows', await visible(p, '#stats-bar'), '');
  // the lists follow the button, and the button follows the lists
  await p.click('#options summary');
  check('the options open on a tap', await visible(p, '#book-select') && await p.inputValue('#book-select') === 'Genesis' && await p.inputValue('#chapter-select') === '1', '');
  await p.selectOption('#chapter-select', '2');
  check('another chapter says Start', (await state(p)).button === 'Start Genesis 2', (await state(p)).button);
  await p.selectOption('#chapter-select', '1');
  check('back on the saved chapter it says Continue again', (await state(p)).button === 'Continue Genesis 1', (await state(p)).button);
  await p.selectOption('#book-select', 'Obadiah');
  s = await state(p);
  check('choosing a book picks its first chapter', s.button === 'Start Obadiah 1' && (await p.textContent('#book-select option[value="Obadiah"]')) === 'Obadiah (1 chapter)', s.button);
  await p.selectOption('#speed-select', '700');
  check('the note follows the speed', (await state(p)).note === 'King James Version, 700 words a minute', (await state(p)).note);
  await p.selectOption('#language-select', 'cs');
  s = await state(p);
  check('another language offers its first chapter', /^Start \S+.* 1$/.test(s.button) && s.note.startsWith('Bible kralická') && s.version === 'BKR', [s.button, s.note]);
  await p.selectOption('#language-select', 'en');
  check('back in English the saved place returns', (await state(p)).button === 'Continue Genesis 1', (await state(p)).button);
  // reload: the place survives
  await p.reload(); await ready(p);
  s = await state(p);
  check('after a reload the button still says Continue Genesis 1', s.button === 'Continue Genesis 1', s.button);
  // double tap on Start, then on Stop
  await settle(p);
  await p.dblclick('#start-btn');
  await p.waitForTimeout(700);
  s = await state(p);
  check('a double tap on Start opens one reader, still playing', s.playing && s.open && s.book === 'Genesis', s);
  await p.dblclick('#stop-btn');
  await p.waitForTimeout(700);
  s = await state(p);
  check('a double tap on Stop closes it and does not reopen it', !s.playing && !s.open, s);
  check('opening screen: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 1. search opens the verse ---------------------------------------------
{
  const p = await open();
  await p.click('#options summary');
  await p.fill('#search-input', 'so loved the world');
  await p.press('#search-input', 'Enter');
  await p.waitForSelector('.search-result-item');
  check('search finds John 3:16', (await p.textContent('.search-result-item strong')) === 'John 3:16', '');
  const want = await p.evaluate(() => { let n = 0; for (let v = 1; v < 16; v++) n += bibleData.John['3'][v].trim().split(/\s+/).length; return n; });
  await p.click('.search-result-item');
  let s = await state(p);
  check('clicking a result opens the reader', s.playing && s.open && s.book === 'John' && s.chapter === '3', s);
  check('it starts on the first word of the verse', s.word === 'For' && s.index === want + 1, [s.word, s.index, want]);
  await stop(p);
  s = await state(p);
  check('Escape closes it', !s.playing && !s.open, s);
  // keyboard: Enter on a focused result
  await p.fill('#search-input', 'Jesus wept'); await p.press('#search-input', 'Enter');
  await p.waitForSelector('.search-result-item');
  await p.focus('.search-result-item'); await p.keyboard.press('Enter');
  s = await state(p);
  check('Enter on a result opens it too', s.playing && s.book === 'John' && s.chapter === '11' && s.word === 'Jesus', s);
  await stop(p);
  check('search: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 2. chapter ends: roll on, stop in the gap, pause in the gap -----------
{
  const p = await open();
  await pick(p, 'Psalms', '117', 900);
  await start(p);
  await p.waitForFunction(() => bibleReader.currentChapter === '118' && bibleReader.currentIndex > 3, null, { timeout: 15000 });
  let s = await state(p);
  check('Psalm 117 rolls into 118', s.book === 'Psalms' && s.chapter === '118' && s.playing, s);
  check('33 words and 1 chapter counted', s.chapters === 1 && s.words >= 33 && s.words <= 33 + s.index, s);
  await stop(p);

  await pick(p, 'Psalms', '117', 900);
  await start(p);
  await p.waitForFunction(() => bibleReader.currentIndex >= bibleReader.currentWords.length && document.querySelector('.celebration'), null, { timeout: 15000 });
  await p.click('#stop-btn');
  await p.waitForTimeout(2600);
  s = await state(p);
  check('Stop during "Chapter Complete" shows no popup', p.dialogs.length === 0 && !s.open && !s.playing, [p.dialogs, s]);
  check('the Be A Number card shows after stopping', await visible(p, '#ban-ask'), '');

  // the Start button from a place saved at the end of a chapter
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('bibleReader_lastPosition')));
  check('place saved at the end of Psalm 117', saved.book === 'Psalms' && saved.chapter === '117' && saved.wordIndex === 33, saved);
  check('the button offers Psalm 118, not 117 again', s.button === 'Continue Psalms 118', s.button);
  await start(p);
  s = await state(p);
  check('and opens Psalm 118 from its first words', s.playing && s.chapter === '118' && s.index <= 12, s);
  await stop(p);

  // Pause then Resume inside the gap: one loop, one chapter forward
  await pick(p, 'Psalms', '117', 900);
  await start(p);
  await p.waitForFunction(() => bibleReader.currentIndex >= bibleReader.currentWords.length && document.querySelector('.celebration'), null, { timeout: 15000 });
  await p.keyboard.press('Space'); await p.waitForTimeout(150); await p.keyboard.press('Space');
  await p.evaluate(() => { bibleReader.speedSelect.value = '300'; bibleReader.speedSelect.dispatchEvent(new Event('change')); });
  await p.waitForFunction(() => bibleReader.currentChapter !== '117' && bibleReader.currentIndex > 0, null, { timeout: 8000 });
  const a = await state(p); await p.waitForTimeout(3000); const z = await state(p);
  check('Pause and Resume in the gap moves one chapter', z.chapter === '118', z);
  check('and runs one word loop (about 14 words in 3 s at 300)', z.index - a.index >= 10 && z.index - a.index <= 17, z.index - a.index);

  // Pause in the gap, wait, then resume
  await stop(p);
  await pick(p, 'Psalms', '117', 900);
  await start(p);
  await p.waitForFunction(() => bibleReader.currentIndex >= bibleReader.currentWords.length && document.querySelector('.celebration'), null, { timeout: 15000 });
  await p.keyboard.press('Space');
  check('paused in the gap: the finished chapter shows under the word', (await p.textContent('#chapter-title')) === 'Psalms 117' && await visible(p, '#chapter-text'), '');
  await p.waitForTimeout(2600);
  s = await state(p);
  check('paused in the gap stays paused on the next chapter', !s.playing && s.chapter === '118' && s.index === 0, s);
  check('and the chapter under the word is now the next one', (await p.textContent('#chapter-title')) === 'Psalms 118' && (await p.locator('.verse').count()) === 29, await p.textContent('#chapter-title'));
  await p.keyboard.press('Space'); await p.waitForTimeout(900);
  s = await state(p);
  check('and Resume reads it', s.playing && s.chapter === '118' && s.index > 2, s);

  // Back a sentence during "Chapter Complete" stays in the chapter
  await stop(p);
  await pick(p, 'Psalms', '117', 900);
  await start(p);
  await p.waitForFunction(() => bibleReader.currentIndex >= bibleReader.currentWords.length && document.querySelector('.celebration'), null, { timeout: 15000 });
  const countedBefore = (await state(p)).chapters;
  await p.keyboard.press('ArrowLeft');
  await p.waitForTimeout(300);
  s = await state(p);
  check('Back during "Chapter Complete" goes back into the chapter', s.playing && s.chapter === '117' && s.index < 33, s);
  await p.waitForFunction(() => bibleReader.currentChapter === '118' && bibleReader.currentIndex > 2, null, { timeout: 15000 });
  s = await state(p);
  check('and the chapter is still counted once', s.chapters === countedBefore, [s.chapters, countedBefore]);
  await stop(p);
  check('chapter end: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 3. picking up a saved place, and the stats ------------------------------
{
  const p = await open();
  await save(p, { book: 'John', chapter: '3', wordIndex: 300, version: 'KJV', speed: 900 });
  await p.reload(); await ready(p);
  let s = await state(p);
  check('a saved place: the button says Continue John 3 at 900', s.button === 'Continue John 3' && s.note === 'King James Version, 900 words a minute', [s.button, s.note]);
  const t0 = Date.now();
  await settle(p); await p.click('#start-btn');
  s = await state(p);
  const sentence = await p.evaluate(() => ({ stop: bibleReader.stopAtOrBefore(300), prev: bibleReader.currentWords[bibleReader.stopAtOrBefore(300) - 1] }));
  check('Continue starts at the top of the sentence they stopped in', s.playing && s.book === 'John' && s.shown >= sentence.stop && s.shown <= sentence.stop + 2 && sentence.stop <= 300 && 300 - sentence.stop < 60 && /[.!?]$/.test(sentence.prev), [s, sentence]);
  await p.waitForFunction(() => bibleReader.currentIndex >= 312, null, { timeout: 15000 });
  s = await state(p);
  check('words read twice are counted once', s.words >= s.index - 300 - 2 && s.words <= s.index - 300, [s.words, s.index]);
  await p.keyboard.press('Escape');
  const elapsed = (Date.now() - t0 - 560) / 1000;
  s = await state(p);
  const stored = await p.evaluate(() => JSON.parse(localStorage.getItem('bibleReader_stats')));
  check('Stop adds the time read', Math.abs(s.time - elapsed) < 0.6, [s.time, elapsed]);
  check('Stop saves the stats', stored.totalWordsRead === s.words && stored.sessionStartTime === null && Math.abs(stored.totalTimeSpent - s.time) < 0.01, stored);
  await p.context().close();
}

// ---- 4. saved places in other languages --------------------------------------
for (const [version, lang, global] of [['BKR', 'cs', 'bibleDataBKR'], ['ALMEIDA', 'pt', 'bibleDataALMEIDA'], ['CUV', 'zh', 'bibleDataCUV'], ['SYNODAL', 'ru', 'bibleDataSYNODAL'], ['RCCV', 'ro', 'bibleDataRCCV']]) {
  const p = await open();
  const book = await p.evaluate(g => Object.keys(eval(g))[42], global);
  await save(p, { book, chapter: '3', wordIndex: 5, version, speed: 300 });
  await p.reload(); await ready(p);
  let s = await state(p);
  check(`${version}: the page opens in that Bible and offers ${book} 3`, s.lang === lang && s.version === version && s.button === `Continue ${book} 3`, [s.lang, s.version, s.button]);
  await start(p);
  s = await state(p);
  const first = await p.evaluate(([g, book]) => tokensOf(eval(g)[book]['3']['1']), [global, book]);
  check(`${version}: and reads it from the top of the sentence`, s.playing && s.book === book && s.chapter === '3' && s.shown <= 8 && p.dialogs.length === 0 && first.includes(s.word), [s, first.slice(0, 9), p.dialogs]);
  await p.context().close();
}
{
  // a Chinese place saved the old way, when every mark was counted as a word
  const p = await open();
  const info = await p.evaluate(() => {
    const book = Object.keys(bibleDataCUV)[42], chapter = bibleDataCUV[book]['3'];
    let seen = 0, verse = null;
    for (const n of Object.keys(chapter).sort((a, b) => a - b)) { seen += chapter[n].trim().split(/\s+/).length; if (seen > 400) { verse = +n; break; } }
    return { book, verse };
  });
  await p.evaluate(book => localStorage.setItem('bibleReader_lastPosition', JSON.stringify({ book, chapter: '3', wordIndex: 400, version: 'CUV', speed: 300, timestamp: Date.now() })), info.book);
  await p.reload(); await ready(p);
  const landed = await p.evaluate(() => { const place = bibleReader.savedPlace(); const built = bibleReader.buildChapter(place.book, place.chapter); return { index: place.wordIndex, verse: +built.verses.filter(v => v.start <= place.wordIndex).pop().number, total: built.words.length }; });
  check('an old Chinese place lands within a verse of where it was', Math.abs(landed.verse - info.verse) <= 1 && landed.index < 400, [landed, info]);
  await p.context().close();
}
{
  // regression: a place saved in the retired NABRE still moves to the KJV
  const p = await open();
  await p.evaluate(() => localStorage.setItem('bibleReader_lastPosition', JSON.stringify({ book: '1Samuel', chapter: '3', wordIndex: 77, version: 'NABRE', speed: 300, timestamp: Date.now() })));
  await p.reload(); await ready(p);
  check('a retired NABRE place is offered as 1 Samuel 3', (await state(p)).button === 'Start 1 Samuel 3', (await state(p)).button);
  await start(p);
  const s = await state(p);
  check('and opens 1 Samuel 3 in the KJV', s.playing && s.book === '1 Samuel' && s.chapter === '3' && s.version === 'KJV', s);
  await p.context().close();
}
{
  // junk in storage must not stop the page
  const p = await open();
  await p.evaluate(() => { localStorage.setItem('bibleReader_lastPosition', '{not json'); });
  await p.reload(); await ready(p);
  let s = await state(p);
  check('a broken saved place falls back to Start Genesis 1', s.button === 'Start Genesis 1' && p.errors.length === 0, [s.button, p.errors]);
  await p.evaluate(() => { localStorage.setItem('bibleReader_lastPosition', JSON.stringify({ book: 'Nowhere', chapter: '99', wordIndex: 4, version: 'KJV', speed: 12345, timestamp: 1 })); });
  await p.reload(); await ready(p);
  s = await state(p);
  check('a place that names no real chapter does too', s.button === 'Start Genesis 1' && s.note === 'King James Version, 300 words a minute' && p.errors.length === 0, [s.button, s.note]);
  await p.evaluate(() => { localStorage.setItem('bibleReader_lastPosition', JSON.stringify({ book: 'Revelation', chapter: '22', wordIndex: 99999, version: 'KJV', speed: 300, counted: 2, timestamp: 1 })); });
  await p.reload(); await ready(p);
  s = await state(p);
  check('a place at the very end of the Bible offers Revelation 22', /Revelation 22$/.test(s.button), s.button);
  await p.context().close();
}

// ---- 5. reading plans --------------------------------------------------------
{
  const p = await open();
  const plans = await p.evaluate(() => {
    const r = bibleReader, out = { shape: {}, nulls: 0 };
    const at = (plan, y, m, d, h = 12) => { const t = r.getTodayReading(plan, new Date(y, m, d, h)); return t ? `${t.book} ${t.chapter}` : null; };
    out.year = [at('bible-in-year', 2027, 0, 1), at('bible-in-year', 2027, 6, 2), at('bible-in-year', 2027, 11, 31), at('bible-in-year', 2028, 11, 31)];
    out.nt = [at('nt-in-30', 2027, 0, 1), at('nt-in-30', 2027, 0, 30), at('nt-in-30', 2027, 0, 31), at('nt-in-30', 2027, 1, 14)];
    out.pp = [at('psalms-proverbs-month', 2027, 0, 1), at('psalms-proverbs-month', 2027, 0, 26), at('psalms-proverbs-month', 2027, 0, 31), at('psalms-proverbs-month', 2027, 1, 28), at('psalms-proverbs-month', 2027, 3, 30)];
    out.summer = [at('bible-in-year', 2027, 6, 1, 0), at('bible-in-year', 2027, 6, 1, 12), at('bible-in-year', 2027, 6, 1, 23)];
    for (let d = 0; d < 366; d++) for (const plan of ['bible-in-year', 'nt-in-30', 'psalms-proverbs-month']) if (!r.getTodayReading(plan, new Date(2028, 0, 1 + d, 12))) out.nulls++;
    const order = r.allBooks.flatMap(b => Object.keys(r.bibleData[b]).map(c => `${b} ${c}`));
    let last = -1; out.backwards = 0;
    for (let d = 0; d < 365; d++) { const i = order.indexOf(at('bible-in-year', 2027, 0, 1 + d)); if (i < last) out.backwards++; last = i; }
    for (const g of ['bibleData', 'bibleDataCUV', 'bibleDataALMEIDA', 'bibleDataSYNODAL', 'bibleDataRCCV', 'bibleDataBKR']) {
      const data = eval(g), books = Object.keys(data);
      out.shape[g] = [books.length, Object.keys(data[books[18]]).length, Object.keys(data[books[19]]).length, Object.keys(data[books[39]]).length].join('/');
    }
    return out;
  });
  check('Bible in a Year: 1 Jan is Genesis 1, 31 Dec is in Revelation', plans.year[0] === 'Genesis 1' && /^Revelation (19|20|21|22)$/.test(plans.year[2]) && /^Revelation/.test(plans.year[3]), plans.year);
  check('Bible in a Year never goes backwards', plans.backwards === 0, plans.backwards);
  check('NT in 30: day 1 Matthew 1, day 30 near the end, day 31 starts over', plans.nt[0] === 'Matthew 1' && /^Revelation/.test(plans.nt[1]) && plans.nt[2] === 'Matthew 1', plans.nt);
  check('Psalms and Proverbs: starts at Psalm 1 and reaches Proverbs', plans.pp[0] === 'Psalms 1' && /^Proverbs/.test(plans.pp[2]) && /^Proverbs/.test(plans.pp[3]) && /^Proverbs/.test(plans.pp[4]), plans.pp);
  check('every plan opens something on every day of a leap year', plans.nulls === 0, plans.nulls);
  check('same reading at midnight, noon and 11pm in summer', new Set(plans.summer).size === 1, plans.summer);
  check('all six Bibles have 66 books with Psalms, Proverbs and Matthew in place', Object.values(plans.shape).every(v => v === '66/150/31/28'), plans.shape);

  await p.click('#options summary');
  await p.selectOption('#reading-plan-select', 'psalms-proverbs-month');
  const chosen = await p.evaluate(() => [bibleReader.bookSelect.value, bibleReader.chapterSelect.value, bibleReader.startBtn.textContent]);
  check('choosing a plan points the Start button at today\'s chapter', /^(Psalms|Proverbs)$/.test(chosen[0]) && chosen[1] !== '' && chosen[2] === `Start ${chosen[0]} ${chosen[1]}`, chosen);
  // Portuguese names its books differently
  await p.selectOption('#language-select', 'pt');
  await p.selectOption('#reading-plan-select', '');
  await p.selectOption('#reading-plan-select', 'psalms-proverbs-month');
  const pt = await p.evaluate(() => [bibleReader.bookSelect.value, bibleReader.chapterSelect.value, bibleReader.startBtn.textContent]);
  check('the plan works in Portuguese too', /^(Salmos|Prov)/.test(pt[0]) && pt[1] !== '' && pt[2] === `Start ${pt[0]} ${pt[1]}`, pt);
  check('plans: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 6. keys -------------------------------------------------------------------
{
  const p = await open({ viewport: { width: 1280, height: 400 } });
  await p.evaluate(() => { window.__prevented = null; document.addEventListener('keydown', e => setTimeout(() => { window.__prevented = e.defaultPrevented; })); });
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('ArrowDown'); await p.waitForTimeout(100);
  let k = await p.evaluate(() => [window.__prevented, bibleReader.speedSelect.value]);
  check('with the reader closed, arrows are left to the page', k[0] === false && k[1] === '300', k);
  await pick(p, 'John', '3', 300); await start(p);
  await p.keyboard.press('ArrowUp'); await p.waitForTimeout(100);
  k = await p.evaluate(() => [window.__prevented, bibleReader.currentSpeed]);
  check('with the reader open, Up raises the speed', k[0] === true && k[1] === 400, k);
  await p.keyboard.press('Space'); let s = await state(p);
  check('Space pauses (with the keyboard on the Pause button)', !s.playing && s.open && await p.evaluate(() => document.activeElement.id) === 'pause-btn', s);
  await p.keyboard.press('Space'); s = await state(p);
  check('Space resumes', s.playing, s);
  // a held key repeats
  await p.keyboard.down('Space'); await p.keyboard.down('Space'); await p.keyboard.down('Space'); await p.keyboard.down('Space'); await p.keyboard.up('Space');
  s = await state(p);
  check('holding Space pauses once, not on and off', !s.playing, s);
  await p.keyboard.press('Space');
  await p.keyboard.press('Enter'); s = await state(p);
  check('Enter on the Pause button pauses once', !s.playing, s);
  await p.keyboard.press('Enter'); s = await state(p);
  check('and Enter again resumes', s.playing, s);
  await stop(p);
  await p.context().close();
}

// ---- 7. storage switched off -------------------------------------------------
{
  const p = await open({ init: () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); } });
  check('with storage blocked the reader still starts up', p.dialogs.length === 0 && p.errors.length === 0 && (await state(p)).button === 'Start Genesis 1', [p.dialogs, p.errors]);
  await pick(p, 'John', '11', 900); await start(p);
  let s = await state(p);
  check('and reads', s.playing && s.index > 3, s);
  await p.click('#dark-mode-toggle'); await p.click('#pause-btn');
  check('and shows the chapter on pause', await visible(p, '#chapter-text'), '');
  await p.click('#stop-btn');
  s = await state(p);
  check('and stops with no error', !s.open && p.dialogs.length === 0 && p.errors.length === 0 && s.button === 'Start Genesis 1', [p.dialogs, p.errors, s.button]);
  await p.context().close();
}

// ---- 8. the red letter stays put, and the pauses ------------------------------
for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 812 }], ['small phone', { width: 320, height: 640 }]]) {
  const p = await open({ viewport });
  await pick(p, 'Isaiah', '8', 300); await start(p);
  await p.keyboard.press('Space');
  const shape = await p.evaluate(() => {
    const r = bibleReader, stage = r.wordDisplay.getBoundingClientRect(), out = { centers: [], spill: 0, shrunk: [], words: [] };
    for (let i = 0; i < r.currentWords.length; i++) {
      r.renderWord(i);
      const pivot = r.wordDisplay.querySelector('.word-pivot'), box = pivot.getBoundingClientRect();
      out.centers.push((box.left + box.right) / 2 - stage.left);
      const before = pivot.querySelector('.word-before').getBoundingClientRect(), after = pivot.querySelector('.word-after').getBoundingClientRect();
      if ((before.width && before.left < stage.left - 0.5) || (after.width && after.right > stage.right + 0.5)) out.spill++;
      if (parseFloat(r.wordDisplay.style.getPropertyValue('--fit')) < 1) out.shrunk.push(r.currentWords[i]);
      if (r.wordDisplay.textContent !== r.currentWords[i]) out.words.push(r.currentWords[i]);
    }
    out.pivot = out.centers[0] / stage.width; out.drift = Math.max(...out.centers) - Math.min(...out.centers);
    out.count = r.currentWords.length; delete out.centers;
    out.sideways = document.documentElement.scrollWidth > innerWidth;
    return out;
  });
  check(`${name}: the red letter sits on one line for all ${shape.count} words of Isaiah 8`, shape.drift < 0.75 && shape.pivot > 0.3 && shape.pivot < 0.4, [shape.drift, shape.pivot]);
  check(`${name}: no word runs off the side`, shape.spill === 0, shape.spill);
  check(`${name}: every word reads as itself, in order`, shape.words.length === 0, shape.words.slice(0, 5));
  if (name !== 'desktop') check(`${name}: Mahershalalhashbaz is shrunk to fit`, shape.shrunk.some(w => w.startsWith('Mahershalalhashbaz')), shape.shrunk);
  check(`${name}: paused with the chapter showing, the page does not scroll sideways`, !shape.sideways && await visible(p, '#chapter-text'), '');
  await p.context().close();
}
{
  const p = await open();
  await pick(p, 'Genesis', '1', 300); await start(p); await p.keyboard.press('Space');
  const w = await p.evaluate(() => {
    const r = bibleReader, sum = r.weights.reduce((a, x) => a + x, 0) * r.weightScale;
    return { first: r.currentWords.slice(0, 10), sum, n: r.currentWords.length, plain: weightOf('the'), comma: weightOf('form,'), semi: weightOf('void;'), stop: weightOf('earth.'), quote: weightOf('good.)'), longWord: weightOf('firmament'), longer: weightOf('everlasting'),
      pivots: ['a', 'In', 'God', 'earth.', '(for', 'beginning', 'lovingkindness', 'Mahershalalhashbaz.'].map(x => pivotOf(x).chars[pivotOf(x).at] + pivotOf(x).at) };
  });
  check('words keep their punctuation', w.first.join(' ') === 'In the beginning God created the heaven and the earth.', w.first);
  check('a full stop holds longer than a comma, a comma longer than a plain word', w.stop > w.comma && w.comma === w.semi && w.comma > w.plain && w.quote === w.stop && w.longer > w.plain && w.longWord === w.plain, w);
  check('the pauses do not slow the chapter: the times still add up to the speed chosen', Math.abs(w.sum - w.n) < 0.001, [w.sum, w.n]);
  check('the red letter is picked near the front of the word', w.pivots.join(' ') === 'a0 n1 o1 a1 o2 g2 n4 r4', w.pivots);
  await stop(p);
  // timed for real: Psalm 117 is 33 words, 6.6 seconds at 300 a minute
  await pick(p, 'Psalms', '117', 300);
  await settle(p);
  const t0 = Date.now();
  await p.click('#start-btn');
  await p.waitForFunction(() => bibleReader.currentIndex >= 33 && document.querySelector('.celebration'), null, { timeout: 15000 });
  const took = (Date.now() - t0) / 1000;
  check('Psalm 117 at 300 a minute takes about 6.6 seconds', took > 6.2 && took < 7.4, took);
  await stop(p);
  // and the pause is real: time between words
  await pick(p, 'Genesis', '1', 300); await start(p);
  await p.evaluate(() => { window.__gaps = []; let last = performance.now(), word = ''; new MutationObserver(() => { const now = performance.now(), text = bibleReader.wordDisplay.textContent; if (text !== word) { window.__gaps.push([word, Math.round(now - last)]); last = now; word = text; } }).observe(bibleReader.wordDisplay, { childList: true }); });
  await p.waitForFunction(() => bibleReader.currentIndex >= 34, null, { timeout: 20000 });
  const gaps = (await p.evaluate(() => window.__gaps)).slice(1);
  const avg = list => list.reduce((a, x) => a + x[1], 0) / list.length;
  const plain = avg(gaps.filter(g => /^[A-Za-z]+$/.test(g[0]) && g[0].length < 10)), commas = avg(gaps.filter(g => /[,;:]$/.test(g[0]))), stops = avg(gaps.filter(g => /\.$/.test(g[0])));
  check('on screen, a comma is held about half as long again and a full stop about twice as long', commas / plain > 1.3 && commas / plain < 1.7 && stops / plain > 1.9 && stops / plain < 2.5, [Math.round(plain), Math.round(commas), Math.round(stops)]);
  await stop(p);
  check('red letter and pauses: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}
{
  // Chinese: one character at a time, each mark on the character before it
  const p = await open();
  await p.click('#options summary');
  await p.selectOption('#language-select', 'zh');
  await start(p); await p.keyboard.press('Space');
  const zh = await p.evaluate(() => ({ words: bibleReader.currentWords.slice(0, 9), alone: bibleReader.currentWords.filter(w => !/[\p{L}\p{N}]/u.test(w)).length, verse: document.querySelector('.verse').textContent, lang: document.querySelector('#chapter-text').lang }));
  check('Chinese: marks ride on the character before them', zh.words.join('|') === '起|初，|神|創|造|天|地。|地|是' && zh.alone === 0, zh.words);
  check('Chinese: the chapter on pause is written without spaces', zh.verse === '1 起初，神創造天地。' && zh.lang === 'zh', zh.verse);
  await stop(p);
  await p.context().close();
}

// ---- 9. catching what was missed ---------------------------------------------
{
  const p = await open();
  await pick(p, 'John', '3', 300); await start(p);
  // John 3 opens with a 51-word sentence; wait until the second is under way
  const stops = await p.evaluate(() => bibleReader.stops);
  await p.waitForFunction(i => bibleReader.shownIndex >= i, stops[1] + 8, { timeout: 30000 });
  let before = await state(p);
  await p.click('#back-btn');
  let s = await state(p);
  const landed = stops.filter(x => x <= s.shown).pop();
  check('Back a sentence goes back to the top of a sentence and reads on', s.playing && s.shown < before.shown && s.shown - landed <= 1 && landed === stops[1], [before.shown, s.shown, landed, stops.slice(0, 4)]);
  check('the word there follows a full stop', /[.!?]$/.test(await p.evaluate(i => bibleReader.currentWords[i - 1], landed)), landed);
  await p.keyboard.press('ArrowLeft');
  const again = await state(p);
  check('pressed again at once, it goes to the sentence before', again.shown < landed, [again.shown, landed]);
  await p.keyboard.press('ArrowRight');
  s = await state(p);
  check('the right arrow goes on to the next sentence', s.shown >= landed && s.shown <= landed + 1, [s.shown, landed]);
  const wordsBefore = s.words;
  await p.waitForFunction(i => bibleReader.shownIndex >= i + 6, before.shown, { timeout: 20000 });
  s = await state(p);
  check('going back does not count words twice', s.words <= s.index + 1 && s.words >= s.index - 2 && s.words > wordsBefore, [s.words, s.index, wordsBefore]);

  // pause: the chapter shows
  await p.click('#pause-btn');
  s = await state(p);
  const view = await p.evaluate(() => ({ shown: !document.querySelector('#chapter-text').hidden, title: document.querySelector('#chapter-title').textContent, verses: document.querySelectorAll('.verse').length, mark: document.querySelector('.verse mark')?.textContent, marks: document.querySelectorAll('.verse mark').length, current: document.querySelector('.verse.current .verse-number')?.textContent, text16: document.querySelectorAll('.verse')[15].textContent, button: document.querySelector('#pause-btn').textContent, hint: document.querySelector('.chapter-hint').textContent }));
  const verseOfShown = await p.evaluate(() => bibleReader.verses.filter(v => v.start <= bibleReader.shownIndex).pop().number);
  check('Pause shows the whole chapter under the word', !s.playing && view.shown && view.title === 'John 3' && view.verses === 36 && view.button === 'Resume' && await visible(p, '.verse'), view);
  check('with the word on screen marked in its verse', view.marks === 1 && view.mark === s.word && view.current === verseOfShown, [view.mark, s.word, view.current, verseOfShown]);
  check('and each verse reads as the Bible has it', view.text16 === '16 ' + await p.evaluate(() => bibleData.John['3']['16']), view.text16);
  const inView = await p.evaluate(() => { const box = document.querySelector('#chapter-verses').getBoundingClientRect(), v = document.querySelector('.verse.current').getBoundingClientRect(); return v.top >= box.top - 1 && v.bottom <= box.bottom + 1; });
  check('and the marked verse is scrolled into view', inView, '');

  // back while paused
  const shownPaused = s.shown;
  await p.click('#back-btn');
  s = await state(p);
  check('Back while paused moves the word and the mark, and stays paused', !s.playing && s.shown < shownPaused && stops.includes(s.shown) && (await p.textContent('.verse mark')) === s.word && s.index === s.shown, [s.shown, shownPaused]);

  // tap a verse
  await p.locator('.verse').nth(15).click();
  s = await state(p);
  const v16 = await p.evaluate(() => bibleReader.verseStarts['16']);
  check('tapping verse 16 puts the reader on its first word, still paused', !s.playing && s.shown === v16 && s.word === 'For' && (await p.textContent('.verse.current .verse-number')) === '16' && (await p.textContent('.verse mark')) === 'For', [s, v16]);
  check('and the keyboard stays on that verse', await p.evaluate(() => document.activeElement.classList.contains('current')), '');
  const wordsAtTap = s.words;
  await p.click('#pause-btn');
  await p.waitForTimeout(450);
  s = await state(p);
  check('Resume reads on from that verse, with the chapter put away', s.playing && s.shown >= v16 && s.shown <= v16 + 4 && !(await visible(p, '#chapter-text')), [s.shown, v16]);
  await p.waitForFunction(i => bibleReader.shownIndex >= i + 8, v16, { timeout: 20000 });
  s = await state(p);
  check('the verses skipped over are not counted as read', s.words - wordsAtTap <= 12, [s.words, wordsAtTap]);

  // tap the word itself
  await p.click('#word-display');
  s = await state(p);
  check('tapping the word pauses', !s.playing && await visible(p, '#chapter-text'), s);
  await p.click('#word-display');
  s = await state(p);
  check('tapping it again resumes', s.playing, s);

  // switching to another tab or app pauses
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  s = await state(p);
  check('leaving the tab pauses the reader', !s.playing && await visible(p, '#chapter-text'), s);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  s = await state(p);
  check('coming back leaves it paused for them to resume', !s.playing, s);
  await p.keyboard.press('Space');

  // the place survives a stop: Continue comes back to this sentence
  await p.keyboard.press('Space');
  const left = (await state(p)).index;
  await stop(p);
  check('after all that the button says Continue John 3', (await state(p)).button === 'Continue John 3', (await state(p)).button);
  await start(p);
  s = await state(p);
  check('and picks up within a sentence of where it stopped', s.shown <= left && left - s.shown < 60, [s.shown, left]);

  // focus mode
  await p.keyboard.press('f');
  check('focus mode: the word alone', await p.evaluate(() => bibleReader.readerContainer.classList.contains('focus-mode')) && !(await visible(p, '#pause-btn')) && !(await visible(p, '#progress-info')) && await visible(p, '#focus-mode-toggle') && await visible(p, '#word'), '');
  await p.keyboard.press('Space');
  check('focus mode, paused: the buttons and the chapter come back', await visible(p, '#pause-btn') && await visible(p, '#stop-btn') && await visible(p, '#chapter-text'), '');
  await p.click('#stop-btn');
  check('Stop from focus mode leaves focus mode', !(await p.evaluate(() => bibleReader.readerContainer.classList.contains('focus-mode'))) && await visible(p, '#start-btn'), '');
  check('catching up: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 10. phone ----------------------------------------------------------------
{
  const p = await open({ viewport: { width: 375, height: 812 }, init: undefined });
  check('phone: opens on the one button', (await state(p)).button === 'Start Genesis 1' && await visible(p, '#start-btn'), '');
  const size = await p.evaluate(() => { const r = document.querySelector('#start-btn').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
  check('phone: the Start button is a big target', size[0] >= 300 && size[1] >= 60, size);
  await pick(p, 'Psalms', '23', 600); await start(p);
  check('phone: Back, Pause and Stop are on screen while reading', await visible(p, '#pause-btn') && await visible(p, '#stop-btn') && await visible(p, '#back-btn'), '');
  const targets = await p.evaluate(() => ['#pause-btn', '#stop-btn', '#back-btn', '#focus-mode-toggle', '#speed-select-reading'].map(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
  check('phone: every reader control is at least 48px', targets.every(n => n >= 48), targets);
  const fold = await p.evaluate(() => document.querySelector('#pause-btn').getBoundingClientRect().bottom);
  check('phone: the word and the buttons fit on the first screen', fold < 812, fold);
  await p.click('#pause-btn'); let s = await state(p);
  check('phone: Pause pauses and shows the psalm', !s.playing && (await p.textContent('#pause-btn')) === 'Resume' && (await p.locator('.verse').count()) === 6, s);
  check('phone: verses are tall enough to tap', await p.evaluate(() => Math.min(...[...document.querySelectorAll('.verse')].map(v => v.getBoundingClientRect().height)) >= 44), '');
  check('phone: paused, the page does not scroll sideways', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '');
  await p.click('#stop-btn'); s = await state(p);
  check('phone: Stop closes and the button says Continue', !s.open && s.button === 'Continue Psalms 23', s.button);
  await settle(p);
  await p.click('#options summary');
  check('phone: options open, the page does not scroll sideways', await visible(p, '#book-select') && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '');
  // a double tap on Start: the second tap lands where the word is
  await p.click('#options summary');
  const spot = await p.evaluate(() => { const r = document.querySelector('#start-btn').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await p.mouse.click(spot[0], spot[1]); await p.waitForTimeout(120); await p.mouse.click(spot[0], spot[1]);
  await p.waitForTimeout(600);
  s = await state(p);
  check('phone: a double tap on Start leaves the reader playing', s.playing && s.open, s);
  await stop(p);
  check('phone: no dialogs, no errors', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);
  await p.context().close();
}

// ---- 11. the plan page --------------------------------------------------------
for (const old of [false, true]) {
  const tag = old ? 'old phone (no AbortSignal.timeout): ' : 'plan page: ';
  const p = await open({ path: '/30-days', init: old ? () => { delete AbortSignal.timeout; } : undefined });
  let posts = 0, mode = 'ok';
  await p.route('**/api/plan-signup', async route => {
    posts++;
    if (mode === 'down') return route.fulfill({ status: 404, body: 'Not found' });
    if (mode === 'busy') return route.fulfill({ status: 429, contentType: 'application/json', body: '{"ok":false,"reason":"busy"}' });
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  if (!old) {
    await p.waitForTimeout(13000);
    check(tag + 'climb settles at 900 and 31 minutes', (await p.textContent('#speed-out')).startsWith('900') && (await p.textContent('#minutes')) === '31 minutes a day', await p.textContent('#minutes'));
    await p.click('text=60 days');
    check(tag + '60 days is 16 minutes', (await p.textContent('#minutes')) === '16 minutes a day', await p.textContent('#minutes'));
    for (const bad of ['bad', 'a"b@x.com', 'a@b', '<a@b.com>']) {
      await p.fill('#email', bad); await p.click('#go');
      check(tag + `"${bad}" is called incomplete and not sent`, /incomplete/.test(await p.textContent('#join-status')) && posts === 0, [await p.textContent('#join-status'), posts]);
    }
  }
  await p.fill('#email', 'reader@example.com'); await p.press('#email', 'Enter');
  await p.waitForFunction(() => /on the list|not go/.test(document.querySelector('#join-status').textContent));
  check(tag + 'sign-up goes through', /You're on the list/.test(await p.textContent('#join-status')) && posts === 1, [await p.textContent('#join-status'), posts]);
  mode = 'busy'; await p.fill('#email', 'second@example.com'); await p.click('#go'); await p.waitForSelector('#join-status a');
  check(tag + 'a refusal offers the email link', /not on the list yet/.test(await p.textContent('#join-status')) && (await p.getAttribute('#join-status a', 'href')).startsWith('mailto:kevin@glazedweb.com'), await p.textContent('#join-status'));
  mode = 'down'; await p.fill('#email', 'third@example.com'); await p.click('#go'); await p.waitForSelector('#join-status a');
  check(tag + 'a missing route offers the email link', /not on the list yet/.test(await p.textContent('#join-status')), '');
  check(tag + 'button is usable again', !(await p.isDisabled('#go')), '');
  check(tag + 'no script errors', p.errors.length === 0, p.errors);
  await p.context().close();
}

await b.close();
const failed = results.filter(ok => !ok).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
