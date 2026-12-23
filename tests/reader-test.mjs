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
  const blocked = () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } }); };
  const speed = (p, wpm) => p.evaluate(wpm => { bibleReader.speedSelect.value = wpm; bibleReader.speedSelect.dispatchEvent(new Event('change')); }, String(wpm));
  const plan = p => p.evaluate(() => {
    const r = bibleReader;
    let saved;
    try { saved = JSON.parse(localStorage.getItem('bibleReader_plan') || 'null'); } catch (e) { saved = undefined; }
    return {
      button: r.startBtn.textContent, note: r.startNote.textContent, name: r.planName.textContent, status: r.planStatus.textContent,
      notice: r.planNotice.hidden ? '' : r.planNotice.textContent, block: !r.planBlock.hidden, picker: !r.planPicker.hidden,
      back: r.planBack.hidden ? '' : r.planBack.textContent, book: r.bookSelect.value, chapter: r.chapterSelect.value,
      saved, progress: r.progressText.textContent, focus: document.activeElement.id,
    };
  });
  const edit = (p, id, change) => p.evaluate(([id, change]) => {
    const all = JSON.parse(localStorage.getItem('bibleReader_plan'));
    Object.assign(all.plans[id], change);
    localStorage.setItem('bibleReader_plan', JSON.stringify(all));
  }, [id, change]);
  // Jumps to the last two words of the chapter on screen.
  const toEnd = p => p.evaluate(() => { const r = bibleReader; r.currentIndex = Math.max(r.currentIndex, r.currentWords.length - 2); });
  const closed = p => p.waitForFunction(() => bibleReader.readerContainer.style.display === 'none', null, { timeout: 15000 }).catch(() => {});
  // Both lists are drawn when they open, a moment after the click.
  const openPlans = async p => { await p.click('#plans summary'); await p.waitForSelector('.plan-choice'); };
  const openDays = async p => { await p.click('#plan-days summary'); await p.waitForSelector('.plan-day'); };
  const wide = p => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  const p = await open();

  // the days themselves
  const sched = await p.evaluate(() => {
    const r = bibleReader, out = { shape: {} };
    for (const id of Object.keys(PLANS)) {
      const days = r.scheduleOf(id), flat = days.flat().map(x => x.join(':'));
      const words = days.map((_, d) => r.wordsIn(r.dayItems(id, d)));
      out[id] = { days: days.length, chapters: flat.length, unique: new Set(flat).size, empty: days.filter(d => !d.length).length, min: Math.min(...words), max: Math.max(...words), first: r.dayLabel(r.dayItems(id, 0)), last: r.dayLabel(r.dayItems(id, days.length - 1)) };
    }
    out.inOrder = r.scheduleOf('bible-in-year').flat().every(([b, c], i, all) => i === 0 || (b === all[i - 1][0] && +c === +all[i - 1][1] + 1) || (b === all[i - 1][0] + 1 && c === '1'));
    out.proverbsDaily = r.scheduleOf('psalms-proverbs-month').every((day, d) => day.filter(([b]) => b === 19).length === 1 && day[day.length - 1][0] === 19 && day[day.length - 1][1] === String(d + 1) && day[0][0] === 18);
    out.psalm119 = r.dayLabel(r.dayItems('psalms-proverbs-month', r.scheduleOf('psalms-proverbs-month').findIndex(day => day.some(([b, c]) => b === 18 && c === '119'))));
    for (const g of ['bibleData', 'bibleDataCUV', 'bibleDataALMEIDA', 'bibleDataSYNODAL', 'bibleDataRCCV', 'bibleDataBKR']) {
      const data = eval(g), books = Object.keys(data);
      out.shape[g] = [books.length, books.reduce((n, b) => n + Object.keys(data[b]).length, 0), Object.keys(data[books[18]]).length, Object.keys(data[books[19]]).length, Object.keys(data[books[39]]).length].join('/');
    }
    return out;
  });
  const year = sched['bible-in-year'], nt = sched['nt-in-30'], pp = sched['psalms-proverbs-month'];
  check('Bible in a Year: 365 days, all 1,189 chapters once and in order', year.days === 365 && year.chapters === 1189 && year.unique === 1189 && sched.inOrder && year.first === 'Genesis 1 to 3' && /^Revelation \d+ to 22$/.test(year.last), year);
  check('New Testament in 30 Days: 260 chapters once, Matthew 1 to Revelation 22', nt.days === 30 && nt.chapters === 260 && nt.unique === 260 && nt.first === 'Matthew 1 to 9' && /^Revelation \d+ to 22$/.test(nt.last), nt);
  check('its days are even: 18 to 23 minutes at 300 words a minute', Math.round(nt.min / 300) >= 18 && Math.round(nt.max / 300) <= 23, [nt.min, nt.max]);
  check('Psalms and Proverbs: 31 days, 150 psalms and 31 chapters of Proverbs once', pp.days === 31 && pp.chapters === 181 && pp.unique === 181 && pp.first === 'Psalms 1 to 7 and Proverbs 1', pp);
  check('every day opens with psalms and ends with that day\'s chapter of Proverbs', sched.proverbsDaily, sched.proverbsDaily);
  check('Psalm 119 gets a day to itself', sched.psalm119 === 'Psalms 119 and Proverbs 27', sched.psalm119);
  check('no plan has an empty day', year.empty + nt.empty + pp.empty === 0, [year.empty, nt.empty, pp.empty]);
  check('all six Bibles have the same 66 books and 1,189 chapters, so one set of days fits them all', Object.values(sched.shape).every(v => v === '66/1189/150/31/28'), sched.shape);

  // choosing a plan
  let s = await plan(p);
  check('no plan yet: the plans are offered, no plan block, the old list is gone', !s.block && s.picker && s.button === 'Start Genesis 1' && await p.$('#reading-plan-select') === null, s);
  await openPlans(p);
  let choices = await p.$$eval('.plan-choice', all => all.map(b => b.textContent));
  check('three plans, each with its minutes a day', choices.length === 3 && choices[0] === 'Bible in a YearAbout 7 minutes a day at 300 words a minute.' && choices[1] === 'New Testament in 30 DaysAbout 20 minutes a day at 300 words a minute.' && choices[2] === 'Psalms and Proverbs in a MonthAbout 6 minutes a day at 300 words a minute.', choices);
  await speed(p, 600);
  choices = await p.$$eval('.plan-choice', all => all.map(b => b.textContent));
  check('the minutes follow the speed', /About 10 minutes a day at 600 words a minute\./.test(choices[1]), choices[1]);
  await speed(p, 300);
  await p.click('.plan-choice[data-plan="nt-in-30"]');
  s = await plan(p);
  check('choosing a plan: "Start Day 1" and what the day holds', s.button === 'Start Day 1' && s.note === 'Matthew 1 to 9, about 20 minutes. King James Version, 300 words a minute.', s);
  check('the plan block shows, the picker goes, the keyboard is on Start', s.block && !s.picker && s.name === 'New Testament in 30 Days' && s.status === '0 of 30 days read.' && s.focus === 'start-btn' && s.back === '', s);
  check('the lists sit on the day\'s first chapter', s.book === 'Matthew' && s.chapter === '1', [s.book, s.chapter]);
  check('saved, with today as the start', s.saved.active === 'nt-in-30' && /^\d{4}-\d\d-\d\d$/.test(s.saved.plans['nt-in-30'].started) && s.saved.plans['nt-in-30'].done.length === 0, s.saved);

  // reading a day
  await speed(p, 900);
  await start(p);
  let r = await state(p); s = await plan(p);
  check('Start opens the day at its first chapter', r.playing && r.book === 'Matthew' && r.chapter === '1', r);
  check('the words line says which chapter of the day', / \u00B7 Day 1, chapter 1 of 9$/.test(s.progress), s.progress);
  await toEnd(p);
  await p.waitForFunction(() => bibleReader.currentChapter === '2' && bibleReader.currentIndex > 2, null, { timeout: 15000 }).catch(() => {});
  s = await plan(p);
  check('the next chapter of the day follows, and the place in the day is saved', / \u00B7 Day 1, chapter 2 of 9$/.test(s.progress) && s.saved.plans['nt-in-30'].at.day === 0 && s.saved.plans['nt-in-30'].at.index === 1, [s.progress, s.saved]);
  await stop(p);
  s = await plan(p);
  check('after Stop: "Continue Day 1", picking up in Matthew 2', s.button === 'Continue Day 1' && /^Picks up in Matthew 2, about \d+ minutes left\. King James Version, 900 words a minute\.$/.test(s.note), s);
  await p.reload(); await ready(p);
  s = await plan(p);
  check('after a reload the plan and the place are still there', s.button === 'Continue Day 1' && s.book === 'Matthew' && s.chapter === '2' && s.block, s);

  // the end of a day
  await edit(p, 'nt-in-30', { at: { day: 0, index: 8 } });
  await p.reload(); await ready(p);
  await start(p);
  r = await state(p);
  check('Continue opens the chapter the day had reached', r.book === 'Matthew' && r.chapter === '9', r);
  await toEnd(p);
  await p.waitForFunction(() => document.querySelector('.celebration-text'), null, { timeout: 15000 }).catch(() => {});
  const card = await p.textContent('.celebration-content').catch(() => '');
  check('the last chapter of the day says the day is done', /Day 1 done/.test(card) && /New Testament in 30 Days/.test(card) && !/Chapter Complete/.test(card), card);
  await closed(p); await settle(p);
  r = await state(p); s = await plan(p);
  check('the reader closes at the end of the day; it does not run on into Matthew 10', !r.playing && !r.open && r.book === null, r);
  check('the day is ticked off and the next one is on the button', s.notice === 'Day 1 is done.' && s.button === 'Start Day 2' && /^Matthew 10 to 15, about \d+ minutes\./.test(s.note) && s.status === '1 of 30 days read. Today\u2019s reading is done.', s);
  check('saved: day 1 read, no place inside a day', JSON.stringify(s.saved.plans['nt-in-30'].done) === '[0]' && s.saved.plans['nt-in-30'].at === null, s.saved);
  check('the keyboard is on Start, and nothing popped up', s.focus === 'start-btn' && p.dialogs.length === 0 && p.errors.length === 0, [s.focus, p.dialogs, p.errors]);
  await start(p);
  r = await state(p); s = await plan(p);
  check('Start Day 2 opens Matthew 10 and clears the notice', r.book === 'Matthew' && r.chapter === '10' && s.notice === '', [r, s.notice]);
  await stop(p);

  // the pace
  const pace = await p.evaluate(() => {
    const r = bibleReader, progress = r.planState.plans['nt-in-30'];
    const line = (started, done, y, m, d, h = 12) => {
      progress.started = started;
      progress.done = Array.from({ length: done }, (_, i) => i);
      r.today = () => new Date(y, m, d, h);
      return r.planStatusLine(r.activePlan());
    };
    const out = [
      line('2027-01-01', 3, 2027, 0, 6), line('2027-01-01', 4, 2027, 0, 6), line('2027-01-01', 5, 2027, 0, 6), line('2027-01-01', 6, 2027, 0, 6),
      line('2027-01-01', 10, 2027, 2, 30), line('2027-03-13', 2, 2027, 2, 15, 0), line('2027-03-13', 2, 2027, 2, 15, 23),
      line('2027-06-01', 0, 2027, 4, 30), line('2027-01-01', 30, 2027, 0, 6),
    ];
    r.today = () => new Date();
    r.loadPlans(); // back to what is saved
    return out;
  });
  check('pace: on day 6, three read is two behind and four read is one behind', pace[0] === '3 of 30 days read. You are 2 days behind.' && pace[1] === '4 of 30 days read. You are 1 day behind.', pace);
  check('pace: five read says nothing more, six read is today done', pace[2] === '5 of 30 days read.' && pace[3] === '6 of 30 days read. Today\u2019s reading is done.', pace);
  check('pace: long after day 30 it stops counting at day 30', pace[4] === '10 of 30 days read. You are 19 days behind.', pace[4]);
  check('pace: the same day number at midnight and 11pm across the March clock change', pace[5] === '2 of 30 days read.' && pace[6] === pace[5], [pace[5], pace[6]]);
  check('pace: a clock set back before the start date is day 1, and a full plan says so', pace[7] === '0 of 30 days read.' && pace[8] === 'All 30 days read.', [pace[7], pace[8]]);

  // the list of days
  await openDays(p);
  let rows = await p.$$eval('.plan-day', all => all.map(li => ({ text: li.querySelector('.plan-day-open').textContent, done: li.classList.contains('done'), current: li.classList.contains('current'), checked: li.querySelector('input').checked, label: li.querySelector('input').getAttribute('aria-label') })));
  check('All 30 days: 30 rows, day 1 ticked, day 2 marked as the one on the button', (await p.textContent('#plan-days-summary')) === 'All 30 days' && rows.length === 30 && rows[0].done && rows[0].checked && rows[1].current && !rows[1].checked && rows[4].text === 'Day 5Mark 1 to 7' && rows[4].label === 'Day 5 read', rows.slice(0, 5));
  await p.click('input[data-day="1"]');
  s = await plan(p);
  check('ticking a day by hand counts it, moves the button on and drops the place inside it', s.status.startsWith('2 of 30 days read.') && s.button === 'Start Day 3' && s.saved.plans['nt-in-30'].at === null, s);
  check('the keyboard stays on the box just ticked', await p.evaluate(() => document.activeElement.getAttribute('aria-label')) === 'Day 2 read', '');
  await p.click('input[data-day="0"]');
  s = await plan(p);
  check('clearing a tick puts that day back on the button', s.status.startsWith('1 of 30 days read.') && s.button === 'Start Day 1', s);
  await p.click('input[data-day="0"]');
  await p.click('.plan-day-open[data-day="8"]');
  s = await plan(p);
  check('pressing a day puts it on the button, closes the list and offers the way back', s.button === 'Start Day 9' && /^Luke 9 to 13, about \d+ minutes\./.test(s.note) && s.back === 'Back to Day 3' && s.focus === 'start-btn' && !(await visible(p, '#plan-day-list')), s);
  await p.click('#plan-back');
  s = await plan(p);
  check('Back to Day 3 does that', s.button === 'Start Day 3' && s.back === '' && s.focus === 'start-btn', s);

  // a chapter picked by hand
  await pick(p, 'John', '3', 900);
  s = await plan(p);
  check('a chapter picked by hand goes on the button, with the way back to the plan', s.button === 'Start John 3' && s.note === 'King James Version, 900 words a minute' && s.back === 'Back to Day 3' && s.block, s);
  await start(p); await p.waitForTimeout(400);
  r = await state(p); s = await plan(p);
  check('and reads outside the plan', r.book === 'John' && r.chapter === '3' && !/Day/.test(s.progress), s.progress);
  await stop(p);
  s = await plan(p);
  check('after Stop the button is back on the plan\'s day, and nothing was ticked', s.button === 'Start Day 3' && s.status.startsWith('2 of 30 days read.') && s.saved.plans['nt-in-30'].at === null, s);

  // leaving, coming back, starting over
  await openDays(p); await p.click('#plan-leave');
  s = await plan(p);
  check('Leave this plan: the plans are offered again, the button is the reader\'s own place, the days are kept', !s.block && s.picker && s.button === 'Continue John 3' && s.saved.active === null && s.saved.plans['nt-in-30'].done.length === 2, s);
  check('and the keyboard is on "Follow a reading plan"', await p.evaluate(() => document.activeElement.textContent) === 'Follow a reading plan', '');
  await openPlans(p);
  const kept = await p.textContent('.plan-choice[data-plan="nt-in-30"]');
  check('the plan left behind says what was read', /You have read 2 of 30 days\.$/.test(kept), kept);
  await edit(p, 'nt-in-30', { started: '2026-01-01' });
  await p.click('.plan-choice[data-plan="nt-in-30"]');
  s = await plan(p);
  check('picking it back up keeps the days and starts the pace from today', s.button === 'Start Day 3' && s.status === '2 of 30 days read.', s);
  await openDays(p);
  await p.click('#plan-restart');
  const armed = await p.textContent('#plan-restart');
  await p.waitForTimeout(6300);
  check('Start this plan over asks for a second press, and goes back if left alone', armed === 'Press again to clear 2 days read' && (await p.textContent('#plan-restart')) === 'Start this plan over' && (await plan(p)).saved.plans['nt-in-30'].done.length === 2, armed);
  await p.dblclick('#plan-restart');
  s = await plan(p);
  check('a double tap on it clears nothing', s.saved.plans['nt-in-30'].done.length === 2 && (await p.textContent('#plan-restart')) === 'Press again to clear 2 days read', s.saved);
  await p.waitForTimeout(700);
  await p.click('#plan-restart');
  s = await plan(p);
  check('the second press starts the plan over', s.saved.plans['nt-in-30'].done.length === 0 && s.button === 'Start Day 1' && s.status === '0 of 30 days read.' && s.focus === 'start-btn', s);

  // psalms, then Proverbs
  await openDays(p); await p.click('#plan-leave');
  await openPlans(p); await p.click('.plan-choice[data-plan="psalms-proverbs-month"]');
  s = await plan(p);
  check('Psalms and Proverbs, day 1', s.button === 'Start Day 1' && /^Psalms 1 to 7 and Proverbs 1, about \d+ minutes?\. King James Version/.test(s.note) && s.name === 'Psalms and Proverbs in a Month', s);
  await edit(p, 'psalms-proverbs-month', { at: { day: 0, index: 6 } });
  await p.reload(); await ready(p);
  await start(p);
  r = await state(p);
  check('part way through the day it opens on Psalm 7', r.book === 'Psalms' && r.chapter === '7', r);
  await toEnd(p);
  await p.waitForFunction(() => bibleReader.currentBook !== 'Psalms' && bibleReader.currentIndex > 2, null, { timeout: 15000 }).catch(() => {});
  r = await state(p);
  check('after the day\'s last psalm comes Proverbs 1, not Psalm 8', r.book === 'Proverbs' && r.chapter === '1', r);
  await stop(p);

  // another language
  await p.click('#options summary');
  await p.selectOption('#language-select', 'pt');
  s = await plan(p);
  check('the plan follows into Portuguese, at the same place', s.button === 'Continue Day 1' && /^Picks up in Prov/.test(s.note) && s.block, s);
  await p.selectOption('#language-select', 'en');

  // the last day of a plan
  await edit(p, 'psalms-proverbs-month', { done: Array.from({ length: 30 }, (_, i) => i), at: { day: 30, index: 7 } });
  await p.reload(); await ready(p);
  s = await plan(p);
  check('the last day of a plan', s.button === 'Continue Day 31' && /^Picks up in Proverbs 31,/.test(s.note) && s.status.startsWith('30 of 31 days read.'), s);
  await speed(p, 900); await start(p); await toEnd(p); await closed(p); await settle(p);
  s = await plan(p);
  check('finishing it finishes the plan', s.notice === 'Day 31 is done. You have read every day of this plan.' && s.status === 'All 31 days read.' && s.back === '' && !/Day/.test(s.button) && s.block, s);
  check('with no popup and no error', p.dialogs.length === 0 && p.errors.length === 0, [p.dialogs, p.errors]);

  // storage holding something else
  const junk = [];
  for (const text of ['garbage', '{"active":"nope"}', '{"active":"__proto__","plans":{"__proto__":{"done":[]}}}', '[]', 'null', '{"active":"nt-in-30","plans":{"nt-in-30":{"done":"x","at":{"day":99,"index":-1},"started":7}}}']) {
    await p.evaluate(text => localStorage.setItem('bibleReader_plan', text), text);
    await p.reload(); await ready(p);
    const j = await plan(p);
    junk.push(`${j.block ? j.button + ' / ' + j.status : 'no plan'}`);
  }
  check('junk in the saved plans is dropped, and a half-readable plan is kept', junk.slice(0, 5).every(j => j === 'no plan') && junk[5] === 'Start Day 1 / 0 of 30 days read.' && p.errors.length === 0, [junk, p.errors]);

  // two tabs
  const q = await p.context().newPage();
  q.errors = []; q.on('pageerror', e => q.errors.push(e.message));
  await q.goto(BASE + '/'); await ready(q);
  await openDays(q);
  await q.click('input[data-day="0"]');
  await p.waitForFunction(() => /^1 of 30/.test(bibleReader.planStatus.textContent), null, { timeout: 5000 }).catch(() => {});
  s = await plan(p);
  check('a day ticked in one tab shows in the other', s.status.startsWith('1 of 30 days read.') && s.button === 'Start Day 2' && q.errors.length === 0, s);
  await q.close();
  await p.context().close();

  // storage switched off
  const off = await open({ init: blocked });
  await openPlans(off); await off.click('.plan-choice[data-plan="psalms-proverbs-month"]');
  await speed(off, 900); await start(off); await toEnd(off);
  await off.waitForFunction(() => bibleReader.currentChapter === '2' && bibleReader.currentIndex > 2, null, { timeout: 15000 }).catch(() => {});
  await stop(off);
  s = await plan(off);
  check('with storage blocked a plan still works until the page is closed', s.button === 'Continue Day 1' && /^Picks up in Psalms 2,/.test(s.note) && off.errors.length === 0 && off.dialogs.length === 0, [s, off.errors, off.dialogs]);
  await off.context().close();

  // a small phone, and a year of days
  const ph = await open({ viewport: { width: 320, height: 640 } });
  await openPlans(ph);
  const pickerWide = await wide(ph);
  const choiceHeights = await ph.$$eval('.plan-choice', all => all.map(b => Math.round(b.getBoundingClientRect().height)));
  await ph.click('.plan-choice[data-plan="bible-in-year"]');
  s = await plan(ph);
  check('Bible in a Year starts at Genesis 1 on the day it is chosen', s.button === 'Start Day 1' && s.note === 'Genesis 1 to 3, about 7 minutes. King James Version, 300 words a minute.' && s.status === '0 of 365 days read.', s);
  await edit(ph, 'bible-in-year', { done: Array.from({ length: 200 }, (_, i) => i) });
  await ph.reload(); await ready(ph);
  await openDays(ph);
  const list = await ph.evaluate(() => {
    const box = bibleReader.planDayList.getBoundingClientRect(), row = document.querySelector('.plan-day.current').getBoundingClientRect();
    return {
      rows: document.querySelectorAll('.plan-day').length, current: document.querySelector('.plan-day.current .plan-day-number').textContent,
      inView: row.top >= box.top && row.bottom <= box.bottom,
      smallest: Math.min(...[...document.querySelectorAll('.plan-check, .plan-day-open')].map(el => Math.round(el.getBoundingClientRect().height))),
      narrowestBox: Math.min(...[...document.querySelectorAll('.plan-check')].map(el => Math.round(el.getBoundingClientRect().width))),
      buttons: [...document.querySelectorAll('.plan-actions button, #plan-days summary')].map(el => Math.round(el.getBoundingClientRect().height)),
    };
  });
  check('a year lists 365 days and opens on the day the button offers', list.rows === 365 && list.current === 'Day 201' && list.inView, list);
  check('phone: nothing runs off the side with the plans or the days open', pickerWide <= 0 && (await wide(ph)) <= 0, [pickerWide, await wide(ph)]);
  check('phone: every plan control is at least 48px to tap', list.smallest >= 48 && list.narrowestBox >= 48 && list.buttons.every(h => h >= 48) && choiceHeights.every(h => h >= 48), [list, choiceHeights]);
  check('phone: no errors', ph.errors.length === 0 && ph.dialogs.length === 0, [ph.errors, ph.dialogs]);
  await ph.context().close();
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
