# CLAUDE.md — agent notes for slidesmith

Purpose: seeded generative slideshow decks → one self-contained HTML each →
social MP4 via the bundled recorder. Sibling of `../web_animation` (shares its
scene contract and recording technique — read that repo's CLAUDE.md for the
recording war stories; they all apply here).

## Hard conventions

- **Everything visible is drawn on the single `<canvas>`** — text, badges,
  brand, grain. DOM is only boot/HUD chrome, which `?hud=0` hides and canvas
  capture never sees. Never put content in DOM.
- The generated HTML honors the harness contract: `?autostart/?seed/?hud/
  ?brand/?fixedstep/?loop/?music/?t/?slide`, `__start/__READY__/__FATAL__/
  __tick/__seek/__DURATION__`. Don't break it — both this repo's `record.py`
  and web_animation's recorders drive these files.
- All motion is a **pure function of t** (no dt-integration state) so seeks
  are exact and fixedstep is deterministic. Keep it that way when adding
  backgrounds/transitions.
- Spec is the single source of truth, built in Python (`spec.py`) with
  sub-seeded streams (`rng.sub("label")`) so adding a sampled parameter never
  reshuffles existing choices. JS derives per-frame detail with the same
  mulberry32 (bit-parity tested in `tests/test_prng.py`).
- Palettes must keep the contrast floors (`tests/test_palette.py`): ink ≥ 6.5:1,
  dim ≥ 3.4:1 against bg for EVERY seed. New recipes go through `_finish()`.
- `render.py` embeds images as data URIs and escapes every `<` in the spec
  JSON as the six-char sequence backslash-u003c (blocks script breakout). The only allowed external URL in output HTML is Google Fonts
  (enforced by `tests/test_render.py`).
- Python side is stdlib-only. Only `record.py` needs playwright, imported
  lazily; it must keep working as a standalone script (no package imports).

## Environment facts (this host)

- Playwright lives in `/home/username/code_projects/repos/image_gen_v1/.venv` and
  drives system `google-chrome`. No system ffmpeg; playwright's bundled ffmpeg
  is WEBM-ONLY (no libx264/aac/mp4). The full build is
  `~/.local/share/aidr-tools/ffmpeg` (imageio_ffmpeg v7.0.2) — `record.py`
  capability-probes candidates and picks it automatically.
- One Chrome at a time — host RAM is tight (root CLAUDE.md / memory).
- Realtime (`--mode av`) capture can judder under load; masters/postables go
  through `--mode frames` (offline stepping + audio-pass mux).
- This repo only WRITES files. Posting goes through the guardrailed pipelines
  elsewhere; never wire posting in here.

## Verifying work (always, before declaring a change done)

```bash
python3 -m pytest tests/ -q
node --check slidesmith/engine.js
python3 -m slidesmith demo --seed 42 --out out/demo
PY=/home/username/code_projects/repos/image_gen_v1/.venv/bin/python
$PY slidesmith/record.py out/demo/aurora-42.html --shots "1.6,9,20,31"
```

Then LOOK at the shots (Read tool) — console clean ≠ looks right. Check text
fits inside safe margins on portrait, transitions at boundary times, and one
full `record` (mean_volume ≈ -90 dB means the soundtrack broke).
