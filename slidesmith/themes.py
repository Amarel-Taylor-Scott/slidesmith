"""Six visual engines. A theme fixes the family (background field, type,
allowed transitions, music moods); the seed picks everything inside it —
so one theme still never produces the same deck twice.
"""

from __future__ import annotations

THEMES: dict[str, dict] = {
    "aurora": {
        "label": "Aurora Luxe",
        "tagline": "drifting gradient light, serif elegance",
        "palette": {"recipe": "jewel_dark", "bg_hue": (215, 285), "accent_shift": (110, 205)},
        "fonts": [
            {"display": "Cormorant Garamond", "body": "Inter"},
            {"display": "Playfair Display", "body": "Manrope"},
            {"display": "Cormorant Garamond", "body": "Manrope"},
        ],
        "title_case": "normal",
        "transitions": ["crossfade", "wipe", "circle", "zoom"],
        "entrances": ["rise", "cascade", "tracking"],
        "bg": {"style": "aurora", "blobs": (4, 6), "drift": (0.5, 1.0),
               "grain": (0.05, 0.09), "vignette": 0.34},
        "music_moods": ["ambient", "warm"],
        "transition_dur": (0.85, 1.1),
    },
    "editorial": {
        "label": "Editorial Paper",
        "tagline": "warm stock, serif headlines, ghost numerals",
        "palette": {"recipe": "paper_light", "bg_hue": (34, 52)},
        "fonts": [
            {"display": "Playfair Display", "body": "Source Serif 4"},
            {"display": "Fraunces", "body": "Inter"},
        ],
        "title_case": "normal",
        "transitions": ["wipe", "push", "blinds", "crossfade"],
        "entrances": ["cascade", "lines", "rise"],
        "bg": {"style": "paper", "grain": (0.10, 0.16), "vignette": 0.12,
               "numerals": True, "rules": (1, 2)},
        "music_moods": ["soft", "warm"],
        "transition_dur": (0.7, 0.95),
    },
    "neon": {
        "label": "Neon Grid",
        "tagline": "electric horizon, glitch cuts, dark synth",
        "palette": {"recipe": "neon_dark"},
        "fonts": [
            {"display": "Space Grotesk", "body": "Inter"},
            {"display": "Space Grotesk", "body": "Manrope"},
        ],
        "title_case": "upper",
        "transitions": ["glitch", "wipe", "push", "zoom"],
        "entrances": ["cascade", "tracking"],
        "bg": {"style": "neon", "grid": True, "scanlines": (0.05, 0.09),
               "grain": (0.04, 0.07), "vignette": 0.42},
        "music_moods": ["darksynth"],
        "transition_dur": (0.6, 0.85),
    },
    "bauhaus": {
        "label": "Bauhaus Blocks",
        "tagline": "flat geometry, hard shadows, primary color",
        "palette": {"recipe": "primary_light"},
        "fonts": [
            {"display": "Archivo Black", "body": "Archivo"},
        ],
        "title_case": "upper",
        "transitions": ["push", "circle", "blinds"],
        "entrances": ["cascade", "rise"],
        "bg": {"style": "bauhaus", "shapes": (3, 5), "grain": (0.0, 0.04),
               "vignette": 0.08},
        "music_moods": ["playful"],
        "transition_dur": (0.55, 0.8),
    },
    "constellation": {
        "label": "Constellation",
        "tagline": "drifting star field, threads of light",
        "palette": {"recipe": "jewel_dark", "bg_hue": (222, 262), "accent_shift": (95, 170)},
        "fonts": [
            {"display": "Manrope", "body": "Inter"},
            {"display": "Space Grotesk", "body": "Inter"},
        ],
        "title_case": "normal",
        "transitions": ["crossfade", "circle", "zoom"],
        "entrances": ["rise", "tracking"],
        "bg": {"style": "constellation", "stars": (110, 170), "link_dist": (0.10, 0.14),
               "grain": (0.04, 0.07), "vignette": 0.38},
        "music_moods": ["spacey"],
        "transition_dur": (0.9, 1.15),
    },
    "ribbon": {
        "label": "Ribbon Flow",
        "tagline": "luminous bands drifting through dusk",
        "palette": {"recipe": "jewel_dark", "bg_hue": (250, 330), "accent_shift": (60, 150)},
        "fonts": [
            {"display": "Manrope", "body": "Inter"},
            {"display": "Space Grotesk", "body": "Manrope"},
        ],
        "title_case": "normal",
        "transitions": ["crossfade", "push", "wipe", "zoom"],
        "entrances": ["rise", "cascade", "tracking"],
        "bg": {"style": "ribbon", "ribbons": (3, 5), "flow": (0.4, 0.9),
               "grain": (0.04, 0.08), "vignette": 0.30},
        "music_moods": ["ambient", "spacey"],
        "transition_dur": (0.8, 1.05),
    },
    "mono": {
        "label": "Mono Grotesk",
        "tagline": "stark grid, massive type, one accent",
        "palette": {"recipe": "mono_light"},
        "fonts": [
            {"display": "Space Grotesk", "body": "Inter"},
        ],
        "title_case": "upper",
        "transitions": ["push", "wipe", "blinds"],
        "entrances": ["cascade", "rise"],
        "bg": {"style": "mono", "marks": (14, 26), "grain": (0.02, 0.05),
               "vignette": 0.06},
        "music_moods": ["techy", "soft"],
        "transition_dur": (0.55, 0.8),
    },
    "terminal": {
        "label": "Terminal Phosphor",
        "tagline": "CRT glow, typed reveals, machine hum",
        "palette": {"recipe": "phosphor_dark"},
        "fonts": [
            {"display": "JetBrains Mono", "body": "JetBrains Mono"},
        ],
        "title_case": "normal",
        "transitions": ["glitch", "wipe"],
        "entrances": ["type"],
        "bg": {"style": "terminal", "scanlines": (0.07, 0.12), "glyphs": (26, 44),
               "grain": (0.05, 0.08), "vignette": 0.40},
        "music_moods": ["techy"],
        "transition_dur": (0.5, 0.7),
    },
}


def theme_names() -> list[str]:
    return list(THEMES)
