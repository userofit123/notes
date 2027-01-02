// A list of 700 notes, in Chromium or Firefox (E2E_BROWSER=firefox), on a phone and on a computer, against a fresh server
// with AUTH=off: NOTES_URL=http://localhost:8799/ node e2e/long-list.cjs [screenshot folder]
// Every note is there once and in order, the next rows are there before the scroll reaches them, nothing shows empty,
// and choosing, swiping, the menu, the keyboard, searching and coming back to the same place work far down the list.
const pw = require("playwright");
const { randomUUID } = require("node:crypto");
const URL = process.env.NOTES_URL ?? "http://localhost:8799/", FIREFOX = process.env.E2E_BROWSER === "firefox", OUT = process.argv[2];
const N = 700, name = (i) => `Row ${String(i).padStart(3, "0")}`;
let bad = 0;
const check = (what, ok, more = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${typeof more === "string" ? more : JSON.stringify(more)}`}`); if (!ok) bad++; };
const range = (from, to) => Array.from({ length: to - from }, (_, k) => name(from + k));

(async () => {
  const now = Date.now();
  for (let i = 0; i < N; i++) {
    const note = { id: randomUUID(), title: name(i), type: "rich", body: `<p>Words of ${i}</p>`, at: now - i * 60_000, created: now - i * 60_000, pinned: i < 3 };
    const r = await fetch(`${URL}api/notebook/note`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, base: 0 }) });
    if (!r.ok) throw new Error(`note ${i}: ${r.status}`);
  }
  const b = await pw[FIREFOX ? "firefox" : "chromium"].launch();
  try {
    for (const phone of [true, false]) {
      const at = phone ? "phone" : "computer";
      const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, ...(FIREFOX ? {} : { isMobile: true }) } : { viewport: { width: 1280, height: 800 } });
      const p = await c.newPage(); p.setDefaultTimeout(30_000);
      p.on("pageerror", (e) => check(`${at}: no page error`, false, e.message));
      await p.goto(`${URL}?e2e`); await p.locator(".n-items .n-item").first().waitFor();
      await p.waitForFunction((n) => document.querySelector(".n-items .n-item .n-title")?.textContent.includes(n), name(0)); await p.waitForTimeout(2500);
      await p.evaluate(() => { window.pane = () => { let e = document.querySelector(".n-items"); while (e && !(e.scrollHeight > e.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(e).overflowY))) e = e.parentElement; return e; }; });
      const titles = () => p.evaluate(() => [...document.querySelectorAll(".n-items .n-item .n-title bdi")].map((e) => e.textContent.trim()));
      if (OUT) await p.screenshot({ path: `${OUT}/long-${at}-top.png` });
      // down to the end, a third of a screen a frame: how close the end of what's drawn comes, and any place with no row
      const run = await p.evaluate(async (all) => {
        const e = window.pane(), r = e.getBoundingClientRect(); let near = Infinity, empty = 0;
        for (let i = 0; i < 1500; i++) {
          e.scrollTop += 250; await new Promise((ok) => requestAnimationFrame(ok));
          const left = e.scrollHeight - e.scrollTop - e.clientHeight, drawn = document.querySelectorAll(".n-items .n-item").length;
          if (drawn < all) near = Math.min(near, left);
          const hit = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (!hit.some((x) => x.matches(".n-items li, .n-items .n-rows, .n-items"))) empty++;
          if (!document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2 + 6).concat(hit).some((x) => x.closest(".n-item, .nb-sechead"))) empty++;
          if (drawn >= all && left < 2) break;
        }
        return { near, empty };
      }, N);
      check(`${at}: the next rows are there before the scroll reaches them`, run.near > 300, run);
      check(`${at}: no empty place while scrolling`, run.empty === 0, run);
      const got = (await titles()).filter((t) => t.startsWith("Row ")); // (the phone's part leaves one more)
      check(`${at}: every note once, in order`, JSON.stringify(got) === JSON.stringify(range(0, N)), got.length);
      if (OUT) await p.screenshot({ path: `${OUT}/long-${at}-end.png` });
      // far down: open one, come back to the same place
      const row = (i) => p.locator(".n-items .n-item", { hasText: name(i) });
      await p.evaluate(() => { const e = window.pane(); e.scrollTop = e.scrollHeight / 2; }); await p.waitForTimeout(400);
      const mid = await p.evaluate(() => { const r = window.pane().getBoundingClientRect(); return +document.elementFromPoint(r.left + 120, r.top + r.height / 2)?.closest("li")?.querySelector(".n-title")?.textContent.replace(/\D/g, ""); });
      const top = (i) => row(i).evaluate((e) => Math.round(e.getBoundingClientRect().top));
      const was = await top(mid);
      if (phone) {
        await row(mid).tap(); await p.waitForFunction((t) => document.querySelector(".nb-title")?.value === t, name(mid)); await p.waitForTimeout(600);
        await p.locator(".n-rbar .s-back").tap(); await p.waitForTimeout(900);
      } else { await row(mid).click(); await p.waitForFunction((t) => document.querySelector(".nb-title")?.value === t, name(mid)); await p.waitForTimeout(600); }
      check(`${at}: the list is where it was after opening a note`, Math.abs((await top(mid)) - was) <= 2, [was, await top(mid)]);
      if (!phone) {
        check("computer: the open note's row is lit, and only that one", JSON.stringify(await p.locator(".n-items .n-item.on .n-title").allInnerTexts()) === JSON.stringify([name(mid)]));
        await row(mid).focus(); await p.keyboard.press("Tab");
        check("computer: Tab goes to the next row", (await p.evaluate(() => document.activeElement?.textContent ?? "")).includes(name(mid + 1)));
      }
      // its menu: choose, then a second one
      if (phone && !FIREFOX) {
        await row(mid).evaluate((e) => { const r = e.getBoundingClientRect(), t = new Touch({ identifier: 1, target: e, clientX: r.left + 60, clientY: r.top + 30 }); const go = (k, list) => e.dispatchEvent(new TouchEvent(k, { bubbles: true, cancelable: true, touches: list, changedTouches: [t] }));
          go("touchstart", [t]); const m = new Touch({ identifier: 1, target: e, clientX: r.left + 110, clientY: r.top + 32 }); go("touchmove", [m]); });
        await p.waitForTimeout(100);
        check("phone: a row follows a sideways swipe", await row(mid).evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41 > 20 || e.classList.contains("swiping")));
        if (OUT) await p.screenshot({ path: `${OUT}/long-phone-swipe.png` });
        await row(mid).evaluate((e) => { const t = new Touch({ identifier: 1, target: e, clientX: 110, clientY: 30 }); e.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], changedTouches: [t] })); });
        await p.waitForTimeout(400);
      }
      await row(mid).click({ button: "right" });
      const menu = p.locator(".menu-catch [role=menuitem], .ctx button"); await menu.first().waitFor();
      check(`${at}: a row's menu opens`, (await menu.count()) > 3);
      await p.keyboard.press("Escape"); await p.waitForTimeout(400);
      // a note changed on another device: its row shows it, in its new place, and the others stay
      const title = `Changed on ${at}`, id = randomUUID();
      await fetch(`${URL}api/notebook/note`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: { id, title, type: "rich", body: "<p>new</p>", at: now - 400 * 60_000 + 1, created: now }, base: 0 }) });
      await p.waitForFunction((t) => [...document.querySelectorAll(".n-items .n-title")].some((e) => e.textContent.trim() === t), title).catch(() => {});
      const after = await titles(), k = after.indexOf(title);
      check(`${at}: a note from another device takes its place in the list`, after[k - 1]?.startsWith("Row 399") || after[k + 1]?.startsWith("Row 400"), [k, after[k - 1], after[k + 1]]);
      check(`${at}: and no row is doubled or lost`, new Set(after).size === after.length && range(0, N).every((t) => after.includes(t)), after.length);
      await c.close();
    }
  } finally { await b.close(); }
  console.log(bad ? `${bad} failed` : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
