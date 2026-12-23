# Bible Speed Reader

A simple, clean website for speed reading the entire Bible using RSVP (Rapid Serial Visual Presentation) technique.

## Features

- **RSVP Speed Reading**: Words appear one at a time at a red focal point
- **Full Bible Access**: Select any book and chapter
- **Adjustable Speed**: Choose from 300 to 900 words per minute
- **Clean Interface**: Simple, focused design
- **Progress Tracking**: See your reading progress in real-time

## How to Use

1. Open `index.html` in a web browser
2. Press the one button. It says "Start Genesis 1" on a first visit and "Continue John 3" (your saved place) after that.
3. To read something else, open "Choose a book, speed or language" under the button. The button follows whatever you pick there.
4. While reading:
   - **Pause** (the button, the Space bar, or a tap on the word) stops the words and shows the whole chapter underneath, with the word you were on marked. Tap a verse there to pick up from it.
   - **Back a sentence** (the button or the left arrow) goes back to the start of the sentence. The right arrow goes on to the next one.
   - The up and down arrows change the speed. **Stop** (or Escape) returns to the opening screen.

### Reading plans

"Follow a reading plan" under the button offers three: Bible in a Year, New Testament in 30 Days, and Psalms and Proverbs in a Month. A plan starts on the day it is chosen.

- Each day is a set list of chapters. The button says "Start Day 4", the line under it says what the day holds and about how long it takes at the speed chosen, and the reader stops at the end of the day's last chapter and ticks the day off.
- Days are sized by word count, not chapter count, and worked out from the King James text. All six Bibles here have the same 1,189 chapters, so a day is the same day in every language. `PLANS` and `scheduleOf` in `app.js`.
- "All 30 days" lists every day with a box to tick it read by hand and a button to read that day next. "Leave this plan" keeps the days read. "Start this plan over" clears them and takes two presses.
- Progress is saved in the browser under `bibleReader_plan` (the shape is written out above `loadPlans` in `app.js`). Nothing is sent anywhere, so a plan does not follow the reader to another device.

### How the words are timed and placed

- Each word keeps its punctuation. A word ending in a comma, semicolon or colon stays up 1.5 times as long as a plain word, and one ending a sentence 2.2 times as long. The plain words are shortened to pay for that, so a chapter still takes its word count divided by the speed chosen. `weightOf` and `prepareText` in `app.js`.
- The red letter is always on the same line of the screen, a little left of center. `pivotOf` and `renderWord` in `app.js`, `.word-display` in `styles.css`.
- Before changing the reader, read the comments on those functions: each says what it replaced and why. Then run `tests/reader-test.mjs` (usage at the top of the file); it drives the reader in a real browser.

## Getting the Full Bible Text

The current `bible-data.js` file contains only sample chapters. To add the complete Bible:

### Option 1: Use the Fetch Script (Recommended)

1. Make sure you have Node.js installed
2. Run the fetch script:
   ```bash
   node fetch-bible.js
   ```
3. This will fetch the complete King James Version Bible and populate `bible-data.js`

### Option 2: Manual Addition

You can manually add Bible text to `bible-data.js` following this structure:

```javascript
const bibleData = {
    "Book Name": {
        "1": {
            "1": "First verse text",
            "2": "Second verse text",
            // ... more verses
        },
        "2": {
            "1": "First verse of chapter 2",
            // ... more verses
        }
    }
};
```

### Option 3: Use a Bible API

You can modify the code to fetch Bible text from an API in real-time instead of loading it all at once. Some options:
- Bible API (bible-api.com)
- ESV API (api.esv.org)
- Other public Bible APIs

## File Structure

- `index.html` - Main HTML structure
- `styles.css` - Styling and layout
- `app.js` - RSVP reading logic and controls
- `bible-data.js` - Bible text data (KJV - complete with all 66 books)
- `bible-data-bkr.js` - Czech Bible kralická 1613, built by `download-bkr.js`
- `fetch-bible.js` - Script to fetch complete Bible text from API
- `download-bible-alt.js` - Script to download complete Bible from GitHub
- `verify-bible-version.js` - Script to verify Bible version accuracy

## Bible Version Verification

To ensure Bible versions match correctly, use the verification script:

```bash
node verify-bible-version.js
```

This script checks key verses (Genesis 1:1, John 3:16, Psalm 23:1) to verify the version matches. When adding new Bible versions:

1. Download the version data
2. Run the verification script to confirm it matches
3. Update `app.js` to load the new version
4. Test thoroughly before enabling in the UI

## Browser Compatibility

Works in all modern browsers (Chrome, Firefox, Safari, Edge).

## Notes

- The RSVP technique can significantly increase reading speed
- Comprehension may decrease at higher speeds (900 WPM)
- The red focal point helps maintain focus and reduces eye strain
- All Bible text should be in the public domain (KJV is recommended)
- The NABRE was on the site until December 2026 and was removed because it is copyrighted. Check a version's copyright before adding it.
