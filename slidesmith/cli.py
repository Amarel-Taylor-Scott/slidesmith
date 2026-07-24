"""slidesmith CLI.

  slidesmith themes                          list visual engines
  slidesmith packs                           list bundled content packs
  slidesmith generate --pack ai_tips         seeded deck → HTML (+spec.json)
  slidesmith generate --content deck.json --theme neon --seed 7
  slidesmith from-images --images shots/     photo folder → Ken Burns recap deck
  slidesmith render --spec out/x.spec.json   re-render a saved spec
  slidesmith record out/deck.html            deck → MP4 (needs playwright)
  slidesmith batch --pack ai_tips --count 5  five unique decks (+--record)
  slidesmith demo                            one deck per theme
  slidesmith gallery --dir out               browsable index of a deck folder
"""

from __future__ import annotations

import argparse
import glob as globmod
import json
import re
import subprocess
import sys
from pathlib import Path

from . import __version__
from .content import auto_deck, list_packs, load_deck, load_pack
from .prng import Rng
from .render import write_deck
from .spec import build_spec, new_seed
from .themes import THEMES

PLAYWRIGHT_VENV = Path("/home/username/code_projects/repos/image_gen_v1/.venv/bin/python")


def _parse_seed(s):
    if s is None or s == "auto":
        return None
    return int(s, 0) & 0xFFFFFFFF


def _theme_arg(s):
    if s in (None, "auto"):
        return None
    if s not in THEMES:
        sys.exit(f"unknown theme {s!r} — have: {', '.join(THEMES)}")
    return s


def _make_deck(args, rng: Rng):
    if getattr(args, "content", None):
        return load_deck(args.content)
    pack = load_pack(getattr(args, "pack", None) or "demo")
    return auto_deck(pack, rng, items=getattr(args, "items", 4), brand=getattr(args, "brand", None))


def _generate_one(args, seed=None, theme=None, quiet=False):
    seed = new_seed() if seed is None else seed
    deck = _make_deck(args, Rng(seed ^ 0x9E3779B9).sub("deck"))
    spec = build_spec(deck, seed=seed, theme=theme,
                      music=not getattr(args, "no_music", False),
                      brand=getattr(args, "brand", None))
    name = args.name if getattr(args, "name", None) else f"{spec['theme']}-{seed}"
    out = write_deck(spec, args.out, name, base_dir=deck.get("_base_dir", "."))
    if not quiet:
        n = len(spec["slides"])
        print(f"✓ {out['html']}")
        print(f"  theme={spec['theme']} seed={seed} slides={n} duration={spec['duration']:.1f}s"
              + (f" brand={spec['brand']}" if spec.get("brand") else ""))
    return out, spec


def cmd_generate(args):
    out, spec = _generate_one(args, seed=_parse_seed(args.seed), theme=_theme_arg(args.theme))
    print(f"  view:   open in a browser (tap to play)")
    print(f"  record: slidesmith record {out['html']}")


IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"}


_CAPTION_NOISE = re.compile(
    r"^(gemini|chatgpt|dalle|midjourney|scripted|branded|cta|chrome|goal|runtime|"
    r"acct\d*|profile\d*|img|image|photo|render|\d+|[0-9a-f]{8,}|\d{8}t?\d*z?)$", re.I)


def _auto_caption(path: Path) -> str:
    """Filename stem → readable caption: drop provider/timestamp/hash noise, prettify."""
    words = []
    for tok in re.split(r"[_\-.]+", path.stem):
        if not tok or _CAPTION_NOISE.fullmatch(tok):
            continue
        words.append(tok)
    text = " ".join(words) or path.stem
    text = text[0].upper() + text[1:]
    return text[:70]


def cmd_from_images(args):
    paths: list[Path] = []
    for pat in args.images:
        p = Path(pat)
        if p.is_dir():
            paths += [f for f in sorted(p.iterdir()) if f.suffix.lower() in IMAGE_EXTS]
        else:
            paths += [Path(x) for x in globmod.glob(pat)]
    paths = [p for p in dict.fromkeys(paths) if p.exists() and p.suffix.lower() in IMAGE_EXTS]
    if not paths:
        sys.exit(f"no images found in {args.images}")
    paths.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    paths = paths[: args.items]

    caps: dict[str, str] = {}
    if args.captions not in ("auto", "none"):
        caps = json.loads(Path(args.captions).read_text(encoding="utf-8"))

    def caption_for(p: Path):
        if args.captions == "none":
            return None
        if caps:
            return caps.get(p.name) or caps.get(str(p))
        return _auto_caption(p)

    title = args.title or "Latest renders"
    slides: list[dict] = [{"kind": "title", "text": title,
                           **({"kicker": args.kicker} if args.kicker else {})}]
    for p in paths:
        s = {"kind": "image", "src": str(p.resolve())}
        c = caption_for(p)
        if c:
            s["caption"] = c
        if args.image_dur:
            s["dur"] = args.image_dur
        slides.append(s)
    slides.append({"kind": "outro", "cta": args.cta})
    deck = {"title": title, "slides": slides, "_base_dir": "."}
    if args.brand:
        deck["brand"] = args.brand

    seed = _parse_seed(args.seed)
    seed = new_seed() if seed is None else seed
    spec = build_spec(deck, seed=seed, theme=_theme_arg(args.theme),
                      music=not args.no_music, brand=args.brand)
    name = args.name or f"recap-{spec['theme']}-{seed}"
    out = write_deck(spec, args.out, name, base_dir=".")
    print(f"✓ {out['html']}")
    print(f"  theme={spec['theme']} seed={seed} images={len(paths)} duration={spec['duration']:.1f}s"
          + (f" brand={spec['brand']}" if spec.get("brand") else ""))
    print(f"  record: slidesmith record {out['html']}")


def cmd_render(args):
    spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
    name = args.name or Path(args.spec).name.replace(".spec.json", "")
    out = write_deck(spec, args.out, name, base_dir=Path(args.spec).parent)
    print(f"✓ {out['html']}  (re-rendered from spec)")


def cmd_batch(args):
    theme = _theme_arg(args.theme)
    made = []
    for i in range(args.count):
        args.name = None
        out, spec = _generate_one(args, seed=None, theme=theme)
        made.append(out["html"])
    if args.record:
        for h in made:
            _record([h, "--mode", args.record_mode, "--size", args.size])


def cmd_demo(args):
    base = _parse_seed(args.seed)
    base = new_seed() if base is None else base
    made = []
    for i, theme in enumerate(THEMES):
        args.name = None
        args.pack = args.pack or "demo"
        out, spec = _generate_one(args, seed=(base + i * 7919) & 0xFFFFFFFF, theme=theme)
        made.append(out["html"])
    if args.record:
        for h in made:
            _record([h, "--mode", "av", "--size", args.size])


def _record(argv):
    try:
        import playwright  # noqa: F401
        from . import record
        record.main(argv)
        return
    except ImportError:
        pass
    if PLAYWRIGHT_VENV.exists():
        script = Path(__file__).parent / "record.py"
        r = subprocess.run([str(PLAYWRIGHT_VENV), str(script), *argv])
        if r.returncode != 0:
            sys.exit(r.returncode)
        return
    sys.exit("✗ playwright not available — install it, or run under a venv that has it")


def cmd_record(args):
    _record(args.rest)


GALLERY_CSS = """
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#101014;color:#e8e8f0;font-family:system-ui,sans-serif;padding:40px 4vw}
  h1{font-size:22px;letter-spacing:.06em;margin-bottom:6px}
  p.sub{color:#8a8a99;font-size:13px;margin-bottom:28px}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:18px}
  a.card{display:block;text-decoration:none;color:inherit;background:#18181f;border-radius:12px;
         overflow:hidden;border:1px solid #26262f;transition:transform .15s ease}
  a.card:hover{transform:translateY(-3px)}
  .thumb{aspect-ratio:9/16;max-height:300px;width:100%;object-fit:cover;display:block}
  .swatch{aspect-ratio:9/10;display:flex;align-items:center;justify-content:center}
  .swatch span{font-size:15px;font-weight:600;letter-spacing:.04em;text-align:center;padding:0 14px}
  .meta{padding:12px 14px}
  .meta .t{font-size:14px;font-weight:600;margin-bottom:4px}
  .meta .m{font-size:11.5px;color:#8a8a99;letter-spacing:.04em}
"""


def cmd_gallery(args):
    root = Path(args.dir)
    specs = sorted(root.glob("*.spec.json"))
    if not specs:
        sys.exit(f"no .spec.json files in {root}/ — generate some decks first")
    cards = []
    esc = lambda s: str(s).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    for sp in specs:
        spec = json.loads(sp.read_text(encoding="utf-8"))
        stem = sp.name.replace(".spec.json", "")
        html = f"{stem}.html"
        if not (root / html).exists():
            continue
        shots = sorted(root.glob(f"{stem}*shot*.png")) or sorted(root.glob(f"{stem}*.png"))
        p = spec["palette"]
        if shots:
            visual = f'<img class="thumb" src="{shots[0].name}" alt="">'
        else:
            visual = (f'<div class="swatch" style="background:linear-gradient(160deg,{p["bg"]},{p["bg2"]})">'
                      f'<span style="color:{p["ink"]}">{esc(spec["title"])}</span></div>')
        meta = f'{spec["theme"]} · seed {spec["seed"]} · {spec["duration"]:.0f}s · {len(spec["slides"])} slides'
        cards.append(
            f'<a class="card" href="{html}">{visual}<div class="meta">'
            f'<div class="t">{esc(spec["title"])}</div>'
            f'<div class="m" style="color:{p["accent"]}">{meta}</div></div></a>')
    out = root / f"{args.name}.html"
    out.write_text(
        "<!DOCTYPE html><html><head><meta charset='utf-8'>"
        f"<title>slidesmith gallery — {esc(root)}</title><style>{GALLERY_CSS}</style></head><body>"
        f"<h1>slidesmith gallery</h1><p class='sub'>{len(cards)} decks · {esc(root)}/ · "
        "tap a card, then tap the deck to play</p>"
        f"<div class='grid'>{''.join(cards)}</div></body></html>",
        encoding="utf-8")
    print(f"✓ {out}  ({len(cards)} decks)")


def cmd_themes(_args):
    for name, th in THEMES.items():
        print(f"{name:14s} {th['label']:20s} — {th['tagline']}")


def cmd_packs(_args):
    for p in list_packs():
        pack = load_pack(p)
        print(f"{p:16s} {pack.get('topic', ''):40s} ({len(pack['items'])} items)")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="slidesmith", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=f"slidesmith {__version__}")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p, out_default="out"):
        p.add_argument("--content", help="deck JSON file (your own content)")
        p.add_argument("--pack", help=f"bundled pack: {', '.join(list_packs()) or 'demo'}")
        p.add_argument("--items", type=int, default=4, help="items sampled from the pack")
        p.add_argument("--theme", default="auto", help=f"auto | {' | '.join(THEMES)}")
        p.add_argument("--brand", help="in-media wordmark + big outro brand")
        p.add_argument("--no-music", action="store_true")
        p.add_argument("--out", default=out_default)
        p.add_argument("--name", help="output base name (default theme-seed)")

    g = sub.add_parser("generate", help="seeded deck → self-contained HTML")
    common(g)
    g.add_argument("--seed", default="auto", help="'auto' or an integer (hex ok)")
    g.set_defaults(fn=cmd_generate)

    fi = sub.add_parser("from-images", help="image folder/globs → Ken Burns recap deck")
    fi.add_argument("--images", nargs="+", required=True, help="dirs, files or globs")
    fi.add_argument("--items", type=int, default=6, help="max images (newest first)")
    fi.add_argument("--captions", default="auto",
                    help="'auto' (from filenames) | 'none' | captions.json ({filename: caption})")
    fi.add_argument("--title")
    fi.add_argument("--kicker")
    fi.add_argument("--cta", default="follow for more")
    fi.add_argument("--image-dur", type=float, default=None, help="seconds per image slide")
    fi.add_argument("--theme", default="auto")
    fi.add_argument("--seed", default="auto")
    fi.add_argument("--brand")
    fi.add_argument("--no-music", action="store_true")
    fi.add_argument("--out", default="out")
    fi.add_argument("--name")
    fi.set_defaults(fn=cmd_from_images)

    r = sub.add_parser("render", help="re-render a saved .spec.json")
    r.add_argument("--spec", required=True)
    r.add_argument("--out", default="out")
    r.add_argument("--name")
    r.set_defaults(fn=cmd_render)

    b = sub.add_parser("batch", help="N unique decks (optionally record each)")
    common(b)
    b.add_argument("--count", type=int, default=5)
    b.add_argument("--record", action="store_true")
    b.add_argument("--record-mode", default="frames", choices=["frames", "av"])
    b.add_argument("--size", default="portrait")
    b.set_defaults(fn=cmd_batch)

    d = sub.add_parser("demo", help="one deck per theme")
    common(d, out_default="out/demo")
    d.add_argument("--seed", default="auto")
    d.add_argument("--record", action="store_true")
    d.add_argument("--size", default="portrait")
    d.set_defaults(fn=cmd_demo)

    rec = sub.add_parser("record", help="deck HTML → MP4 (see record.py --help)")
    rec.add_argument("rest", nargs=argparse.REMAINDER)
    rec.set_defaults(fn=cmd_record)

    ga = sub.add_parser("gallery", help="browsable index.html of every deck in a folder")
    ga.add_argument("--dir", default="out")
    ga.add_argument("--name", default="index")
    ga.set_defaults(fn=cmd_gallery)

    sub.add_parser("themes", help="list visual engines").set_defaults(fn=cmd_themes)
    sub.add_parser("packs", help="list bundled content packs").set_defaults(fn=cmd_packs)

    args = ap.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
