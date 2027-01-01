// The Android app's copies of linked files it can't read in pieces where they are (android/…/FileCopies.java). They go
// with the link they were made for (core/linked.js), and all of them when someone signs out or an account leaves this
// device. uris: the files' addresses; none: every copy. Nothing anywhere else.
export const dropCopies = (uris = null) => {
  if (!globalThis.window?.notesApp?.android || uris?.length === 0) return;
  window.Capacitor?.Plugins?.NotesFiles?.dropCopies?.(uris ? { uris } : { all: true })?.catch?.(() => {});
};
