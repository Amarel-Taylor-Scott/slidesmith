"""Seeded palette recipes with a hard legibility guarantee.

Every recipe returns {bg, bg2, ink, dim, accent, accent2, mode} as hex strings.
`ink` vs `bg` is pushed to >= 7:1 WCAG contrast, `dim` to >= 4:1 — text is
always readable no matter what the seed rolled.
"""

from __future__ import annotations

from .prng import Rng


# ---------------------------------------------------------------- color math

def hsl_to_rgb(h: float, s: float, l: float) -> tuple[int, int, int]:
    h = (h % 360.0) / 360.0
    if s <= 0:
        v = round(l * 255)
        return (v, v, v)

    def hue(p, q, t):
        t = t % 1.0
        if t < 1 / 6:
            return p + (q - p) * 6 * t
        if t < 1 / 2:
            return q
        if t < 2 / 3:
            return p + (q - p) * (2 / 3 - t) * 6
        return p

    q = l * (1 + s) if l < 0.5 else l + s - l * s
    p = 2 * l - q
    return tuple(round(255 * hue(p, q, h + off)) for off in (1 / 3, 0, -1 / 3))


def rgb_to_hex(rgb: tuple[int, int, int]) -> str:
    return "#{:02x}{:02x}{:02x}".format(*(max(0, min(255, c)) for c in rgb))


def hex_to_rgb(hx: str) -> tuple[int, int, int]:
    hx = hx.lstrip("#")
    return tuple(int(hx[i : i + 2], 16) for i in (0, 2, 4))


def hsl_hex(h: float, s: float, l: float) -> str:
    return rgb_to_hex(hsl_to_rgb(h, s, l))


def luminance(hx: str) -> float:
    def chan(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (chan(c) for c in hex_to_rgb(hx))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a: str, b: str) -> float:
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def mix(a: str, b: str, t: float) -> str:
    ra, rb = hex_to_rgb(a), hex_to_rgb(b)
    return rgb_to_hex(tuple(round(ra[i] + (rb[i] - ra[i]) * t) for i in range(3)))


def ensure_contrast(fg_hsl: tuple[float, float, float], bg_hex: str, target: float) -> str:
    """Walk the foreground's lightness away from the background until it reads."""
    h, s, l = fg_hsl
    bg_is_dark = luminance(bg_hex) < 0.5
    for _ in range(40):
        fg = hsl_hex(h, s, l)
        if contrast(fg, bg_hex) >= target:
            return fg
        l = min(0.99, l + 0.025) if bg_is_dark else max(0.01, l - 0.025)
        s = max(0.0, s - 0.01)
    return "#ffffff" if bg_is_dark else "#000000"


# ---------------------------------------------------------------- recipes

def _finish(bg, bg2, ink_hsl, accent_hsl, accent2_hsl, mode):
    ink = ensure_contrast(ink_hsl, bg, 7.0)
    dim = ensure_contrast((ink_hsl[0], ink_hsl[1] * 0.8, ink_hsl[2]), mix(bg, bg2, 0.5), 4.0)
    accent = ensure_contrast(accent_hsl, bg, 3.0)
    accent2 = ensure_contrast(accent2_hsl, bg, 3.0)
    return {"bg": bg, "bg2": bg2, "ink": ink, "dim": dim,
            "accent": accent, "accent2": accent2, "mode": mode}


def jewel_dark(rng: Rng, opts: dict) -> dict:
    """Deep saturated darkness with warm/cool luminous accents (aurora, constellation)."""
    h = rng.uniform(*opts.get("bg_hue", (215, 285)))
    bg = hsl_hex(h, rng.uniform(0.42, 0.62), rng.uniform(0.06, 0.11))
    bg2 = hsl_hex(h + rng.uniform(-38, 38), rng.uniform(0.45, 0.65), rng.uniform(0.10, 0.17))
    shift = rng.uniform(*opts.get("accent_shift", (110, 205)))
    a_h = h + shift
    return _finish(
        bg, bg2,
        (h, 0.30, 0.92),
        (a_h, rng.uniform(0.70, 0.95), rng.uniform(0.62, 0.72)),
        (a_h + rng.uniform(28, 70), rng.uniform(0.60, 0.85), rng.uniform(0.60, 0.72)),
        "dark",
    )


def paper_light(rng: Rng, opts: dict) -> dict:
    """Warm stock, dark ink, one deep editorial accent."""
    h = rng.uniform(*opts.get("bg_hue", (34, 52)))
    bg = hsl_hex(h, rng.uniform(0.22, 0.42), rng.uniform(0.90, 0.94))
    bg2 = hsl_hex(h + rng.uniform(-10, 14), rng.uniform(0.22, 0.40), rng.uniform(0.84, 0.89))
    a_h = rng.choice([rng.uniform(2, 20), rng.uniform(200, 235), rng.uniform(140, 165), rng.uniform(330, 352)])
    return _finish(
        bg, bg2,
        (h, 0.28, 0.14),
        (a_h, rng.uniform(0.55, 0.80), rng.uniform(0.34, 0.44)),
        (a_h + rng.uniform(140, 190), rng.uniform(0.45, 0.65), rng.uniform(0.30, 0.42)),
        "light",
    )


def neon_dark(rng: Rng, opts: dict) -> dict:
    """Near-black with an electric complementary pair."""
    h = rng.uniform(200, 290)
    bg = hsl_hex(h, rng.uniform(0.30, 0.55), rng.uniform(0.035, 0.065))
    bg2 = hsl_hex(h + rng.uniform(-25, 25), rng.uniform(0.45, 0.65), rng.uniform(0.08, 0.12))
    a_h = rng.choice([rng.uniform(160, 195), rng.uniform(285, 325), rng.uniform(15, 40)])
    return _finish(
        bg, bg2,
        (h, 0.20, 0.93),
        (a_h, rng.uniform(0.92, 1.0), rng.uniform(0.58, 0.66)),
        (a_h + rng.uniform(140, 200), rng.uniform(0.85, 1.0), rng.uniform(0.58, 0.68)),
        "dark",
    )


def primary_light(rng: Rng, opts: dict) -> dict:
    """Gallery-white field, bold flat primaries (bauhaus)."""
    bg_h = rng.uniform(38, 50)
    bg = hsl_hex(bg_h, rng.uniform(0.14, 0.30), rng.uniform(0.91, 0.95))
    bg2 = hsl_hex(bg_h, rng.uniform(0.14, 0.28), rng.uniform(0.86, 0.90))
    a_h = rng.choice([rng.uniform(0, 14), rng.uniform(214, 236), rng.uniform(38, 48)])
    b_h = {0: 222, 1: 6, 2: 224}[int(rng.random() * 3) % 3] + rng.uniform(-8, 8)
    return _finish(
        bg, bg2,
        (bg_h, 0.22, 0.13),
        (a_h, rng.uniform(0.72, 0.92), rng.uniform(0.42, 0.52)),
        (b_h, rng.uniform(0.62, 0.85), rng.uniform(0.38, 0.50)),
        "light",
    )


def phosphor_dark(rng: Rng, opts: dict) -> dict:
    """CRT black with a single phosphor hue (terminal)."""
    a_h = rng.choice([rng.uniform(95, 145), rng.uniform(32, 48), rng.uniform(165, 185)])
    bg = hsl_hex(a_h, rng.uniform(0.25, 0.45), rng.uniform(0.035, 0.055))
    bg2 = hsl_hex(a_h, rng.uniform(0.30, 0.50), rng.uniform(0.07, 0.10))
    return _finish(
        bg, bg2,
        (a_h, 0.45, 0.85),
        (a_h, rng.uniform(0.80, 0.95), rng.uniform(0.58, 0.68)),
        (a_h + rng.uniform(-18, 18), rng.uniform(0.55, 0.75), rng.uniform(0.72, 0.82)),
        "dark",
    )


def mono_light(rng: Rng, opts: dict) -> dict:
    """Near-neutral gallery white, near-black ink, one vivid accent (mono)."""
    h = rng.uniform(0, 360)
    bg = hsl_hex(h, rng.uniform(0.02, 0.07), rng.uniform(0.94, 0.965))
    bg2 = hsl_hex(h, rng.uniform(0.02, 0.07), rng.uniform(0.88, 0.91))
    a_h = rng.choice([rng.uniform(2, 18), rng.uniform(210, 240), rng.uniform(150, 170),
                      rng.uniform(268, 292), rng.uniform(330, 350)])
    return _finish(
        bg, bg2,
        (h, 0.06, 0.10),
        (a_h, rng.uniform(0.82, 1.0), rng.uniform(0.44, 0.54)),
        (a_h + rng.uniform(160, 200), rng.uniform(0.55, 0.75), rng.uniform(0.36, 0.48)),
        "light",
    )


def pop_bold(rng: Rng, opts: dict) -> dict:
    """Comic-book cream with loud flat primaries and heavy ink (comic)."""
    h = rng.uniform(42, 54)
    bg = hsl_hex(h, rng.uniform(0.45, 0.75), rng.uniform(0.88, 0.93))
    bg2 = hsl_hex(h - rng.uniform(4, 12), rng.uniform(0.5, 0.8), rng.uniform(0.80, 0.86))
    a_h = rng.choice([rng.uniform(0, 12), rng.uniform(215, 235), rng.uniform(325, 345), rng.uniform(150, 168)])
    return _finish(
        bg, bg2,
        (h, 0.30, 0.10),
        (a_h, rng.uniform(0.80, 0.98), rng.uniform(0.44, 0.54)),
        (a_h + rng.uniform(150, 200), rng.uniform(0.70, 0.92), rng.uniform(0.40, 0.52)),
        "light",
    )


def studio_dark(rng: Rng, opts: dict) -> dict:
    """News-desk navy with a breaking-red or gold accent (broadcast)."""
    h = rng.uniform(214, 236)
    bg = hsl_hex(h, rng.uniform(0.50, 0.70), rng.uniform(0.08, 0.12))
    bg2 = hsl_hex(h - rng.uniform(2, 14), rng.uniform(0.55, 0.75), rng.uniform(0.15, 0.20))
    a_h = rng.choice([rng.uniform(350, 360), rng.uniform(0, 6), rng.uniform(38, 48)])
    return _finish(
        bg, bg2,
        (h, 0.22, 0.93),
        (a_h, rng.uniform(0.80, 0.95), rng.uniform(0.52, 0.60)),
        (rng.uniform(198, 214), rng.uniform(0.75, 0.95), rng.uniform(0.56, 0.66)),
        "dark",
    )


def notebook_light(rng: Rng, opts: dict) -> dict:
    """Ruled-paper white, graphite ink, one marker color (scribble)."""
    h = rng.uniform(38, 220)
    bg = hsl_hex(h, rng.uniform(0.03, 0.10), rng.uniform(0.93, 0.96))
    bg2 = hsl_hex(h, rng.uniform(0.05, 0.12), rng.uniform(0.87, 0.90))
    a_h = rng.choice([rng.uniform(4, 20), rng.uniform(210, 235), rng.uniform(262, 288), rng.uniform(140, 162)])
    return _finish(
        bg, bg2,
        (222, 0.14, 0.16),
        (a_h, rng.uniform(0.65, 0.90), rng.uniform(0.42, 0.52)),
        (rng.uniform(200, 220), rng.uniform(0.45, 0.70), rng.uniform(0.55, 0.68)),
        "light",
    )


def blueprint_dark(rng: Rng, opts: dict) -> dict:
    """Drafting-table blue, chalk-white line work, cyan + amber markups (blueprint)."""
    h = rng.uniform(208, 226)
    bg = hsl_hex(h, rng.uniform(0.45, 0.62), rng.uniform(0.10, 0.14))
    bg2 = hsl_hex(h + rng.uniform(-8, 10), rng.uniform(0.48, 0.66), rng.uniform(0.16, 0.21))
    a_h = rng.uniform(185, 200)
    return _finish(
        bg, bg2,
        (h, 0.25, 0.93),
        (a_h, rng.uniform(0.70, 0.92), rng.uniform(0.60, 0.70)),
        (rng.uniform(34, 48), rng.uniform(0.75, 0.95), rng.uniform(0.60, 0.70)),
        "dark",
    )


def newsprint_light(rng: Rng, opts: dict) -> dict:
    """Cold-press newsprint, heavy ink, tabloid red + press blue (tabloid)."""
    h = rng.uniform(38, 52)
    bg = hsl_hex(h, rng.uniform(0.08, 0.18), rng.uniform(0.90, 0.94))
    bg2 = hsl_hex(h, rng.uniform(0.10, 0.20), rng.uniform(0.83, 0.87))
    a_h = rng.choice([rng.uniform(352, 360), rng.uniform(0, 8)])
    return _finish(
        bg, bg2,
        (h, 0.15, 0.09),
        (a_h, rng.uniform(0.72, 0.92), rng.uniform(0.40, 0.48)),
        (rng.uniform(214, 232), rng.uniform(0.55, 0.80), rng.uniform(0.34, 0.44)),
        "light",
    )


RECIPES = {
    "jewel_dark": jewel_dark,
    "paper_light": paper_light,
    "neon_dark": neon_dark,
    "primary_light": primary_light,
    "phosphor_dark": phosphor_dark,
    "mono_light": mono_light,
    "pop_bold": pop_bold,
    "studio_dark": studio_dark,
    "notebook_light": notebook_light,
    "blueprint_dark": blueprint_dark,
    "newsprint_light": newsprint_light,
}


def build_palette(palette_opts: dict, rng: Rng) -> dict:
    recipe = RECIPES[palette_opts["recipe"]]
    return recipe(rng, palette_opts)
