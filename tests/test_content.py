import pytest

from slidesmith.content import auto_deck, list_packs, load_pack, validate_deck
from slidesmith.prng import Rng

GOOD = {
    "title": "T",
    "slides": [
        {"kind": "title", "text": "Hello"},
        {"kind": "text", "heading": "H", "body": "B"},
        {"kind": "list", "items": ["a", "b"]},
        {"kind": "quote", "text": "Q", "attribution": "A"},
        {"kind": "stat", "value": 42, "suffix": "%", "label": "L"},
        {"kind": "chart", "symbol": "SIM", "label": "replay"},
        {"kind": "outro", "cta": "follow"},
    ],
}


def test_valid_deck_passes():
    assert validate_deck(GOOD) == []


def test_bad_decks_are_caught():
    assert validate_deck({"title": "x", "slides": [{"kind": "nope"}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "text"}]})          # missing heading
    assert validate_deck({"title": "x", "slides": [{"kind": "title", "text": "t", "zzz": 1}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "list", "items": []}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "list", "items": list("abcdefgh")}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "stat", "value": "9", "label": "l"}]})
    assert validate_deck({"title": "", "slides": [{"kind": "outro"}]})
    assert validate_deck({"title": "x", "slides": []})


def test_meme_and_headline_validation():
    ok = {"title": "x", "slides": [
        {"kind": "meme", "top": "AI in movies:", "bottom": "uprising"},
        {"kind": "meme", "bottom": "just the punchline"},
        {"kind": "headline", "tag": "1997", "text": "Deep Blue wins", "source": "IBM"},
        {"kind": "headline", "text": "tagless headline"},
    ]}
    assert validate_deck(ok) == []
    assert validate_deck({"title": "x", "slides": [{"kind": "meme"}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "headline"}]})


def test_ticker_passthrough():
    from slidesmith.spec import build_spec
    deck = {"title": "t", "ticker": ["a", "b"],
            "slides": [{"kind": "headline", "text": "H one"}, {"kind": "outro"}]}
    spec = build_spec(deck, seed=1, theme="broadcast")
    assert spec["ticker"] == ["a", "b"]
    auto = build_spec({"title": "t", "slides": [{"kind": "headline", "text": "H one"},
                                                {"kind": "outro"}]}, seed=1, theme="broadcast")
    assert auto["ticker"] == ["H one"]


def test_chart_slide_validation():
    ok = {"title": "x", "slides": [
        {"kind": "chart"},
        {"kind": "chart", "series": [1, 2, 3, 4, 5, 6, 7, 8.5], "symbol": "SPY", "candles": True},
    ]}
    assert validate_deck(ok) == []
    assert validate_deck({"title": "x", "slides": [{"kind": "chart", "series": [1, 2, 3]}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "chart", "series": ["a"] * 9}]})
    assert validate_deck({"title": "x", "slides": [{"kind": "chart", "candles": "yes"}]})


def test_builtin_packs_load_and_assemble():
    packs = list_packs()
    assert {"demo", "ai_tips", "luxe_prompting", "quotes"} <= set(packs)
    for name in packs:
        pack = load_pack(name)
        for seed in range(6):
            deck = auto_deck(pack, Rng(seed), items=4)
            assert validate_deck(deck) == [], (name, seed)
            assert deck["slides"][0]["kind"] == "title"
            assert deck["slides"][-1]["kind"] == "outro"


def test_auto_deck_brand_override():
    deck = auto_deck(load_pack("demo"), Rng(1), brand="MyBrand")
    assert deck["brand"] == "MyBrand"
    branded = auto_deck(load_pack("luxe_prompting"), Rng(1))
    assert branded["brand"] == "LuxePrompting"


def test_unknown_pack_raises():
    with pytest.raises(FileNotFoundError):
        load_pack("does_not_exist")
