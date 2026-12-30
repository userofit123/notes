# Compares two runs of e2e/android-compare.cjs (look): the app before and after a change to its native side.
#   python3 e2e/android-compare.py <before folder> <after folder> [<before, a second time>]
# Every screen and every animation frame must be the same, and the same animations must run. Exit 1 when not.
# With a second run of the same build, a frame that differs between its own two runs (it was caught at a slightly
# different moment) is named but not counted, unless the new build's frame is unlike both of the old ones.
import sys, os, json, glob, io, base64
from PIL import Image, ImageChops
a, b = sys.argv[1], sys.argv[2]
a2 = sys.argv[3] if len(sys.argv) > 3 else None
bad = []
shown = 0
def differs(x, y):
    d = ImageChops.difference(x, y)
    return sum(1 for p in d.getdata() if max(p) > 16), d.getbbox()
fa = sorted(f for f in os.listdir(a) if f.endswith(".png")); fb = sorted(f for f in os.listdir(b) if f.endswith(".png"))
if fa != fb: bad.append(f"different pictures: only before {sorted(set(fa) - set(fb))[:10]}, only after {sorted(set(fb) - set(fa))[:10]}")
for f in sorted(set(fa) & set(fb)):
    x, y = Image.open(os.path.join(a, f)).convert("RGB"), Image.open(os.path.join(b, f)).convert("RGB")
    if x.size != y.size: bad.append(f"{f}: size {x.size} -> {y.size}"); continue
    px, box = differs(x, y)
    if px and a2 and os.path.exists(os.path.join(a2, f)):
        z = Image.open(os.path.join(a2, f)).convert("RGB")
        if z.size == y.size and differs(z, y)[0] == 0: print(f"same {f} (as the old build's second run: caught at another moment the first time)"); continue
    print(("same " if not px else "DIFF ") + f + ("" if not px else f" ({px} pixels, in {box})"))
    if px:
        bad.append(f"{f}: {px} pixels differ, in {box}")
        if a2 and os.path.exists(os.path.join(a2, f)): print(f"     (the old build's two runs: {differs(x, Image.open(os.path.join(a2, f)).convert('RGB'))[0]} pixels apart)")
        if shown < 6:
            shown += 1
            l, t, rr, bb = box; l, t, rr, bb = max(0, l - 20), max(0, t - 20), min(x.width, rr + 20), min(x.height, bb + 20)
            crop = [im.crop((l, t, rr, bb)) for im in (x, y, ImageChops.difference(x, y).point(lambda v: min(255, v * 8)))]
            w, h = crop[0].size; side = Image.new("RGB", (w * 3 + 20, h), (255, 0, 255))
            for i, c in enumerate(crop): side.paste(c, (i * (w + 10), 0))
            side.thumbnail((1500, 1500)); buf = io.BytesIO(); side.save(buf, "PNG")
            print(f"=====PICTURE {f} {l},{t},{rr},{bb} (before | after | difference x8)=====\n{base64.b64encode(buf.getvalue()).decode()}\n=====END=====")
def reports(d):
    out = {"animations": {}, "checks": [], "error": ""}
    for f in sorted(glob.glob(os.path.join(d, "report*.json"))):
        r = json.load(open(f)); out["animations"].update(r.get("animations", {})); out["checks"] += r.get("checks", [])
        if r.get("error"): out["error"] += os.path.basename(f) + ": " + r["error"][:300] + " "
    return out
ra, rb = reports(a), reports(b)
key = lambda L: sorted(json.dumps(x, sort_keys=True) for x in L)
for k in sorted(set(ra["animations"]) | set(rb["animations"])):
    if key(ra["animations"].get(k, [])) != key(rb["animations"].get(k, [])): bad.append(f"animations differ: {k}")
for r, t in ((ra, "before"), (rb, "after")):
    bad += [f"{t}: check failed: {c['name']}" for c in r.get("checks", []) if not c["ok"]]
    if r.get("error"): bad.append(f"{t}: {r['error'][:300]}")
print("\n".join(["", "Differences:"] + bad) if bad else "\nEvery screen, frame and animation is the same.")
sys.exit(1 if bad else 0)
