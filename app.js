// RSVP Speed Reader Application

// A browser with storage switched off (blocked cookies, some private modes)
// throws on every localStorage call. One uncaught throw in the constructor
// used to stop the whole reader with "Error initializing app". With storage
// off the reader still works; it just forgets the reader's place and stats.
const store = {
    get(key) {
        try { return localStorage.getItem(key); } catch (e) { return null; }
    },
    set(key, value) {
        try { localStorage.setItem(key, value); } catch (e) { /* nothing to save to */ }
    },
    remove(key) {
        try { localStorage.removeItem(key); } catch (e) { /* nothing to remove */ }
    }
};

// Which language each version belongs to. A saved place records its version,
// and the version list only holds the versions of the language now showing.
const VERSION_LANGUAGE = {
    KJV: 'en', ASV: 'en', WEB: 'en', ESV: 'en',
    CUV: 'zh', ALMEIDA: 'pt', SYNODAL: 'ru', RCCV: 'ro', BKR: 'cs'
};

// Short names for the line under the Start button.
const VERSION_NAME = {
    KJV: 'King James Version', ASV: 'American Standard Version', WEB: 'World English Bible',
    CUV: 'Chinese Union Version', ALMEIDA: 'Almeida', SYNODAL: 'Synodal Translation',
    RCCV: 'Cornilescu', BKR: 'Bible kralická'
};

// ---- Words ------------------------------------------------------------------
// The reader shows a verse one piece at a time. A piece is a word with its
// punctuation still on it ("beginning," "earth."), because the pauses and the
// sentence stops are read from that punctuation. Until December 2026 the
// punctuation was stripped from English words, so every word had the same
// length of time and there was nothing to pause on.

const HAS_LETTER = /[\p{L}\p{N}]/u;
// Marks that open something. Standing alone, they belong to the next word.
const OPENS = /^[(\[{（「『〈«„“‘]+$/u;
const DASH = /^[-\u2013\u2014\u2500]+$/u; // hyphen, en dash, em dash, box rule
const ENDS_SENTENCE = /[.!?。！？…﹖]/u;
const ENDS_CLAUSE = /[,;:，；：、﹐﹔\u2013\u2014\u2500]/u;

// Splits a verse into pieces. A mark that stands alone in the text joins a
// neighbor, so it never flashes by itself: the Chinese text puts a space
// around every character and every mark ("起 初 ， 神"), and the Russian and
// Romanian texts set dashes apart. The broken characters a few of the files
// carry (U+FFFD and stray control codes) are left out.
function tokensOf(verseText) {
    const pieces = verseText.replace(/[\uFFFD\p{Cc}]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    const words = [];
    let opening = '';
    for (const piece of pieces) {
        if (HAS_LETTER.test(piece)) {
            words.push(opening + piece);
            opening = '';
        } else if (OPENS.test(piece)) {
            opening += piece;
        } else if (words.length) {
            words[words.length - 1] += (DASH.test(piece) ? ' ' : '') + piece;
        }
        // A closing mark with no word before it in the verse is dropped.
    }
    return words;
}

// The punctuation on the end of a piece: "," in "void;" is ";", "" in "God".
function tailOf(word) {
    const found = word.match(/[^\p{L}\p{N}]+$/u);
    return found ? found[0] : '';
}

// How long a piece stays up, as a multiple of a plain word. A reader needs a
// beat at a comma and a longer one at the end of a sentence, the same as
// reading aloud. Long words get a little more. prepareText() scales these so
// the chapter as a whole still runs at the speed chosen (see weightScale).
function weightOf(word) {
    const tail = tailOf(word);
    let weight = 1;
    if (ENDS_SENTENCE.test(tail)) {
        weight = 2.2;
    } else if (ENDS_CLAUSE.test(tail) || tail.includes(' -')) {
        weight = 1.5;
    }
    if ([...word].length - [...tail].length >= 10) {
        weight += 0.3;
    }
    return weight;
}

// Which letter of a piece is the red one. The eye reads a word fastest from
// a point a little left of its middle, further in for longer words. The old
// reader took 35% of the length and centered the whole word, so the red
// letter landed somewhere new on every word and the eye had to hunt for it.
// Now the letter is picked here and renderWord() puts it on one fixed line.
// Punctuation around the word does not count toward its length.
function pivotOf(word) {
    const chars = [...word]; // by character, so an accented or Chinese one is one
    const lead = (word.match(/^[^\p{L}\p{N}]+/u) || [''])[0];
    const leadLength = [...lead].length;
    const core = chars.length - leadLength - [...tailOf(word)].length;
    const into = core <= 1 ? 0 : core <= 5 ? 1 : core <= 9 ? 2 : core <= 13 ? 3 : 4;
    return { chars, at: Math.min(chars.length - 1, leadLength + into) };
}
// ---- Reading plans ----------------------------------------------------------
// A plan is a run of days, and each day is a list of chapters. Until December
// 2026 a "plan" only chose the chapter the lists opened on. New Testament in
// 30 Days opened one chapter a day when it takes about nine, nothing was
// remembered from one day to the next, and the day came from the calendar, so
// Bible in a Year began at Genesis 1 only for a reader who started on
// 1 January.
//
// Each plan has one or more tracks. A track is a run of books, named by their
// place in the 66 because their names are translated in some Bibles, and it
// is shared out over the plan's days by length (see scheduleOf). A day's
// reading is that day's share of each track in turn. Psalms and Proverbs has
// two tracks so that every day has some of both.
const PLANS = {
    'bible-in-year': { name: 'Bible in a Year', days: 365, tracks: [[0, 66]] },
    'nt-in-30': { name: 'New Testament in 30 Days', days: 30, tracks: [[39, 66]] },
    'psalms-proverbs-month': { name: 'Psalms and Proverbs in a Month', days: 31, tracks: [[18, 19], [19, 20]] }
};

// A date as "2026-12-23", in the reader's own time zone.
function dayKey(date) {
    const two = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

// Whole days from one such date to another. Counted in UTC from the year,
// month and day, so the 23-hour and 25-hour days at a clock change still
// count as one each.
function daysBetween(fromKey, toKey) {
    const utc = key => {
        const [year, month, day] = String(key).split('-').map(Number);
        return Date.UTC(year, month - 1, day);
    };
    const days = Math.round((utc(toKey) - utc(fromKey)) / 86400000);
    return Number.isFinite(days) ? days : 0;
}

class BibleSpeedReader {
    constructor() {
        this.currentWords = [];
        this.currentIndex = 0; // the next word to show
        this.shownIndex = -1; // the word on screen now
        this.isPlaying = false;
        this.timeoutId = null;
        this.advanceId = null; // the wait between one chapter and the next
        this.verseStarts = {}; // verse number -> index of its first word
        this.verses = []; // { number, start, count } for each verse of the chapter
        this.weights = []; // how long each word stays up (see weightOf)
        this.weightScale = 1;
        this.stops = [0]; // where "back a sentence" can land
        this.planState = { active: null, plans: {} }; // what is saved about plans (see loadPlans)
        this.planDay = null; // the plan day the Start button will open, or null for a chapter picked by hand
        this.planRun = null; // { id, day, index, items } while the reader is open on a plan day
        this.schedules = {}; // plan id -> its days, worked out once (see scheduleOf)
        this.chapterWords = {}; // "KJV|Mark|3" -> words in that chapter, for the minutes on the Start note
        this.today = () => new Date(); // the tests swap this to move the date
        this.openedAt = 0; // when the reader last opened and closed, to
        this.closedAt = 0; // drop the second tap of a double tap
        this.currentSpeed = 300;
        this.currentBook = null;
        this.currentChapter = null;
        this.currentVersion = 'KJV';
        this.currentLanguage = 'en';
        this.allBooks = [];
        this.bibleData = {}; // Will hold the current version's data
        
        // Reading statistics
        this.stats = {
            totalWordsRead: 0,
            totalTimeSpent: 0, // in seconds
            chaptersCompleted: 0,
            startTime: null,
            sessionStartTime: null
        };
        
        this.initializeElements();
        this.updateVersionOptions('en'); // Initialize with English versions
        this.loadBibleVersion();
        this.populateBooks();
        this.loadStatistics();
        this.loadDarkMode();
        this.loadPreferences(); // Load after dark mode so font size applies correctly
        this.attachEventListeners();
        this.setupKeyboardShortcuts();
        
        // Set mobile default font size
        this.setMobileDefaults();

        // Last, because it fills in the book, chapter and Start button.
        this.loadPlans();
        this.loadLastPosition();
    }
    
    setMobileDefaults() {
        if (window.innerWidth <= 768) {
            // On mobile, default to small if no preference saved
            const savedFontSize = store.get('bibleReader_fontSize');
            if (!savedFontSize && this.fontSizeSelect) {
                this.fontSizeSelect.value = '3.5';
                this.onFontSizeChange();
            }
        }
    }
    
    loadDarkMode() {
        const isDark = store.get('bibleReader_darkMode') === 'true';
        if (isDark) {
            document.body.classList.add('dark-mode');
            if (this.darkModeToggle) {
                this.darkModeToggle.textContent = '☀️';
            }
        }
    }
    
    loadPreferences() {
        // Check if mobile
        const isMobile = window.innerWidth <= 768;
        
        // Load font size preference, or default to small on mobile
        const savedFontSize = store.get('bibleReader_fontSize');
        if (savedFontSize && this.fontSizeSelect) {
            this.fontSizeSelect.value = savedFontSize;
        } else if (isMobile && this.fontSizeSelect) {
            // Default to small on mobile
            this.fontSizeSelect.value = '3.5';
        }
        
        if (this.fontSizeSelect) {
            this.onFontSizeChange();
        }
    }
    
    initializeElements() {
        this.languageSelect = document.getElementById('language-select');
        this.versionSelect = document.getElementById('version-select');
        this.bookSelect = document.getElementById('book-select');
        this.chapterSelect = document.getElementById('chapter-select');
        this.speedSelect = document.getElementById('speed-select');
        this.speedSelectReading = document.getElementById('speed-select-reading');
        this.fontSizeSelect = document.getElementById('font-size-select');
        this.startPanel = document.getElementById('start-panel');
        this.startBtn = document.getElementById('start-btn');
        this.startNote = document.getElementById('start-note');
        this.pauseBtn = document.getElementById('pause-btn');
        this.stopBtn = document.getElementById('stop-btn');
        this.backBtn = document.getElementById('back-btn');
        this.wordStage = document.getElementById('word-display');
        this.wordDisplay = document.getElementById('word');
        this.readerContainer = document.getElementById('reader-container');
        this.progressText = document.getElementById('progress-text');
        this.currentLocation = document.getElementById('current-location');
        this.progressBar = document.getElementById('progress-bar');
        this.chapterText = document.getElementById('chapter-text');
        this.chapterTitle = document.getElementById('chapter-title');
        this.chapterVerses = document.getElementById('chapter-verses');
        this.statsBar = document.getElementById('stats-bar');
        this.statsDisplay = document.getElementById('stats-display');
        this.darkModeToggle = document.getElementById('dark-mode-toggle');
        this.focusModeToggle = document.getElementById('focus-mode-toggle');
        this.searchInput = document.getElementById('search-input');
        this.searchBtn = document.getElementById('search-btn');
        this.searchResults = document.getElementById('search-results');
        this.planNotice = document.getElementById('plan-notice');
        this.planBlock = document.getElementById('plan-block');
        this.planName = document.getElementById('plan-name');
        this.planBar = document.getElementById('plan-bar');
        this.planStatus = document.getElementById('plan-status');
        this.planBack = document.getElementById('plan-back');
        this.planDays = document.getElementById('plan-days');
        this.planDaysSummary = document.getElementById('plan-days-summary');
        this.planDayList = document.getElementById('plan-day-list');
        this.planRestart = document.getElementById('plan-restart');
        this.planLeave = document.getElementById('plan-leave');
        this.planPicker = document.getElementById('plans');
        this.planChoices = document.getElementById('plan-choices');
        this.banAsk = document.getElementById('ban-ask');
        this.banAskCount = document.getElementById('ban-ask-count');

        // Set up dark mode toggle
        if (this.darkModeToggle) {
            this.darkModeToggle.addEventListener('click', () => this.toggleDarkMode());
        }
    }
    
    toggleDarkMode() {
        document.body.classList.toggle('dark-mode');
        const isDark = document.body.classList.contains('dark-mode');
        store.set('bibleReader_darkMode', isDark);
        
        // Update button icon
        if (this.darkModeToggle) {
            this.darkModeToggle.textContent = isDark ? '☀️' : '🌙';
        }
    }
    
    // Load Bible data for the selected version
    onLanguageChange() {
        // Stop reading if currently reading
        if (this.isPlaying) {
            this.stopReading();
        }
        
        const language = this.languageSelect ? this.languageSelect.value : 'en';
        this.updateVersionOptions(language);
        this.loadBibleVersion();
        this.populateBooks();
        
        // Show message if no data is available
        if (Object.keys(this.bibleData).length === 0) {
            const languageNames = {
                'en': 'English',
                'zh': 'Chinese',
                'pt': 'Portuguese',
                'ru': 'Russian',
                'ro': 'Romanian',
                'cs': 'Czech'
            };
            
            alert(`Bible data for ${languageNames[language] || language} is not yet available. Please use English (KJV) for now.`);
            
            // Reset to English
            this.languageSelect.value = 'en';
            this.updateVersionOptions('en');
            this.loadBibleVersion();
            this.populateBooks();
        }

        this.selectDefaultChapter();
    }
    
    updateVersionOptions(language) {
        if (!this.versionSelect) return;
        
        // Clear existing options
        this.versionSelect.innerHTML = '';
        
        // Define available versions per language.
        // The first available entry in each list is the default.
        // The NABRE was offered here until December 2026 and was taken off
        // the site because it is copyrighted (Confraternity of Christian
        // Doctrine). Do not add it back, or any other version, without
        // checking that the text is public domain or licensed.
        const languageVersions = {
            'en': [
                { value: 'KJV', text: 'KJV (King James Version)', available: typeof bibleData !== 'undefined' },
                { value: 'ASV', text: 'ASV (American Standard Version)', available: typeof bibleDataASV !== 'undefined' },
                { value: 'WEB', text: 'WEB (World English Bible)', available: typeof bibleDataWEB !== 'undefined' },
                { value: 'ESV', text: 'ESV (English Standard Version)', available: typeof bibleDataESV !== 'undefined', disabled: true }
            ],
            'zh': [
                { value: 'CUV', text: 'Chinese Union Version (中文和合本)', available: typeof bibleDataCUV !== 'undefined', disabled: typeof bibleDataCUV === 'undefined' }
            ],
            'pt': [
                { value: 'ALMEIDA', text: 'João Ferreira de Almeida (Português)', available: typeof bibleDataALMEIDA !== 'undefined', disabled: typeof bibleDataALMEIDA === 'undefined' }
            ],
            'ru': [
                { value: 'SYNODAL', text: 'Russian Synodal Translation (Синодальный перевод)', available: typeof bibleDataSYNODAL !== 'undefined', disabled: typeof bibleDataSYNODAL === 'undefined' }
            ],
            'ro': [
                { value: 'RCCV', text: 'Protestant Romanian Corrected Cornilescu Version (Română)', available: typeof bibleDataRCCV !== 'undefined', disabled: typeof bibleDataRCCV === 'undefined' }
            ],
            'cs': [
                { value: 'BKR', text: 'Bible kralická (Čeština)', available: typeof bibleDataBKR !== 'undefined', disabled: typeof bibleDataBKR === 'undefined' }
            ]
        };
        
        const versions = languageVersions[language] || languageVersions['en'];
        let hasSelected = false;
        
        versions.forEach(version => {
            const option = document.createElement('option');
            option.value = version.value;
            option.textContent = version.text;
            if (version.disabled || !version.available) {
                option.disabled = true;
                if (!version.available) {
                    option.textContent += ' - Not Available';
                }
            }
            if (!hasSelected && version.available && !version.disabled) {
                option.selected = true;
                hasSelected = true;
            }
            this.versionSelect.appendChild(option);
        });
    }
    
    loadBibleVersion() {
        const language = this.languageSelect ? this.languageSelect.value : 'en';
        const version = this.versionSelect ? this.versionSelect.value : 'KJV';
        this.currentVersion = version;
        this.currentLanguage = language;
        
        // Load the appropriate Bible version data based on language and version
        if (language === 'en') {
            if (version === 'KJV') {
                if (typeof bibleData !== 'undefined') {
                    this.bibleData = bibleData;
                } else {
                    console.error('KJV Bible data not loaded!');
                    this.bibleData = {};
                }
            } else if (version === 'ASV') {
                if (typeof bibleDataASV !== 'undefined') {
                    this.bibleData = bibleDataASV;
                } else {
                    console.error('ASV Bible data not loaded!');
                    this.bibleData = {};
                }
            } else if (version === 'WEB') {
                if (typeof bibleDataWEB !== 'undefined') {
                    this.bibleData = bibleDataWEB;
                } else {
                    console.error('WEB Bible data not loaded!');
                    this.bibleData = {};
                }
            } else if (version === 'ESV') {
                if (typeof bibleDataESV !== 'undefined') {
                    this.bibleData = bibleDataESV;
                } else {
                    console.error('ESV Bible data not loaded!');
                    this.bibleData = {};
                }
            }
        } else if (language === 'zh' && version === 'CUV') {
            if (typeof bibleDataCUV !== 'undefined') {
                this.bibleData = bibleDataCUV;
            } else {
                console.error('Chinese Union Version not loaded!');
                this.bibleData = {};
            }
        } else if (language === 'pt' && version === 'ALMEIDA') {
            if (typeof bibleDataALMEIDA !== 'undefined') {
                this.bibleData = bibleDataALMEIDA;
            } else {
                console.error('Almeida Portuguese not loaded!');
                this.bibleData = {};
            }
        } else if (language === 'ru' && version === 'SYNODAL') {
            if (typeof bibleDataSYNODAL !== 'undefined') {
                this.bibleData = bibleDataSYNODAL;
            } else {
                console.error('Russian Synodal not loaded!');
                this.bibleData = {};
            }
        } else if (language === 'ro' && version === 'RCCV') {
            if (typeof bibleDataRCCV !== 'undefined') {
                this.bibleData = bibleDataRCCV;
            } else {
                console.error('Romanian RCCV not loaded!');
                this.bibleData = {};
            }
        } else if (language === 'cs' && version === 'BKR') {
            if (typeof bibleDataBKR !== 'undefined') {
                this.bibleData = bibleDataBKR;
            } else {
                console.error('Czech Bible kralická not loaded!');
                this.bibleData = {};
            }
        } else {
            console.error(`Unknown language/version combination: ${language}/${version}`);
            this.bibleData = {};
        }
        
        // Books are now available via the dropdown
    }
    
    // Fills the book list. There is no "Select a book..." line any more: a
    // book and a chapter are always chosen (selectDefaultChapter), so the
    // Start button always has something to open.
    populateBooks() {
        this.bookSelect.innerHTML = '';
        
        // Store all books with data for auto-progression
        this.allBooks = [];
        
        // Add all books from current version's data, but mark which ones have chapters
        Object.keys(this.bibleData).forEach(bookName => {
            const option = document.createElement('option');
            option.value = bookName;
            
            // Check if book has any chapters
            const chapters = this.bibleData[bookName] ? Object.keys(this.bibleData[bookName]) : [];
            const hasChapters = chapters.length > 0;
            
            if (hasChapters) {
                option.textContent = `${bookName} (${chapters.length} ${chapters.length === 1 ? 'chapter' : 'chapters'})`;
                this.allBooks.push(bookName);
            } else {
                option.textContent = `${bookName} (no data)`;
                option.disabled = true;
            }
            
            this.bookSelect.appendChild(option);
        });
    }
    
    attachEventListeners() {
        this.languageSelect.addEventListener('change', () => this.onLanguageChange());
        this.versionSelect.addEventListener('change', () => this.onVersionChange());
        // A book or chapter picked by hand is the reader's own choice. The
        // Start button stops pointing at the plan's day until they press
        // Stop or "Back to Day 4".
        this.bookSelect.addEventListener('change', () => { this.leavePlanDay(); this.onBookChange(); });
        this.chapterSelect.addEventListener('change', () => { this.leavePlanDay(); this.onChapterChange(); });
        this.speedSelect.addEventListener('change', () => this.onSpeedChange());
        if (this.speedSelectReading) {
            this.speedSelectReading.addEventListener('change', () => {
                // Sync both speed selects
                this.speedSelect.value = this.speedSelectReading.value;
                this.onSpeedChange();
            });
        }
        this.fontSizeSelect.addEventListener('change', () => this.onFontSizeChange());
        this.startBtn.addEventListener('click', () => this.startFromButton());
        this.pauseBtn.addEventListener('click', () => this.pauseReading());
        this.stopBtn.addEventListener('click', () => this.stopReading());
        this.backBtn.addEventListener('click', () => this.backSentence());
        // Tapping the word itself pauses and resumes. On a phone the word is
        // the biggest thing on the screen and the easiest to hit.
        this.wordStage.addEventListener('click', () => this.pauseReading());
        // A double tap on Start lands its second tap on the reader, which
        // has just taken the button's place: on a phone, right on the word,
        // so the reader opened and paused at once. Taps in the reader's
        // first half second are dropped here, before any button sees them.
        // startFromButton() does the same for a double tap on Stop.
        this.readerContainer.addEventListener('click', (e) => {
            if (Date.now() - this.openedAt < 500) {
                e.stopPropagation();
                e.preventDefault();
            }
        }, true);
        // One listener for every verse of the chapter shown on pause.
        this.chapterVerses.addEventListener('click', (e) => {
            const verse = e.target.closest('.verse');
            if (verse) {
                this.seekTo(parseInt(verse.dataset.start), true);
            }
        });
        if (this.focusModeToggle) {
            this.focusModeToggle.addEventListener('click', () => this.toggleFocusMode());
        }
        if (this.searchInput) {
            this.searchInput.addEventListener('input', (e) => this.handleSearchInput(e));
            this.searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    this.performSearch();
                }
            });
        }
        if (this.searchBtn) {
            this.searchBtn.addEventListener('click', () => this.performSearch());
        }
        if (this.searchResults) {
            // One listener for every result. Each result used to carry an
            // inline onclick that called window.bibleReader, which is never
            // set (the instance is a top-level `let`), so a click did nothing.
            const open = (e) => {
                const item = e.target.closest('.search-result-item');
                if (!item) return;
                if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
                e.preventDefault();
                this.jumpToVerse(item.dataset.book, item.dataset.chapter, item.dataset.verse);
            };
            this.searchResults.addEventListener('click', open);
            this.searchResults.addEventListener('keydown', open);
        }
        this.attachPlanListeners();
    }
    
    // The size goes on as a custom property, and styles.css works the real
    // size out from it (smaller on a phone, and smaller again for a word too
    // long for its line, see renderWord).
    onFontSizeChange() {
        if (this.wordDisplay) {
            this.wordDisplay.style.setProperty('--word-size', this.fontSizeSelect.value + 'rem');
        }
        // Save preference
        store.set('bibleReader_fontSize', this.fontSizeSelect.value);
    }
    
    // Keyboard shortcuts
    setupKeyboardShortcuts() {
        const typing = (e) => e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA';

        document.addEventListener('keydown', (e) => {
            // Don't trigger shortcuts when typing in inputs
            if (typing(e)) {
                return;
            }

            // The reader is open while a chapter is loaded, playing or paused.
            const readerOpen = this.isPlaying || this.currentWords.length > 0;

            // A key held down repeats. Held Space flipped pause on and off
            // many times a second, and held Enter on Start went on to press
            // Pause, which takes the keyboard once the reader opens.
            if (e.repeat && (e.key === ' ' || e.key === 'Enter') && (readerOpen || e.target.tagName === 'BUTTON')) {
                e.preventDefault();
                return;
            }

            switch(e.key) {
                case ' ': // Spacebar - Pause/Resume
                    if (!readerOpen) return;
                    e.preventDefault();
                    this.pauseReading();
                    break;
                // The arrows work only while the reader is open. With it
                // closed they belong to the page, so it scrolls as usual.
                case 'ArrowUp': // Increase speed
                    if (!readerOpen) return;
                    e.preventDefault();
                    this.adjustSpeed(100);
                    break;
                case 'ArrowDown': // Decrease speed
                    if (!readerOpen) return;
                    e.preventDefault();
                    this.adjustSpeed(-100);
                    break;
                // Left and right used to change the speed too, the same as up
                // and down. They now step through the text.
                case 'ArrowLeft': // Back a sentence
                    if (!readerOpen) return;
                    e.preventDefault();
                    this.backSentence();
                    break;
                case 'ArrowRight': // On to the next sentence
                    if (!readerOpen) return;
                    e.preventDefault();
                    this.forwardSentence();
                    break;
                case 'Escape': // Stop reading
                    e.preventDefault();
                    if (this.isPlaying || this.currentWords.length > 0) {
                        this.stopReading();
                    }
                    // Also exit focus mode on Escape
                    if (this.readerContainer && this.readerContainer.classList.contains('focus-mode')) {
                        this.toggleFocusMode();
                    }
                    break;
                case 'f':
                case 'F':
                    // Toggle focus mode (only when reader is visible)
                    e.preventDefault();
                    if (this.readerContainer && this.readerContainer.style.display !== 'none') {
                        this.toggleFocusMode();
                    }
                    break;
            }
        });

        // A reader who switches to another app or tab is not reading. The
        // browser slows timers in a hidden page but does not stop them, so
        // the words kept going unseen. Pause instead, and they come back to
        // the word they left on with the chapter under it.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && this.isPlaying) {
                this.pauseReading();
            }
        });

        // Space on a focused button also presses that button when the key
        // comes up. The keydown above has already paused or resumed, so the
        // press would undo it. Chrome drops the press once keydown is
        // cancelled; cancelling keyup as well covers browsers that do not.
        document.addEventListener('keyup', (e) => {
            if (e.key === ' ' && !typing(e) && this.currentWords.length > 0) {
                e.preventDefault();
            }
        });
    }
    
    // Adjust speed using keyboard
    adjustSpeed(change) {
        const speeds = [300, 400, 500, 600, 700, 800, 900];
        const currentIndex = speeds.indexOf(this.currentSpeed);
        let newIndex = currentIndex;
        
        if (change > 0) {
            newIndex = Math.min(speeds.length - 1, currentIndex + Math.ceil(change / 100));
        } else {
            newIndex = Math.max(0, currentIndex + Math.floor(change / 100));
        }
        
        const newSpeed = speeds[newIndex];
        if (newSpeed !== this.currentSpeed) {
            this.speedSelect.value = newSpeed;
            this.onSpeedChange();
        }
    }
    
    onVersionChange() {
        // Stop reading if currently reading
        if (this.isPlaying) {
            this.stopReading();
        }
        
        // Load new version
        this.loadBibleVersion();
        
        // Repopulate books for new version
        this.populateBooks();
        this.selectDefaultChapter();
    }
    
    onSpeedChange() {
        // Sync reading speed select with main speed select
        const newSpeed = parseInt(this.speedSelect.value);
        if (this.speedSelectReading) {
            this.speedSelectReading.value = newSpeed;
        }
        
        // Update current speed immediately if reading is active or paused
        if (this.isPlaying || this.currentWords.length > 0) {
            this.currentSpeed = newSpeed;
            // If currently playing, the next word will use the new speed
            // If paused, it will use the new speed when resumed
        }
        this.updateStartButton();
        this.renderPlanChoices();
    }
    
    // Fills the chapter list for the chosen book and picks its first
    // chapter. Callers that want another chapter set it afterwards.
    onBookChange() {
        const bookName = this.bookSelect.value;
        this.chapterSelect.innerHTML = '';
        
        const chapters = bookName && this.bibleData[bookName] ? Object.keys(this.bibleData[bookName]) : [];
        
        // Sort chapters numerically
        chapters.sort((a, b) => parseInt(a) - parseInt(b));
        chapters.forEach(chapterNum => {
            const option = document.createElement('option');
            option.value = chapterNum;
            option.textContent = `Chapter ${chapterNum}`;
            this.chapterSelect.appendChild(option);
        });
        
        this.updateStartButton();
    }
    
    onChapterChange() {
        this.updateStartButton();
    }

    // ---- The opening screen --------------------------------------------------
    // The page opens on one button. The book and chapter lists always hold
    // the chapter that button will open, so the button and the lists under
    // "Choose a book, speed or language" can never disagree. Until December
    // 2026 the page opened on eight empty fields and a greyed-out Start.

    // The reader's saved place, worked out for the Bible now loaded, or null
    // when there is none for this Bible. A place saved at the end of a
    // chapter (they stopped on "Chapter Complete") comes back as the start of
    // the next chapter.
    savedPlace() {
        let saved = null;
        try {
            saved = JSON.parse(store.get('bibleReader_lastPosition') || 'null');
        } catch (e) {
            saved = null;
        }
        if (!saved || saved.version !== this.currentVersion) {
            return null;
        }
        const built = this.buildChapter(saved.book, saved.chapter);
        if (!built) {
            return null;
        }

        let wordIndex = parseInt(saved.wordIndex) || 0;
        // A place saved before punctuation was kept counted the words the
        // old way, where a mark standing alone was a word of its own. That
        // only matters in the texts that set marks apart (the Chinese most of
        // all, where a sixth of the pieces were marks), and there the old
        // count is spread evenly enough that scaling it lands within a few
        // words. The KJV has no such marks, so its old counts are still right.
        if (saved.counted !== 2 && saved.version !== 'KJV') {
            const chapter = this.bibleData[saved.book][saved.chapter];
            const oldTotal = Object.values(chapter).reduce((sum, text) => sum + String(text).trim().split(/\s+/).length, 0);
            if (oldTotal > 0) {
                wordIndex = Math.floor(wordIndex * built.words.length / oldTotal);
            }
        }

        if (wordIndex >= built.words.length) {
            const next = this.chapterAfter(saved.book, saved.chapter);
            if (next) {
                return { book: next.book, chapter: next.chapter, wordIndex: 0, speed: saved.speed, resumes: true };
            }
            wordIndex = 0;
        }
        return { book: saved.book, chapter: saved.chapter, wordIndex, speed: saved.speed, resumes: wordIndex > 0 };
    }

    // Puts the Start button on what the reader would want next. On a plan
    // that is the plan's next day. Otherwise it is their saved place if they
    // have one in this Bible, or the first chapter of the first book. Runs on
    // load, after Stop, and when the language, version or plan changes.
    selectDefaultChapter() {
        const plan = this.activePlan();
        const day = plan ? this.nextPlanDay(plan) : -1;
        if (day >= 0) {
            this.showPlanDay(day);
        } else {
            this.planDay = null;
            const place = this.savedPlace();
            const book = place ? place.book : this.allBooks[0];
            if (book) {
                this.bookSelect.value = book;
                this.onBookChange();
                if (place) {
                    this.chapterSelect.value = place.chapter;
                }
            }
            this.updateStartButton();
        }
        // Both lists are only drawn while they are open.
        this.renderPlanDays();
        this.renderPlanChoices();
    }

    // "Continue John 3" when the lists sit on the saved place, "Start John 4"
    // for any other chapter. On a plan day the button names the day ("Start
    // Day 4"), and the line under it says what the day holds and how long it
    // takes at the speed chosen.
    updateStartButton() {
        if (!this.startBtn) return;
        const book = this.bookSelect.value;
        const chapter = this.chapterSelect.value;
        const place = this.savedPlace();
        const resuming = !!place && place.resumes && place.book === book && place.chapter === chapter;
        const about = `${VERSION_NAME[this.currentVersion] || this.currentVersion}, ${this.speedSelect.value} words a minute`;
        const plan = this.planDay !== null ? this.activePlan() : null;
        const items = plan ? this.dayItems(plan.id, this.planDay) : [];

        this.startBtn.disabled = !(book && chapter);
        if (plan && items.length && book && chapter) {
            const index = this.planIndex(plan, this.planDay, items);
            // "Continue" once a chapter of the day is behind them, or they
            // are part way into its first.
            const partWay = resuming && place.wordIndex > 0;
            const underway = index > 0 || partWay;
            const left = this.wordsIn(items.slice(index)) - (partWay ? place.wordIndex : 0);
            const minutes = Math.max(1, Math.round(left / (parseInt(this.speedSelect.value) || 300)));
            const time = `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
            this.startBtn.textContent = `${underway ? 'Continue' : 'Start'} Day ${this.planDay + 1}`;
            if (this.startNote) {
                this.startNote.textContent = underway
                    ? `Picks up in ${book} ${chapter}, ${time} left. ${about}.`
                    : `${this.dayLabel(items)}, ${time}. ${about}.`;
            }
        } else {
            this.startBtn.textContent = book && chapter
                ? `${resuming ? 'Continue' : 'Start'} ${book} ${chapter}`
                : 'Start reading';
            if (this.startNote) {
                this.startNote.textContent = about;
            }
        }
        this.renderPlan();
    }

    // The Start button. Opens the chapter in the lists. If that is the saved
    // place, reading picks up at the start of the sentence they stopped in:
    // dropped into the middle of a sentence at speed, nobody knows where
    // they are.
    startFromButton() {
        // A second tap, or Enter held down, must not start a second reader.
        // Nor may the second tap of a double tap on Stop start a new one.
        if (this.isPlaying || this.currentWords.length > 0 || Date.now() - this.closedAt < 500) {
            return;
        }
        const book = this.bookSelect.value;
        const chapter = this.chapterSelect.value;
        if (!book || !chapter) {
            return;
        }
        const place = this.savedPlace();
        const resuming = !!place && place.book === book && place.chapter === chapter;

        this.currentBook = book;
        this.currentChapter = chapter;
        this.currentIndex = 0;
        if (!this.prepareText()) {
            this.currentBook = null;
            this.currentChapter = null;
            this.currentWords = [];
            return;
        }

        let alreadyRead = 0;
        if (resuming && place.wordIndex > 0) {
            alreadyRead = Math.min(place.wordIndex, this.currentWords.length - 1);
            this.currentIndex = this.stopAtOrBefore(alreadyRead);
        }
        // On a plan day the reader follows the day's list of chapters and
        // stops at the end of it (getNextChapter, finishPlanDay). Which
        // chapter of the day they are on is saved now and at every chapter
        // end, so "Continue Day 4" comes back to the right one.
        const plan = this.planDay !== null ? this.activePlan() : null;
        const items = plan ? this.dayItems(plan.id, this.planDay) : [];
        if (plan && items.length) {
            this.planRun = { id: plan.id, day: this.planDay, index: this.planIndex(plan, this.planDay, items), items };
            this.savePlanPlace();
        }
        this.setPlanNotice('');
        // startReading(true) keeps the book, chapter and word set above.
        this.startReading(true);
        // The words between the sentence start and the saved place were
        // counted the first time through.
        this.wordsCountedThisChapter = Math.max(this.wordsCountedThisChapter, alreadyRead);
    }
    
    // The words of a chapter, and where each verse begins. null when the
    // Bible now loaded has no such chapter.
    buildChapter(bookName, chapterNum) {
        const chapter = this.bibleData[bookName] && this.bibleData[bookName][chapterNum];
        if (!chapter) {
            return null;
        }
        const words = [];
        const verses = [];
        Object.keys(chapter).sort((a, b) => parseInt(a) - parseInt(b)).forEach(verseNum => {
            const verseText = chapter[verseNum];
            if (verseText && typeof verseText === 'string') {
                const tokens = tokensOf(verseText);
                if (tokens.length > 0) {
                    verses.push({ number: verseNum, start: words.length, count: tokens.length });
                    words.push(...tokens);
                }
            }
        });
        return { words, verses };
    }
    
    prepareText() {
        // Use current book/chapter if set (for resume), otherwise use select values
        const bookName = this.currentBook || this.bookSelect.value;
        const chapterNum = this.currentChapter || this.chapterSelect.value;
        
        if (!bookName || !chapterNum) {
            console.error('Missing book or chapter');
            alert('Please select both a book and a chapter.');
            return false;
        }
        
        if (!this.bibleData[bookName]) {
            console.error('Book not found:', bookName);
            alert(`Book "${bookName}" not found in Bible data.`);
            return false;
        }
        
        const built = this.buildChapter(bookName, chapterNum);
        if (!built) {
            console.error('Chapter not found:', bookName, chapterNum);
            alert(`Chapter ${chapterNum} not found for ${bookName}.`);
            return false;
        }
        
        if (built.words.length === 0) {
            alert('No text found for this chapter.');
            return false;
        }

        this.currentWords = built.words;
        this.verses = built.verses;
        this.shownIndex = -1;
        // jumpToVerse() starts a search result on its verse's first word.
        this.verseStarts = {};
        built.verses.forEach(verse => {
            this.verseStarts[verse.number] = verse.start;
        });

        // How long each word stays up. The pauses are paid for by the plain
        // words: the weights are scaled so they average 1 over the chapter,
        // which keeps "900 words a minute" true for the chapter as a whole.
        // The 30-day plan page counts its minutes a day from that speed.
        this.weights = built.words.map(weightOf);
        const totalWeight = this.weights.reduce((sum, weight) => sum + weight, 0);
        this.weightScale = built.words.length / totalWeight;

        // Where "back a sentence" can land: the word after each full stop,
        // question mark or exclamation mark. Some KJV sentences run for
        // hundreds of words (the longest is 469), and going back to the top
        // of one of those is no help, so a sentence that has run 40 words
        // also stops at the next verse.
        const verseStartsAt = new Set(built.verses.map(verse => verse.start));
        this.stops = [0];
        for (let i = 1; i < built.words.length; i++) {
            const sinceStop = i - this.stops[this.stops.length - 1];
            if (ENDS_SENTENCE.test(tailOf(built.words[i - 1])) || (verseStartsAt.has(i) && sinceStop >= 40)) {
                this.stops.push(i);
            }
        }

        return true;
    }

    // The last stop at or before a word.
    stopAtOrBefore(index) {
        let found = this.stops.length - 1;
        while (found > 0 && this.stops[found] > index) {
            found--;
        }
        return this.stops[found];
    }
    
    startReading(resumeFromSaved = false) {
        // Prevent multiple reading sessions from starting
        if (this.isPlaying) {
            console.warn('Already reading! Ignoring start request.');
            return;
        }
        
        // Clear any existing timeouts/intervals to prevent duplicates
        if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
        if (this.statsUpdateInterval) {
            clearInterval(this.statsUpdateInterval);
            this.statsUpdateInterval = null;
        }
        
        // Store current book and chapter for auto-progression
        if (!resumeFromSaved) {
            this.currentBook = this.bookSelect.value;
            this.currentChapter = this.chapterSelect.value;
            this.currentIndex = 0;
        }
        
        if (!this.prepareText()) {
            // prepareText already shows alerts, so just return
            return;
        }
        
        // A place at the end of a chapter means they stopped on "Chapter
        // Complete". Open the next chapter; this used to start the finished
        // one over from its first word. savedPlace() already does this for
        // the Start button, so this is the safety net for any other caller.
        if (resumeFromSaved && this.currentIndex >= this.currentWords.length) {
            this.currentIndex = 0;
            const next = this.getNextChapter();
            if (next) {
                const bookChanged = next.book !== this.currentBook;
                this.currentBook = next.book;
                this.currentChapter = next.chapter;
                this.bookSelect.value = next.book;
                if (bookChanged) {
                    this.onBookChange();
                }
                this.chapterSelect.value = next.chapter;
                if (!this.prepareText()) {
                    return;
                }
            }
        }

        this.currentSpeed = parseInt(this.speedSelect.value) || 300;
        this.isPlaying = true;

        // Reset chapter tracking. Words before the starting point are not
        // new, and updateStatistics() only counts one new word at a time, so
        // starting this at 0 on a resumed chapter counted nothing until the
        // next chapter began.
        this.wordsCountedThisChapter = this.currentIndex;
        this.chapterCounted = false;
        
        // Start tracking time
        this.stats.sessionStartTime = Date.now();
        if (!this.stats.startTime) {
            this.stats.startTime = Date.now();
        }
        
        // Save current position
        this.saveLastPosition();
        
        // Swap the opening screen for the reader. The `reading` class on the
        // body hides the plan link and the stats line too (styles.css): a
        // speed reader only works on a still page, and the stats line used to
        // tick over every second right above the word.
        this.openedAt = Date.now();
        this.startPanel.hidden = true;
        document.body.classList.add('reading');
        this.readerContainer.style.display = 'flex';
        this.readerContainer.classList.add('active');
        this.readerContainer.classList.remove('paused');
        this.pauseBtn.textContent = 'Pause';
        this.hideChapterText();
        
        // Disable book/chapter controls during reading, but allow speed changes
        this.bookSelect.disabled = true;
        this.chapterSelect.disabled = true;
        if (this.speedSelectReading) {
            this.speedSelectReading.value = this.currentSpeed;
        }
        
        // Update stats display
        this.updateStatsDisplay();
        
        // Set up periodic stats updates while reading
        this.startStatsUpdateInterval();
        
        // Smooth transition
        this.readerContainer.style.opacity = '0';
        setTimeout(() => {
            this.readerContainer.style.transition = 'opacity 0.5s ease';
            this.readerContainer.style.opacity = '1';
        }, 10);

        // The button that was pressed is hidden now. Put the keyboard on
        // Pause, and bring the reader to the top of the screen.
        window.scrollTo(0, 0);
        this.pauseBtn.focus({ preventScroll: true });
        
        this.displayNextWord();
    }
    
    startStatsUpdateInterval() {
        // Clear any existing interval
        if (this.statsUpdateInterval) {
            clearInterval(this.statsUpdateInterval);
        }
        
        // Update stats display every second while reading
        this.statsUpdateInterval = setInterval(() => {
            if (this.isPlaying) {
                this.updateStatsDisplay();
            } else {
                clearInterval(this.statsUpdateInterval);
            }
        }, 1000);
    }
    
    // The chapter after a given one: the next in its book, or the first
    // chapter of the next book. null after the last chapter of the last book.
    chapterAfter(book, chapter) {
        const bookData = this.bibleData[book];
        if (!bookData) {
            return null;
        }
        
        const nextChapterStr = (parseInt(chapter) + 1).toString();
        if (bookData[nextChapterStr]) {
            return { book, chapter: nextChapterStr };
        }
        
        // No more chapters in this book, find the next book
        const bookIndex = this.allBooks.indexOf(book);
        if (bookIndex >= 0 && bookIndex < this.allBooks.length - 1) {
            const nextBook = this.allBooks[bookIndex + 1];
            const chapters = Object.keys(this.bibleData[nextBook] || {}).sort((a, b) => parseInt(a) - parseInt(b));
            if (chapters.length > 0) {
                return { book: nextBook, chapter: chapters[0] };
            }
        }
        
        return null;
    }

    // Get next chapter, or next book if no more chapters
    getNextChapter() {
        if (!this.currentBook || !this.currentChapter) {
            return null;
        }
        // On a plan day the next chapter is the next on the day's list, which
        // is not always the next in the Bible (a psalm, then Proverbs), and
        // after the last one there is none: the day is done.
        if (this.planRun) {
            return this.planRun.items[this.planRun.index + 1] || null;
        }
        return this.chapterAfter(this.currentBook, this.currentChapter);
    }
    
    // Automatically continue to next chapter
    continueToNextChapter() {
        const next = this.getNextChapter();
        
        if (this.planRun) {
            if (!next) {
                this.finishPlanDay();
                return;
            }
            this.planRun.index += 1;
            this.savePlanPlace();
        }

        if (!next) {
            // Finished entire Bible (or all available books)
            alert('Reading complete! You have finished all available chapters.');
            this.stopReading();
            return;
        }
        
        // Check if book changed
        const bookChanged = this.currentBook !== next.book;
        
        // Update to next chapter
        this.currentBook = next.book;
        this.currentChapter = next.chapter;
        
        // Reset chapter tracking for new chapter
        this.wordsCountedThisChapter = 0;
        this.chapterCounted = false;
        
        // Update UI dropdowns (but keep them disabled)
        this.bookSelect.value = this.currentBook;
        
        // Update chapter dropdown options if book changed
        if (bookChanged) {
            this.onBookChange();
        }
        this.chapterSelect.value = this.currentChapter;
        
        // Prepare and continue reading
        if (this.prepareText()) {
            this.currentIndex = 0;

            // The last word of the old chapter is still up. Clear it, and
            // if they paused during "Chapter Complete", swap the chapter
            // text under the word for the new chapter's.
            this.wordDisplay.textContent = '';
            this.currentLocation.textContent = `${this.currentBook} ${this.currentChapter}`;
            this.progressText.textContent = this.progressLine(0);
            this.progressBar.style.width = '0%';
            if (!this.isPlaying) {
                this.showChapterText();
            }
            
            // Smooth transition to next chapter
            this.readerContainer.style.opacity = '0.7';
            
            // Small pause before next chapter (500ms transition)
            this.advanceId = setTimeout(() => {
                this.advanceId = null;
                this.readerContainer.style.transition = 'opacity 0.5s ease';
                this.readerContainer.style.opacity = '1';
                // timeoutId is set when Resume already started the words.
                if (this.isPlaying && !this.timeoutId) {
                    this.displayNextWord();
                }
            }, 500);
        } else {
            // If next chapter failed to load, try next one
            console.warn('Failed to load chapter, trying next...');
            this.continueToNextChapter();
        }
    }
    
    // Puts one word on screen with its red letter on the fixed line.
    //
    // The word is three pieces: the letters before the red one, the red one,
    // and the letters after. The red letter is centered on the line (the
    // --pivot mark in styles.css) and the other two hang off its left and
    // right edges, so the letter the eye rests on does not move from word to
    // word. The three sit in reading order in the page, so the word still
    // reads as one word to anything that reads the text.
    renderWord(index) {
        const word = this.currentWords[index];
        const { chars, at } = pivotOf(word);

        const pivot = document.createElement('span');
        pivot.className = 'word-pivot';
        const before = document.createElement('span');
        before.className = 'word-before';
        before.textContent = chars.slice(0, at).join('');
        const after = document.createElement('span');
        after.className = 'word-after';
        after.textContent = chars.slice(at + 1).join('');
        pivot.append(before, chars[at], after);

        this.wordDisplay.textContent = '';
        this.wordDisplay.style.setProperty('--fit', '1');
        this.wordDisplay.appendChild(pivot);

        // A long word can run off either side of a phone ("Mahershalalhashbaz"
        // is 18 letters). The old reader broke such a word across two lines.
        // This one measures it and shrinks that one word to fit.
        const stage = this.wordDisplay.getBoundingClientRect();
        const letter = pivot.getBoundingClientRect();
        const over = Math.max(
            before.offsetWidth / Math.max(1, letter.left - stage.left),
            after.offsetWidth / Math.max(1, stage.right - letter.right)
        );
        if (over > 1) {
            this.wordDisplay.style.setProperty('--fit', (0.97 / over).toFixed(3));
        }

        this.shownIndex = index;

        // Update progress and location
        this.progressText.textContent = this.progressLine(index + 1);
        if (this.currentBook && this.currentChapter) {
            this.currentLocation.textContent = `${this.currentBook} ${this.currentChapter}`;
        }
        if (this.progressBar) {
            this.progressBar.style.width = `${((index + 1) / this.currentWords.length) * 100}%`;
        }
    }
    
    displayNextWord() {
        // Double-check we're still playing (guard against multiple instances)
        if (!this.isPlaying) {
            return;
        }
        
        // Check if current chapter is finished
        if (this.currentIndex >= this.currentWords.length) {
            // No word is waiting any more. If the move to the next chapter is
            // already on its way (Pause then Resume during "Chapter
            // Complete"), leave it alone: a second one skipped a chapter and
            // ran two word loops at once.
            this.timeoutId = null;
            if (this.advanceId) {
                return;
            }
            // Final update statistics. updateStatistics() counts the chapter
            // and sets chapterCounted itself. This block used to set the flag
            // first, so the count was skipped and "chapters completed" stayed
            // at 0 for every reader.
            this.updateStatistics(true);
            
            // The card that pops up: the day's, after the last chapter of a
            // plan day, and the chapter's every other time.
            if (this.planRun && !this.getNextChapter()) {
                this.celebrate(`Day ${this.planRun.day + 1} done`, PLANS[this.planRun.id].name);
            } else {
                this.celebrateChapterCompletion();
            }
            
            // Chapter finished - automatically continue to next chapter
            // The wait is kept in advanceId so Stop can cancel it. Without
            // that, pressing Stop during "Chapter Complete" let this fire
            // on a closed reader and announce "Reading complete! You have
            // finished all available chapters."
            this.advanceId = setTimeout(() => {
                this.advanceId = null;
                this.continueToNextChapter();
            }, 1500); // Give time for celebration
            return;
        }
        
        // Safety check: make sure we have words to display
        if (!this.currentWords || this.currentWords.length === 0) {
            console.error('No words to display!');
            this.stopReading();
            return;
        }
        
        this.renderWord(this.currentIndex);
        
        // Update statistics every word (for real-time word counting)
        this.updateStatistics();
        
        // Save position and update display periodically (every 10 words)
        if (this.currentIndex % 10 === 0) {
            this.saveLastPosition();
            this.saveStatistics();
            this.updateStatsDisplay();
        }
        
        // How long this word stays up: the plain time for the speed, made
        // longer at a comma or a full stop (see weightOf and weightScale).
        const timeForWord = (60 * 1000 / this.currentSpeed) * this.weights[this.currentIndex] * this.weightScale;
        
        this.currentIndex++;
        
        // Schedule next word
        this.timeoutId = setTimeout(() => {
            this.displayNextWord();
        }, timeForWord);
    }

    // ---- Catching what was missed --------------------------------------------
    // Three ways back into the text: Back a sentence (the button and the
    // left arrow), the whole chapter shown under the word while paused, and
    // tapping a verse there to pick up from it.

    // Moves the reader to a word in this chapter. Playing, it reads on from
    // there. Paused, it shows that word and waits.
    seekTo(index, fromVerseTap = false) {
        if (this.currentWords.length === 0 || isNaN(index)) {
            return;
        }
        index = Math.max(0, Math.min(this.currentWords.length - 1, index));

        if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
        // Going back during "Chapter Complete" stays in this chapter.
        if (this.advanceId) {
            clearTimeout(this.advanceId);
            this.advanceId = null;
            this.readerContainer.style.opacity = '1';
        }

        this.currentIndex = index;
        // Words skipped over are not counted as read, and words read twice
        // are counted once: updateStatistics() counts a word only when it is
        // one past this mark, so the mark only ever moves forward.
        if (index > this.wordsCountedThisChapter) {
            this.wordsCountedThisChapter = index;
        }

        if (this.isPlaying) {
            this.displayNextWord();
        } else {
            // currentIndex stays on this word, so Resume shows it again and
            // reads on.
            this.renderWord(index);
            this.saveLastPosition();
            this.showChapterText(fromVerseTap);
        }
    }

    // Back to the start of the sentence on screen. Pressed again, or pressed
    // in the first moment of a sentence (about a second's worth of words at
    // the current speed), it goes to the sentence before: by the time a
    // reader notices they lost the thread and reaches the button, the
    // sentence they lost has usually just ended.
    backSentence() {
        if (this.currentWords.length === 0) {
            return;
        }
        const shown = Math.max(0, this.shownIndex);
        const justStarted = Math.max(3, Math.round((this.currentSpeed / 60) * 0.8));
        let target = this.stopAtOrBefore(shown);
        if (shown - target < justStarted && target > 0) {
            target = this.stopAtOrBefore(target - 1);
        }
        this.seekTo(target);
    }

    // On to the start of the next sentence (the right arrow).
    forwardSentence() {
        const shown = Math.max(0, this.shownIndex);
        const next = this.stops.find(stop => stop > shown);
        if (next !== undefined) {
            this.seekTo(next);
        }
    }

    // The chapter under the word while the reader is paused, a verse to a
    // line, with the word on screen marked. Each verse is a button: tapping
    // one moves the reader to its first word.
    showChapterText(focusCurrentVerse = false) {
        if (!this.chapterText || this.verses.length === 0) {
            return;
        }
        // Chinese is written without spaces between words.
        const joiner = this.currentLanguage === 'zh' ? '' : ' ';
        const shown = Math.max(0, this.shownIndex);

        this.chapterTitle.textContent = `${this.currentBook} ${this.currentChapter}`;
        this.chapterText.lang = this.currentLanguage;
        this.chapterVerses.textContent = '';

        let currentVerse = null;
        this.verses.forEach(verse => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'verse';
            button.dataset.start = verse.start;

            const number = document.createElement('span');
            number.className = 'verse-number';
            number.textContent = verse.number;
            button.append(number, ' ');

            const words = this.currentWords.slice(verse.start, verse.start + verse.count);
            const into = shown - verse.start;
            if (into >= 0 && into < verse.count) {
                const mark = document.createElement('mark');
                mark.textContent = words[into];
                const head = words.slice(0, into).join(joiner);
                const rest = words.slice(into + 1).join(joiner);
                button.append(head + (head ? joiner : ''), mark, (rest ? joiner : '') + rest);
                button.classList.add('current');
                button.setAttribute('aria-current', 'true');
                currentVerse = button;
            } else {
                button.append(words.join(joiner));
            }
            this.chapterVerses.appendChild(button);
        });

        this.chapterText.hidden = false;
        if (currentVerse) {
            // Bring the verse a third of the way down the box. scrollTop on
            // the box, so the page itself does not jump.
            this.chapterVerses.scrollTop = Math.max(0, currentVerse.offsetTop - this.chapterVerses.clientHeight / 3);
            if (focusCurrentVerse) {
                // The list was rebuilt, so the verse they tapped is a new
                // element. Give the keyboard back to it.
                currentVerse.focus({ preventScroll: true });
            }
        }
    }

    hideChapterText() {
        if (this.chapterText) {
            this.chapterText.hidden = true;
            this.chapterVerses.textContent = '';
        }
    }
    
    pauseReading() {
        // Nothing is open (Space or a stray tap with the reader closed).
        if (this.currentWords.length === 0) {
            return;
        }

        if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
        
        // Update statistics when pausing
        if (this.isPlaying && this.stats.sessionStartTime) {
            const sessionTime = (Date.now() - this.stats.sessionStartTime) / 1000;
            this.stats.totalTimeSpent += sessionTime;
            this.stats.sessionStartTime = null;
        }
        
        this.isPlaying = !this.isPlaying;
        this.readerContainer.classList.toggle('paused', !this.isPlaying);
        this.pauseBtn.textContent = this.isPlaying ? 'Pause' : 'Resume';
        
        if (this.isPlaying) {
            // The chapter text goes away again: the words only read well on
            // a still page.
            this.hideChapterText();
            // Resume tracking time
            this.stats.sessionStartTime = Date.now();
            this.displayNextWord();
        } else {
            // Save position when pausing
            this.saveLastPosition();
            this.saveStatistics();
            this.updateStatsDisplay();
            this.showChapterText();
        }
    }
    
    stopReading() {
        if (this.timeoutId) {
            clearTimeout(this.timeoutId);
            this.timeoutId = null;
        }
        
        if (this.advanceId) {
            clearTimeout(this.advanceId);
            this.advanceId = null;
        }

        // Update statistics before stopping
        this.updateStatistics();

        // Count the time since the last pause or chapter end. Stop used to
        // drop it, so a reader who stopped mid-chapter saw no time added.
        if (this.isPlaying && this.stats.sessionStartTime) {
            this.stats.totalTimeSpent += (Date.now() - this.stats.sessionStartTime) / 1000;
        }
        this.stats.sessionStartTime = null;
        this.saveStatistics();

        // Save position before stopping
        this.saveLastPosition();

        this.isPlaying = false;
        this.currentIndex = 0;
        this.shownIndex = -1;
        this.currentWords = [];
        this.verses = [];
        this.weights = [];
        this.stops = [0];
        this.planRun = null; // the day's place is already saved (savePlanPlace)
        this.currentBook = null;
        this.currentChapter = null;
        this.stats.sessionStartTime = null;
        
        // Clear stats update interval
        if (this.statsUpdateInterval) {
            clearInterval(this.statsUpdateInterval);
            this.statsUpdateInterval = null;
        }
        
        // Swap the reader for the opening screen.
        if (this.readerContainer.classList.contains('focus-mode')) {
            this.toggleFocusMode();
        }
        this.readerContainer.style.display = 'none';
        this.readerContainer.classList.remove('active', 'paused');
        this.readerContainer.style.opacity = '1';
        document.body.classList.remove('reading');
        this.closedAt = Date.now();
        this.startPanel.hidden = false;
        this.pauseBtn.textContent = 'Pause';
        this.hideChapterText();
        
        // Re-enable controls
        this.bookSelect.disabled = false;
        this.chapterSelect.disabled = false;
        
        this.wordDisplay.textContent = '';
        this.progressText.textContent = '0 / 0 words';
        if (this.currentLocation) {
            this.currentLocation.textContent = '';
        }
        if (this.progressBar) {
            this.progressBar.style.width = '0%';
        }
        
        // The Start button now offers the place just saved ("Continue John
        // 3"), and takes the keyboard, since Stop has just been hidden.
        this.selectDefaultChapter();
        this.startBtn.focus({ preventScroll: true });
        
        // Update stats display
        this.updateStatsDisplay();
    }
    
    // The card that pops up when a chapter, or a day of a plan, is finished.
    celebrate(text, subtext) {
        const celebration = document.createElement('div');
        celebration.className = 'celebration';
        const content = document.createElement('div');
        content.className = 'celebration-content';
        [['celebration-icon', '\u{1F389}'], ['celebration-text', text], ['celebration-subtext', subtext]].forEach(([className, words]) => {
            const line = document.createElement('div');
            line.className = className;
            line.textContent = words;
            content.appendChild(line);
        });
        celebration.appendChild(content);
        document.body.appendChild(celebration);

        // Animate in, then out again two seconds later.
        setTimeout(() => celebration.classList.add('show'), 10);
        setTimeout(() => {
            celebration.classList.remove('show');
            setTimeout(() => celebration.remove(), 500);
        }, 2000);
    }

    celebrateChapterCompletion() {
        this.celebrate('Chapter Complete!', `${this.currentBook} ${this.currentChapter}`);
    }

    // "16 / 797 words", and on a plan day which chapter of the day this is.
    progressLine(shown) {
        const words = `${shown} / ${this.currentWords.length} words`;
        const run = this.planRun;
        return run && run.items.length > 1
            ? `${words} \u00B7 Day ${run.day + 1}, chapter ${run.index + 1} of ${run.items.length}`
            : words;
    }

    // The Be A Number ask (the card under the controls in index.html).
    // Shown once the reader has finished at least one chapter in this
    // browser, and never while the reader is open: chapters roll into the
    // next one after 1.5 seconds, so there is no still moment between them
    // to put a button in. The card is waiting when they press Stop, and on
    // their next visit.
    updateAsk() {
        if (!this.banAsk) return;

        const chapters = this.stats.chaptersCompleted || 0;
        const readerOpen = this.readerContainer && this.readerContainer.classList.contains('active');

        if (this.banAskCount) {
            this.banAskCount.textContent = `You have read ${chapters.toLocaleString()} ${chapters === 1 ? 'chapter' : 'chapters'} here.`;
        }
        this.banAsk.hidden = chapters < 1 || readerOpen;
    }

    // Save last reading position. `counted: 2` marks a place counted in
    // words with their punctuation on (see savedPlace for the older kind).
    saveLastPosition() {
        if (this.currentBook && this.currentChapter && this.currentIndex > 0) {
            const lastPosition = {
                book: this.currentBook,
                chapter: this.currentChapter,
                wordIndex: this.currentIndex,
                version: this.currentVersion,
                speed: this.currentSpeed,
                counted: 2,
                timestamp: Date.now()
            };
            store.set('bibleReader_lastPosition', JSON.stringify(lastPosition));
        }
    }
    
    // A reader who left off in the NABRE comes back to a site that no longer
    // has it. Their place moves to the start of the same chapter in the
    // version now loaded (the KJV). The NABRE wrote book names without
    // spaces ("1Samuel") and called one book "SongofSongs". Seven of its
    // books are not in the KJV at all (Tobit, Judith, 1 and 2 Maccabees,
    // Wisdom, Sirach, Baruch) and a few chapters do not line up (Joel 4,
    // Daniel 13 and 14); for those the saved place is dropped, so Continue
    // Reading does not offer a chapter that would fail to open.
    // Runs once per reader: the moved position is saved with the new version.
    moveRetiredPosition(position) {
        const squash = name => String(name).toLowerCase().replace(/\s+/g, '');
        const renamed = { songofsongs: 'songofsolomon' };
        const wanted = renamed[squash(position.book)] || squash(position.book);
        const book = Object.keys(this.bibleData).find(name => squash(name) === wanted);

        if (!book || !this.bibleData[book][position.chapter]) {
            store.remove('bibleReader_lastPosition');
            return null;
        }

        const moved = { ...position, book, wordIndex: 0, version: this.currentVersion };
        store.set('bibleReader_lastPosition', JSON.stringify(moved));
        return moved;
    }

    // Opens the Bible a saved place was read in. The page always loads in
    // English, and the version list only holds the versions of the language
    // showing, so the language is switched first. Without that a Czech
    // reader's place opened in the KJV at the same word number, and a
    // Portuguese reader got "Book not found" because that Bible's book names
    // differ.
    openBibleOf(version) {
        const language = VERSION_LANGUAGE[version];
        if (language && this.languageSelect && this.languageSelect.value !== language) {
            this.languageSelect.value = language;
            this.updateVersionOptions(language);
            this.loadBibleVersion();
            this.populateBooks();
        }
        if (version && this.versionSelect && this.versionSelect.value !== version) {
            const option = Array.from(this.versionSelect.options)
                .find(candidate => candidate.value === version && !candidate.disabled);
            if (option) {
                this.versionSelect.value = version;
                this.loadBibleVersion();
                this.populateBooks();
            }
        }
    }

    // Runs once on load. Opens the page in the Bible and at the speed the
    // reader last used, then points the Start button at their place. A saved
    // place used to be offered for 30 days only; it is kept for good now,
    // because the other thing the button could offer is Genesis 1 again.
    loadLastPosition() {
        try {
            const saved = store.get('bibleReader_lastPosition');
            if (saved) {
                let lastPosition = JSON.parse(saved);
                if (lastPosition && lastPosition.version === 'NABRE') {
                    lastPosition = this.moveRetiredPosition(lastPosition);
                }
                if (lastPosition) {
                    this.openBibleOf(lastPosition.version);
                    const speed = String(lastPosition.speed || '');
                    if (Array.from(this.speedSelect.options).some(option => option.value === speed)) {
                        this.speedSelect.value = speed;
                        this.onSpeedChange();
                    }
                }
            }
        } catch (e) {
            console.error('Error loading last position:', e);
        }
        this.selectDefaultChapter();
    }
    
    // Load statistics from localStorage
    loadStatistics() {
        try {
            const saved = store.get('bibleReader_stats');
            if (saved) {
                this.stats = { ...this.stats, ...JSON.parse(saved) };
            }
            this.updateStatsDisplay();
        } catch (e) {
            console.error('Error loading statistics:', e);
        }
    }
    
    // Save statistics to localStorage
    saveStatistics() {
        try {
            store.set('bibleReader_stats', JSON.stringify(this.stats));
        } catch (e) {
            console.error('Error saving statistics:', e);
        }
    }
    
    // Update statistics
    updateStatistics(forceUpdate = false) {
        // Only update if we're actually playing (prevent updates from multiple instances)
        if (!this.isPlaying && !forceUpdate) {
            return;
        }
        
        // Update time spent (only accumulate, don't reset session start time)
        // We'll calculate current session time in display function
        
        // Update words read - count words as we read them (only once per word)
        if (this.currentIndex > 0 && this.currentWords.length > 0) {
            // Count words read in current session (only count new words, not already counted)
            const wordsInThisSession = this.currentIndex;
            // We'll track this per chapter to avoid double counting
            if (this.wordsCountedThisChapter === undefined) {
                this.wordsCountedThisChapter = 0;
            }
            const newWords = wordsInThisSession - this.wordsCountedThisChapter;
            if (newWords > 0 && newWords <= 1) { // Only count 1 word at a time to prevent rapid counting
                this.stats.totalWordsRead += newWords;
                this.wordsCountedThisChapter = wordsInThisSession;
            }
        }
        
        // Update chapters completed when chapter finishes
        if (this.currentIndex >= this.currentWords.length && !this.chapterCounted) {
            this.stats.chaptersCompleted += 1;
            this.chapterCounted = true;
        }
        
        if (forceUpdate) {
            // Final time update when chapter completes
            if (this.stats.sessionStartTime) {
                const sessionTime = (Date.now() - this.stats.sessionStartTime) / 1000;
                this.stats.totalTimeSpent += sessionTime;
                this.stats.sessionStartTime = Date.now(); // Reset for next chapter
            }
            this.saveStatistics();
            this.updateStatsDisplay();
        }
    }
    
    // Update statistics display
    updateStatsDisplay() {
        if (!this.statsDisplay) return;
        
        // Calculate current session time if reading
        let totalTime = this.stats.totalTimeSpent;
        if (this.stats.sessionStartTime && this.isPlaying) {
            const currentSessionTime = (Date.now() - this.stats.sessionStartTime) / 1000;
            totalTime += currentSessionTime;
        }
        
        const hours = Math.floor(totalTime / 3600);
        const minutes = Math.floor((totalTime % 3600) / 60);
        const seconds = Math.floor(totalTime % 60);
        let timeStr = '';
        if (hours > 0) {
            timeStr = `${hours}h ${minutes}m`;
        } else if (minutes > 0) {
            timeStr = `${minutes}m ${seconds}s`;
        } else {
            timeStr = `${seconds}s`;
        }
        
        const wordsFormatted = this.stats.totalWordsRead.toLocaleString();
        
        this.statsDisplay.textContent = `📊 ${wordsFormatted} words read • ${timeStr} total time • ${this.stats.chaptersCompleted} chapters completed`;
        // Nothing to show a first-time visitor: "0 words read" is noise.
        this.statsBar.hidden = this.stats.totalWordsRead < 1;

        // Every path that changes the chapter count or opens and closes the
        // reader ends here (load, start, chapter complete, stop), so the ask
        // follows from this one call.
        this.updateAsk();
    }
    
    // Search functionality
    handleSearchInput(e) {
        const query = e.target.value.trim();
        if (query.length >= 2) {
            if (this.searchBtn) {
                this.searchBtn.style.display = 'block';
            }
        } else {
            if (this.searchBtn) {
                this.searchBtn.style.display = 'none';
            }
            if (this.searchResults) {
                this.searchResults.style.display = 'none';
            }
        }
    }
    
    performSearch() {
        const query = this.searchInput ? this.searchInput.value.trim().toLowerCase() : '';
        if (!query || query.length < 2) {
            return;
        }
        
        if (!this.searchResults) return;
        
        const results = [];
        const maxResults = 50; // Limit results for performance
        
        // Search through all books, chapters, and verses
        Object.keys(this.bibleData).forEach(bookName => {
            const book = this.bibleData[bookName];
            Object.keys(book).forEach(chapterNum => {
                const chapter = book[chapterNum];
                Object.keys(chapter).forEach(verseNum => {
                    const verseText = chapter[verseNum].toLowerCase();
                    if (verseText.includes(query)) {
                        if (results.length < maxResults) {
                            results.push({
                                book: bookName,
                                chapter: chapterNum,
                                verse: verseNum,
                                text: this.bibleData[bookName][chapterNum][verseNum]
                            });
                        }
                    }
                });
            });
        });
        
        // Display results
        if (results.length === 0) {
            this.searchResults.innerHTML = '<p style="padding: 10px; color: #666;">No results found.</p>';
            this.searchResults.style.display = 'block';
            return;
        }
        
        let html = `<div style="padding: 5px; font-size: 0.9rem; color: #666; border-bottom: 1px solid #e0e0e0; margin-bottom: 5px;">Found ${results.length} result${results.length !== 1 ? 's' : ''}</div>`;
        results.forEach(result => {
            const highlightedText = result.text.replace(
                new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
                '<mark style="background: #ffeb3b; padding: 2px 4px;">$1</mark>'
            );
            // The click is handled by one listener on the results box (see
            // attachEventListeners), which reads the data attributes.
            html += `
                <div class="search-result-item" role="button" tabindex="0" style="padding: 10px; border-bottom: 1px solid #f0f0f0; cursor: pointer; transition: background 0.2s;"
                     onmouseover="this.style.background='#f5f5f5'"
                     onmouseout="this.style.background='white'"
                     data-book="${result.book}" data-chapter="${result.chapter}" data-verse="${result.verse}">
                    <strong style="color: #667eea;">${result.book} ${result.chapter}:${result.verse}</strong>
                    <div style="margin-top: 5px; color: #333; font-size: 0.9rem;">${highlightedText}</div>
                </div>
            `;
        });
        
        this.searchResults.innerHTML = html;
        this.searchResults.style.display = 'block';
    }
    
    toggleFocusMode() {
        if (!this.readerContainer) return;
        
        // Toggle focus mode class
        this.readerContainer.classList.toggle('focus-mode');
        
        // Update button text/icon to indicate state
        if (this.focusModeToggle) {
            const isFocusMode = this.readerContainer.classList.contains('focus-mode');
            this.focusModeToggle.textContent = isFocusMode ? '✕' : '🔍';
            this.focusModeToggle.title = isFocusMode ? 'Exit Focus Mode (F)' : 'Toggle Focus Mode (F)';
        }
    }
    
    jumpToVerse(book, chapter, verse) {
        // Stop current reading if active
        if (this.isPlaying) {
            this.stopReading();
        }
        
        // The reader may be open and paused, which isPlaying does not show.
        if (this.currentWords.length > 0) {
            this.stopReading();
        }

        // Set book and chapter
        this.bookSelect.value = book;
        this.onBookChange();
        this.chapterSelect.value = chapter;
        this.onChapterChange();

        // Start on the first word of the verse. prepareText() records where
        // each verse begins. This used to look for the first word in the
        // chapter that contained the verse's first word, so John 3:16
        // ("For God so loved") opened at "for" in verse 2.
        this.currentBook = book;
        this.currentChapter = chapter;
        if (!this.prepareText()) {
            this.currentBook = null;
            this.currentChapter = null;
            this.currentWords = [];
            return;
        }
        this.currentIndex = this.verseStarts[verse] || 0;
        // startReading(true) keeps the book, chapter and word set above.
        this.startReading(true);

        // Hide search results
        if (this.searchResults) {
            this.searchResults.style.display = 'none';
        }
        if (this.searchInput) {
            this.searchInput.value = '';
        }
    }
    
    // ---- Reading plans ------------------------------------------------------
    // The plans themselves are PLANS at the top of this file. What is saved
    // is which plan is being followed and, for each plan ever started, the
    // day it began, the days read, and which chapter of a day the reader has
    // reached:
    //   { active: 'nt-in-30',
    //     plans: { 'nt-in-30': { started: '2026-12-23', done: [0, 1], at: { day: 2, index: 3 } } } }
    // Days count from 0 here and from 1 on screen. Leaving a plan keeps its
    // days, so it can be picked up again.

    loadPlans() {
        const raw = store.get('bibleReader_plan');
        if (raw === null) {
            // Nothing saved yet, or storage is switched off. Keep what is in
            // memory, so a plan still works until the page is closed.
            return;
        }
        const state = { active: null, plans: {} };
        try {
            const saved = JSON.parse(raw);
            Object.keys(PLANS).forEach(id => {
                const from = saved && saved.plans && saved.plans[id];
                if (!from || typeof from !== 'object') {
                    return;
                }
                const days = PLANS[id].days;
                const isDay = d => Number.isInteger(d) && d >= 0 && d < days;
                state.plans[id] = {
                    started: /^\d{4}-\d{2}-\d{2}$/.test(from.started) ? from.started : dayKey(this.today()),
                    done: Array.isArray(from.done) ? [...new Set(from.done.filter(isDay))] : [],
                    at: from.at && isDay(from.at.day) && Number.isInteger(from.at.index) && from.at.index >= 0
                        ? { day: from.at.day, index: from.at.index }
                        : null
                };
            });
            if (saved && Object.keys(state.plans).includes(saved.active)) {
                state.active = saved.active;
            }
        } catch (e) {
            // Unreadable. Start clean; the next change writes over it.
        }
        this.planState = state;
    }

    // Every change to the saved plans goes through here: read what is saved
    // (another tab may have ticked a day off since this one loaded), change
    // it, and write it back.
    changePlans(change) {
        this.loadPlans();
        change(this.planState);
        store.set('bibleReader_plan', JSON.stringify(this.planState));
    }

    // The plan being followed, as { id, def, progress }, or null.
    activePlan() {
        const id = this.planState.active;
        return Object.keys(PLANS).includes(id) && this.planState.plans[id]
            ? { id, def: PLANS[id], progress: this.planState.plans[id] }
            : null;
    }

    // The days of a plan, each a list of [book's place in the 66, chapter].
    // Worked out once from the King James text and used for every Bible:
    // all six here have the same 1,189 chapters, so a day ticked off in one
    // language is the same day in another.
    //
    // A track's chapters are dealt out by length, not by count. Psalm 117
    // has 33 words and Psalm 119 has 2,423, and a psalm a day would call
    // those the same size of day. Each day takes chapters until its running
    // total is as near as it can get to that day's share of the whole, and
    // always leaves at least one chapter for every day still to come.
    scheduleOf(id) {
        if (this.schedules[id]) {
            return this.schedules[id];
        }
        const def = PLANS[id];
        const source = typeof bibleData !== 'undefined' ? bibleData : this.bibleData;
        const books = Object.keys(source);
        const days = Array.from({ length: def.days }, () => []);

        def.tracks.forEach(([from, to]) => {
            const chapters = [];
            let total = 0;
            for (let b = from; b < to; b++) {
                const book = source[books[b]] || {};
                Object.keys(book).sort((x, y) => parseInt(x) - parseInt(y)).forEach(chapter => {
                    const words = Object.values(book[chapter])
                        .reduce((sum, text) => sum + String(text).trim().split(/\s+/).length, 0);
                    chapters.push({ b, chapter, words });
                    total += words;
                });
            }

            let next = 0;
            let sofar = 0;
            days.forEach((day, d) => {
                const share = total * (d + 1) / def.days;
                const keep = def.days - d - 1; // one chapter each for the days after this one
                let taken = 0;
                while (next < chapters.length - keep) {
                    const chapter = chapters[next];
                    // Past the halfway point of this chapter, the share is
                    // nearer without it. The last day takes all that is left.
                    if (taken > 0 && keep > 0 && sofar + chapter.words / 2 > share) {
                        break;
                    }
                    day.push([chapter.b, chapter.chapter]);
                    sofar += chapter.words;
                    next += 1;
                    taken += 1;
                }
            });
        });

        this.schedules[id] = days;
        return days;
    }

    // One day's chapters, named as the Bible now loaded names them.
    dayItems(id, day) {
        return (this.scheduleOf(id)[day] || [])
            .map(([b, chapter]) => ({ book: this.allBooks[b], chapter }))
            .filter(item => item.book && this.bibleData[item.book] && this.bibleData[item.book][item.chapter]);
    }

    // "Mark 1 to 8", "Matthew 26 to Mark 3", "Psalms 1 to 6 and Proverbs 1".
    dayLabel(items) {
        const runs = [];
        items.forEach(item => {
            const run = runs[runs.length - 1];
            const after = run ? this.chapterAfter(run.to.book, run.to.chapter) : null;
            if (after && after.book === item.book && after.chapter === item.chapter) {
                run.to = item;
            } else {
                runs.push({ from: item, to: item });
            }
        });
        return runs.map(({ from, to }) => {
            if (from === to) {
                return `${from.book} ${from.chapter}`;
            }
            return from.book === to.book
                ? `${from.book} ${from.chapter} to ${to.chapter}`
                : `${from.book} ${from.chapter} to ${to.book} ${to.chapter}`;
        }).join(' and ');
    }

    // Words in a list of chapters, in the Bible now loaded. Kept per chapter:
    // the Start note asks for the same day's count on every change.
    wordsIn(items) {
        return items.reduce((sum, item) => {
            const key = `${this.currentVersion}|${item.book}|${item.chapter}`;
            if (!(key in this.chapterWords)) {
                const built = this.buildChapter(item.book, item.chapter);
                this.chapterWords[key] = built ? built.words.length : 0;
            }
            return sum + this.chapterWords[key];
        }, 0);
    }

    // The day the Start button offers: one they are part way through, or
    // the first one not yet read. -1 once every day is read.
    nextPlanDay(plan) {
        const { done, at } = plan.progress;
        if (at && !done.includes(at.day)) {
            return at.day;
        }
        for (let day = 0; day < plan.def.days; day++) {
            if (!done.includes(day)) {
                return day;
            }
        }
        return -1;
    }

    // Which chapter of a day the reader has reached (0 for the first).
    planIndex(plan, day, items) {
        const at = plan.progress.at;
        return at && at.day === day ? Math.min(at.index, Math.max(0, items.length - 1)) : 0;
    }

    // Points the Start button at one day of the plan being followed. The
    // book and chapter lists go to the chapter that day will open on, so
    // they and the button still agree.
    showPlanDay(day) {
        const plan = this.activePlan();
        const items = plan ? this.dayItems(plan.id, day) : [];
        if (!items.length) {
            this.planDay = null;
            this.updateStartButton();
            return;
        }
        this.planDay = day;
        const item = items[this.planIndex(plan, day, items)];
        this.bookSelect.value = item.book;
        this.onBookChange();
        this.chapterSelect.value = item.chapter;
        this.updateStartButton();
    }

    // A book or chapter was picked by hand.
    leavePlanDay() {
        this.planDay = null;
        this.setPlanNotice('');
    }

    savePlanPlace() {
        const run = this.planRun;
        if (!run) {
            return;
        }
        this.changePlans(state => {
            if (state.plans[run.id]) {
                state.plans[run.id].at = { day: run.day, index: run.index };
            }
        });
    }

    // The last chapter of a plan day has been read. Tick the day off, close
    // the reader, and leave the Start button on the next day. Before this
    // the reader ran on into the next chapter for as long as it was left.
    finishPlanDay() {
        const { id, day } = this.planRun;
        this.changePlans(state => {
            const progress = state.plans[id];
            if (!progress) {
                return;
            }
            if (!progress.done.includes(day)) {
                progress.done.push(day);
            }
            progress.at = null;
        });
        this.stopReading();
        const plan = this.activePlan();
        const finished = plan && plan.id === id && plan.progress.done.length >= plan.def.days;
        this.setPlanNotice(finished
            ? `Day ${day + 1} is done. You have read every day of this plan.`
            : `Day ${day + 1} is done.`);
    }

    // The green line above the Start button. Empty text hides it.
    setPlanNotice(text) {
        if (!this.planNotice) {
            return;
        }
        this.planNotice.hidden = !text;
        this.planNotice.textContent = text;
    }

    // Starts following a plan, or picks one back up. A plan picked back up
    // keeps its days read, and its start date moves so the reader is on
    // pace from today: nobody should come back to "you are 40 days behind".
    choosePlan(id) {
        if (!Object.keys(PLANS).includes(id)) {
            return;
        }
        this.changePlans(state => {
            const progress = state.plans[id] || { done: [], at: null };
            const start = new Date(this.today());
            start.setDate(start.getDate() - progress.done.length);
            progress.started = dayKey(start);
            state.plans[id] = progress;
            state.active = id;
        });
        this.setPlanNotice('');
        this.planPicker.open = false;
        this.selectDefaultChapter();
        // The button just pressed is hidden now.
        this.startBtn.focus({ preventScroll: true });
    }

    leavePlan() {
        this.disarmRestart();
        this.changePlans(state => { state.active = null; });
        this.setPlanNotice('');
        this.planDays.open = false;
        this.selectDefaultChapter();
        this.planPicker.querySelector('summary').focus({ preventScroll: true });
    }

    // "Start this plan over" clears every day read, which cannot be undone,
    // so it takes two presses. The first changes the button's words to say
    // what the second will do, and goes back by itself after six seconds.
    restartPlan() {
        const plan = this.activePlan();
        if (!plan) {
            return;
        }
        if (!this.restartArmedAt) {
            const days = plan.progress.done.length;
            this.restartArmedAt = Date.now();
            this.planRestart.textContent = days > 0
                ? `Press again to clear ${days} ${days === 1 ? 'day' : 'days'} read`
                : 'Press again to start over';
            this.restartTimer = setTimeout(() => this.disarmRestart(), 6000);
            return;
        }
        if (Date.now() - this.restartArmedAt < 600) {
            return; // the second tap of a double tap is not a second press
        }
        this.disarmRestart();
        this.changePlans(state => {
            state.plans[plan.id] = { started: dayKey(this.today()), done: [], at: null };
        });
        this.setPlanNotice('');
        this.planDays.open = false;
        this.selectDefaultChapter();
        this.startBtn.focus({ preventScroll: true });
    }

    disarmRestart() {
        clearTimeout(this.restartTimer);
        this.restartArmedAt = 0;
        if (this.planRestart) {
            this.planRestart.textContent = 'Start this plan over';
        }
    }

    // The tick beside a day in "All 30 days". It lets a reader mark a day
    // they read somewhere else, or clear one to read it again.
    setDayDone(day, done) {
        const plan = this.activePlan();
        if (!plan) {
            return;
        }
        this.changePlans(state => {
            const progress = state.plans[plan.id];
            if (!progress) {
                return;
            }
            progress.done = progress.done.filter(d => d !== day);
            if (done) {
                progress.done.push(day);
                if (progress.at && progress.at.day === day) {
                    progress.at = null;
                }
            }
        });
        this.setPlanNotice('');
        // The day on the Start button may have changed. This redraws the
        // list too, so the keyboard goes back to the box just pressed.
        this.selectDefaultChapter();
        const box = this.planDayList.querySelector(`input[data-day="${day}"]`);
        if (box) {
            box.focus({ preventScroll: true });
        }
    }

    // A day was pressed in "All 30 days": put it on the Start button.
    pickPlanDay(day) {
        this.setPlanNotice('');
        this.showPlanDay(day);
        this.planDays.open = false;
        this.startBtn.focus({ preventScroll: true });
        this.startBtn.scrollIntoView({ block: 'nearest' });
    }

    // "3 of 30 days read. You are 2 days behind." The pace comes from the
    // date the plan was started: on its sixth day, five days read is on
    // pace, six is today's reading done, and three is two behind.
    planStatusLine(plan) {
        const days = plan.def.days;
        const done = plan.progress.done.length;
        if (done >= days) {
            return `All ${days} days read.`;
        }
        const today = Math.min(days, Math.max(1, daysBetween(plan.progress.started, dayKey(this.today())) + 1));
        const behind = today - done - 1;
        let pace = '';
        if (done >= today) {
            pace = ' Today\u2019s reading is done.';
        } else if (behind > 0) {
            pace = ` You are ${behind} ${behind === 1 ? 'day' : 'days'} behind.`;
        }
        return `${done} of ${days} days read.${pace}`;
    }

    // The plan's block on the opening screen: its name, the bar, the status
    // line and "Back to Day 4". Runs with every updateStartButton().
    renderPlan() {
        if (!this.planBlock) {
            return;
        }
        const plan = this.activePlan();
        this.planBlock.hidden = !plan;
        this.planPicker.hidden = !!plan;
        if (!plan) {
            return;
        }
        const done = plan.progress.done.length;
        const next = this.nextPlanDay(plan);
        this.planName.textContent = plan.def.name;
        this.planBar.style.width = `${(100 * done / plan.def.days).toFixed(1)}%`;
        this.planStatus.textContent = this.planStatusLine(plan);
        this.planBack.hidden = next < 0 || this.planDay === next;
        this.planBack.textContent = `Back to Day ${next + 1}`;
        this.planDaysSummary.textContent = `All ${plan.def.days} days`;
        if (!this.restartArmedAt) {
            this.planRestart.hidden = done === 0 && !plan.progress.at;
        }
    }

    // The list under "All 30 days": a tick box and a button for each day.
    // Only drawn while it is open (a year is 365 rows), and emptied when it
    // closes.
    renderPlanDays() {
        const plan = this.activePlan();
        if (!this.planDays) {
            return;
        }
        if (!plan || !this.planDays.open) {
            this.planDayList.textContent = '';
            return;
        }
        const scroll = this.planDayList.scrollTop;
        this.planDayList.textContent = '';
        for (let day = 0; day < plan.def.days; day++) {
            const done = plan.progress.done.includes(day);
            const row = document.createElement('li');
            row.className = `plan-day${done ? ' done' : ''}${day === this.planDay ? ' current' : ''}`;

            const label = document.createElement('label');
            label.className = 'plan-check';
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = done;
            box.dataset.day = day;
            box.setAttribute('aria-label', `Day ${day + 1} read`);
            label.appendChild(box);

            const open = document.createElement('button');
            open.type = 'button';
            open.className = 'plan-day-open';
            open.dataset.day = day;
            const number = document.createElement('span');
            number.className = 'plan-day-number';
            number.textContent = `Day ${day + 1}`;
            const reading = document.createElement('span');
            reading.className = 'plan-day-reading';
            reading.textContent = this.dayLabel(this.dayItems(plan.id, day));
            open.append(number, reading);

            row.append(label, open);
            this.planDayList.appendChild(row);
        }
        this.planDayList.scrollTop = scroll;
    }

    // The three plans under "Follow a reading plan", each with how long a
    // day takes at the speed chosen. Only drawn while it is open.
    renderPlanChoices() {
        if (!this.planPicker) {
            return;
        }
        if (!this.planPicker.open) {
            this.planChoices.textContent = '';
            return;
        }
        const speed = parseInt(this.speedSelect.value) || 300;
        this.planChoices.textContent = '';
        Object.keys(PLANS).forEach(id => {
            const def = PLANS[id];
            const words = this.wordsIn(this.scheduleOf(id).flatMap((_, day) => this.dayItems(id, day)));
            const minutes = Math.max(1, Math.round(words / def.days / speed));
            const kept = this.planState.plans[id] ? this.planState.plans[id].done.length : 0;

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'plan-choice';
            button.dataset.plan = id;
            const name = document.createElement('span');
            name.className = 'plan-choice-name';
            name.textContent = def.name;
            const note = document.createElement('span');
            note.className = 'plan-choice-note';
            note.textContent = `About ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} a day at ${speed} words a minute.`
                + (kept > 0 ? ` You have read ${kept} of ${def.days} days.` : '');
            button.append(name, note);
            this.planChoices.appendChild(button);
        });
    }

    attachPlanListeners() {
        if (!this.planBlock) {
            return;
        }
        this.planPicker.addEventListener('toggle', () => this.renderPlanChoices());
        this.planChoices.addEventListener('click', e => {
            const choice = e.target.closest('.plan-choice');
            if (choice) {
                this.choosePlan(choice.dataset.plan);
            }
        });

        this.planDays.addEventListener('toggle', () => {
            this.renderPlanDays();
            // Open on the day the button is offering, not on Day 1.
            const row = this.planDayList.querySelector('.plan-day.current') || this.planDayList.querySelector('.plan-day:not(.done)');
            if (this.planDays.open && row) {
                this.planDayList.scrollTop = Math.max(0, row.offsetTop - this.planDayList.clientHeight / 3);
            }
            if (!this.planDays.open) {
                this.disarmRestart();
            }
        });
        this.planDayList.addEventListener('click', e => {
            const open = e.target.closest('.plan-day-open');
            if (open) {
                this.pickPlanDay(parseInt(open.dataset.day));
            }
        });
        this.planDayList.addEventListener('change', e => {
            if (e.target.matches('input[type="checkbox"]')) {
                this.setDayDone(parseInt(e.target.dataset.day), e.target.checked);
            }
        });

        this.planBack.addEventListener('click', () => {
            this.setPlanNotice('');
            this.selectDefaultChapter();
            this.startBtn.focus({ preventScroll: true });
        });
        this.planRestart.addEventListener('click', () => this.restartPlan());
        this.planLeave.addEventListener('click', () => this.leavePlan());

        // A day ticked off in another tab shows here too, unless this tab
        // is in the middle of reading.
        window.addEventListener('storage', e => {
            if (e.key === 'bibleReader_plan' && this.currentWords.length === 0) {
                this.loadPlans();
                this.selectDefaultChapter();
            }
        });
        // A page left open overnight comes back on a new day.
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && this.currentWords.length === 0) {
                this.renderPlan();
            }
        });
    }
}

// Make BibleSpeedReader instance globally accessible for search results
let bibleReader;

// Initialize the app when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    // Debug: Check if bibleData is loaded
    if (typeof bibleData === 'undefined') {
        console.error('bibleData is not defined! Check if bible-data.js is loading correctly.');
        alert('Error: Bible data not loaded. Please check the console for details.');
        return;
    }
    
    console.log('Bible data loaded:', Object.keys(bibleData).length, 'books');
    console.log('Sample - Genesis chapters:', bibleData.Genesis ? Object.keys(bibleData.Genesis) : 'not found');
    
    try {
        bibleReader = new BibleSpeedReader();
    } catch (error) {
        console.error('Error initializing BibleSpeedReader:', error);
        alert('Error initializing app: ' + error.message);
    }
});
