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
        this.readingPlanSelect = document.getElementById('reading-plan-select');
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
        this.bookSelect.addEventListener('change', () => this.onBookChange());
        this.chapterSelect.addEventListener('change', () => this.onChapterChange());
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
        if (this.readingPlanSelect) {
            this.readingPlanSelect.addEventListener('change', () => this.onReadingPlanChange());
        }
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

    // Puts the lists on the chapter the reader would want next: their saved
    // place if they have one in this Bible, or the first chapter of the
    // first book. Runs on load, after Stop, and when the language or version
    // changes.
    selectDefaultChapter() {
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

    // "Continue John 3" when the lists sit on the saved place, "Start John 4"
    // for any other chapter.
    updateStartButton() {
        if (!this.startBtn) return;
        const book = this.bookSelect.value;
        const chapter = this.chapterSelect.value;
        const place = this.savedPlace();
        const resuming = !!place && place.resumes && place.book === book && place.chapter === chapter;

        this.startBtn.disabled = !(book && chapter);
        this.startBtn.textContent = book && chapter
            ? `${resuming ? 'Continue' : 'Start'} ${book} ${chapter}`
            : 'Start reading';
        if (this.startNote) {
            this.startNote.textContent = `${VERSION_NAME[this.currentVersion] || this.currentVersion}, ${this.speedSelect.value} words a minute`;
        }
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
        return this.chapterAfter(this.currentBook, this.currentChapter);
    }
    
    // Automatically continue to next chapter
    continueToNextChapter() {
        const next = this.getNextChapter();
        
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
            this.progressText.textContent = `0 / ${this.currentWords.length} words`;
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
        this.progressText.textContent = `${index + 1} / ${this.currentWords.length} words`;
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
            
            // Celebrate chapter completion
            this.celebrateChapterCompletion();
            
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
    
    celebrateChapterCompletion() {
        // Create celebration element
        const celebration = document.createElement('div');
        celebration.className = 'celebration';
        celebration.innerHTML = `
            <div class="celebration-content">
                <div class="celebration-icon">🎉</div>
                <div class="celebration-text">Chapter Complete!</div>
                <div class="celebration-subtext">${this.currentBook} ${this.currentChapter}</div>
            </div>
        `;
        document.body.appendChild(celebration);
        
        // Animate in
        setTimeout(() => {
            celebration.classList.add('show');
        }, 10);
        
        // Remove after animation
        setTimeout(() => {
            celebration.classList.remove('show');
            setTimeout(() => {
                document.body.removeChild(celebration);
            }, 500);
        }, 2000);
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
    
    // Reading plans
    onReadingPlanChange() {
        const plan = this.readingPlanSelect ? this.readingPlanSelect.value : '';
        if (!plan) {
            return;
        }
        
        // Stop current reading if active
        if (this.isPlaying) {
            this.stopReading();
        }
        
        // Put the lists on today's reading; the Start button follows them.
        const todayReading = this.getTodayReading(plan);
        if (todayReading) {
            this.bookSelect.value = todayReading.book;
            this.onBookChange();
            this.chapterSelect.value = todayReading.chapter;
            this.onChapterChange();
        }
    }
    
    // Each plan answers with the chapter today's reading starts on. The reader
    // then rolls from chapter to chapter by itself, as it always does.
    // `today` can be passed in so the dates can be tested.
    getTodayReading(plan, today = new Date()) {
        // Whole days counted in UTC from the date's own year, month and day.
        // Subtracting local midnights was an hour short in summer time, which
        // put the first hour of each summer day on the day before.
        const year = today.getFullYear();
        const dayOfYear = Math.round((Date.UTC(year, today.getMonth(), today.getDate()) - Date.UTC(year, 0, 1)) / 86400000) + 1;
        const daysInYear = new Date(year, 1, 29).getMonth() === 1 ? 366 : 365;
        const daysInMonth = new Date(year, today.getMonth() + 1, 0).getDate();

        // The books of a plan laid end to end, one entry per chapter.
        const chaptersOf = books => books.flatMap(book =>
            Object.keys(this.bibleData[book] || {})
                .sort((a, b) => parseInt(a) - parseInt(b))
                .map(chapter => ({ book, chapter })));

        // Day `day` of `days` (counting from 0) starts this far through.
        const startOf = (chapters, day, days) =>
            chapters[Math.min(chapters.length - 1, Math.floor((day * chapters.length) / days))] || null;

        // Books are picked by their place in the 66, since their names are
        // translated in some versions ("Salmos" for Psalms in Portuguese).
        if (plan === 'bible-in-year') {
            // 1 January opens Genesis 1. It used to open Genesis 3.
            return startOf(chaptersOf(this.allBooks), dayOfYear - 1, daysInYear);
        } else if (plan === 'nt-in-30') {
            // Matthew onwards, in a 30-day cycle that restarts through the
            // year. Every 30th day used to do nothing at all.
            return startOf(chaptersOf(this.allBooks.slice(39)), (dayOfYear - 1) % 30, 30);
        } else if (plan === 'psalms-proverbs-month') {
            // 150 psalms then 31 chapters of Proverbs, spread over this
            // month's days. It used to open the psalm with today's date as
            // its number, so it never reached Proverbs and did nothing on
            // the 31st.
            return startOf(chaptersOf(this.allBooks.slice(18, 20)), today.getDate() - 1, daysInMonth);
        }

        return null;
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
