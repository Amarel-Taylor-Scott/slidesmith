import re

from slidesmith.palette import build_palette, contrast
from slidesmith.prng import Rng
from slidesmith.themes import THEMES

HEX = re.compile(r"^#[0-9a-f]{6}$")


def test_every_theme_every_seed_is_legible():
    for name, th in THEMES.items():
        for seed in range(40):
            p = build_palette(th["palette"], Rng(seed))
            for key in ("bg", "bg2", "ink", "dim", "accent", "accent2"):
                assert HEX.match(p[key]), (name, seed, key, p[key])
            assert contrast(p["ink"], p["bg"]) >= 6.5, (name, seed, p)
            assert contrast(p["dim"], p["bg"]) >= 3.4, (name, seed, p)
            assert contrast(p["accent"], p["bg"]) >= 2.6, (name, seed, p)
            assert p["mode"] in ("dark", "light")


def test_palette_is_deterministic():
    th = THEMES["aurora"]["palette"]
    assert build_palette(th, Rng(5)) == build_palette(th, Rng(5))


def test_palettes_vary_across_seeds():
    th = THEMES["aurora"]["palette"]
    seen = {build_palette(th, Rng(s))["accent"] for s in range(12)}
    assert len(seen) > 6
