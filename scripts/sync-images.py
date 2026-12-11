#!/usr/bin/env python3
"""Copy Supabase storage photos into assets/media/ so GitHub Pages serves them.

Usage: python3 scripts/sync-images.py < paths.txt
paths.txt: one "site-images/<path>" per line (from storage.objects; the public
key cannot list the bucket). Photos are saved as WebP (max 1600 px) at
assets/media/<bucket>/<path>.webp, and the list in site-config.js
(localImages) is rewritten so the site loads them from here instead of Supabase.
Re-run after new uploads in the admin; files already copied are skipped.
"""
import io, json, re, sys, urllib.request, pathlib
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
cfg_path = ROOT / "site-config.js"
cfg = cfg_path.read_text()
base = re.search(r'supabaseUrl:\s*"([^"]+)"', cfg).group(1).rstrip("/")
keys = sorted({l.strip() for l in sys.stdin if re.fullmatch(r"[\w-]+/[\w./-]+\.(png|jpe?g|webp)", l.strip())})
for key in keys:
    out = ROOT / "assets/media" / re.sub(r"\.\w+$", ".webp", key)
    if out.exists(): continue
    data = urllib.request.urlopen(f"{base}/storage/v1/object/public/{key}").read()
    im = Image.open(io.BytesIO(data)); im.thumbnail((1600, 1600))
    out.parent.mkdir(parents=True, exist_ok=True)
    im.save(out, "WEBP", quality=80, method=6)
    print(f"{key}: {len(data)//1024} KB -> {out.stat().st_size//1024} KB")
old = re.findall(r'"([^"]+)"', (re.search(r"localImages: \[(.*?)\]", cfg, re.S) or [None, ""])[1])
all_keys = sorted(set(old) | set(keys))
cfg = re.sub(r"localImages: \[.*?\]", "localImages: " + json.dumps(all_keys, indent=4).replace("\n]", "\n  ]"), cfg, flags=re.S)
cfg_path.write_text(cfg)
