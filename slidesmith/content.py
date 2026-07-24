"""Content model: decks, validation, packs, and seeded auto-assembly.

A *deck* is what gets rendered: {"title", "slides": [...], "brand"?}.
A *pack* is a content pool (hooks / items / stats / outros) that `auto_deck`
samples into a deck — so one pack yields many distinct decks.
"""

from __future__ import annotations

import json
from pathlib import Path

from .prng import Rng

PACKS_DIR = Path(__file__).parent / "packs"

KIND_FIELDS = {
    "title": {"req": ["text"], "opt": ["kicker"]},
    "text": {"req": ["heading"], "opt": ["body", "kicker"]},
    "quote": {"req": ["text"], "opt": ["attribution"]},
    "list": {"req": ["items"], "opt": ["heading"]},
    "stat": {"req": ["value", "label"], "opt": ["prefix", "suffix"]},
    "image": {"req": ["src"], "opt": ["caption", "heading"]},
    "chart": {"req": [], "opt": ["symbol", "label", "series", "candles", "prefix"]},
    "meme": {"req": [], "opt": ["top", "bottom", "src"]},
    "headline": {"req": ["text"], "opt": ["tag", "source"]},
    "outro": {"req": [], "opt": ["text", "cta"]},
}


def validate_deck(deck: dict) -> list[str]:
    errors = []
    if not isinstance(deck, dict):
        return ["deck must be a JSON object"]
    if not isinstance(deck.get("title"), str) or not deck.get("title", "").strip():
        errors.append("deck.title must be a non-empty string")
    slides = deck.get("slides")
    if not isinstance(slides, list) or not slides:
        return errors + ["deck.slides must be a non-empty list"]
    for i, s in enumerate(slides):
        where = f"slides[{i}]"
        if not isinstance(s, dict):
            errors.append(f"{where} must be an object")
            continue
        kind = s.get("kind")
        if kind not in KIND_FIELDS:
            errors.append(f"{where}.kind {kind!r} not one of {sorted(KIND_FIELDS)}")
            continue
        spec = KIND_FIELDS[kind]
        for f in spec["req"]:
            if f not in s:
                errors.append(f"{where} ({kind}) missing required field {f!r}")
        for f in s:
            if f not in ("kind", "dur") and f not in spec["req"] + spec["opt"]:
                errors.append(f"{where} ({kind}) has unknown field {f!r}")
        if kind == "list":
            items = s.get("items")
            if not isinstance(items, list) or not items or not all(isinstance(x, str) and x.strip() for x in items):
                errors.append(f"{where} items must be a non-empty list of strings")
            elif len(items) > 7:
                errors.append(f"{where} has {len(items)} items — 7 max fits on screen")
        if kind == "stat" and not isinstance(s.get("value"), (int, float)):
            errors.append(f"{where} value must be a number")
        if kind == "chart":
            series = s.get("series")
            if series is not None:
                if (not isinstance(series, list) or len(series) < 8
                        or not all(isinstance(v, (int, float)) for v in series)):
                    errors.append(f"{where} series must be a list of >=8 numbers (or omitted for a seeded replay)")
            if "candles" in s and not isinstance(s["candles"], bool):
                errors.append(f"{where} candles must be true/false")
        if kind == "meme" and not (s.get("top") or s.get("bottom")):
            errors.append(f"{where} meme needs 'top' text, 'bottom' text, or both")
    return errors


def load_deck(path: str | Path) -> dict:
    path = Path(path)
    deck = json.loads(path.read_text(encoding="utf-8"))
    errors = validate_deck(deck)
    if errors:
        raise ValueError(f"invalid deck {path.name}:\n  " + "\n  ".join(errors))
    deck["_base_dir"] = str(path.parent)
    return deck


# ---------------------------------------------------------------- packs

def list_packs() -> list[str]:
    return sorted(p.stem for p in PACKS_DIR.glob("*.json"))


def load_pack(name_or_path: str | Path) -> dict:
    p = Path(name_or_path)
    if not p.suffix:
        p = PACKS_DIR / f"{name_or_path}.json"
    if not p.exists():
        raise FileNotFoundError(
            f"pack {name_or_path!r} not found (built-ins: {', '.join(list_packs())})")
    pack = json.loads(p.read_text(encoding="utf-8"))
    for key in ("hooks", "items", "outros"):
        if not pack.get(key):
            raise ValueError(f"pack {p.name} missing non-empty {key!r}")
    pack["_base_dir"] = str(p.parent)
    return pack


def auto_deck(pack: dict, rng: Rng, items: int = 4, brand: str | None = None) -> dict:
    """Sample a pack into a deck: hook → content items (+maybe a stat) → outro."""
    hook = rng.choice(pack["hooks"])
    body = rng.sample(pack["items"], min(items, len(pack["items"])))
    slides = [dict(hook)] if isinstance(hook, dict) else [{"kind": "title", "text": hook}]
    slides += [dict(s) for s in body]
    stats = pack.get("stats") or []
    if stats and rng.chance(0.65):
        pos = 1 + rng.rand_int(0, max(0, len(slides) - 1))
        slides.insert(min(pos, len(slides)), dict(rng.choice(stats)))
    slides.append(dict(rng.choice(pack["outros"])))
    deck = {"title": slides[0].get("text") or pack.get("topic", "Untitled"),
            "slides": slides,
            "_base_dir": pack.get("_base_dir", ".")}
    if pack.get("ticker"):
        deck["ticker"] = list(pack["ticker"])
    b = brand or pack.get("brand")
    if b:
        deck["brand"] = b
    errors = validate_deck(deck)
    if errors:
        raise ValueError("pack produced an invalid deck:\n  " + "\n  ".join(errors))
    return deck


def word_count(text: str) -> int:
    return len([w for w in text.split() if w.strip()])
