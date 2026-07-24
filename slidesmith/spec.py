"""Deck + seed + theme → the full deterministic spec the JS engine renders.

The spec is the single source of truth: palette, fonts, per-slide durations,
entrances, the transition sequence, background field parameters and the music
plan all live here. Same spec → same video, frame for frame.
"""

from __future__ import annotations

import os

from . import __version__
from .content import validate_deck, word_count
from .palette import build_palette
from .prng import Rng
from .themes import THEMES

MUSIC_MOODS = {
    #            tempo        mode intervals            density   character
    "ambient":   {"tempo": (64, 76),  "modes": [[0, 3, 5, 7, 10], [0, 2, 3, 5, 7, 9, 10]], "density": (0.25, 0.45)},
    "warm":      {"tempo": (72, 84),  "modes": [[0, 2, 4, 7, 9]],                          "density": (0.35, 0.55)},
    "soft":      {"tempo": (64, 76),  "modes": [[0, 2, 4, 7, 9], [0, 2, 4, 7, 11]],        "density": (0.25, 0.40)},
    "darksynth": {"tempo": (84, 98),  "modes": [[0, 2, 3, 5, 7, 8, 10]],                   "density": (0.45, 0.65)},
    "playful":   {"tempo": (90, 104), "modes": [[0, 2, 4, 7, 9]],                          "density": (0.50, 0.70)},
    "spacey":    {"tempo": (58, 70),  "modes": [[0, 2, 5, 7, 10]],                         "density": (0.15, 0.35)},
    "techy":     {"tempo": (80, 94),  "modes": [[0, 3, 5, 7, 10]],                         "density": (0.40, 0.60)},
}


def new_seed() -> int:
    return int.from_bytes(os.urandom(4), "big")


def slide_duration(slide: dict) -> float:
    kind = slide["kind"]
    if "dur" in slide:
        return max(1.5, min(15.0, float(slide["dur"])))
    if kind == "title":
        return 3.4
    if kind == "text":
        words = word_count(slide.get("heading", "")) + word_count(slide.get("body", ""))
        return max(3.2, min(6.5, 2.6 + words * 0.22))
    if kind == "quote":
        words = word_count(slide.get("text", ""))
        return max(3.6, min(7.0, 3.0 + words * 0.24))
    if kind == "list":
        return max(4.0, min(9.5, 2.6 + 1.1 * len(slide.get("items", []))))
    if kind == "stat":
        return 3.8
    if kind == "image":
        return 4.2 + 0.15 * word_count(slide.get("caption", ""))
    if kind == "chart":
        return max(4.6, min(7.5, 5.4 + 0.14 * word_count(slide.get("label", ""))))
    if kind == "meme":
        words = word_count(slide.get("top", "")) + word_count(slide.get("bottom", ""))
        return max(2.8, min(5.0, 2.6 + words * 0.16))
    if kind == "headline":
        words = word_count(slide.get("text", ""))
        return max(3.2, min(6.0, 2.8 + words * 0.20))
    if kind == "outro":
        return 3.6
    return 4.0


def _sample(rng: Rng, rng_range) -> float:
    lo, hi = rng_range
    return rng.uniform(lo, hi)


def _bg_params(theme: dict, rng: Rng) -> dict:
    src = theme["bg"]
    out = {"style": src["style"], "vignette": src.get("vignette", 0.3)}
    for key, val in src.items():
        if key in ("style", "vignette"):
            continue
        if isinstance(val, tuple):
            if all(isinstance(v, int) for v in val):
                out[key] = rng.rand_int(val[0], val[1])
            else:
                out[key] = round(_sample(rng, val), 4)
        else:
            out[key] = val
    return out


def _music_params(theme: dict, rng: Rng) -> dict:
    mood = rng.choice(theme["music_moods"])
    m = MUSIC_MOODS[mood]
    return {
        "mood": mood,
        "root": rng.rand_int(43, 55),                      # MIDI: G2..G3 region
        "mode": rng.choice(m["modes"]),
        "tempo": rng.rand_int(*m["tempo"]),
        "density": round(_sample(rng, m["density"]), 3),
        "seed": rng.rand_int(1, 2**31 - 1),
        "enabled": True,
    }


def build_spec(deck: dict, seed: int | None = None, theme: str | None = None,
               music: bool = True, brand: str | None = None) -> dict:
    errors = validate_deck(deck)
    if errors:
        raise ValueError("invalid deck:\n  " + "\n  ".join(errors))

    seed = new_seed() if seed is None else int(seed) & 0xFFFFFFFF
    rng = Rng(seed)

    theme_name = theme or rng.sub("theme").choice(list(THEMES))
    if theme_name not in THEMES:
        raise ValueError(f"unknown theme {theme_name!r} (have: {', '.join(THEMES)})")
    th = THEMES[theme_name]

    brand = brand or deck.get("brand")
    slides = [dict(s) for s in deck["slides"]]
    if brand and not any(s["kind"] == "outro" for s in slides):
        slides.append({"kind": "outro", "cta": "follow for more"})

    r_flow = rng.sub("flow")
    tr_dur = round(_sample(rng.sub("trdur"), th["transition_dur"]), 3)
    prev_tr = None
    for i, s in enumerate(slides):
        s["dur"] = round(slide_duration(s), 3)
        pool = th["entrances"]
        s["entrance"] = pool[0] if s["kind"] in ("title", "outro") else r_flow.choice(pool)
        if i < len(slides) - 1:
            options = [t for t in th["transitions"] if t != prev_tr] or th["transitions"]
            tr = r_flow.choice(options)
            prev_tr = tr
            s["transition"] = {"type": tr, "dur": tr_dur,
                              "v1": round(r_flow.random(), 4), "v2": round(r_flow.random(), 4)}

    duration = round(sum(s["dur"] for s in slides), 3)

    ticker = deck.get("ticker") or [s["text"] for s in slides if s["kind"] == "headline"]

    return {
        "ticker": [str(t) for t in ticker][:12] if ticker else [],
        "slidesmith": __version__,
        "seed": seed,
        "theme": theme_name,
        "title": deck["title"],
        "brand": brand,
        "palette": build_palette(th["palette"], rng.sub("palette")),
        "fonts": {**rng.sub("fonts").choice(th["fonts"]), "title_case": th["title_case"]},
        "motion": {
            "stagger": round(rng.sub("motion").uniform(0.05, 0.09), 4),
            "entrance_dur": round(rng.sub("motion2").uniform(0.55, 0.75), 3),
        },
        "bg": _bg_params(th, rng.sub("bg")),
        "music": _music_params(th, rng.sub("music")) if music else {"enabled": False},
        "slides": slides,
        "duration": duration,
    }
