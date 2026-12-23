#!/usr/bin/env python3
"""Generate extra gallery photos for products with Gemini (image model).

Each plant's current main photo is sent as a reference, so the new shots show
the same plant in the same woven basket on the same soft cream background,
seen from other angles. Output goes to assets/products/gallery/<id>/ as WebP
(900 x 900), plus a contact sheet for review before anything goes live.

Usage (needs a Gemini key; in Claude Code cloud sessions the proxy adds it):
  python3 scripts/generate-gallery-photos.py [product-id ...]

Nothing is written to the database by this script.
"""
import base64, io, json, os, sys, time
import requests
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS = ["gemini-3-pro-image-preview", "gemini-2.5-flash-image"]
API = "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent"

PLANTS = {
    "snake":   ("Snake Plant (Sansevieria)", "assets/products/snake-plant-demo.png"),
    "monstera": ("Monstera deliciosa", "assets/products/monstera-demo.png"),
    "zz":      ("ZZ Plant (Zamioculcas zamiifolia)", "assets/products/zz-plant-demo.png"),
    "pothos":  ("Golden Pothos (Money Plant)", "assets/products/golden-pothos-demo.png"),
}

# (file suffix, alt text template, shot description)
SHOTS = [
    ("left", "{n} in a woven basket pot, seen from the front left",
     "a three-quarter view from the front left, whole plant and basket in frame"),
    ("right", "{n} in a woven basket pot, seen from the front right",
     "a three-quarter view from the front right, whole plant and basket in frame"),
    ("side", "Side profile of the {n} in its woven basket pot",
     "a straight side profile view, whole plant and basket in frame"),
    ("top", "{n} seen from above in its woven basket pot",
     "a top-down view looking into the plant from above, the basket rim and soil visible"),
    ("leaves", "Close-up of the {n} leaves",
     "a close-up macro shot of the leaves showing their texture, colour and veins"),
    ("basket", "Close-up of the woven basket pot and soil of the {n}",
     "a close-up of the woven basket pot, its weave and the soil line at the base of the stems"),
    ("low", "{n} in a woven basket pot, seen from a low angle",
     "a low camera angle looking slightly up at the plant, whole plant and basket in frame"),
    ("table", "{n} in a woven basket pot on a light wooden side table",
     "the same plant and basket standing on a simple light oak side table against the same soft cream wall"),
]

PROMPT = (
    "This reference photo shows a {name} in a woven water-hyacinth basket pot on a soft cream background. "
    "Create a new photorealistic product photograph of exactly the same plant and the same basket: {shot}. "
    "Keep the same plant variety, leaf shape, colours and size, the same natural woven basket, the same plain "
    "soft cream seamless background, soft diffused daylight from the left and a gentle natural shadow. "
    "Square 1:1 framing, sharp focus, e-commerce catalogue style. No text, no logos, no watermark, no people, "
    "no extra objects{extra}."
)


def call(model, ref_b64, prompt):
    body = {
        "contents": [{"parts": [
            {"inline_data": {"mime_type": "image/png", "data": ref_b64}},
            {"text": prompt},
        ]}],
        "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "1:1"}},
    }
    # In Claude Code cloud sessions the network proxy adds the key itself
    # (Authorization header), so only send one when it is set locally.
    key = os.environ.get("GEMINI_API_KEY")
    r = requests.post(API.format(model), json=body, headers={"x-goog-api-key": key} if key else {}, timeout=180)
    d = r.json()
    if "error" in d:
        raise RuntimeError(f"{model}: {d['error'].get('status')} {d['error'].get('message', '')[:160]}")
    for p in d["candidates"][0]["content"]["parts"]:
        data = p.get("inline_data") or p.get("inlineData")
        if data:
            return base64.b64decode(data["data"])
    raise RuntimeError(f"{model}: no image returned")


def main(ids):
    meta = {}
    for pid in ids:
        name, ref = PLANTS[pid]
        with open(os.path.join(ROOT, ref), "rb") as f:
            ref_b64 = base64.b64encode(f.read()).decode()
        out_dir = os.path.join(ROOT, "assets/products/gallery", pid)
        os.makedirs(out_dir, exist_ok=True)
        meta[pid] = []
        for i, (suffix, alt, shot) in enumerate(SHOTS, 1):
            path = os.path.join(out_dir, f"{pid}-{i}-{suffix}.webp")
            extra = " other than the table" if suffix == "table" else ""
            prompt = PROMPT.format(name=name, shot=shot, extra=extra)
            if not os.path.exists(path):
                for attempt in range(3):
                    try:
                        raw = None
                        for model in MODELS:
                            try:
                                raw = call(model, ref_b64, prompt); break
                            except RuntimeError as e:
                                print("  ", e)
                        if raw is None:
                            raise RuntimeError("all models failed")
                        img = Image.open(io.BytesIO(raw)).convert("RGB")
                        s = min(img.size)
                        img = img.crop(((img.width - s) // 2, (img.height - s) // 2, (img.width + s) // 2, (img.height + s) // 2))
                        img.resize((900, 900), Image.LANCZOS).save(path, "WEBP", quality=82, method=6)
                        break
                    except Exception as e:
                        print(f"  retry {attempt + 1}: {e}"); time.sleep(5 * (attempt + 1))
                else:
                    sys.exit(f"Could not make {pid} #{i}")
            print("ok", os.path.relpath(path, ROOT))
            meta[pid].append({"file": os.path.relpath(path, ROOT), "alt": alt.format(n=name.split(" (")[0])})
    with open(os.path.join(ROOT, "assets/products/gallery/photos.json"), "w") as f:
        json.dump(meta, f, indent=2)


if __name__ == "__main__":
    main(sys.argv[1:] or list(PLANTS))
