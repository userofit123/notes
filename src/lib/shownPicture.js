import { Picture } from "./noteFormat.js";
import { pictureId, safePicture } from "./notebook.js";
import { pictureNow, pictureUrl } from "../stores/notebook.js";

// A picture's address in the note is only its id: the picture itself comes from this device or the server.
// (R, decision 7) pictures from other sites show once they're asked for, for as long as the app is open
const shownOutside = new Set();
const outside = (url) => { try { const u = new URL(url, location.href); return /^https?:$/.test(u.protocol) && u.host !== location.host; } catch { return false; } };
export const Shown = Picture.extend({
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span"), img = document.createElement("img");
      dom.className = "nb-pic";
      img.draggable = false; img.referrerPolicy = "no-referrer"; img.decoding = "async";
      dom.append(img);
      const fail = () => {
        dom.classList.remove("wait"); dom.classList.add("gone"); dom.dataset.say = "This picture can't be shown right now";
        dom.dataset.why = "The picture didn't load. It may be on another device that hasn't reached the server yet, or this device can't reach the server."; dom.dataset.whyOpen = "";
      };
      img.onload = () => { dom.classList.remove("wait", "gone"); delete dom.dataset.why; delete dom.dataset.whyOpen; };
      img.onerror = fail;
      let src;
      const show = async (n) => {
        img.alt = n.attrs.alt ?? "";
        if (n.attrs.src === src) return;
        src = n.attrs.src;
        // (one known already is set at once, with no wait: printing reads the page right away)
        const id = pictureId(src), known = id ? pictureNow(id) : null;
        if (!known) dom.classList.add("wait");
        const url = known ?? (id ? await pictureUrl(id) : safePicture(src));
        if (!url) return fail();
        // (R, decision 7) a picture from elsewhere on the web isn't fetched by itself (that tells the other site you read
        // the note): its place shows a clear picture-shaped box saying where it's from, and a tap shows it. Pictures kept
        // in Notes (on the server or this device) always show
        if (!id && outside(url) && !shownOutside.has(url)) return ask(url);
        dom.querySelector(".nb-pic-ask")?.remove(); dom.classList.remove("ask"); img.src = url;
      };
      const ask = (url) => {
        dom.classList.remove("wait", "gone"); dom.classList.add("ask");
        let b = dom.querySelector(".nb-pic-ask");
        if (!b) { b = document.createElement("button"); b.type = "button"; b.className = "nb-pic-ask"; b.contentEditable = "false"; dom.append(b); }
        let host = ""; try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* shown without its site */ }
        b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m4 18 5-5 3 3 3-3 5 5"/></svg><b>Picture from the web</b><small></small><span>Tap to show</span>`;
        b.querySelector("small").textContent = host || "another site";
        b.setAttribute("aria-label", `Show the picture from ${host || "another site"}`);
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); shownOutside.add(url); b.remove(); dom.classList.remove("ask"); dom.classList.add("wait"); img.src = url; };
      };
      show(node);
      return { dom, update: (n) => n.type.name === "image" && (show(n), true) };
    };
  },
});
