"""Registry integrity — a new theme can't reference recipes/fonts/moods that don't exist."""

from slidesmith.palette import RECIPES
from slidesmith.render import FONT_META
from slidesmith.spec import MUSIC_MOODS
from slidesmith.themes import THEMES

VALID_TRANSITIONS = {"crossfade", "wipe", "push", "circle", "blinds", "zoom", "glitch"}
VALID_ENTRANCES = {"rise", "cascade", "tracking", "lines", "type"}
ENGINE_BG_STYLES = {"aurora", "paper", "neon", "bauhaus", "constellation", "terminal",
                    "ribbon", "mono", "comic", "broadcast", "scribble", "blueprint", "tabloid"}


def test_every_theme_is_fully_wired():
    for name, th in THEMES.items():
        assert th["palette"]["recipe"] in RECIPES, name
        assert th["bg"]["style"] in ENGINE_BG_STYLES, name
        assert th["transitions"] and set(th["transitions"]) <= VALID_TRANSITIONS, name
        assert th["entrances"] and set(th["entrances"]) <= VALID_ENTRANCES, name
        assert th["music_moods"] and set(th["music_moods"]) <= set(MUSIC_MOODS), name
        assert th["title_case"] in ("upper", "normal"), name
        for pair in th["fonts"]:
            assert pair["display"] in FONT_META, (name, pair["display"])
            assert pair["body"] in FONT_META, (name, pair["body"])
        lo, hi = th["transition_dur"]
        assert 0.3 <= lo <= hi <= 1.5, name


def test_engine_implements_every_bg_style():
    engine = (__import__("pathlib").Path("slidesmith/engine.js")).read_text(encoding="utf-8")
    for style in {th["bg"]["style"] for th in THEMES.values()}:
        assert f"'{style}'" in engine, f"engine.js has no branch for bg style {style!r}"
