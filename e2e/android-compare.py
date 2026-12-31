# Compares two runs of e2e/android-compare.cjs (look): the app before and after a change to its native side.
#   python3 e2e/android-compare.py <before> <after> [<before, a second time> <after, a second time>]
# Every screen and every animation frame must be the same, and the same animations must run. Exit 1 when not.
# With each build run twice, only what is steady in the old build counts: a pixel where the old build's two runs agree
# and neither of the new build's runs does. A frame caught at a slightly different moment differs between the old
# build's own runs too, so it doesn't count. The same for animations: one counts as changed when neither new run's
# set matches either old run's.
import sys, os, json, glob, io, base64
os.set_blocking(sys.stdout.fileno(), True)  # (the pictures are long lines: a full pipe must wait, not fail)
from PIL import Image, ImageChops
a, b = sys.argv[1], sys.argv[2]
a2 = sys.argv[3] if len(sys.argv) > 3 else None
b2 = sys.argv[4] if len(sys.argv) > 4 else None
bad = []
diffs = []
T = 16
def load(d, f):
    q = os.path.join(d, f) if d else None
    return Image.open(q).convert("RGB") if q and os.path.exists(q) else None
def mask(x, y):
    # the pixels that differ (white), as a one-channel picture
    r, g, b = ImageChops.difference(x, y).split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b).point(lambda v: 255 if v > T else 0)
fa = sorted(f for f in os.listdir(a) if f.endswith(".png")); fb = sorted(f for f in os.listdir(b) if f.endswith(".png"))
if fa != fb: bad.append(f"different pictures: only before {sorted(set(fa) - set(fb))[:10]}, only after {sorted(set(fb) - set(fa))[:10]}")
for f in sorted(set(fa) & set(fb)):
    x, y, x2, y2 = load(a, f), load(b, f), load(a2, f), load(b2, f)
    if x.size != y.size: bad.append(f"{f}: size {x.size} -> {y.size}"); continue
    m = mask(x, y)
    if x2 is not None and x2.size == x.size:
        steady = ImageChops.invert(mask(x, x2))                    # where the old build's two runs agree
        m = ImageChops.multiply(m, steady)
        if y2 is not None and y2.size == x.size: m = ImageChops.multiply(m, mask(x, y2))  # and the second new run differs too
    # (the system's own icons at the right of the status bar come and go on an emulator, whatever the app does; the bar's
    # background and its clock, which show the app's colour and icon style there, still count)
    w, h = m.size
    if not os.environ.get("NO_STATUS_BAR"): m.paste(0, (int(w * 0.6), 0, w, int(h * 0.05)))  # (web pages have none: NO_STATUS_BAR=1)
    px = sum(1 for v in m.getdata() if v); box = m.getbbox()
    # (a few pixels at an edge: text drawn a hair differently)
    if px <= 30: print(f"same {f}" + (f" ({px} pixels at most)" if px else "")); continue
    print(f"DIFF {f} ({px} pixels, in {box})")
    bad.append(f"{f}: {px} pixels differ, in {box}")
    diffs.append((px, f, box, x, y, m))
# (pictures of the 8 biggest differences, in the log: the run's files can't always be fetched)
for px, f, box, x, y, m in sorted(diffs, key=lambda d: -d[0])[:8]:
    l, t, rr, bb = box; l, t, rr, bb = max(0, l - 20), max(0, t - 20), min(x.width, rr + 20), min(x.height, bb + 20)
    crop = [im.crop((l, t, rr, bb)) for im in (x, y, m.convert("RGB"))]
    w, h = crop[0].size; side = Image.new("RGB", (w * 3 + 20, h), (255, 0, 255))
    for i, c in enumerate(crop): side.paste(c, (i * (w + 10), 0))
    side.thumbnail((1500, 1500)); buf = io.BytesIO(); side.save(buf, "PNG")
    print(f"=====PICTURE {f} {l},{t},{rr},{bb} (before | after | what differs)=====\n{base64.b64encode(buf.getvalue()).decode()}\n=====END=====")
def reports(d):
    out = {"animations": {}, "checks": [], "error": ""}
    for f in sorted(glob.glob(os.path.join(d, "report*.json"))):
        r = json.load(open(f)); out["animations"].update(r.get("animations", {})); out["checks"] += r.get("checks", [])
        if r.get("error"): out["error"] += os.path.basename(f) + ": " + r["error"][:300] + " "
    return out
ra, rb = reports(a), reports(b)
runs_a = [ra] + ([reports(a2)] if a2 else []); runs_b = [rb] + ([reports(b2)] if b2 else [])
key = lambda L: sorted(json.dumps(x, sort_keys=True) for x in L)
for k in sorted(set(ra["animations"]) | set(rb["animations"])):
    if not any(key(p["animations"].get(k, [])) == key(q["animations"].get(k, [])) for p in runs_a for q in runs_b):
        short = lambda r: [(x.get("name"), x.get("target"), x.get("duration"), x.get("delay")) for x in r["animations"].get(k, [])]
        bad.append(f"animations differ: {k}: before {[short(r) for r in runs_a]} after {[short(r) for r in runs_b]}"[:3000])
for r, t in [(r, "before") for r in runs_a] + [(r, "after") for r in runs_b]:
    bad += [f"{t}: check failed: {c['name']}" for c in r.get("checks", []) if not c["ok"]]
    if r.get("error"): bad.append(f"{t}: {r['error'][:300]}")
print("\n".join(["", "Differences:"] + bad) if bad else "\nEvery screen, frame and animation is the same.")
sys.exit(1 if bad else 0)
