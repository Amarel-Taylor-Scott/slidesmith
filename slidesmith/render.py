"""Spec → one self-contained HTML file.

Images become data URIs, the engine is inlined, the spec is embedded as JSON.
The only external reference is Google Fonts, which degrades gracefully to
system stacks offline (the web_animation-tolerated exception).
"""

from __future__ import annotations

import base64
import json
from pathlib import Path

FONT_META = {
    "Cormorant Garamond": {"google": "Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500;1,600",
                           "display_weight": 600, "fallback": "serif", "italic": True},
    "Playfair Display": {"google": "Playfair+Display:ital,wght@0,500;0,600;0,700;1,500;1,600",
                         "display_weight": 600, "fallback": "serif", "italic": True},
    "Fraunces": {"google": "Fraunces:ital,wght@0,500;0,600;1,500", "display_weight": 600,
                 "fallback": "serif", "italic": True},
    "Source Serif 4": {"google": "Source+Serif+4:ital,wght@0,400;0,600;1,400",
                       "display_weight": 600, "fallback": "serif", "italic": True},
    "Inter": {"google": "Inter:wght@400;500;600", "display_weight": 600,
              "fallback": "sans-serif", "italic": False},
    "Manrope": {"google": "Manrope:wght@400;500;600;800", "display_weight": 800,
                "fallback": "sans-serif", "italic": False},
    "Space Grotesk": {"google": "Space+Grotesk:wght@400;500;700", "display_weight": 700,
                      "fallback": "sans-serif", "italic": False},
    "Archivo Black": {"google": "Archivo+Black", "display_weight": 400,
                      "fallback": "sans-serif", "italic": False},
    "Archivo": {"google": "Archivo:wght@400;500;600", "display_weight": 600,
                "fallback": "sans-serif", "italic": False},
    "JetBrains Mono": {"google": "JetBrains+Mono:wght@400;500;700", "display_weight": 700,
                       "fallback": "monospace", "italic": False},
    "Bangers": {"google": "Bangers", "display_weight": 400,
                "fallback": "sans-serif", "italic": False},
    "Comic Neue": {"google": "Comic+Neue:wght@400;700", "display_weight": 700,
                   "fallback": "sans-serif", "italic": False},
    "Caveat": {"google": "Caveat:wght@400;600;700", "display_weight": 700,
               "fallback": "cursive", "italic": False},
    "Patrick Hand": {"google": "Patrick+Hand", "display_weight": 400,
                     "fallback": "cursive", "italic": False},
    "Oswald": {"google": "Oswald:wght@500;600;700", "display_weight": 600,
               "fallback": "sans-serif", "italic": False},
    "IBM Plex Mono": {"google": "IBM+Plex+Mono:wght@400;500;600", "display_weight": 600,
                      "fallback": "monospace", "italic": False},
    "Anton": {"google": "Anton", "display_weight": 400,
              "fallback": "sans-serif", "italic": False},
}

MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".webp": "image/webp", ".gif": "image/gif", ".svg": "image/svg+xml",
        ".avif": "image/avif"}

HERE = Path(__file__).parent


def data_uri(path: Path) -> str:
    mime = MIME.get(path.suffix.lower())
    if not mime:
        raise ValueError(f"unsupported image type: {path.name} (have: {', '.join(MIME)})")
    raw = path.read_bytes()
    if len(raw) > 12_000_000:
        raise ValueError(f"{path.name} is {len(raw)/1e6:.1f} MB — resize below 12 MB before embedding")
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


def embed_images(spec: dict, base_dir: str | Path = ".") -> dict:
    """Resolve image slide srcs (relative to the deck file) into data URIs."""
    base = Path(base_dir)
    missing = []
    for s in spec["slides"]:
        if s.get("kind") not in ("image", "meme") or s.get("src_data") or not s.get("src"):
            continue
        src = str(s.get("src", ""))
        if src.startswith("data:"):
            s["src_data"] = src
            continue
        p = Path(src)
        if not p.is_absolute():
            p = base / p
        if not p.exists():
            missing.append(str(p))
            continue
        s["src_data"] = data_uri(p)
    if missing:
        raise FileNotFoundError("image slide sources not found:\n  " + "\n  ".join(missing))
    return spec


def _font_links(spec: dict) -> str:
    fams = {spec["fonts"]["display"], spec["fonts"]["body"]}
    parts = [f"family={FONT_META[f]['google']}" for f in sorted(fams) if f in FONT_META]
    if not parts:
        return ""
    url = "https://fonts.googleapis.com/css2?" + "&".join(parts) + "&display=swap"
    return f'<link href="{url}" rel="stylesheet">'


def finalize_fonts(spec: dict) -> dict:
    """Attach weights/fallbacks the engine needs (idempotent)."""
    f = spec["fonts"]
    dmeta = FONT_META.get(f["display"], {})
    bmeta = FONT_META.get(f["body"], {})
    f.setdefault("display_weight", dmeta.get("display_weight", 600))
    f.setdefault("body_weight", 400)
    f.setdefault("display_fallback", dmeta.get("fallback", "serif"))
    f.setdefault("body_fallback", bmeta.get("fallback", "sans-serif"))
    f.setdefault("display_italic", dmeta.get("italic", False))
    return spec


def build_html(spec: dict, base_dir: str | Path = ".") -> str:
    spec = finalize_fonts(embed_images(spec, base_dir))
    template = (HERE / "template.html").read_text(encoding="utf-8")
    engine = (HERE / "engine.js").read_text(encoding="utf-8")
    f = spec["fonts"]
    p = spec["palette"]
    # "<" only occurs inside JSON strings — escaping it neutralizes </script> and <script alike.
    spec_json = json.dumps(spec, separators=(",", ":")).replace("<", "\\u003c")

    def esc(s: str) -> str:
        return (str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))

    subs = {
        "@@TITLE@@": esc(spec["title"]),
        "@@VERSION@@": str(spec.get("slidesmith", "?")),
        "@@SEED@@": str(spec["seed"]),
        "@@THEME@@": spec["theme"],
        "@@FONT_LINKS@@": _font_links(spec),
        "@@C_BG@@": p["bg"], "@@C_INK@@": p["ink"], "@@C_DIM@@": p["dim"], "@@C_ACCENT@@": p["accent"],
        "@@BODY_STACK@@": f'"{f["body"]}", {f["body_fallback"]}',
        "@@DISPLAY_STACK@@": f'"{f["display"]}", {f["display_fallback"]}',
        "@@DISPLAY_WEIGHT@@": str(f["display_weight"]),
        "@@BOOT_TITLE@@": esc(spec["title"]),
        "@@BOOT_SUB@@": esc(f'{spec["theme"]} · seed {spec["seed"]} · {spec["duration"]:.0f}s'),
        "@@SPEC_JSON@@": spec_json,
        "@@ENGINE_JS@@": engine,
    }
    html = template
    for k, v in subs.items():
        html = html.replace(k, v)
    return html


def write_deck(spec: dict, out_dir: str | Path, name: str, base_dir: str | Path = ".") -> dict:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    html_path = out / f"{name}.html"
    spec_path = out / f"{name}.spec.json"
    html = build_html(spec, base_dir)
    html_path.write_text(html, encoding="utf-8")
    public = {k: v for k, v in spec.items()}
    public["slides"] = [{k: v for k, v in s.items() if k != "src_data"} for s in spec["slides"]]
    spec_path.write_text(json.dumps(public, indent=2), encoding="utf-8")
    return {"html": str(html_path), "spec": str(spec_path)}
