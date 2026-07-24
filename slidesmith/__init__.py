"""slidesmith — seeded generative slideshow decks: HTML in the browser, MP4 for social.

One seed = one unique deck: palette, typography, motion, transitions, background
field and soundtrack are all derived deterministically from it. The rendered HTML
is a single self-contained file honoring the web_animation recorder contract
(?autostart / ?seed / ?hud=0 / ?fixedstep=1, __READY__ / __start / __tick), so it
plays anywhere a browser exists and records to social-ready MP4 anywhere
playwright + ffmpeg exist.
"""

__version__ = "0.1.0"
