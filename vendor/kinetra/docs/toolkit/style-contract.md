# Toolkit SVG style contract

A toolkit diagram must be indistinguishable in style from a template diagram.
The rules below were extracted from the Scene2D template family (free-body,
projectile, optics, pulley, fields) and their golden outputs in
`packages/core/test/compat/golden/`. The machine-readable form lives in
`packages/core/src/toolkit/style.ts`. `checkToolkitStyle(svg)` returns every
violation, and `style_contract.test.ts` shows that the template goldens pass it.
The weights, type sizes, arrowheads, shading, italics and frame are defined
once, in `packages/core/src/diagram/visual.ts`, for templates and toolkit alike.

The toolkit renders through `renderScene2D`, the same pipeline the templates
use. It never writes SVG markup itself, so most of these rules hold by
construction. The checker guards against regressions.

## Document

| Rule | Value |
| --- | --- |
| Header | `<?xml version="1.0" encoding="UTF-8"?>` then a newline |
| Root | `<svg xmlns="http://www.w3.org/2000/svg" viewBox="X Y W H" width="W" height="H">`, all integers, with the viewBox size equal to width × height |
| Background | `<rect x="X" y="Y" width="W" height="H" fill="#fff"/>` immediately before the single scene `<g>` |
| Coordinates | World +y points up. Both axes use the same scale, and the world box is letterboxed and centred (`sceneTransform`). |
| Numbers | Never `NaN` or `Infinity` |

**Frame.** The canvas a model asks for sets the scale and the most room the
drawing may take. The finished figure is then trimmed (`frameOf`): the viewBox
is a window onto unchanged coordinates, the ink plus 16 px on every side, with
the title just above and the caption just below. It is at least 240 × 100 px
(less on a smaller canvas) and wide enough for its title and caption. Geometry
read from the SVG therefore still matches the scene.

## Text

| Use | Font | Size | Weight | Colour | Placement |
| --- | --- | --- | --- | --- | --- |
| Title | `Inter, system-ui, sans-serif` | 15 (14 when too wide) | 600 | `#222` | x = X + W/2, y = Y + 21, `text-anchor="middle"` |
| Caption | `Arial, Helvetica, sans-serif` | 12 (11 when too wide) | normal | `#555` | x = X + W/2, y = Y + H − 12, middle |
| Labels | `Arial, Helvetica, sans-serif` | 11, 12 or 13 (default) | normal | palette | `label` shape: a white backdrop rect, then the text |

When a figure cannot be laid out with 13 px labels, `compose()` tries it once
more with 12 px as the default. Sizes a model states itself never change.

**Italics.** Variables are italic and everything else is upright, as in print:
`F_N = 12 N` sets only the F in italics. The renderer decides
(`italiciseVariables`): single letters and known products (`mg`, `kx`) that are
not units, words or point names after a number. A label that is one variable
carries `font-style="italic"` on its `<text>`; in mixed text the variable is a
`<tspan font-style="italic">`. No other `font-style` value is allowed. Titles
have no italics. Arial's italic has the same advance widths, so measured boxes
do not change.

Scene2D draws each label backdrop as an opaque white rectangle: the measured
text with 1 px on each side, which is also the toolkit's collision box for the
label, so the backdrop can never hide geometry. A backdrop
that lies wholly inside one filled shape takes that shape's fill, so text on a
filled part shows no white box; on white, or across a shape's edge, it stays
`fill="#ffffff"`. On a shaded shape the backdrop is unpainted (`fill="none"`).

Template figures draw no backdrops at all. Their labels are placed after the
geometry, 3.5 px clear of every line, shape and other label (`placeLabels`),
with a thin leader when a label has to stand well away from its point.
`packages/core/test/diagram/template_clearance.test.ts` measures the finished
SVG of every gallery figure and of 100 varied parameter sets per template.

## Strokes and markers

- Stroke widths (px): 0.6, 0.8, 1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.5 and 3.
- Line weights by role (`TOOLKIT_LINE`):

  | Role | Width |
  | --- | --- |
  | body: outline of a body, symbol or box | 1.6 |
  | vector: shaft of a quantity arrow | 2 |
  | secondary: detail inside a body, leads, ropes | 1.2 |
  | dimension: axes, angle arcs, dimension lines | 1 |
  | construction: hatching, dashed guides, leaders | 0.8 |

- A bent line (curve, zig-zag, wire, polyline) is one path with round joins, never loose segments.
- Dash patterns: none, `4 4` (dashed) and `3 3` (components).
- Arrowheads are in proportion to their arrows (`arrowHead`): for an arrow of length L px the head is `l = min(max(5, min(11, 0.42 L)), 0.65 L)` long and `0.72 l` wide.
- Vector arrowheads use one `<marker>` per vector, inside an inline `<defs>`.
  - The id is `arr-<hex code points of the colour string>-<index>-<100 l>`, so figures on one page never borrow a head of another size.
  - With half width `h = 0.36 l`, the marker has `markerWidth="l" markerHeight="2h" refX="l" refY="h" orient="auto-start-reverse" markerUnits="userSpaceOnUse"`, so its point is the exact end of the line.
  - Its path is `M0,0 L l,h L0,2h Z`, filled with the vector colour.
  - The line references it with `marker-end`. It runs from tail to exact tip; a `stroke-dasharray` (`shaftDash`) stops its ink under the head, so the point stays sharp. Every `marker-end` line must carry exactly that dash.
- Every `marker-end` reference must resolve.

## Shading

Solid bodies may be shaded, lightly and always as if lit from above. The only
paint servers are gradients with the id `sh-<kind>-<hex6 of the fill>`:

| Kind | Used for |
| --- | --- |
| `down` | a flat face: blocks, beams, tanks |
| `across` / `side` | a cylinder lying across / standing up |
| `ball` | a sphere or wheel (radial) |

The base must be a palette colour, the stops are exactly the tints `shadeDef`
gives for it, and each gradient a fill names is defined exactly once. Symbols,
graphs, the boxes of flow and block diagrams and thin parts stay flat. Shading carries no meaning,
so a figure reads the same in greyscale.

## Palette

Only these colours, by name or hex, are accepted in a composition. Each one
occurs in template output.

| Name | Hex | Template use |
| --- | --- | --- |
| ink | #222 | default stroke and text |
| text | #333 | annotations |
| dimension | #444 | dimension lines |
| caption | #555 | caption |
| constraint | #666 | constraint lines |
| axis | #777 | axes |
| component | #888 | vector components |
| guide | #aaa | dashed guides |
| componentLight | #c8c8c8 | light components |
| grid | #eee | grid |
| white | #fff | background, backdrops |
| body / bodyFill | #1f4f8b / #cfe4ff | FBD body |
| force | #c0392b | forces |
| normal | #377f5c | normal force |
| friction | #357aa6 | friction |
| frame | #66717a | coordinate frame |
| velocity / acceleration | #117a3a / #7a3a11 | kinematics |
| ray / rayAlt / optic | #ba4b37 / #2679a0 / #237f9b | optics |
| mechanism, mechanismDark, mechanismMid, mechanismLight | #526873, #50616b, #586d78, #65757d | pulleys |
| steel / rope | #8a969c / #a0a0a0 | pulleys |
| mechanismFill / surfaceFill | #d6e1e6 / #e8edef | fills |
| greenDark | #38775c | optics |
| point | #225 | projectile points |

## Scripts and formulas

Text is set by the shared text module (`toolkit/formula.ts`, described in
[engine.md](engine.md#text-and-formulas)). Two forms reach the SVG:

**Flowing text**: scripts are `<tspan>` children of the label `<text>`.

| Rule | Value |
| --- | --- |
| Allowed attributes | `font-size`, `dy`, `dx` and `font-style="italic"` only |
| Italic correction | `dx` up to 0.14 em where an italic letter would lean into an upright mark or a script |
| Script size | `round(size × 0.75)`: 8 px for 11, 9 px for 12, 10 px for 13 |
| Shift | `dy` = +0.3 em (subscript) or −0.4 em (superscript), one decimal; a following base run gets the opposite `dy` |
| Limits | `|dy|` ≤ 0.71 em |

**Placed text** (fractions, roots, accents, a sub- and a superscript together,
or several lines): every run is a `<tspan>` with its own exact `x` and `y`.

| Rule | Value |
| --- | --- |
| Allowed attributes | `x`, `y`, `font-size`, `font-style="italic"`, `font-weight="700"`, `textLength` (fonts other than Arial) |
| Sizes | between 8 px and the text's own size |
| `<text>` | `text-anchor="start"`, whatever the label's own anchor was |
| Bars, roots, accents, tall brackets | `<path data-text="1">` right after the text, in its colour, 0.8 to 1.2 px wide |

Labels over plot grid lines additionally get a halo: a
`<rect fill="#fff" stroke="none">` covering the label box's height, drawn just
before the label. It is narrowed and tinted with the backdrop. `checkToolkitStyle` enforces the rules for both forms.

## Scope

The charged-rod, circuit, logic, timing and plot renderers share the weights,
type sizes, italics and frame above but keep their own fonts and symbols, and
`checkToolkitStyle` does not describe them. The toolkit follows the Scene2D family, which covers physics geometry in general.
