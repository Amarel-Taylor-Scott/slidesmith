# slidesmith

**Seeded generative slideshow decks — self-contained HTML in the browser, social-ready MP4 out of the recorder.**

Give slidesmith content (or let it sample a bundled pack) and a seed. It composes a
short slideshow film: a palette with guaranteed legibility, a display/body type
pairing, kinetic text reveals, seeded transitions, a living generative background,
and a procedural WebAudio soundtrack in a seeded key and tempo. Same seed → the
same film, frame for frame. New seed → a genuinely different design.

The output is **one HTML file** that plays in any browser (tap to start, space to
pause, arrows to skip). The same file records to MP4 for Reels/TikTok/Shorts —
every pixel, text included, is drawn on a single `<canvas>`, so canvas capture
gets the whole frame.

## Quick start

```bash
# 1. Make a deck (no dependencies — stdlib only)
python3 -m slidesmith generate --pack ai_tips --theme aurora --seed 7
# → out/aurora-7.html  (open it in a browser)  + out/aurora-7.spec.json

# 2. Record it to MP4 (needs playwright; ffmpeg is auto-discovered,
#    including playwright's bundled copy)
python3 -m slidesmith record out/aurora-7.html
# → out/aurora-7-portrait-<stamp>.mp4  1080x1920 @30fps, with soundtrack
```

More:

```bash
python3 -m slidesmith themes                  # the thirteen visual engines
python3 -m slidesmith packs                   # bundled content packs
python3 -m slidesmith demo                    # one deck per theme (out/demo/)
python3 -m slidesmith batch --pack quotes --count 5 --record
python3 -m slidesmith generate --content my_deck.json --brand "MyBrand"
python3 -m slidesmith render --spec out/aurora-7.spec.json   # re-render exactly
python3 -m slidesmith gallery --dir out/demo  # browsable index.html of a folder
```

## Your own content

A deck is a small JSON file; slide kinds: `title`, `text`, `quote`, `list`,
`stat`, `image`, `chart`, `meme`, `headline`, `outro`.

**Memes**: `{"kind": "meme", "top": "AI in movies:", "bottom": "robot uprising",
"src": "optional.jpg"}` — classic white-with-black-stroke text that pops in,
over an image or the theme background. **Headlines**: `{"kind": "headline",
"tag": "TECH", "text": "The story", "source": "outlet"}` — tag chip, accent
side-bar, source line; on the `broadcast` theme a rolling bottom ticker shows
`deck.ticker` strings (auto-derived from headline texts if omitted).

```json
{
  "title": "5 habits of great engineers",
  "brand": "MyBrand",
  "slides": [
    {"kind": "title", "text": "5 habits of great engineers", "kicker": "field notes"},
    {"kind": "text",  "heading": "Read more code than you write",
     "body": "The fastest way to level up is other people's diffs."},
    {"kind": "list",  "heading": "Daily practice",
     "items": ["Ship something small", "Delete something", "Write one test"]},
    {"kind": "stat",  "value": 10, "suffix": "x", "label": "difference between best and average"},
    {"kind": "quote", "text": "Simplicity is the ultimate sophistication.",
     "attribution": "Leonardo da Vinci"},
    {"kind": "image", "src": "photo.jpg", "caption": "ship it"},
    {"kind": "outro", "cta": "follow for more"}
  ]
}
```

`image` sources are embedded as data URIs at generate time (the HTML stays
self-contained) and get a seeded Ken Burns move. `brand` draws a small in-media
wordmark on every slide and renders LARGE on the outro — nothing relies on
captions.

**Ticker chart replay** — the `chart` slide animates a market-style replay:
progressive line (or candlestick) reveal inside a panel, a live price counter,
a ▲/▼ change chip, hi/lo axis labels.

```json
{"kind": "chart", "label": "Trends look *obvious* after the fact"}
{"kind": "chart", "series": [102.4, 103.1, ...], "symbol": "SPY", "candles": true,
 "label": "Q3 replay", "prefix": "$"}
```

Omit `series` and a seeded random walk is generated — honestly stamped
**SIMULATED** on the panel (symbol defaults to `SIM`); pass a real `series` to
replay actual data. `prefix` defaults to `$` (set `""` for unitless).

**From a folder of photos** — carousel-style recap decks without writing JSON:

```bash
python3 -m slidesmith from-images --images renders/ --title "This week's work" \
    --brand MyBrand --captions auto        # or --captions captions.json / none
```

Newest images first (`--items` caps the count), each on a seeded Ken Burns
move; captions come from filenames (provider/timestamp noise stripped), a
`{filename: caption}` JSON, or nowhere.

**Emphasis**: wrap key words in asterisks — `"Roles load *context you didn't
have to type*."` — and they render in the accent color across titles, headings,
body copy, quotes, list items and captions. Punctuation can sit on either side
of the markers.

## The thirteen themes

| theme | look |
|---|---|
| `aurora` | drifting gradient light + dust, serif elegance |
| `editorial` | warm paper stock, ghost numerals, magazine serif |
| `neon` | synthwave grid + sun, glowing type, glitch cuts |
| `bauhaus` | flat geometry, hard shadows, poster type |
| `constellation` | star field with linked threads |
| `ribbon` | luminous bands flowing through dusk |
| `mono` | brutalist grotesk, stark grid, one accent, outlined numerals |
| `comic` | halftone pop, starbursts, loud outlined type |
| `broadcast` | news desk: lower thirds, tag chips, rolling DIGEST ticker |
| `scribble` | notebook rules, handwritten ink, doodles |
| `terminal` | CRT phosphor, typed reveals, scanlines |
| `blueprint` | drafting grid, dashed construction marks, cyan + amber markups |
| `tabloid` | newsprint front page: masthead rules, stamp, columns, barcode |

A theme fixes the family; the seed picks everything inside it — palette (with a
hard WCAG-contrast floor for text), fonts, background parameters, transition
sequence, motion timing, and the soundtrack (key, mode, tempo, pattern).

## Bundled packs (20 niches)

`ai_tips`, `luxe_prompting` (branded), `quotes`, `stock_trading` (with chart
replays; outros carry "education · not financial advice"), `planting`, `study`
(exam/SAT prep), `language`, `sleep`, `calisthenics`, `ai_memes` (original
humor, meme slides), `tech_history` (news-digest style — real, verifiable
events with its own ticker), `demo`, plus the wave-2 set: `dev_memes`,
`office_memes`, `gym_memes` (original humor), `ai_news` (AI-era digest with
ticker), `money_psychology`, `brain_biases`, `space_facts` (ticker),
`kitchen_science`. Every pack is a
content *pool* — hooks, items, stats, outros — so one pack yields endless
distinct decks. Pair with any theme:

```bash
python3 -m slidesmith generate --pack stock_trading --theme mono
python3 -m slidesmith generate --pack planting --theme editorial
python3 -m slidesmith generate --pack study --theme constellation
```

## Recording

`slidesmith record` has two modes:

- **`--mode frames` (default)** — offline frame-stepping (`?fixedstep=1` +
  `__tick(dt)`): deterministic, judder-free, assembled by ffmpeg at perfect CFR;
  audio is captured in a lightweight realtime pass and muxed in. Use for
  anything you post.
- **`--mode av`** — realtime `canvas.captureStream()` + WebAudio tap through
  MediaRecorder. Faster drafts; can judder under load.

Sizes: `portrait` (default, 1080×1920), `square`, `landscape`, or any `WxH`.
QA stills: `--shots "1.5,8,20"`. Extra scene params pass through `--params`,
e.g. `--params "brand=X&music=0&seed=99"`.

Playwright drives system Chrome/Chromium; if it's not importable the CLI tells
you exactly which interpreter to use.

## The scene contract

Every generated HTML honors the
[web_animation](../web_animation) recorder contract, so external harnesses can
drive decks too:

```
?autostart=1 ?seed=N ?hud=0 ?brand=TEXT ?fixedstep=1 ?loop=0 ?music=0 ?t=SEC ?slide=N
window.__start()   window.__READY__   window.__FATAL__
window.__tick(dt)  window.__seek(t)   window.__DURATION__
```

All motion is a pure function of time — seeking is exact, frame-stepping is
deterministic, and `__DURATION__` lets recorders auto-size the capture.

## Design notes

- **Canvas-first**: DOM overlays never appear in canvas captures, so *everything*
  (text, badges, brand, grain, vignette) is drawn on the canvas.
- **Legibility is enforced**: every seeded palette pushes ink ≥ 7:1 contrast
  against the background before it's accepted.
- **Determinism**: Python and the JS engine share the same PRNG (mulberry32,
  bit-identical — tested against node); the spec JSON is the single source of
  truth and `render --spec` reproduces a deck exactly.
- **Self-contained**: the single external reference is Google Fonts, which
  degrades gracefully to system stacks offline.

## Tests

```bash
python3 -m pytest tests/   # 35 tests: prng parity, palette contrast floors,
                           # spec determinism, packs, theme registry integrity,
                           # HTML self-containment, CLI + gallery
```

## Sibling frameworks

Same architecture, different format — a seeded Python spec, one
self-contained HTML drawn entirely on a `<canvas>`, and the same harness
contract, so any of these repos' recorders can drive any other's output:

- [`kinetype`](../kinetype) — kinetic-typography reels — one line per beat, full-screen motion type
- [`datareel`](../datareel) — animated data stories — bar races, line draws, hero counters, leaderboards
- [`quizreel`](../quizreel) — quiz/trivia shorts — question → countdown ring → reveal → score CTA
- [`physicsreel`](../physicsreel) — physics simulations: chaotic pendulums, orbits, springs, waves

MIT — see [LICENSE](LICENSE).
