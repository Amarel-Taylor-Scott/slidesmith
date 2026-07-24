import json

from slidesmith import cli


def test_generate_writes_deck(tmp_path, capsys):
    cli.main(["generate", "--pack", "demo", "--seed", "42", "--theme", "aurora",
              "--out", str(tmp_path)])
    out = capsys.readouterr().out
    assert "theme=aurora seed=42" in out
    html = tmp_path / "aurora-42.html"
    spec = tmp_path / "aurora-42.spec.json"
    assert html.exists() and spec.exists()
    assert json.loads(spec.read_text())["seed"] == 42


def test_generate_same_seed_same_html(tmp_path):
    cli.main(["generate", "--pack", "quotes", "--seed", "7", "--theme", "editorial",
              "--out", str(tmp_path / "a")])
    cli.main(["generate", "--pack", "quotes", "--seed", "7", "--theme", "editorial",
              "--out", str(tmp_path / "b")])
    a = (tmp_path / "a" / "editorial-7.html").read_text()
    b = (tmp_path / "b" / "editorial-7.html").read_text()
    assert a == b


def test_render_from_saved_spec(tmp_path):
    cli.main(["generate", "--pack", "demo", "--seed", "9", "--theme", "neon",
              "--out", str(tmp_path)])
    cli.main(["render", "--spec", str(tmp_path / "neon-9.spec.json"),
              "--out", str(tmp_path / "re")])
    assert (tmp_path / "re" / "neon-9.html").exists()


def test_themes_and_packs_listings(capsys):
    cli.main(["themes"])
    out = capsys.readouterr().out
    assert "aurora" in out and "terminal" in out
    cli.main(["packs"])
    out = capsys.readouterr().out
    assert "ai_tips" in out and "demo" in out


def test_batch_generates_n(tmp_path):
    cli.main(["batch", "--pack", "ai_tips", "--count", "3", "--out", str(tmp_path)])
    assert len(list(tmp_path.glob("*.html"))) == 3


def test_from_images_builds_kenburns_deck(tmp_path, capsys):
    from tests.test_render import tiny_png
    for i, name in enumerate(["a_luminous_studio_01.png", "b_neon_alley_02.png", "c_calm_sea_03.png"]):
        tiny_png(tmp_path / name, rgb=(40 * i + 60, 90, 150))
    caps = tmp_path / "caps.json"
    caps.write_text('{"b_neon_alley_02.png": "A neon alley at dusk"}')
    cli.main(["from-images", "--images", str(tmp_path), "--captions", str(caps),
              "--title", "Recap", "--seed", "5", "--theme", "editorial",
              "--brand", "MyBrand", "--out", str(tmp_path / "o"), "--name", "recap"])
    out = capsys.readouterr().out
    assert "images=3" in out
    html = (tmp_path / "o" / "recap.html").read_text()
    assert html.count("data:image/png;base64,") == 3
    spec = json.loads((tmp_path / "o" / "recap.spec.json").read_text())
    kinds = [s["kind"] for s in spec["slides"]]
    assert kinds[0] == "title" and kinds[-1] == "outro"
    assert kinds.count("image") == 3
    assert spec["brand"] == "MyBrand"
    caps_used = [s.get("caption") for s in spec["slides"] if s["kind"] == "image"]
    assert "A neon alley at dusk" in caps_used


def test_from_images_auto_captions(tmp_path):
    from tests.test_render import tiny_png
    tiny_png(tmp_path / "gemini__acct6_20260529_231541_an_elegant_dashboard.png")
    cli.main(["from-images", "--images", str(tmp_path), "--seed", "3",
              "--theme", "mono", "--out", str(tmp_path / "o"), "--name", "d"])
    spec = json.loads((tmp_path / "o" / "d.spec.json").read_text())
    img = [s for s in spec["slides"] if s["kind"] == "image"][0]
    assert "elegant" in img["caption"].lower()
    assert "20260529" not in img["caption"]


def test_gallery_indexes_decks(tmp_path, capsys):
    cli.main(["generate", "--pack", "demo", "--seed", "1", "--theme", "mono", "--out", str(tmp_path)])
    cli.main(["generate", "--pack", "demo", "--seed", "2", "--theme", "ribbon", "--out", str(tmp_path)])
    cli.main(["gallery", "--dir", str(tmp_path)])
    index = (tmp_path / "index.html").read_text()
    assert "mono-1.html" in index and "ribbon-2.html" in index
    assert "slidesmith gallery" in index
