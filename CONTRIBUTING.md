# Contributing

Rules that every change keeps.

## Notes are never lost

Every change is kept on the device first (`src/stores/notebook.js`, `src/core/notebookDb.js`) and sent to the server a
moment later. A note written offline goes out by itself when the server is back. When the same note was changed on two
devices, both versions are kept: one in place, the other as a note of its own beside it (`settle` in
`src/lib/notebook.js`). Never drop a local change because the server said no, and never write over the server's list
when it can't be read (`server/notebook.js`).

Checked by `test/notebook.test.js` and `test/notebook-sync.test.js`.

## Phone and computer

Every change is tried on a phone (360 to 390 px wide, touch) and on a computer, with the same steps, before and after.
On a phone the panes come one at a time (folders, the list, the note) with Back; on a computer they sit side by side.
Nothing may run off a phone's screen sideways.

Checked by `e2e/smoke.cjs`.

## Before a release

The Release workflow runs the tests and the screen checks (`e2e/smoke.cjs`, phone and computer) first, and publishes
nothing if any fails.

## No personal details

Nothing in the repository names or identifies a person, other than the GitHub account `userofit123`: no names, email
addresses, places or languages in code, tests, examples or commit messages.

Switch on the commit checks once in your clone:

```sh
git config core.hooksPath .githooks
```

They refuse a commit under any other identity (use the account's GitHub no-reply address), files that may hold notes or
secrets (`data/`, `.env`, keys, keystores) and code the linter finds mistakes in, and save commit times in UTC, because a
time zone tells where someone lives.
