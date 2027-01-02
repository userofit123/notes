// What the code can count on beside the browser itself, for the type check (src/jsconfig.json). Nothing here runs.
interface Window {
  notesApp?: any; // the desktop and Android apps: desktop/preload.js, src/core/androidApp.js
  Capacitor?: any; // the Android app's plugins
  notesBars?: any; notesBack?: any; notesKeyboard?: any; notesKeyboardUp?: any; // called by the Android app
  launchQueue?: any;
}
declare var notesApp: any, notesDraw: any, pdfjsLib: any;
interface Navigator { connection?: any; scheduling?: any }
// Vite's
interface ImportMeta { env: Record<string, any> }
declare module "*.css";
declare module "*?worker&url" { const url: string; export default url; }
declare module "virtual:pwa-register" { export function registerSW(o?: any): (reload?: boolean) => Promise<void>; }
// A browser's timers are numbers (some packages bring Node's types along)
declare function setTimeout(run: (...a: any[]) => void, ms?: number, ...a: any[]): number;
// A promise's answer may be left out: new Promise((done) => done())
interface PromiseConstructor { new (run: (ok: (v?: any) => void, no: (e?: any) => void) => void): Promise<any> }
// Every element here is HTML or SVG, and what an event or a change is about is an element. Whether it is, is asked in the
// code (?.), which the types of the browser can't follow.
interface Event { detail?: any }
interface MouseEvent { kb?: boolean; at?: any }
interface EventTarget { closest?: any; matches?: any }
interface Node { closest: any; matches: any; getAttribute: any; querySelectorAll: any; dataset: any; scrollIntoView: any }
interface Element { dataset: any; offsetWidth: any; offsetHeight: any; focus: any; content: any; disabled: any; type: any; contentEditable: any; onmousedown: any; onclick: any }
interface CSSRule { selectorText?: any; style?: any; name?: any }
interface Error { status?: number; data?: any; plain?: boolean; code?: any }
