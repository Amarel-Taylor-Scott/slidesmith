import json

import pytest

from slidesmith.spec import build_spec
from slidesmith.themes import THEMES
from tests.test_content import GOOD


def test_deterministic_for_seed():
    a = build_spec(GOOD, seed=42, theme="aurora")
    b = build_spec(GOOD, seed=42, theme="aurora")
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def test_seeds_change_the_design():
    specs = [build_spec(GOOD, seed=s, theme="aurora") for s in range(6)]
    assert len({s["palette"]["accent"] for s in specs}) > 3
    assert len({json.dumps(s["music"]) for s in specs}) > 3


def test_auto_theme_is_seeded_and_valid():
    t1 = build_spec(GOOD, seed=1)["theme"]
    assert t1 in THEMES
    assert build_spec(GOOD, seed=1)["theme"] == t1
    themes = {build_spec(GOOD, seed=s)["theme"] for s in range(40)}
    assert len(themes) >= 4  # the picker actually spreads across themes


def test_transitions_come_from_the_theme():
    for theme in THEMES:
        spec = build_spec(GOOD, seed=7, theme=theme)
        allowed = set(THEMES[theme]["transitions"])
        slides = spec["slides"]
        assert "transition" not in slides[-1]
        prev = None
        for s in slides[:-1]:
            tr = s["transition"]["type"]
            assert tr in allowed, (theme, tr)
            if len(allowed) > 1:
                assert tr != prev
            prev = tr


def test_durations_and_total():
    spec = build_spec(GOOD, seed=3, theme="editorial")
    total = sum(s["dur"] for s in spec["slides"])
    assert spec["duration"] == pytest.approx(total, abs=0.01)
    assert all(1.4 < s["dur"] < 16 for s in spec["slides"])
    assert 10 < spec["duration"] < 90


def test_chart_slide_gets_reasonable_duration():
    spec = build_spec(GOOD, seed=4, theme="neon")
    chart = [s for s in spec["slides"] if s["kind"] == "chart"][0]
    assert 4.6 <= chart["dur"] <= 7.5


def test_brand_appends_outro_when_missing():
    deck = {"title": "t", "slides": [{"kind": "title", "text": "hi"}]}
    spec = build_spec(deck, seed=5, theme="neon", brand="Brand")
    assert spec["slides"][-1]["kind"] == "outro"
    assert spec["brand"] == "Brand"


def test_music_can_be_disabled_and_unknown_theme_raises():
    assert build_spec(GOOD, seed=1, theme="aurora", music=False)["music"] == {"enabled": False}
    with pytest.raises(ValueError):
        build_spec(GOOD, seed=1, theme="nope")
    with pytest.raises(ValueError):
        build_spec({"title": "x", "slides": [{"kind": "bad"}]}, seed=1)
