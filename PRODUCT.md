# Product

<!-- impeccable:product-schema 1 -->

> Written from the README, the code and the running app. Lines marked **(inferred)** are guesses to confirm or correct.

## Platform

web

(One web app: opened in a browser, installed from it, or wrapped for Linux, Windows and Android. It has a layout for
computers and one for phones.)

## Users

One person who keeps their own notes, on their own server or only on their own device. There is one account, and no way
to add another. They set it up themselves, but writing a note should need no technical knowledge. **(inferred)**

- On a computer it stays open: folders and notes at the side, several notes in tabs, one beside another.
- On a phone it is for writing something down, finding a note, ticking a list, reading a book. **(inferred)**

## Product Purpose

One place for everything written down, the same on every device, that never loses a word. It works when the person writes
without thinking about saving, syncing or the connection. **(inferred)**

## Capabilities and Constraints

- Two kinds of note: rich (a full document, kept as HTML) and Markdown (plain text with a preview). A note can be switched.
- Folders up to 8 levels deep, tags, links between notes, search, version history, 30 days of Recently deleted.
- Three views on a computer: Tree, Panels and Explorer (tiles).
- Settings in layers: account, folder, note. The closest one wins. Each device keeps its own.
- Encryption on the device with a Notes password; locks on Notes, a folder or a note; a recovery code shown once.
- Files: opens Markdown, text, HTML, Word, OpenDocument, RTF and PDF, and can save a note as most of them. A file is copied
  in, or linked and left where it is. Books (EPUB, Kindle, comics and more) open in a reader.
- Works offline. Changes go out when the server is back; a note changed on two devices keeps both versions.
- Appearance: light, dark, automatic or by the clock; 18 colour sets; ten wallpapers or a photo; textures; four surfaces;
  three corner styles; four fonts; four levels of motion. **Every design change has to hold across all of these.**
- The desktop and Android apps work with no server, keeping notes on the device.
- Self-hosted, no telemetry. It asks other addresses only for a newer version (GitHub), for a spelling dictionary the app doesn't carry
  (GitHub, when its language is picked) and for a web picture in a note, after a tap.

## Brand Commitments

- Name: **Notes**. Icon: `public/icon.svg`, a white note on amber. Inside the app the mark takes the chosen accent colour.
- Voice: plain, short English that says what happened and what to do ("The two passwords aren't the same."). No jargon.
- Words the app uses: note, folder, Files, Import (a copy), Link and Unlink (the file stays), Recently deleted, Saved.

## Product Principles

1. **Notes are never lost.** Kept on the device first; nothing is written over when it can't be read.
2. **The note comes first.** Bars, buttons and settings stay out of the way of the text.
3. **Say where things are.** Saved, offline, linked, locked and encrypted are shown in words, with the reason when one fails.
4. **The person's files stay theirs.** A linked file is never deleted by Notes, and is written only when they change it.
5. **Each device is its own.** A setting changed on the phone doesn't change the computer.

## Accessibility & Inclusion

- Usable by keyboard alone on a computer and by touch alone on a phone. Escape and Back close whatever is on top.
- Follows the device's settings for motion, transparency and dark mode.
- Text aims for 4.5:1 contrast in every colour set. **(the target; not measured for every combination)**
- Each paragraph takes its direction, left to right or right to left, from its own words.
