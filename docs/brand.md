# Brand and visual identity

Editable design specification for the checkdocket mark and social preview.
The SVG files in `assets/` are the design sources; the PNGs are renders of
them (regenerate with `python3 scripts/make-brand-assets.py`, which requires
Pillow). No logos, trademarks, or domain registrations are claimed — this is
a placeholder identity for an unpublished project.

## Concept

A **docket**: a small receipt card with ruled lines, checked in emerald. The
mark is the receipt itself — the artifact checkdocket produces — inside a dark
rounded tile. The wordmark is always lowercase, matching the CLI name.

## Palette

| Role | Name | Hex | Use |
| --- | --- | --- | --- |
| Primary | Slate 900 | `#0F172A` | Mark tile, dark backgrounds |
| Surface | Slate 50 | `#F8FAFC` | Receipt card |
| Rule | Slate 300 | `#CBD5E1` | Receipt lines |
| Accent | Emerald 500 | `#10B981` | Check mark, accent rule |
| Muted | Slate 400 | `#94A3B8` | Secondary text on dark |
| Text | White | `#FFFFFF` | Primary text on dark |

Contrast notes: white on Slate 900 and Slate 400 on Slate 900 both meet WCAG
AA for their sizes; the emerald check is decorative (never the only carrier of
meaning).

## Geometry (512×512 design space)

- Tile: rounded rect `32,32 → 480,480`, corner radius 96.
- Receipt card: `136,112 → 376,400`, radius 16.
- Rules: 160×16 (third line 120×16), radius 8, at x=176, y=176/224/272.
- Check: polyline `224,336 → 272,384 → 384,272`, stroke 40, round caps/joints,
  drawn over the card's lower-right corner.

## Wordmark

- Text: `checkdocket` (always lowercase).
- Typeface: DejaVu Sans Bold (open font, ships with most Linux distros);
  fallbacks Verdana/system sans. Size 96 at 1280×640 preview scale.
- Clearspace: at least the height of the check stroke (40 units in design
  space) on all sides of the mark; never place text inside the tile.

## Social preview (1280×640)

- Background Slate 900; 12 px emerald rule along the bottom edge.
- Mark at `translate(120,160) scale(0.62)` (≈318 px).
- Wordmark baseline y=300, x=480; tagline (34 px, wrapped on two lines so it
  stays inside the 1280 px canvas) and status line (26 px, muted) below it.
  Tagline: "Turn a software change into a reviewable verification receipt".
  Status line: "Early alpha · no sandbox · receipts, not promises" — keep it
  truthful; update it if the project's status changes.

## Usage rules

- Do not recolor, rotate, add effects to, or redraw the mark.
- Minimum mark size: 64 px (below that, use the tile only).
- On light backgrounds, place the full tile (it carries its own dark ground);
  do not invert the card.
- The emerald check must never be used as a standalone "verified/approved"
  badge — checkdocket explicitly does not certify.

## Regenerating the PNGs

```bash
python3 scripts/make-brand-assets.py   # needs Pillow; writes assets/*.png
```

GitHub's social-preview upload accepts PNG/JPG only — upload
`assets/social-preview.png` in the repository's Settings → General → Social
preview (one-time owner upload; the asset is generated at 1280×640 and no text
may clip at the right edge).
