---
name: Notes
description: Your notes on a quiet, frosted page, in the colours you choose.
colors:
  # Set per colour set (18, each light and dark) by src/core/theme.js. These are the default, Aurora.
  # Components use the variables (--acc, --bg, --tx...), never these values.
  accent-light: "#6d4bc4"               # --acc
  accent-container-light: "#e9ddff"     # --accc
  on-accent-container-light: "#23005c"  # --onc
  second-accent-light: "#0a9aa6"        # --acc2
  on-accent-light: "#ffffff"            # --on
  ground-light: "#faf7ff"               # --bg
  ink-light: "#1b1b22"                  # --tx
  ink-quiet-light: "#5a5865"            # --tx2
  ink-faint-light: "#696773"            # --tx3
  accent-dark: "#c8b3ff"
  accent-container-dark: "#4b2d9a"
  on-accent-container-dark: "#e9ddff"
  second-accent-dark: "#4fe0cf"
  on-accent-dark: "#2a0c70"
  ground-dark: "#0b0a16"
  ink-dark: "#d2d0d9"
  ink-quiet-dark: "#a3a1ad"
  ink-faint-dark: "#9593a0"
  status-up: "#30a46c"                  # --up
  status-soon: "#e5a23d"                # --soon
  status-down: "#e5484d"                # --down
typography:   # --fs-* and --fw-* in src/styles/tokens.css
  heading: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "17px", fontWeight: 650 }
  page-title: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "30px", fontWeight: 650 }
  title: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "16px", fontWeight: 600 }
  row: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "15px", fontWeight: 500 }
  body: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "14px", fontWeight: 450, lineHeight: 1.4 }
  reading: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "16px", fontWeight: 450, lineHeight: 1.7 }
  small: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "12.5px", fontWeight: 450 }
  label: { fontFamily: "Inter Variable, Inter, Segoe UI, Roboto, system-ui, sans-serif", fontSize: "12px", fontWeight: 650, letterSpacing: "0.06em" }
rounded: { xs: "8px", sm: "10px", md: "14px", lg: "22px", xl: "28px", pill: "999px" }
components:
  button: { rounded: "{rounded.pill}", height: "38px", padding: "0 16px" }
  button-filled: { backgroundColor: "{colors.accent-light}", textColor: "{colors.on-accent-light}", rounded: "{rounded.pill}", height: "38px" }
  button-tonal: { backgroundColor: "{colors.accent-container-light}", textColor: "{colors.on-accent-container-light}", rounded: "{rounded.pill}", height: "38px" }
  button-small: { rounded: "{rounded.pill}", height: "36px", padding: "0 14px" }
  icon-button: { rounded: "{rounded.pill}", size: "40px" }
  input: { rounded: "{rounded.sm}", height: "42px", padding: "0 14px" }
---

# Design

How Notes looks today, taken from `src/styles/` and `src/core/theme.js`. If this file and the code disagree, the code is
right: fix this file.

## Overview

A full-window notebook over a soft wallpaper made from the person's own colours. The note is a calm page of text, what
frames it is frosted, and there is one accent: it marks the chosen folder, the open note and the main button. Folders may
carry a colour of their own.

## Colors

A colour set is six colours for light and six for dark: accent, accent container, text on it, ground, second accent, text on
the accent. `theme.js` holds the 18 sets, adds the inks, works out the rest, and sets them all on `<html>`.

- **Accent** (`--acc`): New note, folder icons, the chosen segment's word, focus, the text cursor.
- **Accent container** (`--accc`, text `--onc`): the chosen folder, tonal buttons, the chosen page in Settings, the phone's
  New note button. The open note's row is the accent at 14%.
- **Second accent** (`--acc2`): the wallpaper. Not for text or controls.
- **Inks**: `--tx` text, `--tx2` quiet text, `--tx3` the quietest. Quiet text uses these, not a lower opacity.
- **Surfaces**: `--s1`, `--s2` (ink mixed into the ground, 3% and 7%; 6% and 11% in dark), `--fill` (the see-through fill of
  buttons and segments), `--ol` (hairlines), `--hover`.
- **Status**: `--up`, `--soon`, `--down` for dots and fills; `--up-fg`, `--soon-fg`, `--down-fg` for text; `--down-solid` under
  white text.
- **Folders** pick one of eight colours, `--fc0` to `--fc7` (`notes.css`), brighter in dark. They colour the folder, nothing
  else. `--hl` is a highlight in a note.

## Typography

Inter Variable, shipped with the app. The person can choose rounded, serif or mono instead. One scale for a phone and a
computer:

| Token | Size | For |
|---|---|---|
| `--fs-h1` | 30px (26px on a phone) | a page's title |
| `--fs-h2` | 17px, 650 | the heading of a pane, sheet or window |
| `--fs-title` | 16px, 600 | the title of a section or card |
| `--fs-read` | 16px, line height 1.7 | the words of a note |
| `--fs-row` | 15px, 500 | the title of a settings row |
| `--fs-body` | 14px, 450 (420 in dark) | fields, buttons, menus, rows |
| `--fs-small` | 12.5px | second lines, field labels |
| `--fs-label` | 12px | counts, tags, tips, small headings; nothing is smaller |

Counts use `tabular-nums`. A Markdown note reads in the same font as a rich one, its marks dimmed; only code is mono.

## Layout

`<html>` has the class `phone` on a screen of 640px or less, or a touch screen whose short side is 500px or less
(`src/core/device.js`). `NotesApp.vue` (`useScreen.js`) then follows its own width: `.stack` is one pane at a time, `.desk` a computer.

- **A computer (720px and wider):** a 56px top bar across the window (where you are, tabs, search, New note), then the
  sidebar, the list and the note. The note's own bar is 44px, and the panes' first rows end on one line.
  - **Tree:** one sidebar with folders and their notes. **Panels:** folders, then their notes beside them. **Explorer:**
    folders and notes as tiles (200px or wider, 10px apart).
  - The sidebar is 280px and the list 300px; 248px and 264px in a window under 1280px. Both can be dragged (the list from
    260 to 560px).
  - Under 900px the sidebar slides over the notes. The top bar drops words, then buttons, as it gets narrower.
  - The text is at most 776px wide, in the middle. Details, a folder's settings and a second note sit beside it.
- **A phone, or a window under 720px:** one pane at a time, pushed in from the side, with Back. The folders are a drawer, a
  52px New note button sits in the bottom corner, menus are sheets from the bottom, and the formatting bar shows only on the
  open keyboard.
- **Settings:** a window with its pages down the side (at most 1180 by 980px). On a phone, a list of pages, then one page
  at a time.
- Gaps follow a 2px rhythm (2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 24, 28). The note's sides are 28px, 20px on a phone.
- Everything keeps clear of the phone's bars with `--st`, `--sb`, `--sl`, `--sr`.

## Elevation & Depth

1. **The wallpaper** (`--wall`), with an optional texture.
2. **Panels and cards** (`--card`): solid, outline, raised or glass, as chosen in Settings. Glass is the default.
3. **Bars that text slides under**: `--bar-bg` with `--bar-fx`, and `--frost-bg` with `--frost-fx` on a phone.
4. **What floats**: `.glass-pop`, with one border, one shadow and a 24px blur.

What lies over what is a `--z-*` token. Sheets, drawers and dialogs dim the page with `--scrim`, the finder at the top with
`--scrim-soft`. Where the device asks for less transparency, frost becomes solid ground.

## Shapes

`--r-xl` 28px for dialogs, `--r-sheet` 22px for a phone's sheets, `--r-lg` 22px for cards, `--r-md` 14px for rows, tiles and
pop-ups, `--r-sm` 10px for fields, folder rows and tabs, `--r-xs` 8px for the smallest. Soft and Sharp corners change all of
them. Buttons, segments and chips are pills on Round, and square off with the rest. Icons are thin 24px line drawings in
`Icon.vue`; add new ones there.

## Components

- **Buttons** (`.btn`, 38px): `filled` for the one main action, `tonal`, `plain`, `ghost`, `danger`; `sm` is 36px, 40px on a
  phone. Icon buttons (`.ib`) are 40px circles, 36px small.
- **Segments** (`.seg`): short choices. A highlight slides to the chosen one (`core/segGlide.js`).
- **Fields**: 42px, a hairline edge; on a computer an accent edge and a 3px ring when focused, on a phone only a darker edge.
  Lists and choices use the app's own (`components/fields/`, `app/PickButton.vue`).
- **Rows**: folders at least 40px; a note's row has its name, its first words and its time.
- **Menus**: `openMenu()` (`core/menu.js`), from a right click, a long press or a ⋯ button; a sheet on a phone.
- **Questions**: `ask()`, `askText()`, `askChoice()`, `askPassword()` (`core/ask.js`), never the browser's own windows.
- **Pop-up messages** (`Toasts.vue`): top corner on a computer, bottom on a phone. **Tooltips**: `data-tip`.
- **Motion**: `--dur-1` to `--dur-3` (120, 220, 320ms) and `--ease-out`; `--ease-drawer` for sheets and pushes, `--ease-move`
  for panes and rows changing place. All follow the person's motion setting; animations made in code use `motionMs()`, `moves()`
  and `animate()` (`core/motion.js`). A press shrinks to 97%. Hover styles only where there is a real pointer.

## Do's and Don'ts

- **Do** use the tokens for colour, corner, type size and duration.
- **Do** check light and dark, a phone and a computer, and at least the glass and outline surfaces.
- **Do** keep the note still: opening a tab, a panel or a bar must not make its text jump.
- **Don't** give a floating thing its own blur, border or shadow: use `.glass-pop`.
- **Don't** use a folder's colour for anything but that folder.
- **Don't** lower the opacity of text to make it quiet: use `--tx2` or `--tx3`.
