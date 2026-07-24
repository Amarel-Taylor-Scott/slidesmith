import re
import struct
import zlib

import pytest

from slidesmith.render import build_html, write_deck
from slidesmith.spec import build_spec
from tests.test_content import GOOD


def tiny_png(path, w=4, h=4, rgb=(200, 60, 120)):
    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    path.write_bytes(b"\x89PNG\r\n\x1a\n"
                     + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw))
                     + chunk(b"IEND", b""))


def test_html_is_selfcontained_except_google_fonts():
    spec = build_spec(GOOD, seed=42, theme="aurora")
    html = build_html(spec)
    assert "@@" not in html
    assert "window.SPEC" in html and '"seed":42' in html
    assert "__READY__" in html and "__tick" in html and "__DURATION__" in html
    urls = re.findall(r'https?://[^\s"\'<>)]+', html)
    for u in urls:
        assert u.startswith("https://fonts.g"), f"unexpected external ref: {u}"


def test_every_theme_renders():
    for theme in ("aurora", "editorial", "neon", "bauhaus", "constellation", "terminal"):
        html = build_html(build_spec(GOOD, seed=9, theme=theme))
        assert "@@" not in html and "window.SPEC" in html


def test_script_injection_is_escaped():
    evil = {"title": "</script><script>alert(1)</script>",
            "slides": [{"kind": "title", "text": "</script>x"}]}
    html = build_html(build_spec(evil, seed=1, theme="neon"))
    assert html.count("<script") == html.count("</script>")
    assert "</script><script>alert(1)" not in html


def test_image_embedding(tmp_path):
    img = tmp_path / "pic.png"
    tiny_png(img)
    deck = {"title": "t", "slides": [
        {"kind": "image", "src": "pic.png", "caption": "hello"},
        {"kind": "outro"}]}
    spec = build_spec(deck, seed=2, theme="editorial")
    html = build_html(spec, base_dir=tmp_path)
    assert "data:image/png;base64," in html


def test_missing_image_raises(tmp_path):
    deck = {"title": "t", "slides": [{"kind": "image", "src": "gone.png"}]}
    spec = build_spec(deck, seed=2, theme="editorial")
    with pytest.raises(FileNotFoundError):
        build_html(spec, base_dir=tmp_path)


def test_write_deck_outputs(tmp_path):
    spec = build_spec(GOOD, seed=7, theme="terminal")
    out = write_deck(spec, tmp_path, "mydeck")
    html = (tmp_path / "mydeck.html").read_text()
    saved = (tmp_path / "mydeck.spec.json").read_text()
    assert out["html"].endswith("mydeck.html")
    assert "window.SPEC" in html
    assert '"theme": "terminal"' in saved
    assert "src_data" not in saved
