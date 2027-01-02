<script setup>
// Thin line icons (24px grid, drawn with strokes).
const P = {
  grid: "M4 4h6.5v6.5H4zM13.5 4H20v6.5h-6.5zM4 13.5h6.5V20H4zM13.5 13.5H20V20h-6.5z",
  panels: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 3v18M15 3v18",
  calendar: "M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M8 3v4M16 3v4",
  template: "M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h5",
  // (find in the note: a page with a magnifier, so it never reads as the search button or as zoom out)
  find: "M13 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4M13 3l6 6v1M13 3v6h6M16.5 19.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18.7 18.7 21 21",
  swap: "M7 7h11l-3-3M17 17H6l3 3",
  arrowup: "M12 19V5M6 11l6-6 6 6",
  arrowdown: "M12 5v14M6 13l6 6 6-6",
  cloud: "M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6A3.8 3.8 0 0 1 17.5 18.5z",
  flatten: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5zM12 17v-6M9 13.5l3-3 3 3",
  folderplus: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5zM12 11v6M9 14h6",
  split: "M3 5h18v14H3zM12 5v14",
  tabs: "M3 8h18v11H3zM3 8V5h6l1.5 3M10.5 8V5h5L17 8",
  // (R) open notes, as phones show open tabs: a card with a second one behind it (the count goes inside the front one)
  opennotes: "M5.5 7h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM7.5 3.5h11a2 2 0 0 1 2 2v10",
  window: "M3 5h18v14H3zM3 9h18M6 7h.01M8.5 7h.01",
  underline: "M7 4v7a5 5 0 0 0 10 0V4M5 20h14",
  alignleft: "M4 6h16M4 10h10M4 14h16M4 18h10",
  aligncenter: "M4 6h16M7 10h10M4 14h16M7 18h10",
  alignright: "M4 6h16M10 10h10M4 14h16M10 18h10",
  alignjust: "M4 6h16M4 10h16M4 14h16M4 18h16",
  highlight: "M14.5 4.5l5 5L11 18H6v-5zM12 7l5 5M3 21h8",
  textcolor: "M6 17L11 5h2l5 12M8 13h8M4 21h16",
  sub: "M4 6l7 9M11 6l-7 9M16 19.5h4l-3.4-3.6a1.6 1.6 0 1 1 2.6-1.8",
  sup: "M4 9l7 9M11 9l-7 9M16 10.5h4l-3.4-3.6a1.6 1.6 0 1 1 2.6-1.8",
  table: "M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14",
  indent: "M4 6h16M10 10h10M10 14h10M4 18h16M4 9.5l3 2.5-3 2.5",
  outdent: "M4 6h16M10 10h10M10 14h10M4 18h16M7 9.5L4 12l3 2.5",
  hr: "M3 12h18M7 7h10M7 17h10",
  dirrtl: "M10 4v16M14 4v16M9 4h8M10 4a4 4 0 0 0 0 8M8 17H3m2-2l-2 2 2 2",
  dirltr: "M10 4v16M14 4v16M9 4h8M10 4a4 4 0 0 0 0 8M16 17h5m-2-2l2 2-2 2",
  dirauto: "M10 4v16M14 4v16M9 4h8M10 4a4 4 0 0 0 0 8M3 17h18M5 15l-2 2 2 2M19 15l2 2-2 2",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  unlock: "M6 11h12v10H6zM9 11V7.5a3 3 0 0 1 5.8-1",
  // (R) "the A+ icon is messed up": the plus sat on the A's leg; now the A, with the plus clear of it at the top right
  font: "M3 20l5.5-15h1L15 20M5.2 14.5h7.6M19 4v6M16 7h6",
  // spelling: "ab" with a tick
  spell: "M3 14l3-8 3 8M4.2 11h3.6M12 6v8M12 10.5a2.5 2.5 0 115 0 2.5 2.5 0 11-5 0M13 19l2.5 2.5L21 16",
  // (coordinator) a typeface, for the font: a capital A beside a small a ("Aa"); A+ and AA stay for sizes
  typeface: "M2.5 19l5-14h1.6l5 14M4.6 14h7.4M18.3 12.2a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4zM21 12v7",
  // text size: a big A and a small one
  textsize: "M2 20l5-14h1.2l5 14M4.2 15h7M14 20l3.5-9h1L22 20M15.3 17h5.4",
  import: "M12 3v12M7 10l5 5 5-5M4 15v4.5h16V15",
  linkfile: "M14 3H6v18h12V7zM14 3v4h4M9.5 15.5l5-5M11 10.5h3.5V14",
  h1: "M4 6v12M12 6v12M4 12h8M16.5 10.5L19 9v9",
  h2: "M4 6v12M12 6v12M4 12h8M16 11.5a2.3 2.3 0 1 1 4 1.5L16 18h4.5",
  h3: "M4 6v12M12 6v12M4 12h8M16 10h4.5l-2.5 3a2.5 2.5 0 1 1-2.3 3.5",
  bold: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  checklist: "M4 5h5v5H4zM4 16.5l1.8 1.8L9 15M13 7.5h7M13 17h7",
  code: "M8 7l-5 5 5 5M16 7l5 5-5 5",
  codeblock: "M4 4h16v16H4zM10 9l-3 3 3 3M14 9l3 3-3 3",
  image: "M4 5h16v14H4zM4 16l4.5-4.5 4 4L15 13l5 4.5M15.5 9h.01",
  italic: "M10 5h7M7 19h7M14 5l-4 14",
  listnum: "M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M4 14.5a1.4 1.4 0 1 1 2.4 1L4 19h2.7",
  quote: "M5 17c2.5-1 4-3 4-6V7H4v5h5M15 17c2.5-1 4-3 4-6V7h-5v5h5",
  redo: "M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3",
  strike: "M4 12h16M16.5 8A4 3.4 0 0 0 12.5 5h-1A3.6 3.6 0 0 0 8 8.5c0 1.6 1 2.7 3 3.5M7.5 16a4 3.4 0 0 0 4 3h1a3.6 3.6 0 0 0 3.5-3.5c0-1.5-.6-2.6-1.8-3.5",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
  unformat: "M5 5h13M12 5l-3 14M6 19h6M15 15l5 5M20 15l-5 5",
  unlink: "M9 15l-2 2a3.5 3.5 0 0 1-5-5l2-2M15 9l2-2a3.5 3.5 0 0 1 5 5l-2 2M8 4v2M4 8h2M16 20v-2M20 16h-2",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  minus: "M5 12h14",
  check: "M5 12.5l4.5 4.5L19 7.5",
  busy: "M20 12a8 8 0 1 1-5.5-7.6", // (something is going on: it turns, .spin)
  edit: "M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4",
  palette: "M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.6-1.3-.6-2.1 0-.9.7-1.5 1.6-1.5H17a4 4 0 0 0 4-4c0-4.9-4-8.8-9-8.8zM7.5 11.5h.01M10 7.5h.01M14.5 7.5h.01",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  refresh: "M20 12a8 8 0 1 1-2.34-5.66L19 7.7M19 3.2v4.5h-4.5", // (the ring centred on 12,12: it turns in place)
  box: "M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9",
  clock: "M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  feed: "M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8M6 18h.01",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  app: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  // (R) the device's own light or dark: a circle, its one half lined
  contrast: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 3v18M12 7.5h7M12 12h8.5M12 16.5h7",
  auto: "M12 21a9 9 0 1 0 0-18v18z M12 3a9 9 0 0 1 0 18",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4",
  command: "M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6z", // the command key: the list of actions
  sliders: "M4 7h8M18 7h2M15 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM4 17h2M12 17h8M9 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z",
  pin: "M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5zM12 14v6",
  max: "M5 5h14v14H5z",
  expand: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  navigate: "M3 11l18-8-8 18-2-8-8-2z",
  restore: "M8 8h11v11H8zM5 16V5h11",
  key: "M21 2l-2 2m-7.6 7.6a5.5 5.5 0 1 1-7.8 7.8 5.5 5.5 0 0 1 7.8-7.8zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  sidebar: "M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 3v18",
  pip: "M21 10V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h5M13 13h8v7h-8z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  arrange: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6",
  sort: "M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5", // (D-20) sorting: arrows up and down
  launcher: "M5 5h3v3H5zM10.5 5h3v3h-3zM16 5h3v3h-3zM5 10.5h3v3H5zM10.5 10.5h3v3h-3zM16 10.5h3v3h-3zM5 16h3v3H5zM10.5 16h3v3h-3zM16 16h3v3h-3z",
  apps: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM16.5 13v7M13 16.5h7",
  bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16zM10 20.5a2 2 0 0 0 4 0",
  desks: "M3 6h12v10H3zM7 3h14v10",
  sync: "M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5",
  chevron: "M9 6l6 6-6 6",
  dup: "M8 8h12v12H8zM4 16V4h12M14 11v6M11 14h6",
  stack: "M7 7h12v13H7zM4 16V4h11",
  windows: "M9 9h12v11H9zM9 12.5h12M6 17V6h12M3 14V3h12", // stacked windows: the open-apps overview
  more: "M12 6h.01M12 12h.01M12 18h.01",
  bookmark: "M6 4h12v17l-6-4-6 4z",
  noteplus: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11.5v6M9 14.5h6", // (R) a new note: a page with a plus (a bare + could be a note or a folder)
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  folder: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
  inbox: "M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5a3 3 0 0 0 6 0h5",
  checkall: "M2 12.5l4.5 4.5L16 7.5M12 15.5l1.5 1.5L23 7.5",
  copy: "M10 9h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 15a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1", // two sheets: copy
  duplicate: "M10 9h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 15a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1M14.5 12v5M12 14.5h5", // two sheets, a plus on the front one: make a copy (Duplicate)
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  finger: "M12 11v4M8.5 9.5a3.5 3.5 0 0 1 7 0V14a7 7 0 0 1-1 3.5M5.5 9a6.5 6.5 0 0 1 13 0v4M8.5 13v1a10 10 0 0 0 1.3 5M12 19.5V20",
  backspace: "M9 6h11v12H9l-6-6 6-6zM12.5 10l4 4M16.5 10l-4 4",
  building: "M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  briefcase: "M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  shield: "M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z",
  // (R, Round B) a diagram and a formula (lib/drawn.js)
  diagram: "M4 4h6v5H4zM14 15h6v5h-6zM14 4h6v5h-6zM7 9v4a2 2 0 0 0 2 2h5M17 9v6",
  formula: "M17 5H7l6 7-6 7h10",
  // (R, Round B) a tag (lib/tags.js)
  tag: "M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  history: "M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4M12 8v4l3 2",
  list: "M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13",
  cut: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12",
  paste: "M9 4h6v3H9zM16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2M9 12h6M9 16h4",
  selectall: "M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M9 9h6v6H9z",
  book: "M12 7v13M3 18.5V5a1 1 0 0 1 1-1h5a3 3 0 0 1 3 3 3 3 0 0 1 3-3h5a1 1 0 0 1 1 1v13.5a.5.5 0 0 1-.5.5H15a3 3 0 0 0-3 2 3 3 0 0 0-3-2H3.5a.5.5 0 0 1-.5-.5z", // an open book (books, the reader)
  toc: "M4 6h.01M8 6h12M8 12h.01M12 12h8M8 18h.01M12 18h8", // an outline: points, the lower headings further in
  download: "M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14",
  upload: "M12 15V4M7.5 8.5L12 4l4.5 4.5M5 20h14",
  share: "M12 3v12M7.5 7.5L12 3l4.5 4.5M6 11H5v9h14v-9h-1",
  arrowdown: "M12 5v14M6.5 13.5L12 19l5.5-5.5",
  arrowup: "M12 19V5M6.5 10.5L12 5l5.5 5.5",
  plug: "M9 3v5M15 3v5M6.5 8h11v3a5.5 5.5 0 0 1-11 0zM12 16.5V21",
  // (audit C-18b) a notice's level: a warning and a failure, each with its own sign
  warn: "M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z M12 9v4.5 M12 17h.01",
  error: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M15 9l-6 6 M9 9l6 6",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
  alert: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5.5M12 16.5h.01",
  chevronl: "M15 6l-6 6 6 6",
  logs: "M6 3h8l4 4v14H6zM14 3v4h4M9 11h6M9 14.5h6M9 18h3",
  server: "M4 4h16v6H4zM4 14h16v6H4zM7.5 7h.01M7.5 17h.01M11 7h5M11 17h5",
  gauge: "M4.5 18.5a9.5 9.5 0 1 1 15 0M12 14.5l4-5.5",
  pulse: "M3 12h4l2.5-6 5 12 2.5-6h4",
  play: "M7 5l12 7-12 7V5z",
  stop: "M6 6h12v12H6z",
  pause: "M8 5v14M16 5v14",
  restart: "M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5", // start over: a turn back to the beginning
  skipback: "M6 5v14M18 6l-9 6 9 6z", // a paragraph back
  skipfwd: "M18 5v14M6 6l9 6-9 6z", // a paragraph on
  speaker: "M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12",
  terminal: "M4 5h16v14H4zM7.5 9.5l3 2.5-3 2.5M13 15h4",
  power: "M12 3v8M6.4 6.6a8 8 0 1 0 11.2 0",
  bluetooth: "M7 7.5l10 9-5 4.5V3l5 4.5-10 9",
  wifi: "M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.8 16a4.8 4.8 0 0 1 6.4 0M12 19.5h.01",
  wifioff: "M2.5 9a14 14 0 0 1 4-2.6M10 5.2a14 14 0 0 1 11.5 3.8M5.5 12.5a9.5 9.5 0 0 1 3.2-2M13.4 10.4a9.5 9.5 0 0 1 5.1 2.1M8.8 16a4.8 4.8 0 0 1 3.2-1.2M12 19.5h.01M3 3l18 18",
  keyboard: "M3 6h18v12H3zM7 10h.01M11 10h.01M15 10h.01M19 10h.01M7 14h10",
  mouse: "M12 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6zM12 7v3",
  headphones: "M4 18v-5a8 8 0 0 1 16 0v5M4 15h3v5H5a1 1 0 0 1-1-1zM20 15h-3v5h2a1 1 0 0 0 1-1z",
  phone: "M7 3h10v18H7zM11 18h2",
  devices: "M2 5h14v10H2zM6 19h6M9 15v4M18 9h4v12h-4zM19.5 18h1", // a screen and a phone: everything plugged in or paired
  video: "M3 6.5h12v11H3zM15 10.5l6-3.5v10l-6-3.5z",
  camera: "M3 7h4l2-2.5h6L17 7h4v12H3zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  gamepad: "M7 7h10a4 4 0 0 1 4 4v3.5a3 3 0 0 1-5.5 1.6L14.5 15h-5l-1 1.1A3 3 0 0 1 3 14.5V11a4 4 0 0 1 4-4zM8 10v3M6.5 11.5h3M15.5 11h.01M17.5 13h.01",
  usb: "M12 21V5M9 7.5l3-4.5 3 4.5M12 17l-4.5-3V11M12 15l4.5-3V9.5M6.5 9.5h2v2h-2zM16.5 8.5a1 1 0 1 0 0 .01",
};
defineProps({ name: String, size: { type: Number, default: 20 } });
</script>

<template>
  <!-- the app's own mark (four tiles), filled and cropped to the mark so it can stand on an app tile -->
  <svg v-if="name === 'logo'" :width="size" :height="size" viewBox="4.5 4.5 15 15" fill="currentColor" aria-hidden="true" class="icon">
    <rect x="4.5" y="4.5" width="6.56" height="6.56" rx="1.15" />
    <rect x="12.94" y="4.5" width="6.56" height="6.56" rx="1.15" opacity=".7" />
    <rect x="4.5" y="12.94" width="6.56" height="6.56" rx="1.15" opacity=".7" />
    <rect x="12.94" y="12.94" width="6.56" height="6.56" rx="1.15" />
  </svg>
  <!-- (audit C-8) "More": three filled dots, as heavy as the line icons beside it (a dot drawn as a stroke looked faded) -->
  <svg v-else-if="name === 'more'" :width="size" :height="size" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" class="icon">
    <circle cx="12" cy="6" r="1.65" /><circle cx="12" cy="12" r="1.65" /><circle cx="12" cy="18" r="1.65" />
  </svg>
  <svg v-else :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon">
    <path :d="P[name]" />
  </svg>
</template>
