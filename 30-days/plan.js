// The 30-day plan page: a small working sample of the reader, the arithmetic
// behind "half an hour a day", and the sign-up form.

const SAMPLE = 'In the beginning God created the heaven and the earth. And the earth was without form, and void; and darkness was upon the face of the deep. And the Spirit of God moved upon the face of the waters. And God said, Let there be light: and there was light. And God saw the light, that it was good: and God divided the light from the darkness.'.split(' ');
const TOTAL = CHAPTER_WORDS.reduce((sum, [, chapters]) => sum + chapters.reduce((a, b) => a + b, 0), 0);
// Breaks between chapters and the browser's own timer cost a few percent.
// Without this the page would promise slightly less time than it takes.
const OVERHEAD = 1.04;

const $ = id => document.getElementById(id);
const speed = $('speed');
const play = $('play');
const form = $('join-form');
const days = () => Number(document.querySelector('[name=length]:checked').value);

// ---- the sample -----------------------------------------------------------

let timer = null;
let at = 0;
let climbing = false;

function show(word) {
    // Same focal letter the reader picks: a little left of the middle.
    const length = word.replace(/[^\w]/g, '').length;
    const i = length < 2 ? 0 : length < 6 ? 1 : length < 10 ? 2 : 3;
    const [before, pivot, after] = $('word').children;
    before.textContent = word.slice(0, i);
    pivot.textContent = word[i];
    after.textContent = word.slice(i + 1);
}

function tick() {
    show(SAMPLE[at]);
    at = (at + 1) % SAMPLE.length;
    if (climbing && at % 5 === 0) {
        speed.value = Number(speed.value) + 50;
        update();
        if (Number(speed.value) >= 900) climbing = false;
    }
    timer = setTimeout(tick, 60000 / speed.value);
}

function setPlaying(on) {
    clearTimeout(timer);
    timer = null;
    play.textContent = on ? 'Pause' : 'Play';
    if (on) tick();
}

// ---- the arithmetic -------------------------------------------------------

function schedule(count) {
    const chapters = CHAPTER_WORDS.flatMap(([book, words]) => words.map((n, i) => ({ book, chapter: i + 1, n })));
    const out = [];
    let i = 0;
    let read = 0;
    for (let day = 1; day <= count; day++) {
        const target = (TOTAL * day) / count;
        const first = chapters[i];
        let last = first;
        // Stop at whichever chapter end lands nearest the day's share.
        while (i < chapters.length && (last === first && read < target - chapters[i].n / 2 || read + chapters[i].n / 2 <= target)) {
            last = chapters[i];
            read += last.n;
            i++;
        }
        out.push(first.book === last.book
            ? first.chapter === last.chapter ? `${first.book} ${first.chapter}` : `${first.book} ${first.chapter} to ${last.chapter}`
            : `${first.book} ${first.chapter} to ${last.book} ${last.chapter}`);
    }
    return out;
}

function update() {
    const minutes = Math.ceil((TOTAL / days() / speed.value) * OVERHEAD);
    $('speed-out').textContent = `${speed.value} words a minute`;
    speed.setAttribute('aria-valuetext', `${speed.value} words a minute, ${minutes} minutes a day`);
    $('minutes').textContent = `${minutes} minutes a day`;
    $('sum-rest').textContent = `for ${days()} days, Genesis to Revelation.`;
    $('f-speed').value = speed.value;
    $('f-days').value = days();
}

function list() {
    const rows = schedule(days()).map((reading, i) => {
        const li = document.createElement('li');
        const day = document.createElement('span');
        const what = document.createElement('span');
        day.textContent = `Day ${i + 1}`;
        what.textContent = reading;
        li.append(day, what);
        return li;
    });
    $('week').replaceChildren(...rows.slice(0, 7));
    $('rest').replaceChildren(...rows.slice(7));
    $('all-label').textContent = `See all ${days()} days`;
}

speed.addEventListener('input', () => { climbing = false; update(); });
document.querySelectorAll('[name=length]').forEach(input => input.addEventListener('change', () => { update(); list(); }));
play.addEventListener('click', () => { climbing = false; setPlaying(!timer); });

update();
list();
// The sample starts at 300 and climbs to 900, with the minutes falling as it
// goes. Anyone who asked their device for less motion gets a still word.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    speed.value = 300;
    climbing = true;
    update();
    setPlaying(true);
}

// ---- the sign-up ----------------------------------------------------------

function say(text, link) {
    $('join-status').textContent = text;
    if (link) $('join-status').append(' ', link);
}

// Only say "you're on the list" when the route confirms the message was taken.
// Anything else offers an email the visitor can send, so no one is lost.
function fallback(email) {
    const a = document.createElement('a');
    a.href = `mailto:kevin@glazedweb.com?subject=${encodeURIComponent('Bible900: tell me when the 30-day plan opens')}&body=${encodeURIComponent(`Please add ${email} to the list.\n\nPlan: ${days()} days at ${speed.value} words a minute.`)}`;
    a.textContent = 'Send it by email instead';
    say('That did not go through, so you are not on the list yet.', a);
}

form.addEventListener('submit', async event => {
    event.preventDefault();
    const field = $('email');
    const email = field.value.trim();
    // The same test the sign-up route runs, so an address it would refuse is
    // caught here and named, and not reported as a failed send.
    if (email.length > 254 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) {
        field.setAttribute('aria-invalid', 'true');
        say('That email address looks incomplete.');
        field.focus();
        return;
    }
    field.removeAttribute('aria-invalid');
    $('go').disabled = true;
    say('Sending.');
    // Give up after 15 seconds. AbortSignal.timeout is missing on phones from
    // before 2022, where calling it threw and every sign-up failed unsent, so
    // the timer is built by hand.
    const giveUp = new AbortController();
    const clock = setTimeout(() => giveUp.abort(), 15000);
    try {
        const reply = await fetch(form.action, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(Object.fromEntries(new FormData(form))),
            signal: giveUp.signal,
        });
        const body = await reply.json();
        if (!reply.ok || body.ok !== true) throw new Error('not accepted');
        form.reset();
        update();
        say(`You're on the list. We will email ${email} when the plan opens.`);
    } catch {
        fallback(email);
    } finally {
        clearTimeout(clock);
        $('go').disabled = false;
    }
});

// Where the route sends a visitor whose browser posted the form without this
// script.
const joined = new URLSearchParams(location.search).get('joined');
if (joined === '1') say("You're on the list. We will email you when the plan opens.");
if (joined === '0') say('That did not go through. Please try again.');
