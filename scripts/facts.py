"""Keep every <data data-fact> number in step with facts.json.
  python3 scripts/facts.py          rewrite pages from facts.json
  python3 scripts/facts.py --check  exit 1 if any page disagrees (run before every push)
Extra files (e.g. the master resume source) can follow as arguments."""
import json, re, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
facts = json.loads((ROOT / "facts.json").read_text())
check = "--check" in sys.argv
files = sorted(ROOT.glob("*.html")) + [Path(a) for a in sys.argv[1:] if a != "--check"]
SPAN = re.compile(r'<data data-fact="([a-z_]+)">([^<]*)</data>')
bad = []
for f in files:
    text = new = f.read_text()
    old_vals = {}
    for k, v in SPAN.findall(text):
        if k not in facts: bad.append(f"{f.name}: unknown fact '{k}'"); continue
        if v != facts[k]: old_vals[k] = v; bad.append(f"{f.name}: {k} says {v}, facts.json says {facts[k]}")
    if check or not old_vals: continue
    new = SPAN.sub(lambda m: f'<data data-fact="{m[1]}">{facts.get(m[1], m[2])}</data>', new)
    def fix_attrs(m):  # tags marked data-fact-in repeat the number inside attributes (meta, aria-label)
        tag = m.group(0)
        for k in m.group(1).split():
            if k in old_vals: tag = re.sub(rf"(?<![\d,]){re.escape(old_vals[k])}(?![\d,])", facts[k], tag)
        return tag
    new = re.sub(r'<[^>]*data-fact-in="([^"]*)"[^>]*>', fix_attrs, new)
    f.write_text(new); print("updated", f.name)
if check:
    print("\n".join(bad) or f"facts OK: {len(files)} files agree with facts.json"); sys.exit(1 if bad else 0)
