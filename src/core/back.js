import { watch, onUnmounted, nextTick } from "vue";

// One way to close whatever is on top: Escape on a computer, the Back button or gesture on a phone.
// Each open panel registers how to close itself; the newest one closes first.
//
// Every step adds one entry to the browser history (a "token"), so the phone's Back button has something to
// pop instead of leaving Notes. Tokens aren't tied to a step: Back spends one and closes the newest step.
const stack = [];
let tokens = 0, seq = 0;

// History changes go one at a time: history.back() finishes later (with a popstate), and a pushState made
// meanwhile would be undone by it instead, leaving the next back() to walk out of Notes. So while one of our
// own back() calls is on its way, the next changes wait for it. And back() is only ever used on an entry that
// Notes itself added (it carries { notes }), so it can never leave the page.
let pending = null;
const queue = [];
const run = (op) => (pending ? queue.push(op) : op());
function settled() { clearTimeout(pending); pending = null; while (!pending && queue.length) queue.shift()(); }
// A browser skips, on Back, history entries that were added without a tap or a key just before (Chrome's guard
// against pages that trap Back). Something opened by a press-and-hold (a menu) opens from a timer, with no tap yet:
// its entry waits for the finger to lift (that counts as a tap), so Back really closes it.
let waiting = false;
const EVENTS = ["pointerup", "touchend", "keydown", "click"];
function entryOnNextTap() {
  if (waiting) return;
  waiting = true;
  const go = () => { EVENTS.forEach((t) => removeEventListener(t, go, true)); waiting = false; ensureTokens(); };
  EVENTS.forEach((t) => addEventListener(t, go, true));
}
const addEntry = () => run(() => {
  if (navigator.userActivation && !navigator.userActivation.isActive) return entryOnNextTap();
  try { history.pushState({ notes: ++seq }, ""); tokens++; } catch { /* history not allowed here */ }
});
const takeEntry = (wanted) => run(() => {
  if (!(tokens > wanted()) || !history.state?.notes) return;
  tokens--;
  pending = setTimeout(settled, 600); // in case no popstate ever comes
  history.back();
});

// Make sure every step has a history entry to pop.
const ensureTokens = () => run(() => { while (tokens < stack.length) { try { history.pushState({ notes: ++seq }, ""); tokens++; } catch { return; } } });
function push(close, { esc = true, quiet = false } = {}) {
  const entry = { close, esc };
  stack.push(entry);
  addEntry();
  // (R) something new on screen (a sheet, a menu, a page, the sidebar): a small popup that belongs to what was there closes
  if (!quiet && typeof window !== "undefined") window.dispatchEvent(new Event("notes:popups"));
  return entry;
}
function drop(entry) {
  const i = stack.indexOf(entry);
  if (i < 0) return;
  stack.splice(i, 1);
  // Closed by a button: take back a history entry it added, without closing anything else.
  takeEntry(() => stack.length);
}
// Which step Back takes: the newest. Escape only closes things: it skips the steps that aren't (esc: false), so it never
// takes you back to another tab.
const newest = (byEscape = false) => stack.filter((e) => !byEscape || e.esc).pop();

addEventListener("popstate", () => {
  if (pending) return settled(); // our own back()
  tokens = Math.max(0, tokens - 1);
  const top = newest();
  if (!top) return; // nothing on screen to close: Back leaves, like it would without Notes
  stack.splice(stack.indexOf(top), 1);
  top.close();
});
addEventListener("keydown", (e) => {
  // An app that already did something with this Escape (closed its own event, stopped a drag) keeps it.
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const top = newest(true);
  if (!top) return;
  e.preventDefault();
  // Like a button: the step leaves the stack and gives back its history entry (else it stays on top, closed,
  // and the next Escape closes nothing).
  stack.splice(stack.indexOf(top), 1);
  takeEntry(() => stack.length);
  top.close();
});

// Back from the app's own gestures (the swipe in from the left edge): like the Back button, through history
// when the entry on top is one of ours, else straight away. Never leaves the page.
export function goBack() {
  const top = newest();
  if (!top) return;
  if (history.state?.notes && tokens > 0 && !pending) return history.back();
  stack.splice(stack.indexOf(top), 1);
  top.close();
}

// (R) The Android Back button, handled by the app itself (androidApp.js): closes the newest step on screen at once,
// without going through the history, so every press takes one step however deep you went (going up two folders
// added each step back with no tap in between, and a browser skips such history entries, so Back did nothing).
// Returns false when nothing is left to close (the app then leaves).
export function backNow() {
  const top = newest();
  if (!top) return false;
  stack.splice(stack.indexOf(top), 1);
  takeEntry(() => stack.length);
  top.close();
  return true;
}

// the screen checks (e2e/touch.cjs) press the Android Back button this way
if (typeof window !== "undefined" && /[?&]e2e\b/.test(location.search)) window.notesBack = () => backNow();

// Back through a series of places, like an app does: the tab in Settings. key() says
// where you are; each time it changes, Back gets a step that puts back what snap() read before the change, through
// restore(). A change made by such a step adds none. Only the newest 40 are kept.
export function useBackTrail(key, snap, restore) {
  const trail = [];
  let last = snap(), quiet = false;
  const stop = watch(key, () => {
    if (quiet) return;
    const step = { was: last };
    last = snap();
    if (last === step.was) return; // (the key changed, the place didn't: a step would do nothing)
    step.entry = push(() => {
      const i = trail.indexOf(step);
      if (i >= 0) trail.splice(i, 1);
      quiet = true;
      restore(step.was);
      nextTick(() => { quiet = false; last = snap(); });
    }, { esc: false });
    trail.push(step);
    if (trail.length > 40) drop(trail.shift().entry);
  });
  onUnmounted(() => { stop(); for (const t of trail.splice(0)) drop(t.entry); });
}

// While open() is true, Escape / Back runs close(). open() may give a level (1, 2...): going down a level
// with Back adds a new step for the level below, so each Back goes up one level.
export function useBack(open, close, { quiet = false } = {}) {
  let entry = null;
  const stop = watch(open, (on) => {
    if (on && !entry) entry = push(() => { entry = null; close(); }, { quiet });
    else if (!on && entry) { drop(entry); entry = null; }
  }, { immediate: true });
  onUnmounted(() => { stop(); if (entry) drop(entry); entry = null; });
}
