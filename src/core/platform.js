// Which Notes this is, so each shows only what applies to it: the desktop app (Electron, desktop/), the Android app
// (Capacitor, android/), or Notes in a web browser. A phone-sized screen is a separate question (device.js: phone).
export const isDesktopApp = typeof window !== "undefined" && !!window.notesApp?.desktop;
export const isAndroidApp = typeof window !== "undefined" && !!window.notesApp?.android;
export const isWeb = !isDesktopApp && !isAndroidApp;
// The key that goes with the shortcuts: ⌘ on a Mac, Ctrl elsewhere
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";
