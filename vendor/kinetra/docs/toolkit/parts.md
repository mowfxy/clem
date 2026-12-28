# Toolkit parts catalogue

Generated from the part registry by `npm run docs:toolkit-parts`; do not edit by hand.

The library adds 220 part types to the 11 basic shapes described in [engine.md](engine.md#basic-parts-agent-1) (point, rect/box, block, circle, segment, polyline, polygon, arc, arrow/force, curve, text).

| Category | Parts |
| --- | --- |
| General | 12 |
| Mechanics and structures | 34 |
| Fields and electromagnetism | 8 |
| Fluids and thermodynamics | 18 |
| Circuits | 48 |
| Logic and controls | 17 |
| Plots | 9 |
| Optics | 14 |
| Chemistry | 19 |
| Computing | 13 |
| Mathematics | 18 |
| Biology and earth science | 10 |

Contact sheets of every part: [contact-sheet/](contact-sheet/) (SVG and PNG per category).

## Conventions

- **World units.** Sizes are world units unless an option says px. Circuit and logic symbols keep the template schematic's proportions; use `scale` (circuits) or `w` (gates) to size them for the canvas zoom.
- **Placed parts** take `at` or `place` relations for their origin (named in the description). **Point parts** take point references (`"id.anchor"`, `{"x":..,"y":..}`, `{"ref":..,"dx":..}`).
- **Anchors** are named points other elements can refer to as `"id.anchor"`; `name(arg)` anchors take a number, a length or an angle, e.g. `"beam.top(0.5)"`, `"pulley.rim(30 deg)"`, `"gate.in(1)"`.
- **Contacts.** Parts that sit on or connect to other parts may touch them without `mayTouch`: connectors, leaders, ropes, springs, dampers, loads, wires and pipes touch the elements their end points name; supports, pivots, hinges, moments, junctions and take-off points touch what they are attached to; series and plot annotations touch their axes; transitions and self-loops touch their states. Any other contact still needs `mayTouch`, and **text is never excused**: a line through a part's own text (tick labels, symbol letters, table cells) is an E_COLLISION even between parts allowed to touch.
- **Text inside symbols** (meter letters, gate marks, state names, box text) must fit inside its frame at the current zoom; otherwise E_INVALID_VALUE asks for a larger `scale`/size.
- **Style.** Every part draws only Scene2D shapes in palette colours and contract stroke widths, so output matches the template renderers ([style-contract.md](style-contract.md)).
- **Checks.** Parts expose values to declared checks as `<id>.<name>` (listed under *Refs* where a part has them), e.g. `shade.area`, `slopeTriangle.slope`, `incline.angle`, `rope.length`, `truss.members`.

## General

### `roundedBox`

Box with optional rounded corners and centred text (block-diagram blocks, flow-chart steps, panels); origin at its centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `panel`, `tfBlock`, `blockDiagramBlock`

| Option | Meaning |
| --- | --- |
| `w` | width |
| `h` | height |
| `r` | corner radius (world, default 0) |
| `rotation` | degrees |
| `fill` | palette colour |
| `stroke` | palette colour |
| `text` | centred text |
| `textSize` | 11-13 |
| `textColor` | palette colour |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `topAt(t)`, `bottomAt(t)`, `leftAt(t)`, `rightAt(t)`

```json
{ "id": "roundedBox", "type": "roundedBox", "at": { "x": 2, "y": 1.5 }, "w": 1.609, "h": 0.819, "r": 0.3, "text": "Plant" }
```

### `circleNode`

Circle with centred text (graph nodes, states, junction labels); origin at its centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `node`

| Option | Meaning |
| --- | --- |
| `r` | radius |
| `fill` | palette colour (default white) |
| `stroke` | palette colour |
| `text` | centred text |
| `textSize` | 11-13 |
| `textColor` | palette colour |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `rim(angle)`

```json
{ "id": "circleNode", "type": "circleNode", "at": { "x": 2, "y": 1.5 }, "r": 0.453, "text": "A" }
```

### `textBlock`

Multi-line text, optionally framed; origin at the block centre. Lines are given as a list or split on \n.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `paragraph`

| Option | Meaning |
| --- | --- |
| `text` | string with \n, or |
| `lines` | list of strings |
| `size` | 11-13 |
| `align` | left \| center \| right |
| `frame` | draw a box |
| `padding` | px inside the frame (default 9 framed, 4 not) |
| `fill` | frame fill |
| `color` | text colour |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `line(i)`

```json
{ "id": "textBlock", "type": "textBlock", "at": { "x": 2, "y": 1.5 }, "lines": ["Given:", "m = 2 kg", "v_0 = 3 m/s"], "align": "left", "frame": true}
```

### `curvedArrow`

Curved arrow along a circular arc from `from` to `to`, bulging to the left of the direction of travel by bend x chord (negative bends right). Head at `to`; `double` adds one at `from`.

**Positioning:** by point references · **Aliases:** `arcArrow`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `bend` | -0.45..0.45, default 0.25 |
| `double` | heads at both ends |
| `color` | palette colour |
| `width` | shaft px (default 1.6) |
| `labelAt` | label slot t in [0,1] (default 0.5) |

**Anchors:** `start`, `end`, `mid`, `apex`, `center`, `at(t)`, `slot(t)`

```json
{ "id": "curvedArrow", "type": "curvedArrow", "from": { "x": 0.8, "y": 1.2 }, "to": { "x": 3.2, "y": 1.2 }, "bend": 0.202, "double": true, "color": "velocity" }
```

### `doubleArrow`

Straight arrow with heads at both ends (drawn as two Scene2D vectors from the midpoint, so the heads match every other arrow).

**Positioning:** by point references · **Aliases:** `twoWayArrow`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `color` | palette colour |
| `dashed` | boolean |
| `labelAt` | label slot t (default 0.5) |

**Anchors:** `start`, `end`, `mid`, `at(t)`, `slot(t)`

```json
{ "id": "doubleArrow", "type": "doubleArrow", "from": { "x": 0.953, "y": 2.087 }, "to": { "x": 3.047, "y": 0.913 }, "dashed": true}
```

### `connector`

Line between two anchors: straight, orthogonal (routed around every part, with the fewest bends and crossings) or curved. Ends: arrow, dot or none. It may touch the parts it connects, and it may cross another straight or orthogonal connector cleanly (at 30° or more, 10 px from corners and ends) without mayTouch.

**Positioning:** by point references · **Aliases:** `wireArrow`, `link`, `signal`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `route` | straight \| orthogonal \| curved |
| `via` | explicit corner points (orthogonal; skips routing; corners up to 6 px off an axis are squared up) |
| `start` | none \| arrow \| dot |
| `end` | arrow (default) \| dot \| none |
| `fromSide` | exit direction left/right/up/down (default: inferred) |
| `toSide` | entry side of the target |
| `avoid` | element ids that must be cleared at the full margin (all other parts are avoided anyway) |
| `margin` | px clearance from bodies (default 12) |
| `labelAt` | label slot t |
| `color` | palette colour |
| `width` | px (default 1.6) |
| `dashed` | boolean |

**Anchors:** `start`, `end`, `mid`, `at(t)`, `slot(t)`, `bend(i)`

```json
{ "id": "connector", "type": "connector", "from": "connector_a.right", "to": "connector_b.left", "route": "straight", "end": "arrow" }
{ "id": "connector_a", "type": "roundedBox", "at": { "x": 0.9, "y": 1.95 }, "w": 0.9, "h": 0.5, "text": "A" }
{ "id": "connector_b", "type": "roundedBox", "at": { "x": 3.1, "y": 1.95 }, "w": 0.9, "h": 0.5, "text": "B" }
```

### `brace`

Curly brace spanning `from` to `to`; its tip points to the left of the direction of travel (side: right flips it).

**Positioning:** by point references · **Aliases:** `curlyBrace`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `side` | left (default) \| right of from->to |
| `depth` | tip depth (world, default 12% of the span, at most 0.4) |
| `color` | palette colour |
| `width` | px (default 1.4) |

**Anchors:** `start`, `end`, `mid`, `tip`

```json
{ "id": "brace", "type": "brace", "from": { "x": 3.2, "y": 1.3 }, "to": { "x": 0.8, "y": 1.3 }}
```

### `dimension`

Engineering dimension between two points: extension lines, a dimension line offset to the left of from->to (negative: right) with inward heads, and its value as text. The default text is the measured length in `unit` (default: the canvas world unit).

**Positioning:** by point references · **Aliases:** `dimensionLine`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `offset` | world, signed (default 0.4) |
| `text` | override the measured text |
| `unit` | display unit, e.g. cm |
| `precision` | significant decimals (default 2) |
| `color` | palette colour (default dimension #444) |
| `textSize` | 11-13 |

**Anchors:** `start`, `end`, `mid`, `text`

```json
{ "id": "dimension", "type": "dimension", "from": { "x": 0.8, "y": 1 }, "to": { "x": 3.2, "y": 1 }, "offset": 0.502, "unit": "m" }
```

### `angleArc`

Angle mark at `vertex` from the ray toward `start` counter-clockwise to the ray toward `end` (or from/to angles). Optional arrowhead, a right-angle square, and text on the bisector.

**Positioning:** by point references · **Aliases:** `angleMark`

| Option | Meaning |
| --- | --- |
| `vertex` | point |
| `start` | point on the first ray |
| `end` | point on the second ray |
| `fromAngle` | instead of start (deg) |
| `toAngle` | instead of end (deg) |
| `r` | radius (world, default 0.4) |
| `arrow` | head at the end |
| `square` | draw a right-angle square (90 deg only) |
| `text` | e.g. \theta |
| `textSize` | 11-13 |
| `color` | palette colour |
| `width` | px (default 1) |

**Anchors:** `vertex`, `start`, `end`, `mid`, `text`, `at(angle)`

```json
{ "id": "angleArc", "type": "angleArc", "vertex": "angleArc_a.start", "start": "angleArc_a.end", "end": "angleArc_b.end", "r": 0.6, "text": "θ", "arrow": true}
{ "id": "angleArc_a", "type": "segment", "from": { "x": 0.8, "y": 0.8 }, "to": { "x": 3.3, "y": 0.8 }}
{ "id": "angleArc_b", "type": "segment", "from": { "x": 0.8, "y": 0.8 }, "to": { "x": 2.438, "y": 1.763 }, "mayTouch": ["angleArc_a"]}
```

### `leader`

Callout: a marker at `target`, a leader line to an elbow at target + (dx, dy), a short horizontal landing and the text. The text side follows the sign of dx.

**Positioning:** by point references · **Aliases:** `callout`

| Option | Meaning |
| --- | --- |
| `target` | point |
| `text` | callout text |
| `dx` | world offset to the elbow (default 0.8) |
| `dy` | world offset (default 0.5) |
| `marker` | dot \| arrow (default) \| none |
| `size` | 11-13 |
| `color` | palette colour (default text #333) |

**Anchors:** `target`, `elbow`, `text`

```json
{ "id": "leader", "type": "leader", "target": "leader_p", "text": "pivot", "dx": 0.7, "dy": 0.5 }
{ "id": "leader_p", "type": "point", "at": { "x": 1.1, "y": 1.1 }}
```

### `legend`

Legend box: one row per entry with a swatch (line, dashed, arrow, box, dot, circle) and text. Origin at its centre (attach topLeft etc. to place a corner).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `key`

| Option | Meaning |
| --- | --- |
| `entries` | [{text, kind: line\|dashed\|arrow\|box\|dot\|circle, color, fill}] |
| `size` | 11-13 (default 11) |
| `frame` | draw the frame (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `entry(i)`

```json
{ "id": "legend", "type": "legend", "at": { "x": 2, "y": 1.5 }, "entries": [{ "text": "measured", "kind": "dot", "color": "ink" },{ "text": "model", "kind": "line", "color": "rayAlt" },{ "text": "force", "kind": "arrow", "color": "force" }]}
```

### `table`

Table of text cells with ruled lines; a header row is separated by a heavier rule. Cell sizes follow the text. Origin at its centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `grid`

| Option | Meaning |
| --- | --- |
| `rows` | list of rows, each a list of strings or numbers |
| `header` | first row is a header (default true) |
| `size` | 11-13 (default 11) |
| `padding` | px (default 6) |
| `align` | left \| center |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `row(i)`, `col(j)`, `cell(k)`

```json
{ "id": "table", "type": "table", "at": { "x": 2, "y": 1.5 }, "rows": [["x", "y"],[0,0],[1,1],[2,4]]}
```

## Mechanics and structures

### `beam`

Beam drawn as a bar of the given depth centred on the line from `from` to `to`. Load and support parts attach to its anchors.

**Positioning:** by point references · **Aliases:** `bar`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `depth` | bar depth (world, default 0.2) |
| `fill` | palette colour (default mechanismFill) |
| `stroke` | palette colour (default mechanismMid) |

**Anchors:** `start`, `end`, `mid`, `at(t)`, `atDistance(d)`, `top(t)`, `bottom(t)`, `topStart`, `topEnd`, `bottomStart`, `bottomEnd`

```json
{ "id": "beam", "type": "beam", "from": { "x": 0.5, "y": 1.5 }, "to": { "x": 3.5, "y": 1.5 }}
{ "id": "beam_s1", "type": "pinSupport", "place": { "attach": "top", "to": "beam.bottom(0)" }}
{ "id": "beam_s2", "type": "rollerSupport", "place": { "attach": "top", "to": "beam.bottom(1)" }}
{ "id": "beam_F", "type": "pointLoad", "tip": "beam.top(0.4)", "length": 0.7 }
```

### `pinSupport`

Pin support: a triangle with its pin at the origin, on hatched ground.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees; 0 = ground below, the support pushes +y |
| `scale` | size factor (default 1) |
| `fill` | triangle fill (default mechanismFill) |

**Anchors:** `top`, `contact`, `base`, `under`, `left`, `right`

```json
{ "id": "pinSupport", "type": "pinSupport", "at": { "x": 2, "y": 1.8 }, "scale": 1.6 }
```

### `rollerSupport`

Roller support: pin triangle on two rollers, on hatched ground.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees; 0 = ground below, the support pushes +y |
| `scale` | size factor (default 1) |
| `fill` | triangle fill (default mechanismFill) |

**Anchors:** `top`, `contact`, `base`, `under`, `left`, `right`

```json
{ "id": "rollerSupport", "type": "rollerSupport", "at": { "x": 2, "y": 1.8 }, "scale": 1.6 }
```

### `fixedSupport`

Fixed (clamped) support: a wall face through the origin with hatching behind it. Rotate 90 deg for a side wall.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `clamp`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees; 0 = ground below, the support pushes +y |
| `scale` | size factor (default 1) |
| `fill` | triangle fill (default mechanismFill) |

**Anchors:** `top`, `contact`, `base`, `under`, `left`, `right`

```json
{ "id": "fixedSupport", "type": "fixedSupport", "at": { "x": 2, "y": 1.5 }, "rotation": 0, "scale": 1.6 }
```

### `hinge`

Internal hinge or pin joint: a small open circle (white fill) at the origin. It may sit on the members it joins (list them in mayTouch).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `pin`, `joint`

| Option | Meaning |
| --- | --- |
| `r` | radius (world, default 0.07) |

**Anchors:** `center`, `rim(angle)`

```json
{ "id": "hinge", "type": "hinge", "at": { "ref": "hinge_a.end", "dx": 0.05 }, "r": 0.12, "mayTouch": ["hinge_a", "hinge_b"]}
{ "id": "hinge_b", "type": "beam", "from": { "x": 2.05, "y": 1.5 }, "to": { "x": 3.4, "y": 1.2 }, "depth": 0.16 }
{ "id": "hinge_a", "type": "beam", "from": { "x": 0.6, "y": 1.5 }, "to": { "x": 1.95, "y": 1.5 }, "depth": 0.16 }
```

### `ground`

Hatched surface from `from` to `to`. Hatching goes on the `side` of the direction of travel; defaults: ground/surface/hatch right (below a left-to-right line), ceiling left (above), wall left (behind an upward line). Its surface is straight, so round parts can be tangentTo it.

**Positioning:** by point references · **Aliases:** `wall`, `ceiling`, `hatch`, `surface`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `side` | left \| right of from->to |
| `width` | surface line px (default 2) |
| `color` | palette colour (default ink) |

**Anchors:** `start`, `end`, `mid`, `at(t)`

```json
{ "id": "ground", "type": "ground", "from": { "x": 0.5, "y": 1.5 }, "to": { "x": 3.5, "y": 1.5 }}
```

### `pulley`

Pulley wheel with its axle; origin at the centre. Ropes wrap it with exact tangency (rope `route` items {around: id}).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `sheave`

| Option | Meaning |
| --- | --- |
| `r` | radius |
| `fill` | palette colour (default surfaceFill) |
| `stroke` | palette colour (default mechanism) |

**Anchors:** `center`, `axle`, `top`, `bottom`, `left`, `right`, `rim(angle)`

```json
{ "id": "pulley", "type": "pulley", "at": { "x": 2, "y": 1.5 }, "r": 0.6 }
```

### `rope`

Rope along `route`: point references and {around: pulleyId, dir: cw|ccw} items. Straight runs are exact common tangents of the wrapped wheels and the rope follows each rim between its contact points. It may touch the wheels it wraps and the parts its end points name.

**Positioning:** by point references · **Aliases:** `string`, `belt`

| Option | Meaning |
| --- | --- |
| `route` | [point, {around: id, dir: "cw"\|"ccw"}, ..., point] |
| `color` | palette colour (default dimension #444) |
| `width` | px (default 1.6) |

**Anchors:** `start`, `end`, `mid`, `at(t)`, `contact(k)`

```json
{ "id": "rope", "type": "rope", "route": ["rope_m1.top",{ "around": "rope_p", "dir": "cw" }, "rope_m2.top"]}
{ "id": "rope_p", "type": "pulley", "at": { "x": 2, "y": 2.2 }, "r": 0.5 }
{ "id": "rope_m1", "type": "mass", "at": { "x": 1.5, "y": 0.9 }, "w": 0.6, "h": 0.48, "text": "m_1" }
{ "id": "rope_m2", "type": "mass", "at": { "x": 2.5, "y": 1.1 }, "w": 0.6, "h": 0.48, "text": "m_2" }
```

### `coilSpring`

Zig-zag spring from `from` to `to`. The coil count adapts to the length (about one coil per 12 px) unless `coils` is given; the gate rejects a pitch under 5 px.

**Positioning:** by point references · **Aliases:** `zigzagSpring`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `coils` | number of coils (default adaptive) |
| `amplitude` | half-width (world, default 7 px) |
| `lead` | straight end fraction (default 0.15) |
| `color` | palette colour |
| `width` | px (default 1.6) |

**Anchors:** `start`, `end`, `mid`

```json
{ "id": "coilSpring", "type": "coilSpring", "from": "coilSpring_w.mid", "to": "coilSpring_m.left" }
{ "id": "coilSpring_w", "type": "wall", "from": { "x": 0.5, "y": 0.9 }, "to": { "x": 0.5, "y": 2.1 }}
{ "id": "coilSpring_m", "type": "mass", "at": { "x": 2.804, "y": 1.5 }, "w": 0.6, "h": 0.6 }
```

### `damper`

Viscous damper (dashpot) from `from` to `to`: a cylinder on the `from` side and a piston on a rod from `to`.

**Positioning:** by point references · **Aliases:** `dashpot`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `bodyWidth` | cylinder width (world, default 14 px) |
| `color` | palette colour |
| `width` | px (default 1.6) |

**Anchors:** `start`, `end`, `mid`

```json
{ "id": "damper", "type": "damper", "from": "damper_w.mid", "to": "damper_m.left" }
{ "id": "damper_w", "type": "wall", "from": { "x": 0.5, "y": 0.9 }, "to": { "x": 0.5, "y": 2.1 }}
{ "id": "damper_m", "type": "mass", "at": { "x": 3, "y": 1.5 }, "w": 0.6, "h": 0.6 }
```

### `mass`

A mass: a box (or a ball) in the pulley template's colours with centred text (default "m"). Origin at its centre; anchors include `hook` on top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `weight`, `load`

| Option | Meaning |
| --- | --- |
| `w` | width (box) / diameter (ball) |
| `h` | height (box, default w) |
| `shape` | box \| ball |
| `rotation` | degrees |
| `text` | centred text (default m; "" for none) |
| `fill` | palette colour |
| `stroke` | palette colour |
| `textSize` | 11-13 |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `hook`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`

```json
{ "id": "mass", "type": "mass", "at": { "x": 2, "y": 1.5 }, "w": 0.9, "h": 0.7, "shape": "box", "text": "M" }
```

### `pivot`

Fulcrum: a triangle with its apex at the origin standing on hatched ground (rotate for other orientations).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fulcrum`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `apex`, `base`, `left`, `right`

```json
{ "id": "pivot", "type": "pivot", "at": { "x": 2, "y": 1.8 }, "scale": 1.8 }
```

### `spokedWheel`

Wheel with a hub and spokes; origin at the centre. Round, so it can be tangentTo a ground, incline or another wheel.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `cartWheel`, `roller`

| Option | Meaning |
| --- | --- |
| `r` | radius |
| `spokes` | 0-12 (default 6) |
| `fill` | palette colour (default surfaceFill) |
| `stroke` | palette colour (default mechanism) |

**Anchors:** `center`, `hub`, `top`, `bottom`, `left`, `right`, `contact`, `rim(angle)`

```json
{ "id": "spokedWheel", "type": "spokedWheel", "r": 0.6, "place": [{ "tangentTo": "spokedWheel_g", "side": "above" },{ "x": 2 }], "mayTouch": ["spokedWheel_g"]}
{ "id": "spokedWheel_g", "type": "ground", "from": { "x": 0.5, "y": 0.7 }, "to": { "x": 3.5, "y": 0.7 }}
```

### `incline`

Right-triangle incline with its toe (the low corner where the slope starts) at the origin; base length and angle set the shape. The slope is a straight surface (tangentTo, surface(t)). An optional angle mark sits at the toe.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `wedge`, `ramp`

| Option | Meaning |
| --- | --- |
| `base` | base length |
| `angle` | slope angle (default 30) |
| `rises` | right (default) \| left |
| `mark` | draw the angle mark (default true) |
| `markText` | mark text (default \theta) |
| `fill` | palette colour (default surfaceFill) |
| `stroke` | palette colour |

**Anchors:** `toe`, `top`, `corner`, `surfaceMid`, `baseMid`, `centroid`, `surface(t)`, `surfaceAt(d)`

```json
{ "id": "incline", "type": "incline", "at": { "x": 0.5, "y": 0.6 }, "base": 3, "angle": 25.117 }
{ "id": "incline_b", "type": "block", "w": 0.6, "h": 0.4, "rotation": 25.117, "place": { "attach": "bottom", "to": "incline.surface(0.6)" }, "mayTouch": ["incline"]}
```

### `truss`

Pin-jointed truss: `joints` (points) and `members` (index pairs). Members are drawn as bars, joints as pins. Exposes joint(k) and member(k) anchors and joints/members counts for checks (e.g. m + r = 2j).

**Positioning:** by point references · **Aliases:** `frame`

| Option | Meaning |
| --- | --- |
| `joints` | list of points |
| `members` | list of [i, j] joint index pairs |
| `width` | member px (default 2.5) |
| `color` | palette colour (default mechanism) |
| `jointR` | pin radius px (default 3.5) |

**Anchors:** `joint(k)`, `member(k)`, `centroid`

```json
{ "id": "truss", "type": "truss", "joints": [{ "x": 0.6, "y": 0.9 },{ "x": 2, "y": 0.9 },{ "x": 3.4, "y": 0.9 },{ "x": 1.3, "y": 2.1 },{ "x": 2.7, "y": 2.1 }], "members": [[0,1],[1,2],[0,3],[3,1],[1,4],[4,2],[3,4]]}
```

### `cable`

Hanging cable from `from` to `to` that sags `sag` below the chord at mid-span (parabolic profile, exact for a uniform load per horizontal length). Exposes the lowest point.

**Positioning:** by point references · **Aliases:** `catenary`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `sag` | mid-span sag below the chord (world, default 15% of the span) |
| `color` | palette colour (default steel) |
| `width` | px (default 2) |

**Anchors:** `start`, `end`, `mid`, `lowest`, `at(t)`

```json
{ "id": "cable", "type": "cable", "from": { "x": 0.5, "y": 2.1 }, "to": { "x": 3.5, "y": 1.706 }, "sag": 0.9 }
```

### `gear`

Symbolic spur gear: a toothed outline around the pitch circle (dashed) with a hub; origin at the centre. Its radius is the pitch radius, so two gears placed tangentTo each other mesh at the pitch point (they need mayTouch).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `spurGear`

| Option | Meaning |
| --- | --- |
| `r` | pitch radius |
| `teeth` | 6-80 (default from size) |
| `depth` | tooth depth (world, default 8% of r) |
| `phase` | rotation of the teeth (degrees) |
| `fill` | palette colour (default mechanismFill) |
| `stroke` | palette colour (default mechanism) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `pitch(angle)`

```json
{ "id": "gear", "type": "gear", "at": { "x": 1.45, "y": 1.5 }, "r": 0.75, "teeth": 18 }
{ "id": "gear_b", "type": "gear", "r": 0.45, "teeth": 11, "phase": 16.4, "place": [{ "tangentTo": "gear" },{ "y": 1.5 }], "prefer": "right", "mayTouch": ["gear"]}
```

### `pointLoad`

Point load: an arrow whose TIP is at `tip`, pointing along `angle` (default -90 = downward). Give `length` (world) or `magnitude` (a quantity at the declared scale; quantity defaults to force, so it counts in vectorSum/momentSum).

**Positioning:** by point references · **Aliases:** `load_arrow`, `concentratedLoad`

| Option | Meaning |
| --- | --- |
| `tip` | point the load acts on |
| `angle` | direction of the force (default -90) |
| `length` | drawn length (world) |
| `magnitude` | quantity, e.g. "12 kN" |
| `quantity` | scale name (default force) |
| `color` | palette colour (default force) |

**Anchors:** `tip`, `tail`, `mid`

```json
{ "id": "pointLoad", "type": "pointLoad", "tip": "pointLoad_b.top(0.5)", "length": 0.9 }
{ "id": "pointLoad_b", "type": "beam", "from": { "x": 0.6, "y": 1.1 }, "to": { "x": 3.4, "y": 1.1 }}
```

### `distributedLoad`

Distributed load on the line from `from` to `to`: arrows pointing onto the line from its `side`, with heights varying linearly from `height` to `endHeight` (uniform when equal, triangular when one is 0) and an envelope line. Exposes `resultant` (the centroid of the load diagram on the line).

**Positioning:** by point references · **Aliases:** `udl`, `pressureLoad`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `height` | arrow length at from (world) |
| `endHeight` | arrow length at to (default = height) |
| `side` | left (default, above a left-to-right beam) \| right |
| `spacing` | px between arrows (default 22) |
| `color` | palette colour (default force) |

**Anchors:** `start`, `end`, `mid`, `resultant`, `topStart`, `topEnd`

```json
{ "id": "distributedLoad", "type": "distributedLoad", "from": "distributedLoad_b.topStart", "to": "distributedLoad_b.topEnd", "height": 0.7, "endHeight": 0.7 }
{ "id": "distributedLoad_b", "type": "beam", "from": { "x": 0.6, "y": 1 }, "to": { "x": 3.4, "y": 1 }}
```

### `moment`

Applied moment: a curved arrow around the origin, counter-clockwise or clockwise. Origin at the centre (attach it to a beam point).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `momentArc`, `couple`, `torque`

| Option | Meaning |
| --- | --- |
| `r` | radius (world, default 0.35) |
| `direction` | ccw (default) \| cw |
| `start` | start angle (default -60) |
| `sweep` | degrees (default 270) |
| `color` | palette colour (default force) |
| `width` | px (default 1.6) |

**Anchors:** `center`, `start`, `end`

```json
{ "id": "moment", "type": "moment", "at": { "x": 2, "y": 1.5 }, "r": 0.6, "direction": "ccw", "label": "M_0" }
```

### `triad`

Coordinate triad at the origin: x and y arrows (rotatable) with their names, and optionally a z axis out of the page (dot in circle) or into it (cross in circle).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `axesTriad`, `coordinateFrame`

| Option | Meaning |
| --- | --- |
| `length` | arrow length (world, default 0.8) |
| `rotation` | degrees |
| `x` | x-axis name (default x) |
| `y` | y-axis name (default y) |
| `z` | none (default) \| out \| in |
| `zText` | z-axis name (default z) |
| `color` | palette colour (default frame) |

**Anchors:** `origin`, `xTip`, `yTip`

```json
{ "id": "triad", "type": "triad", "at": { "x": 1.6, "y": 1 }, "length": 1.1, "rotation": 0, "z": "none" }
```

### `crossSection`

Beam cross-section to scale with its CENTROID AT THE ORIGIN: I, T (flange on top), channel (open to the right), angle (corner bottom left), box (hollow rectangle), tube (hollow circle), rectangle or circle. The centroid is marked and the centroidal axes can be drawn. Section properties are computed from the drawn dimensions and exposed to checks as A, Ix (about the horizontal axis), Iy, yBottom and yTop (centroid to extreme fibres).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `beamSection`, `iSection`

| Option | Meaning |
| --- | --- |
| `kind` | I \| T \| channel \| angle \| box \| tube \| rectangle \| circle |
| `b` | overall width (circle and tube: diameter) |
| `h` | overall height (not for circle and tube) |
| `tf` | flange thickness (default 0.12 h) |
| `tw` | web or wall thickness (default 0.1 b) |
| `axes` | draw the centroidal axes (default true) |
| `hatch` | section hatching (default true) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `centroid`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `fibre(y)`, `webLeft`, `webRight`

```json
{ "id": "crossSection", "type": "crossSection", "at": { "x": 2, "y": 1.5 }, "kind": "I", "b": 1.319, "h": 1.8, "tf": 0.25, "tw": 0.22 }
```

### `stressElement`

Plane-stress element centred on the origin: normal stresses on the ±x and ±y faces (tension outward, compression inward) and the four shear arrows of τ_xy in the usual convention (positive: up on the +x face, right on the +y face). Arrow directions follow the signs of sx, sy and txy, a zero stress is not drawn, and rotation turns the whole element. Refs sx, sy, txy return the values.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `stressBlock`

| Option | Meaning |
| --- | --- |
| `sx` | normal stress on the x faces, signed quantity (default 0) |
| `sy` | normal stress on the y faces (default 0) |
| `txy` | shear stress (default 0) |
| `sxText` | text at the +x arrow (default none) |
| `syText` | text at the +y arrow |
| `txyText` | text at the shear corner |
| `size` | side of the element (default 1) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `sxTip`, `syTip`, `topRight`

```json
{ "id": "stressElement", "type": "stressElement", "at": { "x": 2, "y": 1.4 }, "size": 0.9, "sx": "80 MPa", "sy": "-40 MPa", "txy": "0 MPa", "sxText": "σ_x", "syText": "σ_y", "txyText": "τ_{xy}" }
```

### `bolt`

Hexagon-head bolt from the side with ISO proportions (head 0.7 d high, 1.8 d across the drawn corners). The origin is under the head on the axis and the shank runs along +x; `nut` puts a hex nut with its near face at that distance (the grip). Rotate by -90 for a bolt pointing down.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `screw`, `hexBolt`

| Option | Meaning |
| --- | --- |
| `d` | nominal diameter (default 0.3) |
| `length` | shank length under the head (default 1.8) |
| `thread` | threaded length at the end (default 0.45 of the length) |
| `nut` | distance from the head to the near face of the nut (default no nut) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `head`, `end`, `nutFace`, `shank(x)`

```json
{ "id": "bolt", "type": "bolt", "at": { "x": 0.9, "y": 1.5 }, "d": 0.55, "length": 2.3, "nut": 1.3 }
```

### `bearing`

Rolling bearing seen along its shaft: outer ring, balls in their raceways, inner ring and bore; or a plain (journal) bearing with its housing. Round, centred on the origin; `bore` is the shaft radius.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `ballBearing`

| Option | Meaning |
| --- | --- |
| `r` | outer radius (default 1) |
| `bore` | bore radius (default 0.45 r) |
| `balls` | number of balls, 5-20 (default 9) |
| `kind` | ball (default) \| plain |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `rim(angle)`, `boreRim(angle)`

```json
{ "id": "bearing", "type": "bearing", "at": { "x": 2, "y": 1.5 }, "r": 1.1, "balls": 8 }
```

### `shaft`

Stepped shaft from the side along +x, with its centre line; the origin is the middle of its left end. at(x) is on the axis at distance x, top(x)/bottom(x) on the surface there, and step(k) is the shoulder where step k starts (0 = left end). Ref length.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `steppedShaft`

| Option | Meaning |
| --- | --- |
| `steps` | [{d: diameter, l: length}, ...] from left to right |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `leftEnd`, `rightEnd`, `at(x)`, `topAt(x)`, `bottomAt(x)`, `step(k)`

```json
{ "id": "shaft", "type": "shaft", "at": { "x": 0.5, "y": 1.5 }, "steps": [{ "d": 0.5, "l": 0.7 },{ "d": 0.8, "l": 0.804 },{ "d": 1.1, "l": 0.4 },{ "d": 0.6, "l": 0.7 }]}
```

### `cam`

Disc cam (pear-shaped: a base circle and a nose joined by tangents) turning about the origin, with an upright flat-faced or roller follower resting exactly on it. `angle` is the direction of the nose. The follower's height comes from the exact contact geometry: ref `lift` is its rise above the base-circle position and `maxLift` the total lift.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `camFollower`

| Option | Meaning |
| --- | --- |
| `baseRadius` | base-circle radius (default 0.6) |
| `noseRadius` | nose radius (default 0.22) |
| `lift` | total lift (default 0.5) |
| `angle` | nose direction in degrees (default 50) |
| `follower` | flat (default) \| roller \| none |
| `rollerRadius` | default 0.18 |
| `rod` | follower rod length (default 0.9) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `pivot`, `nose`, `contactTop`, `followerTop`

```json
{ "id": "cam", "type": "cam", "at": { "x": 2, "y": 0.95 }, "baseRadius": 0.5, "lift": 0.4, "noseRadius": 0.2, "rod": 0.55, "angle": 30, "follower": "flat" }
```

### `fourBar`

Four-bar linkage solved exactly: ground O2-O4 (along x, O2 at the origin), crank O2-A at `angle`, coupler A-B and follower O4-B. The open configuration is used unless crossed: true. It fails with the reachable limits if the bars cannot close. Refs: coupler and follower angles, and `grashof` = (shortest + longest) − (sum of the others), ≤ 0 when the crank can turn fully.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fourBarLinkage`

| Option | Meaning |
| --- | --- |
| `crank` | length O2-A (default 0.7) |
| `coupler` | length A-B (default 1.8) |
| `follower` | length O4-B (default 1.3) |
| `ground` | length O2-O4 (default 2) |
| `angle` | crank angle in degrees (default 60) |
| `crossed` | the other assembly (default false) |
| `names` | name the joints (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `O2`, `A`, `B`, `O4`, `couplerPoint(t)`

```json
{ "id": "fourBar", "type": "fourBar", "at": { "x": 1.1, "y": 1 }, "crank": 0.6, "coupler": 1.7, "follower": 1.2, "ground": 1.8, "angle": 40.819 }
```

### `crankSlider`

Crank and slider solved exactly: crank O-A turning about the origin at `angle`, connecting rod A-B, and a slider (or a piston in its cylinder) moving along x. Refs: `x` (O to B), `stroke` (2r) and `rodAngle` (rod to the slide axis).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `sliderCrank`, `crankAndSlider`

| Option | Meaning |
| --- | --- |
| `crank` | crank radius (default 0.5) |
| `rod` | connecting-rod length (default 1.6) |
| `angle` | crank angle in degrees (default 50) |
| `piston` | draw a piston in a cylinder instead of a slider on a guide (default false) |
| `names` | name the joints O, A, B (default true) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `O`, `A`, `B`, `slider`

```json
{ "id": "crankSlider", "type": "crankSlider", "at": { "x": 0.95, "y": 1.5 }, "crank": 0.5, "rod": 1.55, "angle": 36.229, "piston": true}
```

### `pendulum`

Simple pendulum hanging from a hatched ceiling at the origin: string, bob, dashed vertical, the angle mark and the dashed path of the bob. `angle` is measured from the vertical, positive to the right. The bob is its own anchor for force arrows (list the pendulum in their mayTouch).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `simplePendulum`

| Option | Meaning |
| --- | --- |
| `length` | pivot to bob centre (default 1.8) |
| `angle` | degrees from the vertical (default 30) |
| `bob` | bob radius (default 0.13) |
| `text` | angle text (default θ) |
| `lengthText` | text beside the string (default L) |
| `path` | draw the arc of the bob (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `pivot`, `bob`, `rest`, `string(t)`

```json
{ "id": "pendulum", "type": "pendulum", "at": { "x": 2, "y": 2.45 }, "length": 1.9, "angle": 25 }
```

### `vehicle`

Side view of a car, a truck or a laboratory cart, standing on the line through the origin (the point on the ground midway between the wheels). Anchors: `front` and `rear` at bumper height for force and velocity arrows, `cg` in the body, `wheelFront`/`wheelRear` (contact points on the ground).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `car`, `truck`, `cart`, `trolley`

| Option | Meaning |
| --- | --- |
| `kind` | car (default) \| truck \| cart |
| `w` | overall length (default 2.4) |
| `facing` | right (default) \| left |
| `fill` | body colour (default bodyFill) |
| `text` | text on the truck's box or the cart |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `front`, `rear`, `cg`, `wheelFront`, `wheelRear`

```json
{ "id": "vehicle", "type": "vehicle", "at": { "x": 2, "y": 1 }, "w": 2.8, "kind": "car", "facing": "right" }
```

### `person`

Plain silhouette of a person for problem sketches: standing (seen from the front), walking, pushing (leaning forward, both hands ahead) or sitting. The origin is on the ground between the feet (sitting: under the hips, seat at 0.27 of the height). Anchors: `eye`, `hand` (the leading hand), `head`, `cg`, `feet`.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `humanFigure`

| Option | Meaning |
| --- | --- |
| `h` | standing height (default 1.8) |
| `pose` | standing (default) \| walking \| pushing \| sitting |
| `facing` | right (default) \| left |
| `color` | silhouette colour (default mechanismMid) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `head`, `eye`, `hand`, `cg`, `feet`

```json
{ "id": "person", "type": "person", "at": { "x": 1.3, "y": 0.4 }, "h": 2.1, "pose": "standing" }
{ "id": "person_b", "type": "person", "at": { "x": 2.8, "y": 0.4 }, "h": 2.1, "pose": "pushing" }
```

### `rocket`

Rocket pointing up (rotate to aim it), with fins, nozzle and exhaust flame. The origin is the centre of the body; `nose`, `nozzle` and `exhaust` are on its axis for thrust, weight and velocity arrows.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `h` | body length, nose to nozzle (default 1.7) |
| `flame` | draw the exhaust (default true) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `nose`, `nozzle`, `exhaust`

```json
{ "id": "rocket", "type": "rocket", "at": { "x": 2, "y": 1.75 }, "h": 1.7, "rotation": 0 }
```

### `balance`

Two-pan beam balance standing on the origin, level or tilted; the pans always hang level. `leftPan` and `rightPan` are the middle of the pans' upper faces, where weights or terms of an equation stand.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `beamBalance`, `scales`

| Option | Meaning |
| --- | --- |
| `w` | distance between the pan centres (default 2.2) |
| `h` | height of the beam pivot (default 1.6) |
| `tilt` | beam angle in degrees, positive lowers the left pan (default 0, at most 20 either way) |
| `leftText` | text under the left pan |
| `rightText` | text under the right pan |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `pivot`, `leftPan`, `rightPan`

```json
{ "id": "balance", "type": "balance", "at": { "x": 2, "y": 0.55 }, "w": 2.2, "h": 1.7, "tilt": 0 }
```

## Fields and electromagnetism

### `charge`

Point charge: a circle with a + or − sign (positive in the force red, negative in rayAlt blue). Round, so field lines and tangency can use it.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `pointCharge`

| Option | Meaning |
| --- | --- |
| `sign` | + (default) \| - |
| `r` | radius (world, default 9 px) |
| `filled` | tinted fill (default false: white) |
| `color` | palette colour override |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `rim(angle)`

```json
{ "id": "charge", "type": "charge", "at": { "x": 1.4, "y": 1.5 }, "sign": "+", "r": 0.3, "label": "+q" }
{ "id": "charge_b", "type": "charge", "at": { "x": 2.7, "y": 1.5 }, "sign": "-", "r": 0.3 }
```

### `pageVector`

A vector perpendicular to the page: a circle with a dot (out of the page) or a cross (into the page). outOfPage / intoPage set the default direction.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `dotCross`, `outOfPage`, `intoPage`

| Option | Meaning |
| --- | --- |
| `direction` | out \| in |
| `r` | radius (world, default 7 px) |
| `color` | palette colour (default #225) |

**Anchors:** `center`, `rim(angle)`

```json
{ "id": "pageVector", "type": "pageVector", "at": { "x": 1.5, "y": 1.5 }, "direction": "out", "r": 0.2, "label": "B" }
{ "id": "pageVector_in", "type": "pageVector", "at": { "x": 2.6, "y": 1.5 }, "direction": "in", "r": 0.2 }
```

### `magnet`

Bar magnet (N half in force red, S half in rayAlt blue, letters in their halves) or a horseshoe magnet; origin at the centre, north to +x before rotation.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `barMagnet`

| Option | Meaning |
| --- | --- |
| `w` | length (default 1.6) |
| `h` | thickness (default 0.45) |
| `rotation` | degrees |
| `kind` | bar \| horseshoe |
| `northColor` | palette colour |
| `southColor` | palette colour |

**Anchors:** `center`, `north`, `south`, `northFace`, `southFace`, `top`, `bottom`

```json
{ "id": "magnet", "type": "magnet", "at": { "x": 1.7, "y": 1.5 }, "kind": "horseshoe", "w": 1.6, "h": 0.4 }
```

### `solenoid`

Solenoid seen from the side along the axis `from` -> `to`: each turn is an ellipse whose front half is heavy and back half lighter (behind the core), with optional leads and an iron core.

**Positioning:** by point references · **Aliases:** `coil`

| Option | Meaning |
| --- | --- |
| `from` | axis start |
| `to` | axis end |
| `turns` | number of turns (default from length) |
| `radius` | coil radius (world, default 0.35) |
| `leads` | draw the two leads (default true) |
| `core` | draw an iron core (default false) |
| `color` | palette colour (default mechanism) |
| `width` | px (default 2) |

**Anchors:** `start`, `end`, `mid`, `leadStart`, `leadEnd`, `top`, `bottom`

```json
{ "id": "solenoid", "type": "solenoid", "from": { "x": 0.7, "y": 1.6 }, "to": { "x": 3.3, "y": 1.6 }, "radius": 0.45, "turns": 8, "core": true}
```

### `plates`

Parallel charged plates centred on the origin, `gap` apart (the + plate on top before rotation), with optional + / − marks and uniform field arrows from + to −.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `parallelPlates`, `capacitorPlates`

| Option | Meaning |
| --- | --- |
| `gap` | plate separation |
| `length` | plate length |
| `rotation` | degrees |
| `charges` | draw + and − marks (default true) |
| `field` | number of field arrows (default 0) |
| `color` | plate colour (default ink) |

**Anchors:** `center`, `plus`, `minus`, `plusStart`, `plusEnd`, `minusStart`, `minusEnd`

```json
{ "id": "plates", "type": "plates", "at": { "x": 2, "y": 1.5 }, "gap": 1.2, "length": 2.4, "field": 5 }
```

### `fieldGrid`

A grid of field arrows over the rectangle from `from` (one corner) to `to` (the opposite corner). Uniform (angle), or a field Ex(x, y), Ey(x, y) in world coordinates; arrows are scaled to the grid cell (longest = 70% of a cell) unless scaleByMagnitude is false. kind out/in draws dots or crosses instead.

**Positioning:** by point references · **Aliases:** `vectorField`, `fieldArrows`

| Option | Meaning |
| --- | --- |
| `from` | corner |
| `to` | opposite corner |
| `nx` | columns (default 5) |
| `ny` | rows (default 4) |
| `angle` | uniform direction (default 0) |
| `ex` | expression in x, y |
| `ey` | expression in x, y |
| `kind` | vector \| out \| in |
| `scaleByMagnitude` | lengths follow \|E\| (default true) |
| `color` | palette colour (default #225) |

**Anchors:** `center`, `cell(k)`

```json
{ "id": "fieldGrid", "type": "fieldGrid", "from": { "x": 0.5, "y": 0.5 }, "to": { "x": 3.5, "y": 2.5 }, "nx": 5, "ny": 3, "kind": "out" }
```

### `fieldLine`

Field or flow line through `points` (smoothed with Catmull-Rom), with arrowheads at the fractions in `arrows` (default [0.5]). It may touch the parts its end points name.

**Positioning:** by point references · **Aliases:** `streamline`

| Option | Meaning |
| --- | --- |
| `points` | list of points (at least 2) |
| `arrows` | head positions along the line, fractions in (0, 1] |
| `color` | palette colour (default #225) |
| `width` | px (default 1.6) |
| `dashed` | boolean |

**Anchors:** `start`, `end`, `mid`, `at(t)`

```json
{ "id": "fieldLine", "type": "fieldLine", "points": ["fieldLine_q.rim(30 deg)",{ "x": 2, "y": 2.3 }, "fieldLine_m.rim(150 deg)"], "arrows": [0.5]}
{ "id": "fieldLine_q", "type": "charge", "at": { "x": 0.8, "y": 1.2 }, "sign": "+", "r": 0.25 }
{ "id": "fieldLine_m", "type": "charge", "at": { "x": 3.2, "y": 1.2 }, "sign": "-", "r": 0.25 }
```

### `currentArrow`

Current direction on a conductor from `from` to `to`: an arrowhead on the wire at fraction `t` (inline), or a short arrow beside it (beside). Label it I. It may touch the wire it marks (an inline head may touch any wire, segment or connector it sits on, with no mayTouch).

**Positioning:** by point references · **Aliases:** `current`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `t` | position (default 0.5) |
| `style` | inline (default) \| beside |
| `side` | left \| right for beside |
| `length` | beside arrow length px (default 26) |
| `color` | palette colour (default force) |

**Anchors:** `at`, `tail`, `tip`

```json
{ "id": "currentArrow", "type": "currentArrow", "from": "currentArrow_w.start", "to": "currentArrow_w.end", "style": "inline", "label": "I" }
{ "id": "currentArrow_w", "type": "segment", "from": { "x": 0.6, "y": 1.5 }, "to": { "x": 3.4, "y": 1.5 }, "width": 1.2 }
```

## Fluids and thermodynamics

### `tank`

Tank with walls, optional lid, and liquid up to `level` (fraction of the height). Origin at the bottom centre. Side and bottom ports via leftAt(t), rightAt(t), bottomAt(t); `surface` is the middle of the free surface.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `vessel`, `container`

| Option | Meaning |
| --- | --- |
| `w` | width |
| `h` | height |
| `level` | liquid fraction 0-1 (default 0.6) |
| `open` | no lid (default true) |
| `wavy` | wavy surface (default false) |
| `marker` | free-surface marker (default true) |
| `liquid` | palette colour (default bodyFill) |

**Anchors:** `bottom`, `top`, `center`, `surface`, `left`, `right`, `leftAt(t)`, `rightAt(t)`, `bottomAt(t)`, `liquidCenter`

```json
{ "id": "tank", "type": "tank", "at": { "x": 2, "y": 0.5 }, "w": 2, "h": 1.8, "level": 0.453, "wavy": true}
```

### `pipe`

Pipe along `points` with diameter `d`: two mitred walls, a light fill and optional flow arrowheads. It may touch the parts its end points name (tanks, pumps, valves).

**Positioning:** by point references · **Aliases:** `duct`

| Option | Meaning |
| --- | --- |
| `points` | centreline points |
| `d` | inner diameter (world, default 0.2) |
| `flow` | draw flow arrowheads (default true) |
| `fill` | palette colour (default bodyFill) |
| `color` | wall colour (default mechanism) |

**Anchors:** `start`, `end`, `mid`, `at(t)`

```json
{ "id": "pipe", "type": "pipe", "points": [{ "x": 0.5, "y": 2 },{ "x": 2, "y": 2 },{ "x": 2, "y": 1 },{ "x": 3.5, "y": 1 }], "d": 0.22 }
```

### `valve`

Valve symbol on a line: two triangles meeting at the origin (bow tie), with a stem and handwheel (gate), an actuator dome (control) or a single filled triangle (check). Filled when closed. Ports: inlet (left), outlet (right) before rotation.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `size` | length (world, default 0.5) |
| `rotation` | degrees |
| `kind` | gate (default) \| control \| check |
| `open` | open (unfilled, default true) |

**Anchors:** `center`, `inlet`, `outlet`, `stem`

```json
{ "id": "valve", "type": "valve", "at": { "x": 2, "y": 1.5 }, "size": 0.7, "kind": "gate" }
{ "id": "valve_l", "type": "pipe", "points": [{ "x": 0.5, "y": 1.5 }, "valve.inlet"], "d": 0.14, "flow": false}
{ "id": "valve_r", "type": "pipe", "points": ["valve.outlet",{ "x": 3.5, "y": 1.5 }], "d": 0.14, "flow": false}
```

### `pump`

Pump (or compressor) symbol: a circle with a triangle pointing in the flow direction; inlet on the left, outlet on the right before rotation.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `compressor`

| Option | Meaning |
| --- | --- |
| `r` | radius (world, default 0.35) |
| `rotation` | degrees (flow direction) |

**Anchors:** `center`, `inlet`, `outlet`, `top`, `bottom`

```json
{ "id": "pump", "type": "pump", "at": { "x": 2, "y": 1.5 }, "r": 0.45 }
{ "id": "pump_l", "type": "pipe", "points": [{ "x": 0.5, "y": 1.5 }, "pump.inlet"], "d": 0.16, "flow": false}
{ "id": "pump_r", "type": "pipe", "points": ["pump.outlet",{ "x": 3.5, "y": 1.5 }], "d": 0.16 }
```

### `pistonCylinder`

Piston-cylinder device: an open-top cylinder (origin at its bottom centre), gas below a piston at `position` (fraction of the height), optional rod and stacked weights, optional text in the gas.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `piston`, `cylinder`

| Option | Meaning |
| --- | --- |
| `w` | inner width |
| `h` | cylinder height |
| `position` | piston height fraction (default 0.55) |
| `gas` | palette colour (default surfaceFill) |
| `rod` | draw a rod (default false) |
| `weights` | number of weights on the piston (default 0) |
| `text` | text in the gas, e.g. "gas" |

**Anchors:** `bottom`, `top`, `piston`, `pistonTop`, `gas`, `rodTop`, `left`, `right`

```json
{ "id": "pistonCylinder", "type": "pistonCylinder", "at": { "x": 2, "y": 0.4 }, "w": 1.4, "h": 2, "position": 0.452, "text": "gas", "weights": 0 }
```

### `heatFlow`

Heat-transfer arrow from `from` to `to`: a wavy shaft with an arrowhead, in the force red by default. Label it Q.

**Positioning:** by point references · **Aliases:** `heatArrow`, `heat`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `waves` | number of waves (default from length) |
| `color` | palette colour (default force) |
| `width` | px (default 1.6) |

**Anchors:** `start`, `end`, `mid`

```json
{ "id": "heatFlow", "type": "heatFlow", "from": { "x": 0.8, "y": 1.5 }, "to": { "x": 3.2, "y": 1.5 }, "label": "Q" }
```

### `reservoir`

Thermal reservoir: a box outlined in force red (hot) or rayAlt blue (cold) with a heavier bottom or top edge and centred text (default "Hot reservoir" / "Cold reservoir"). Origin at the centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `thermalReservoir`

| Option | Meaning |
| --- | --- |
| `w` | width |
| `h` | height |
| `kind` | hot \| cold |
| `text` | centred text, e.g. T_1 = 500 K |
| `textSize` | 11-13 |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topAt(t)`, `bottomAt(t)`

```json
{ "id": "reservoir", "type": "reservoir", "at": { "x": 2, "y": 1.5 }, "w": 2.6, "h": 0.8, "kind": "hot", "text": "T_1 = 600 K" }
```

### `liquidSurface`

Wavy free surface from `from` to `to` with the ▽ free-surface marker; optionally fills liquid below it to `depth`.

**Positioning:** by point references · **Aliases:** `freeSurface`, `waterline`

| Option | Meaning |
| --- | --- |
| `from` | point |
| `to` | point |
| `waves` | periods (default from length) |
| `amp` | amplitude (world, default 2.5 px) |
| `marker` | draw the marker (default true) |
| `fill` | fill the liquid below (default false) |
| `depth` | fill depth (world, default 0.5) |
| `color` | palette colour (default rayAlt) |

**Anchors:** `start`, `end`, `mid`, `at(t)`

```json
{ "id": "liquidSurface", "type": "liquidSurface", "from": { "x": 0.5, "y": 1.5 }, "to": { "x": 3.5, "y": 1.5 }, "fill": true, "depth": 0.8 }
```

### `turbine`

Turbine symbol of a cycle diagram: a trapezium that widens in the flow direction, because the fluid expands. Fluid enters at the narrow end and leaves at the wide end. Flow is left to right; origin at the centre. Anchors: inlet and outlet at the middle of the end faces, inletTop/inletBottom and outletTop/outletBottom at the corners for vertical pipes, shaftIn and shaftOut on the axis for work arrows.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `steamTurbine`, `gasTurbine`

| Option | Meaning |
| --- | --- |
| `w` | length (default 1) |
| `h` | height of the wide end (default 1.3) |
| `text` | text inside, e.g. T or HP |
| `textSize` | 11-13 (default 12) |
| `shaft` | draw shaft stubs at both ends (default false) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `inlet`, `outlet`, `inletTop`, `inletBottom`, `outletTop`, `outletBottom`, `shaftIn`, `shaftOut`

```json
{ "id": "turbine", "type": "turbine", "at": { "x": 2, "y": 1.5 }, "w": 1.105, "h": 1.6, "text": "T", "shaft": true}
```

### `gasCompressor`

Compressor symbol of a cycle diagram: a trapezium that narrows in the flow direction, because the fluid is compressed. Fluid enters at the wide end and leaves at the narrow end. Flow is left to right; origin at the centre. Anchors: inlet and outlet at the middle of the end faces, inletTop/inletBottom and outletTop/outletBottom at the corners for vertical pipes, shaftIn and shaftOut on the axis for work arrows.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `compressorSymbol`

| Option | Meaning |
| --- | --- |
| `w` | length (default 1) |
| `h` | height of the wide end (default 1.3) |
| `text` | text inside, e.g. T or HP |
| `textSize` | 11-13 (default 12) |
| `shaft` | draw shaft stubs at both ends (default false) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `inlet`, `outlet`, `inletTop`, `inletBottom`, `outletTop`, `outletBottom`, `shaftIn`, `shaftOut`

```json
{ "id": "gasCompressor", "type": "gasCompressor", "at": { "x": 2, "y": 1.5 }, "w": 1.105, "h": 1.6, "text": "C", "shaft": true}
```

### `heatExchanger`

Heat exchanger, origin at the centre. coil: the cycle-diagram symbol (a box with the working fluid in a zigzag tube from tubeIn, left, to tubeOut, right); use it for boilers, condensers and evaporators, with heat arrows at top or bottom. counterflow / parallel: a double-pipe exchanger in section, with the hot stream inside running right (hotIn to hotOut) and the cold stream in the jacket running left or right (coldIn to coldOut).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `boiler`, `steamCondenser`, `evaporator`

| Option | Meaning |
| --- | --- |
| `kind` | coil (default) \| counterflow \| parallel |
| `w` | length (default 1.6 coil, 3 otherwise) |
| `h` | height (default 1) |
| `text` | text above the coil inside the box, e.g. Boiler |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `tubeIn`, `tubeOut`, `hotIn`, `hotOut`, `coldIn`, `coldOut`

```json
{ "id": "heatExchanger", "type": "heatExchanger", "at": { "x": 2, "y": 1.5 }, "kind": "coil", "w": 2, "h": 1.4, "text": "Boiler" }
```

### `nozzle`

Nozzle or diffuser in section, flow left to right, origin on the axis at mid-length: converging, diverging or converging-diverging (de Laval) with smooth walls. Anchors inlet, throat and exit are on the axis; wallTop(t) and wallBottom(t) follow the walls from the inlet (0) to the exit (1). Refs hIn, hThroat, hExit are the drawn heights.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `diffuser`, `deLavalNozzle`

| Option | Meaning |
| --- | --- |
| `kind` | converging \| diverging \| convergingDiverging (default) |
| `L` | length (default 2.8) |
| `hIn` | inlet height (default 1.4; diverging 0.6) |
| `hThroat` | throat height (default 0.5; converging-diverging only) |
| `hExit` | exit height (default 1.1; converging 0.6) |
| `axis` | dashed centre line (default true) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `inlet`, `throat`, `exit`, `wallTop(t)`, `wallBottom(t)`

```json
{ "id": "nozzle", "type": "nozzle", "at": { "x": 2, "y": 1.5 }, "kind": "converging", "L": 2.8 }
```

### `manometer`

U-tube manometer, origin at the bottom of the bend. `dh` is the level difference, right level minus left (positive: right side higher, so the pressure on the left is higher). leftSurface and rightSurface are the exact liquid levels; leftEnd and rightEnd the open tube ends, where pipes attach. Ref dh.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `uTube`, `uTubeManometer`

| Option | Meaning |
| --- | --- |
| `w` | distance between the legs, centre to centre (default 0.9) |
| `h` | height of the legs above the origin (default 2.2) |
| `bore` | tube bore (default 0.16) |
| `dh` | right level minus left level (default 0.5) |
| `level` | mean liquid level above the origin (default 0.5 h) |
| `liquid` | liquid colour (default bodyFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `leftEnd`, `rightEnd`, `leftSurface`, `rightSurface`

```json
{ "id": "manometer", "type": "manometer", "at": { "x": 2, "y": 0.4 }, "w": 1.1, "h": 2.2, "bore": 0.22, "dh": -0.684, "level": 1.25 }
```

### `hydraulicPress`

Hydraulic press: a narrow and a wide cylinder joined at the bottom and closed by pistons. The origin is at the bottom left corner. smallPiston and largePiston are the middle of the pistons' upper faces, for load arrows. Refs d1 and d2 are the drawn bores and areaRatio = (d2/d1)² for circular pistons.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `hydraulicJack`, `hydraulicLift`

| Option | Meaning |
| --- | --- |
| `d1` | bore of the small cylinder (default 0.5) |
| `d2` | bore of the large cylinder (default 1.4) |
| `h` | height of the cylinders (default 1.6) |
| `y1` | height of the small piston's underside (default 0.62 h) |
| `y2` | height of the large piston's underside (default 0.62 h) |
| `gap` | wall-to-wall gap between the cylinders (default 0.5) |
| `liquid` | liquid colour (default bodyFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `smallPiston`, `largePiston`, `smallFace`, `largeFace`

```json
{ "id": "hydraulicPress", "type": "hydraulicPress", "at": { "x": 0.7, "y": 0.7 }, "d1": 0.5, "d2": 1.304, "h": 1.6 }
```

### `airfoil`

NACA four-digit aerofoil section computed from the standard thickness and camber equations. The origin is the quarter-chord point, about which it is pitched by `aoa` (nose up, flow from the left). Anchors: leadingEdge, trailingEdge, quarterChord, upper(t) and lower(t) at fraction t of the chord. Refs aoa, chord, thickness.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `aerofoil`, `wingSection`

| Option | Meaning |
| --- | --- |
| `naca` | four digits as text (default "2412") |
| `chord` | chord length (default 2.8) |
| `aoa` | angle of attack in degrees (default 0) |
| `showChord` | dashed chord line (default true) |
| `showCamber` | camber line (default false) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `leadingEdge`, `trailingEdge`, `quarterChord`, `upper(t)`, `lower(t)`

```json
{ "id": "airfoil", "type": "airfoil", "at": { "x": 1.3, "y": 1.5 }, "naca": "0012", "chord": 2.9, "aoa": 0.743 }
```

### `cylinderFlow`

Ideal (potential) flow past a circular cylinder at the origin, from left to right: 2n streamlines of ψ = U(r − R²/r) sin θ, equally spaced far upstream, with direction arrows. Lines crowd together over the top and bottom, where the speed is highest (2U). Anchors: stagnationFront, stagnationRear, surface(angle).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `flowPastCylinder`, `streamlines`

| Option | Meaning |
| --- | --- |
| `R` | cylinder radius (default 0.45) |
| `w` | width of the flow field (default 3.4) |
| `h` | height of the flow field (default 2.4) |
| `lines` | streamlines on each side of the axis, 1-10 (default 4) |
| `color` | streamline colour (default rayAlt) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `stagnationFront`, `stagnationRear`, `surface(angle)`

```json
{ "id": "cylinderFlow", "type": "cylinderFlow", "at": { "x": 2, "y": 1.5 }, "R": 0.401, "w": 3.3, "h": 1.9, "lines": 3 }
```

### `velocityProfile`

Velocity profile across a duct or over a wall: arrows from a vertical base line and their envelope. laminar: u = u_max(1 − (2y/h − 1)²). turbulent: the 1/7-power law from each wall. couette: linear, moving upper wall. boundaryLayer: Blasius-like growth to a free stream, over a lower wall only (its height h is 1.4 δ). uniform: plug flow. Origin at the lower wall on the base line; tip(t) is the envelope at height fraction t. Ref meanRatio = mean/maximum velocity (circular pipe for laminar and turbulent).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `flowProfile`

| Option | Meaning |
| --- | --- |
| `kind` | uniform \| laminar \| turbulent \| couette \| boundaryLayer (default laminar) |
| `h` | duct height (default 1.8) |
| `u` | length of the longest arrow (default 1.4) |
| `arrows` | number of arrows, 3-15 (default 7) |
| `walls` | draw the hatched walls (default true) |
| `color` | arrow colour (default velocity) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `max`, `topWall`, `tip(t)`, `base(t)`

```json
{ "id": "velocityProfile", "type": "velocityProfile", "at": { "x": 1.3, "y": 0.6 }, "kind": "uniform", "h": 1.8, "u": 1.5 }
```

### `compositeWall`

Steady conduction through a plane wall of one or more layers: layer widths are to scale and the temperature line is computed from the layers' resistances t/k, so the steepest drop is in the best insulator. Origin at the bottom left corner. interface(k) is the temperature line at interface k (0 = left face). Refs: q (heat flux = ΔT / Σ(t/k)) and T0, T1, … at the interfaces.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `planeWall`, `layeredWall`

| Option | Meaning |
| --- | --- |
| `layers` | [{t: thickness, k: conductivity, text?: name}, ...] from left to right (t in any one unit) |
| `T1` | left face temperature |
| `T2` | right face temperature |
| `w` | drawn total width (default 2.4) |
| `h` | height (default 2) |
| `showLine` | draw the temperature line (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `interface(k)`, `layer(k)`

```json
{ "id": "compositeWall", "type": "compositeWall", "at": { "x": 0.6, "y": 0.5 }, "w": 2.8, "h": 2, "T1": 800, "T2": 350, "layers": [{ "t": 10, "k": 0.7, "text": "brick" },{ "t": 8, "k": 0.05, "text": "wool" },{ "t": 8, "k": 1.2, "text": "tile" }]}
```

## Circuits

### `resistor`

Resistor (zig-zag), as in the template schematic: 0.6 wide, pins pin0/pin1 at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "resistor", "type": "resistor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "resistor_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "resistor.pin0"]}
{ "id": "resistor_r", "type": "wire", "points": ["resistor.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `capacitor`

Capacitor: two plates between pins at ±0.15; `variant: "polarized"` curves the minus plate and adds a + mark.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `variant` | "polarized" for an electrolytic capacitor |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "capacitor", "type": "capacitor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "capacitor_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "capacitor.pin0"]}
{ "id": "capacitor_r", "type": "wire", "points": ["capacitor.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `inductor`

Inductor: four half-turns between pins at ±0.36, as in the template schematic (bumps below the axis; flip puts them above).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "inductor", "type": "inductor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "inductor_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "inductor.pin0"]}
{ "id": "inductor_r", "type": "wire", "points": ["inductor.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `voltageSource`

Independent voltage source: circle r 0.18 with + (pin0 side) and − marks, as in the template schematic.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `dcSource`, `voltage-source`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "voltageSource", "type": "voltageSource", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "voltageSource_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "voltageSource.pin0"]}
{ "id": "voltageSource_r", "type": "wire", "points": ["voltageSource.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `currentSource`

Independent current source: circle r 0.18 with an arrow from pin0 to pin1, as in the template schematic.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `current-source`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "currentSource", "type": "currentSource", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "currentSource_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "currentSource.pin0"]}
{ "id": "currentSource_r", "type": "wire", "points": ["currentSource.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `switch`

Single-pole switch (template geometry): open by default, `closed: true` closes it.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `spst`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `closed` | boolean (default false) |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "switch", "type": "switch", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "switch_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "switch.pin0"]}
{ "id": "switch_r", "type": "wire", "points": ["switch.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `circuitGround`

Ground symbol (template geometry): its single pin is at the origin (pin0 = pin1).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `groundSymbol`, `earth`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `pin0`, `pin1`

```json
{ "id": "circuitGround", "type": "circuitGround", "at": { "x": 2, "y": 1.9 }, "scale": 2.4 }
{ "id": "circuitGround_w", "type": "wire", "points": [{ "x": 0.8, "y": 2.3 },{ "x": 2, "y": 2.3 }, "circuitGround.pin0"]}
```

### `battery`

Battery of `cells` cells (long plate +, short plate −); + is pin0. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `cells` | 1-6 (default 2) |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "battery", "type": "battery", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "battery_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "battery.pin0"]}
{ "id": "battery_r", "type": "wire", "points": ["battery.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `cell`

Single electrochemical cell (one long + plate, one short − plate); + is pin0. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "cell", "type": "cell", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "cell_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "cell.pin0"]}
{ "id": "cell_r", "type": "wire", "points": ["cell.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `bulb`

Lamp: a circle with a cross (IEC); pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `lamp`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "bulb", "type": "bulb", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "bulb_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "bulb.pin0"]}
{ "id": "bulb_r", "type": "wire", "points": ["bulb.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `ammeter`

Ammeter: a circle with "A"; pins at ±0.3. The letter must fit inside the circle at the current zoom (raise scale if the gate says it does not).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `textSize` | 11-13 (default 11) |
| `text` | override the letter |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "ammeter", "type": "ammeter", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "ammeter_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "ammeter.pin0"]}
{ "id": "ammeter_r", "type": "wire", "points": ["ammeter.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `voltmeter`

Voltmeter: a circle with "V"; pins at ±0.3. The letter must fit inside the circle at the current zoom (raise scale if the gate says it does not).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `textSize` | 11-13 (default 11) |
| `text` | override the letter |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "voltmeter", "type": "voltmeter", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "voltmeter_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "voltmeter.pin0"]}
{ "id": "voltmeter_r", "type": "wire", "points": ["voltmeter.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `ohmmeter`

Ohmmeter: a circle with "Ω"; pins at ±0.3. The letter must fit inside the circle at the current zoom (raise scale if the gate says it does not).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `textSize` | 11-13 (default 11) |
| `text` | override the letter |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "ohmmeter", "type": "ohmmeter", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "ohmmeter_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "ohmmeter.pin0"]}
{ "id": "ohmmeter_r", "type": "wire", "points": ["ohmmeter.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `galvanometer`

Galvanometer: a circle with "G"; pins at ±0.3. The letter must fit inside the circle at the current zoom (raise scale if the gate says it does not).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `textSize` | 11-13 (default 11) |
| `text` | override the letter |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "galvanometer", "type": "galvanometer", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "galvanometer_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "galvanometer.pin0"]}
{ "id": "galvanometer_r", "type": "wire", "points": ["galvanometer.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `diode`

Diode: anode (pin0) to cathode (pin1); pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "diode", "type": "diode", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "diode_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "diode.pin0"]}
{ "id": "diode_r", "type": "wire", "points": ["diode.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `zener`

Zener diode: a diode whose bar has bent ends; anode pin0, cathode pin1.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `zenerDiode`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "zener", "type": "zener", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "zener_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "zener.pin0"]}
{ "id": "zener_r", "type": "wire", "points": ["zener.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `led`

Light-emitting diode: a diode with two outward arrows; anode pin0, cathode pin1.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `lightEmittingDiode`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "led", "type": "led", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "led_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "led.pin0"]}
{ "id": "led_r", "type": "wire", "points": ["led.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `acSource`

AC voltage source: a circle with one sine period; pins at ±0.18 (use span for longer leads).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `sineSource`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "acSource", "type": "acSource", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "acSource_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "acSource.pin0"]}
{ "id": "acSource_r", "type": "wire", "points": ["acSource.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `potentiometer`

Potentiometer: a resistor with a wiper arrow from above; pins pin0, pin1 and wiper.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `rheostat`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `wiper`, `start`, `end`

```json
{ "id": "potentiometer", "type": "potentiometer", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "potentiometer_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "potentiometer.pin0"]}
{ "id": "potentiometer_r", "type": "wire", "points": ["potentiometer.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `fuse`

Fuse: a small rectangle with the conductor through it; pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "fuse", "type": "fuse", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "fuse_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "fuse.pin0"]}
{ "id": "fuse_r", "type": "wire", "points": ["fuse.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `spdtSwitch`

Single-pole double-throw switch: common on the left (pin0), throws pin1 (upper) and pin2 (lower). `closed: true` selects the lower throw.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `changeoverSwitch`, `spdt`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `closed` | boolean: lower throw (default upper) |

**Anchors:** `center`, `pin0`, `pin1`, `pin2`, `common`, `upper`, `lower`

```json
{ "id": "spdtSwitch", "type": "spdtSwitch", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "spdtSwitch_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "spdtSwitch.common"]}
{ "id": "spdtSwitch_a", "type": "wire", "points": ["spdtSwitch.upper",{ "x": 3.5, "y": 1.79 }]}
{ "id": "spdtSwitch_b", "type": "wire", "points": ["spdtSwitch.lower",{ "x": 3.5, "y": 1.21 }]}
```

### `pushButton`

Normally-open push-button switch; `closed: true` draws it pressed. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `pushSwitch`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |
| `closed` | pressed (default false) |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "pushButton", "type": "pushButton", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "pushButton_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "pushButton.pin0"]}
{ "id": "pushButton_r", "type": "wire", "points": ["pushButton.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `bjt`

Bipolar transistor (type npn or pnp, or variant "pnp"): base pin on the left, collector up, emitter down, with the emitter arrow and an envelope circle.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `transistor`, `npn`, `pnp`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `variant` | npn (default) \| pnp |

**Anchors:** `center`, `base`, `collector`, `emitter`, `pin0`, `pin1`, `pin2`

```json
{ "id": "bjt", "type": "bjt", "at": { "x": 2, "y": 1.5 }, "scale": 2.2, "variant": "npn" }
```

### `mosfet`

Enhancement MOSFET (variant "n" or "p"): gate on the left, drain up, source down, with the body arrow (into the channel for n) and the source tied to the body.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `nmos`, `pmos`, `fet`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `variant` | n (default) \| p |

**Anchors:** `center`, `gate`, `drain`, `source`, `pin0`, `pin1`, `pin2`

```json
{ "id": "mosfet", "type": "mosfet", "at": { "x": 2, "y": 1.5 }, "scale": 2.2, "variant": "n" }
```

### `opamp`

Operational amplifier: a triangle pointing +x; inverting input (inMinus) on top unless `flip`, non-inverting (inPlus) below, output on the right; `variant: "supply"` adds vPlus/vMinus leads.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `opAmp`, `amplifier`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees (0: pin0 left, pin1 right) |
| `scale` | size factor (default 1; symbol widths match the template schematic in world units) |
| `flip` | mirror across the axis |
| `variant` | "supply" draws the supply leads |

**Anchors:** `center`, `inMinus`, `inPlus`, `out`, `vPlus`, `vMinus`, `pin0`, `pin1`, `pin2`

```json
{ "id": "opamp", "type": "opamp", "at": { "x": 2, "y": 1.5 }, "scale": 2.2, "variant": "supply" }
```

### `wire`

Circuit wire through `points` (pins and corners), 1.4 px ink. `orthogonal: "hv"` or `"vh"` inserts a corner between points that are not axis-aligned. Crossing wires are not connected; mark real nodes with a junction. It may touch the parts whose pins it names.

**Positioning:** by point references · **Aliases:** `conductor`

| Option | Meaning |
| --- | --- |
| `points` | pins and corner points |
| `orthogonal` | none (default) \| hv \| vh |
| `color` | palette colour |
| `width` | px (default 1.4) |

**Anchors:** `start`, `end`, `vertex(k)`, `at(t)`

```json
{ "id": "wire", "type": "wire", "points": [{ "x": 0.6, "y": 0.9 },{ "x": 3.4, "y": 2.1 }], "orthogonal": "hv" }
```

### `junction`

Junction dot at a circuit node. It names the `wires` that meet there and is accepted only at a real node: at least three wire ends or pass-throughs at the dot (a wire passing through counts twice). Elsewhere it fails with E_CONSTRAINT_VIOLATED. The wires it names may touch each other.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `node_dot`, `connectionDot`

| Option | Meaning |
| --- | --- |
| `wires` | ids of the wires meeting at the dot |
| `color` | palette colour |

**Anchors:** `center`

```json
{ "id": "junction", "type": "junction", "at": { "x": 2, "y": 1.5 }, "wires": ["junction_a", "junction_b"]}
{ "id": "junction_a", "type": "wire", "points": [{ "x": 0.6, "y": 1.5 },{ "x": 3.4, "y": 1.5 }]}
{ "id": "junction_b", "type": "wire", "points": [{ "x": 2, "y": 1.5 },{ "x": 2, "y": 0.6 }]}
```

### `impedance`

Rectangle symbol: the IEC resistor, or a general impedance or load Z. Use `resistor` for the zig-zag (ANSI) form. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `resistorIEC`, `resistorBox`, `loadBox`

| Option | Meaning |
| --- | --- |
| `text` | text inside, e.g. Z (must fit; usually use label instead) |
| `textSize` | 11-13 (default 11) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "impedance", "type": "impedance", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "impedance_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "impedance.pin0"]}
{ "id": "impedance_r", "type": "wire", "points": ["impedance.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `thermistor`

Thermistor (IEC): a rectangle resistor crossed by a line with a flat foot. variant ntc or ptc adds −t° or +t° at the foot. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `variant` | plain \| ntc \| ptc (default plain) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "thermistor", "type": "thermistor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4, "span": 2.6, "variant": "plain" }
```

### `photoresistor`

Light-dependent resistor (LDR): a rectangle resistor with two arrows of incoming light. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `ldr`, `lightDependentResistor`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "photoresistor", "type": "photoresistor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "photoresistor_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "photoresistor.pin0"]}
{ "id": "photoresistor_r", "type": "wire", "points": ["photoresistor.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `variableCapacitor`

Variable capacitor: two plates crossed by a diagonal arrow. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `trimmer`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "variableCapacitor", "type": "variableCapacitor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "variableCapacitor_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "variableCapacitor.pin0"]}
{ "id": "variableCapacitor_r", "type": "wire", "points": ["variableCapacitor.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `crystal`

Quartz crystal (resonator): a rectangle between two plates. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `quartzCrystal`, `resonator`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "crystal", "type": "crystal", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "crystal_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "crystal.pin0"]}
{ "id": "crystal_r", "type": "wire", "points": ["crystal.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `transformer`

Transformer with facing windings. iron (two core lines), air (no core) or centreTapped (iron core and a secondary tap). Primary pins p1 (top) and p2 on the left, secondary s1 (top) and s2 on the right, 0.8 apart; `tap` is the centre tap (for other variants, the middle of the secondary). Dots mark in-phase ends.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `variant` | iron \| air \| centreTapped (default iron) |
| `dots` | polarity dots at p1 and s1 (default true) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `p1`, `p2`, `s1`, `s2`, `tap`, `pin0`, `pin1`

```json
{ "id": "transformer", "type": "transformer", "at": { "x": 2, "y": 1.5 }, "scale": 2.2, "variant": "iron" }
```

### `motor`

Electric motor: a circle with M and the mark of its supply (dc a bar, ac a sine, threePhase 3~). Pins at ±0.35; for a three-phase machine also take its lines to rim points a, b, c on top. The text must fit: use scale 1.8 or more at 50 px per unit.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `electricMotor`

| Option | Meaning |
| --- | --- |
| `variant` | dc \| ac \| threePhase (default dc) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `a`, `b`, `c`, `start`, `end`

```json
{ "id": "motor", "type": "motor", "at": { "x": 2, "y": 1.5 }, "scale": 2.4, "variant": "dc" }
```

### `generator`

Electric generator: a circle with G and the mark of its supply (dc a bar, ac a sine, threePhase 3~). Pins at ±0.35; for a three-phase machine also take its lines to rim points a, b, c on top. The text must fit: use scale 1.8 or more at 50 px per unit.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `alternator`, `dynamo`

| Option | Meaning |
| --- | --- |
| `variant` | dc \| ac \| threePhase (default dc) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `a`, `b`, `c`, `start`, `end`

```json
{ "id": "generator", "type": "generator", "at": { "x": 2, "y": 1.5 }, "scale": 2.4, "variant": "dc" }
```

### `relay`

Relay: a coil (rectangle, pins a1 top and a2 bottom) linked by a dashed line to a changeover contact on the right: common at the bottom, normally closed nc and normally open no on top. closed: true draws it energised.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `closed` | energised: the contact rests on no (default false) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `a1`, `a2`, `common`, `nc`, `no`, `pin0`, `pin1`

```json
{ "id": "relay", "type": "relay", "at": { "x": 2, "y": 1.5 }, "scale": 2.2, "closed": true}
```

### `circuitBreaker`

Circuit breaker (IEC): a switch contact with a cross at the fixed contact. closed: true closes it. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `breaker`

| Option | Meaning |
| --- | --- |
| `closed` | boolean (default false) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `start`, `end`

```json
{ "id": "circuitBreaker", "type": "circuitBreaker", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "circuitBreaker_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "circuitBreaker.pin0"]}
{ "id": "circuitBreaker_r", "type": "wire", "points": ["circuitBreaker.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `schottkyDiode`

Schottky diode: a diode whose cathode bar has square S-shaped ends; anode pin0, cathode pin1.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `schottky`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "schottkyDiode", "type": "schottkyDiode", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "schottkyDiode_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "schottkyDiode.pin0"]}
{ "id": "schottkyDiode_r", "type": "wire", "points": ["schottkyDiode.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `photodiode`

Photodiode: a diode with two arrows of incoming light; anode pin0, cathode pin1. (An LED has outgoing arrows.)

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "photodiode", "type": "photodiode", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
{ "id": "photodiode_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "photodiode.pin0"]}
{ "id": "photodiode_r", "type": "wire", "points": ["photodiode.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `thyristor`

Thyristor (SCR): a diode with a gate lead from the cathode side; anode pin0, cathode pin1, gate.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `scr`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `gate`, `anode`, `cathode`, `start`, `end`

```json
{ "id": "thyristor", "type": "thyristor", "at": { "x": 2, "y": 1.5 }, "scale": 2.6, "span": 2.6 }
```

### `triac`

Triac: two opposed triangles between two bars with a gate; main terminals mt1 (pin1, gate side) and mt2 (pin0).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `gate`, `mt2`, `mt1`, `start`, `end`

```json
{ "id": "triac", "type": "triac", "at": { "x": 2, "y": 1.5 }, "scale": 2.6, "span": 2.6 }
```

### `jfet`

Junction FET, variant n (gate arrow into the channel) or p (arrow out): gate left, drain top, source bottom.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `variant` | n \| p (default n) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `gate`, `drain`, `source`, `pin0`, `pin1`, `pin2`, `g`, `d`, `s`

```json
{ "id": "jfet", "type": "jfet", "at": { "x": 2, "y": 1.5 }, "scale": 2.4, "variant": "n" }
```

### `igbt`

Insulated-gate bipolar transistor (n-channel): gate left, collector top, emitter bottom with an outgoing arrow.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `gate`, `collector`, `emitter`, `pin0`, `pin1`, `pin2`, `g`, `c`, `e`

```json
{ "id": "igbt", "type": "igbt", "at": { "x": 2, "y": 1.5 }, "scale": 2.4 }
```

### `dependentSource`

Dependent (controlled) source: a diamond with + and − (voltage, + at pin0) or an arrow from pin0 to pin1 (current). Write the controlling law in the label, e.g. 2i_x or g_m v_{gs}. Pins at ±0.3.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `controlledSource`

| Option | Meaning |
| --- | --- |
| `variant` | voltage \| current (default voltage) |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |
| `span` | pin-to-pin distance (world); leads are extended |

**Anchors:** `center`, `pin0`, `pin1`, `plus`, `minus`, `start`, `end`

```json
{ "id": "dependentSource", "type": "dependentSource", "at": { "x": 2, "y": 1.5 }, "scale": 2.4, "variant": "voltage" }
{ "id": "dependentSource_l", "type": "wire", "points": [{ "x": 0.5, "y": 1.5 }, "dependentSource.pin0"]}
{ "id": "dependentSource_r", "type": "wire", "points": ["dependentSource.pin1",{ "x": 3.5, "y": 1.5 }]}
```

### `antenna`

Antenna: a mast with a V-shaped top; its single pin is at the bottom (the origin).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `aerial`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `pin0`, `feed`

```json
{ "id": "antenna", "type": "antenna", "at": { "x": 2, "y": 0.8 }, "scale": 2.4 }
```

### `loudspeaker`

Loudspeaker: a box and cone facing right, with pins pin0 (upper) and pin1 (lower) on the left.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `speaker`

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `pin0`, `pin1`

```json
{ "id": "loudspeaker", "type": "loudspeaker", "at": { "x": 2, "y": 1.5 }, "scale": 2.6 }
```

### `microphone`

Microphone (IEC): a circle with a bar on its sound side (right), pins pin0 (upper) and pin1 (lower) on the left.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rotation` | degrees |
| `scale` | size factor (default 1; use the same scale as the other symbols of the circuit) |
| `flip` | mirror across the axis |

**Anchors:** `center`, `pin0`, `pin1`

```json
{ "id": "microphone", "type": "microphone", "at": { "x": 2, "y": 1.5 }, "scale": 2.6 }
```

### `threePhaseSource`

Three-phase source as three AC sources in star (wye, about the neutral n at the origin) or in delta. Terminals a (top), b (lower right) and c (lower left), in positive sequence clockwise; the phase shift of each source is up to the labels you add.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `wyeSource`, `deltaSource`

| Option | Meaning |
| --- | --- |
| `connection` | wye (default) \| delta |
| `size` | neutral-to-terminal distance (default 1.2) |
| `radius` | radius of the source circles (default 0.2 of size) |
| `names` | name the terminals a, b, c and n (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `a`, `b`, `c`, `n`, `phaseA`, `phaseB`, `phaseC`

```json
{ "id": "threePhaseSource", "type": "threePhaseSource", "at": { "x": 2, "y": 1.25 }, "size": 1.15, "connection": "wye" }
```

## Logic and controls

### `logicGate`

Logic gate (AND, OR, NOT, NAND, NOR, XOR, XNOR, BUF). style iec (default) matches Kinetra's logic schematic; ansi draws the distinctive shapes. Origin at the body centre; pins in(k) top to bottom (also in0..in3) and out.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `gate`

| Option | Meaning |
| --- | --- |
| `kind` | AND \| OR \| NOT \| NAND \| NOR \| XOR \| XNOR \| BUF |
| `inputs` | 1-8 (default 2; NOT/BUF 1) |
| `w` | body width (world, default 1.12) |
| `rotation` | degrees |
| `style` | iec \| ansi |
| `text` | replace the IEC mark (e.g. a name) |

**Anchors:** `center`, `out`, `in(k)`, `in0`, `in1`, `in2`, `in3`, `top`, `bottom`

```json
{ "id": "logicGate", "type": "logicGate", "at": { "x": 1.15, "y": 1.6 }, "kind": "AND", "inputs": 3, "w": 1.1 }
{ "id": "logicGate_b", "type": "logicGate", "at": { "x": 2.95, "y": 1.6 }, "kind": "AND", "style": "ansi", "w": 0.8 }
```

### `flipFlop`

Flip-flop box (D, JK, T, SR) with its input names inside, a clock triangle (unless clock: false for a latch), and outputs Q and Q̄. Origin at the centre. Pins: d / j / k / t / s / r, clk, q, qbar.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `latch`, `ff`

| Option | Meaning |
| --- | --- |
| `kind` | D \| JK \| T \| SR |
| `w` | width (default 1.2) |
| `h` | height (default 1.6) |
| `clock` | edge-triggered clock input (default true) |
| `size` | text size 11-13 (default 11) |

**Anchors:** `center`, `d`, `j`, `k`, `t`, `s`, `r`, `clk`, `q`, `qbar`, `top`, `bottom`

```json
{ "id": "flipFlop", "type": "flipFlop", "at": { "x": 2, "y": 1.5 }, "kind": "D", "clock": true, "w": 1.3, "h": 1.7 }
```

### `summingJunction`

Block-diagram summing junction: a circle (with an X, a Σ, or plain) and a sign beside each signed input port. Ports: left, right, top, bottom (on the rim).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `sum`, `summer`

| Option | Meaning |
| --- | --- |
| `r` | radius (world, default 0.22) |
| `signs` | {left: "+", bottom: "-", ...} |
| `style` | cross (default) \| sigma \| plain |

**Anchors:** `center`, `left`, `right`, `top`, `bottom`, `rim(angle)`

```json
{ "id": "summingJunction", "type": "summingJunction", "at": { "x": 2, "y": 1.5 }, "r": 0.3, "style": "cross", "signs": { "left": "+", "bottom": "-" }}
{ "id": "summingJunction_in", "type": "connector", "from": { "x": 0.5, "y": 1.5 }, "to": "summingJunction.left" }
{ "id": "summingJunction_fb", "type": "connector", "from": { "x": 2, "y": 0.4 }, "to": "summingJunction.bottom" }
{ "id": "summingJunction_out", "type": "connector", "from": "summingJunction.right", "to": { "x": 3.5, "y": 1.5 }}
```

### `takeoff`

Take-off (pick-off) point on a signal line: a dot at the origin. It may touch the line it is attached to (at/attach).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `pickoff`, `branchPoint`

| Option | Meaning |
| --- | --- |
| `color` | palette colour |

**Anchors:** `center`

```json
{ "id": "takeoff", "type": "takeoff", "at": "takeoff_line.at(0.5)" }
{ "id": "takeoff_line", "type": "connector", "from": { "x": 0.5, "y": 1.8 }, "to": { "x": 3.5, "y": 1.8 }}
{ "id": "takeoff_br", "type": "connector", "from": "takeoff", "to": { "x": 2, "y": 0.7 }, "route": "orthogonal", "mayTouch": ["takeoff_line"]}
```

### `state`

State of a finite-state machine: a circle with its name, a second ring when accepting, and an optional initial-state arrow coming in from direction `initial` (degrees, e.g. 180 for from the left). Round, so transitions and self-loops attach to its rim.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fsmState`

| Option | Meaning |
| --- | --- |
| `r` | radius (world, default 0.4) |
| `text` | state name |
| `accepting` | double ring (default false) |
| `initial` | direction the start arrow comes from (degrees) |
| `textSize` | 11-13 |
| `fill` | palette colour (default white) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `rim(angle)`, `initialTail`

```json
{ "id": "state", "type": "state", "at": { "x": 2.3, "y": 1.5 }, "r": 0.5, "text": "q_0", "accepting": true, "initial": 180 }
```

### `transition`

Transition arrow between two round parts (states): straight when bend is 0, otherwise a circular arc bulging to the left of from->to by bend x the centre distance (use opposite signs for the two directions of a pair). It starts and ends exactly on the rims and may touch both states.

**Positioning:** by point references · **Aliases:** `fsmTransition`

| Option | Meaning |
| --- | --- |
| `from` | state id |
| `to` | state id |
| `bend` | -0.45..0.45 (default 0) |
| `color` | palette colour |
| `width` | px (default 1.6) |
| `labelAt` | label slot t (default 0.5) |

**Anchors:** `start`, `end`, `mid`, `slot(t)`

```json
{ "id": "transition", "type": "transition", "from": "transition_a", "to": "transition_b", "bend": 0.3, "label": "1" }
{ "id": "transition_back", "type": "transition", "from": "transition_b", "to": "transition_a", "bend": 0.3, "label": "0" }
{ "id": "transition_a", "type": "state", "at": { "x": 1, "y": 1.5 }, "r": 0.38, "text": "A" }
{ "id": "transition_b", "type": "state", "at": { "x": 3, "y": 1.5 }, "r": 0.38, "text": "B" }
```

### `selfLoop`

Self-loop on a round part (a state): a loop centred in direction `angle` (default 90, on top) that leaves and re-enters the rim, with its arrowhead on re-entry.

**Positioning:** by point references · **Aliases:** `loop`

| Option | Meaning |
| --- | --- |
| `state` | state id |
| `angle` | where the loop sits (degrees, default 90) |
| `size` | loop radius as a fraction of the state radius (default 0.7) |
| `direction` | ccw (default) \| cw |
| `color` | palette colour |
| `width` | px (default 1.6) |

**Anchors:** `apex`, `start`, `end`, `center`

```json
{ "id": "selfLoop", "type": "selfLoop", "state": "selfLoop_s", "angle": 90, "label": "a" }
{ "id": "selfLoop_s", "type": "state", "at": { "x": 2, "y": 1.15 }, "r": 0.45, "text": "q_1" }
```

### `chip`

Block with named pins on any side: an integrated circuit, a module or a datapath unit. List the pin names per side, top to bottom or left to right; a name starting with > gets a clock wedge, with ! an inversion bubble. leftPin(k), rightPin(k), topPin(k), bottomPin(k) are the outer ends of the pins, counted from 0.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `integratedCircuit`, `ic`, `moduleBlock`

| Option | Meaning |
| --- | --- |
| `w` | width (default 1.6) |
| `h` | height (default 2) |
| `text` | name in the middle |
| `subtext` | second line under the name |
| `textSize` | 11-13 (default 12) |
| `left` | ["A", "B", ">CLK", "!RST"] |
| `right` | pin names |
| `top` | pin names |
| `bottom` | pin names |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `leftPin(k)`, `rightPin(k)`, `topPin(k)`, `bottomPin(k)`

```json
{ "id": "chip", "type": "chip", "at": { "x": 2, "y": 1.5 }, "w": 2.2, "h": 2, "text": "U1", "left": ["A", "B", ">C"], "right": ["Q", "!Q"], "top": ["EN"], "bottom": ["!R"]}
```

### `register`

Clocked register: data in D (left), clock wedge (left, below), data out Q (right) and an optional enable on top. Named anchors are the outer ends of the pins, as are leftPin(k) and rightPin(k), counted from the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `dRegister`

| Option | Meaning |
| --- | --- |
| `bits` | width in bits, shown under the name (optional) |
| `enable` | enable input EN on top (default true) |
| `text` | name in the box (default set by the part) |
| `w` | width (default 1.5) |
| `h` | height (default 1.6) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `d`, `clk`, `q`, `en`, `leftPin(k)`, `rightPin(k)`

```json
{ "id": "register", "type": "register", "at": { "x": 2, "y": 1.4 }, "w": 1.8, "h": 1.6, "bits": 8 }
```

### `memoryBlock`

Memory block: address and write data on the left, read data on the right, write enable on top and a clock wedge below. rom: true leaves out the write ports. `words` and `bits` are shown as words × bits. Named anchors are the outer ends of the pins, as are leftPin(k) and rightPin(k), counted from the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `ram`, `rom`

| Option | Meaning |
| --- | --- |
| `words` | number of words (optional) |
| `bits` | word width (optional) |
| `rom` | read-only memory (default false) |
| `text` | name in the box (default set by the part) |
| `w` | width (default 1.9) |
| `h` | height (default 2.1) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `address`, `writeData`, `readData`, `writeEnable`, `clk`, `leftPin(k)`, `rightPin(k)`

```json
{ "id": "memoryBlock", "type": "memoryBlock", "at": { "x": 2, "y": 1.5 }, "w": 2.2, "h": 1.9, "rom": true, "words": 256, "bits": 8 }
```

### `decoder`

Binary decoder with n address inputs and 2^n outputs (n = 1-4), or the reverse encoder; inputs A0 (top) upward on the left, outputs Y0 (top) upward on the right. Use leftPin(k) and rightPin(k). Named anchors are the outer ends of the pins, as are leftPin(k) and rightPin(k), counted from the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `binaryDecoder`

| Option | Meaning |
| --- | --- |
| `inputs` | address bits n, 1-4 (default 2) |
| `encoder` | draw an encoder: 2^n inputs, n outputs (default false) |
| `enable` | enable input EN on top (default true) |
| `text` | name in the box (default set by the part) |
| `w` | width (default 1.5) |
| `h` | height (default 2.2) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `en`, `leftPin(k)`, `rightPin(k)`

```json
{ "id": "decoder", "type": "decoder", "at": { "x": 2, "y": 1.4 }, "w": 2, "h": 2, "inputs": 1, "encoder": true}
```

### `adder`

Adder block: half (A, B in; S and carry C out) or full (with carry in C_in and carry out C_out). Named anchors are the outer ends of the pins, as are leftPin(k) and rightPin(k), counted from the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `halfAdder`, `fullAdder`

| Option | Meaning |
| --- | --- |
| `kind` | full (default) \| half |
| `text` | name in the box (default set by the part) |
| `w` | width (default 1.6) |
| `h` | height (default 1.8) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `a`, `b`, `cin`, `sum`, `carry`, `leftPin(k)`, `rightPin(k)`

```json
{ "id": "adder", "type": "adder", "at": { "x": 2, "y": 1.5 }, "w": 2.2, "h": 1.8, "kind": "full" }
```

### `mux`

Multiplexer (or demultiplexer): a trapezium with numbered data inputs on its long side, one output, and a select input at the bottom. in(k) counts from the top, 0-based; for a demultiplexer the numbered pins are out(k) on the right and the single pin is `single` on the left. `sel` is the select pin.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `multiplexer`, `demux`, `demultiplexer`

| Option | Meaning |
| --- | --- |
| `inputs` | data pins, 2-16 (default 2) |
| `demux` | draw a demultiplexer (default false) |
| `w` | width (default 0.7) |
| `h` | height of the long side (default 1.8) |
| `text` | text inside (default none) |
| `numbers` | number the data pins (default true) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `single`, `out`, `sel`, `in(k)`, `outPin(k)`

```json
{ "id": "mux", "type": "mux", "at": { "x": 2, "y": 1.6 }, "inputs": 2, "w": 0.8, "h": 1.9, "demux": true}
```

### `alu`

Arithmetic logic unit: the notched trapezium with operand inputs a (upper left) and b (lower left), result `out` on the right and the operation input `op` on top; `flags` leaves at the bottom.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `arithmeticLogicUnit`

| Option | Meaning |
| --- | --- |
| `w` | width (default 1) |
| `h` | height (default 2) |
| `text` | text inside (default ALU) |
| `lead` | pin length (default 0.25) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `a`, `b`, `out`, `op`, `flags`

```json
{ "id": "alu", "type": "alu", "at": { "x": 2, "y": 1.4 }, "w": 1.3, "h": 1.9 }
```

### `bus`

Multi-bit bus through `points`: a thick line with a slash and its width in bits, and an arrowhead at the end. It may touch the parts whose pins it names.

**Positioning:** by point references · **Aliases:** `busLine`, `multiWire`

| Option | Meaning |
| --- | --- |
| `points` | pins and corner points |
| `bits` | width shown at the slash, a number or text such as n |
| `arrow` | end (default) \| both \| none |
| `slashAt` | position of the slash, 0.05-0.95 (default 0.5) |
| `color` | palette colour (default mechanismDark) |

**Anchors:** `start`, `end`, `mid`, `vertex(k)`, `at(t)`

```json
{ "id": "bus", "type": "bus", "points": [{ "x": 0.6, "y": 1.9 },{ "x": 2.8, "y": 1.9 },{ "x": 2.8, "y": 0.9 }], "bits": 8, "slashAt": 0.35 }
```

### `timingDiagram`

Digital timing diagram: one row per signal, one character per time slot, as a logic analyser shows it. Wave characters: 0 low, 1 high, p a clock period (high then low), = a new bus value (its text comes from data, in order), x unknown (hatched), z high impedance (mid level), . repeat the previous slot. Origin at the bottom left of the wave area; names are to its left. time(t) is the top of the grid at slot t (0 = start), row(k) the middle of row k (0 = top) at the left edge.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `waveforms`, `logicTraces`

| Option | Meaning |
| --- | --- |
| `signals` | [{name: "CLK", wave: "pppp"}, {name: "DATA", wave: "x=.=", data: ["A1", "B2"]}, ...] |
| `period` | width of one slot (default 0.5) |
| `rowHeight` | row spacing (default 0.55) |
| `grid` | dotted slot lines (default true) |
| `textSize` | 11-13 (default 11) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `time(t)`, `row(k)`

```json
{ "id": "timingDiagram", "type": "timingDiagram", "at": { "x": 1.1, "y": 0.55 }, "period": 0.45, "rowHeight": 0.62, "signals": [{ "name": "CLK", "wave": "pppppp" },{ "name": "EN", "wave": "01..0." },{ "name": "D", "wave": "x=.=.z", "data": ["A1", "B2"]}]}
```

### `sevenSegment`

Seven-segment display showing one hexadecimal digit (b and d in lower-case form); lit segments are coloured, the others pale. Optional segment letters a-g. Origin at the centre. Ref lit = number of lit segments.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `segmentDisplay`

| Option | Meaning |
| --- | --- |
| `digit` | 0-9 or A-F (default 8) |
| `h` | digit height (default 1.6) |
| `letters` | name the segments a-g (default false) |
| `color` | lit colour (default force) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "sevenSegment", "type": "sevenSegment", "at": { "x": 2, "y": 1.5 }, "h": 1.5, "digit": "2", "letters": true}
```

## Plots

### `axes`

Cartesian plot axes. The origin is the bottom-left corner of the plot area (w x h world units). Each axis: {min, max, scale: linear|log, ticks: count or list, label, unit, grid, decimals, minor (log)}. Optional y2 (right axis). frame: axes (left and bottom), box, or cross (axes through data zero with arrowheads). Series, shades, points and annotations name these axes.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `plot`, `chartAxes`

| Option | Meaning |
| --- | --- |
| `w` | plot width (world) |
| `h` | plot height (world) |
| `x` | axis spec |
| `y` | axis spec |
| `y2` | optional right axis spec |
| `frame` | axes (default) \| box \| cross |
| `textSize` | tick text 11-13 (default 11) |

**Anchors:** `origin`, `bottomLeft`, `topLeft`, `topRight`, `bottomRight`, `center`, `zero`, `x(v)`, `y(v)`, `y2(v)`

```json
{ "id": "axes", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0, "max": 4, "ticks": 4, "label": "t", "unit": "s", "grid": true}, "y": { "min": 0, "max": 2, "ticks": 2, "grid": true}, "frame": "axes" }
```

### `series`

A data series on an axes (or polarAxes) element: y = fn(x) over `domain` (default the x range), parametric {x, y} over `t`, polar r = fn(theta) (theta in radians; domain in degrees), or `data` [[x, y], ...]. Drawn as a line, markers or both, clipped to the plot area; points off a log axis are skipped. It may touch its axes.

**Positioning:** by point references · **Aliases:** `dataSeries`, `graph`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `fn` | expression in x |
| `domain` | [x0, x1] |
| `x` | parametric x(t) |
| `y` | parametric y(t) |
| `t` | [t0, t1] |
| `data` | [[x, y], ...] |
| `style` | line \| markers \| both (default line; data: both) |
| `marker` | dot \| circle \| square \| triangle \| cross \| x |
| `axis` | y (default) \| y2 |
| `samples` | 2-2000 (default 200) |
| `color` | palette colour |
| `width` | px (default 2) |
| `dashed` | boolean |

**Anchors:** `start`, `end`, `max`, `min`, `at(x)`, `point(k)`

```json
{ "id": "series", "type": "series", "axes": "series_ax", "fn": "1 - exp(-x)" }
{ "id": "series_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0, "max": 6, "ticks": 3 }, "y": { "min": -1, "max": 1, "ticks": 2 }}
```

### `shade`

Shaded region on an axes between an upper bound (`upper` expression in x or number, or `series` id) and a lower bound (`lower`, default 0, or `lowerSeries` id) for x from `from` to `to`. Clamped to the plot area; its `area` (data units, trapezoidal) is exposed to checks. Declare it before the series it sits under; when bounded by `series`, that series' edge is redrawn on top.

**Positioning:** by point references · **Aliases:** `area`, `fillBetween`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `upper` | expression in x or number |
| `series` | upper bound from a series id |
| `lower` | expression or number (default 0) |
| `lowerSeries` | lower bound from a series id |
| `from` | x start (default x min) |
| `to` | x end (default x max) |
| `fill` | palette colour (default bodyFill) |
| `axis` | y \| y2 |

**Anchors:** `center`, `start`, `end`

```json
{ "id": "shade", "type": "shade", "axes": "shade_ax", "series": "shade_s", "from": 0.8, "to": 2.6, "fill": "bodyFill", "label": { "text": "W", "size": 11 }}
{ "id": "shade_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0.5, "max": 4, "ticks": [1,2,3,4], "label": "V" }, "y": { "min": 0, "max": 2, "ticks": [0,1,2], "label": "P" }}
{ "id": "shade_s", "type": "series", "axes": "shade_ax", "fn": "1.2/x", "domain": [0.62,4], "color": "ink" }
```

### `plotPoint`

A marked point at data coordinates (x, y) on an axes (on polarAxes: x = angle in degrees, y = radius), optionally with dashed guides to both axes. With `series`, the point sits on that series (y defaults to its value at x) and may touch it. It may touch its axes. Refs: dataX, dataY.

**Positioning:** by point references · **Aliases:** `dataPoint`, `marker`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `x` | data x (polar: angle deg) |
| `y` | data y (polar: r); optional with series |
| `series` | series id the point lies on |
| `marker` | dot (default) \| circle \| square \| triangle \| cross \| x |
| `guides` | dashed lines to the axes (default false) |
| `axis` | y \| y2 |
| `color` | palette colour |

**Anchors:** `center`

```json
{ "id": "plotPoint", "type": "plotPoint", "axes": "plotPoint_ax", "x": 2, "y": 1.2, "guides": true, "marker": "circle" }
{ "id": "plotPoint_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0, "max": 4, "ticks": 2 }, "y": { "min": 0, "max": 2, "ticks": 2 }}
```

### `guideLine`

Line across an axes at data x = value (vertical) or y = value (horizontal): asymptotes, thresholds, reference levels. Dashed by default.

**Positioning:** by point references · **Aliases:** `asymptote`, `hline`, `vline`, `refLine`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `x` | vertical line at this x |
| `y` | horizontal line at this y |
| `axis` | y \| y2 |
| `dashed` | default true |
| `color` | palette colour (default constraint #666) |
| `width` | px (default 1) |

**Anchors:** `start`, `end`, `mid`

```json
{ "id": "guideLine", "type": "guideLine", "axes": "guideLine_ax", "y": 1 }
{ "id": "guideLine_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0, "max": 5, "ticks": 5 }, "y": { "min": 0, "max": 1.5, "ticks": [0,0.5,1,1.5]}}
{ "id": "guideLine_s", "type": "series", "axes": "guideLine_ax", "fn": "1 - exp(-x)", "mayTouch": ["guideLine"]}
```

### `slopeTriangle`

Rise-over-run triangle on a series between data x and x + run (dashed legs below the secant). Its `slope` (data units) is exposed to checks.

**Positioning:** by point references · **Aliases:** `slope`, `riseRun`

| Option | Meaning |
| --- | --- |
| `series` | series id (fn or data) |
| `x` | start x |
| `run` | run in x |
| `color` | palette colour (default constraint #666) |

**Anchors:** `start`, `corner`, `end`, `runMid`, `riseMid`

```json
{ "id": "slopeTriangle", "type": "slopeTriangle", "series": "slopeTriangle_s", "x": 1, "run": 2 }
{ "id": "slopeTriangle_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": 0, "max": 4, "ticks": 4 }, "y": { "min": 0, "max": 3, "ticks": 3 }}
{ "id": "slopeTriangle_s", "type": "series", "axes": "slopeTriangle_ax", "fn": "0.6*x + 0.2" }
```

### `intercept`

Marks where a series crosses y = 0 (axis x: the root nearest `near`, by bisection on a sign change) or x = 0 (axis y). Its `value` is exposed to checks.

**Positioning:** by point references · **Aliases:** `root`, `zeroCrossing`

| Option | Meaning |
| --- | --- |
| `series` | series id (fn or data) |
| `axis` | x (root, default) \| y (value at x = 0) |
| `near` | x to search near (default: first sign change) |
| `marker` | default circle |
| `color` | palette colour |

**Anchors:** `center`

```json
{ "id": "intercept", "type": "intercept", "series": "intercept_s", "axis": "x" }
{ "id": "intercept_ax", "type": "axes", "at": { "x": 0.85, "y": 0.95 }, "w": 2.6, "h": 1.45, "x": { "min": -2, "max": 2, "ticks": [-2,2]}, "y": { "min": -2, "max": 2, "ticks": [-2,2]}, "frame": "cross" }
{ "id": "intercept_s", "type": "series", "axes": "intercept_ax", "fn": "x/2 + 0.5", "domain": [-1.6,1.8]}
```

### `polarAxes`

Polar axes centred on the origin: radius r (world) for data radius rMax, `rings` grid circles with radius labels, spokes every `spokes` degrees with angle labels outside the rim. Series (r = fn(theta)), plotPoints and phasors name it.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `polarPlot`, `phasorDiagram`

| Option | Meaning |
| --- | --- |
| `r` | outer radius (world) |
| `rMax` | data radius at the rim (default 1) |
| `rings` | grid circles (default 4) |
| `spokes` | degrees between spokes (default 30; 0 for none) |
| `labels` | angle labels (default true) |
| `ringLabels` | radius labels between the first two spokes; a ring whose label would touch a grid line is left unlabelled (default true) |
| `textSize` | 11-13 (default 11) |

**Anchors:** `center`, `rim(angle)`, `at(angle)`

```json
{ "id": "polarAxes", "type": "polarAxes", "at": { "x": 2, "y": 1.5 }, "r": 0.85, "rMax": 2, "rings": 2, "spokes": 45 }
```

### `phasor`

Phasor on polarAxes: an arrow of data length `magnitude` at `angle`, from the centre or from the tip of another phasor (`from`, for phasor sums; it may touch that phasor). Exposes magnitude, angle, re and im. Phasors that both start at the centre may touch there automatically (no mayTouch), as long as each tip stays clear of the other phasor.

**Positioning:** by point references · **Aliases:** `polarVector`

| Option | Meaning |
| --- | --- |
| `axes` | polarAxes id |
| `magnitude` | data radius units |
| `angle` | degrees |
| `from` | phasor id to start at its tip |
| `color` | palette colour (default force) |
| `dashed` | boolean |

**Anchors:** `tail`, `tip`, `mid`

```json
{ "id": "phasor", "type": "phasor", "axes": "phasor_ax", "magnitude": 1.2, "angle": 25.293 }
{ "id": "phasor_b", "type": "phasor", "axes": "phasor_ax", "magnitude": 0.7, "angle": 120, "color": "rayAlt", "mayTouch": ["phasor"]}
{ "id": "phasor_ax", "type": "polarAxes", "at": { "x": 2, "y": 1.5 }, "r": 1.05, "rMax": 2, "rings": 1, "spokes": 90, "labels": false, "ringLabels": false}
```

## Optics

### `lens`

Lens seen from the side, optical centre at the origin and axis along +x. Glass outlines (biconvex, biconcave, planoConvex, planoConcave, meniscus, negativeMeniscus) or the thin-lens symbols with outward (thinConverging) or inward (thinDiverging) arrowheads. Give `f` to get the focal points: F2 at +f (image side) and F1 at −f; a diverging lens takes a negative f. Light rays cross it without mayTouch.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `thinLens`

| Option | Meaning |
| --- | --- |
| `kind` | biconvex \| biconcave \| planoConvex \| planoConcave \| meniscus \| negativeMeniscus \| thinConverging \| thinDiverging (default biconvex) |
| `h` | height (default 2) |
| `bulge` | sagitta of each curved face (default 0.1 h) |
| `f` | focal length, signed; sets anchors F1, F2 and the ref f |
| `showFoci` | draw and name F and F′ on the axis (default false) |
| `axis` | length of a dashed principal axis centred on the lens (default none) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `F1`, `F2`, `at(y)`

```json
{ "id": "lens", "type": "lens", "at": { "x": 2, "y": 1.5 }, "kind": "biconvex", "h": 1.725, "f": 1.1, "showFoci": true, "axis": 3.4 }
```

### `mirror`

Plane, concave or convex mirror with its vertex at the origin. The reflecting face looks to −x (toward light coming from the left) and the back is hatched; rotate by 180 to face right. Curved mirrors have true circular arcs of radius R: C (centre of curvature) and F (focus, R/2) lie on the left for concave and on the right for convex.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `sphericalMirror`, `planeMirror`

| Option | Meaning |
| --- | --- |
| `kind` | plane \| concave \| convex (default plane) |
| `h` | height (default 2) |
| `R` | radius of curvature (default 1.5 h) |
| `showPoints` | draw and name C and F (default false) |
| `axis` | length of a dashed principal axis on the reflecting side (default none) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `vertex`, `C`, `F`, `at(y)`

```json
{ "id": "mirror", "type": "mirror", "at": { "x": 3.2, "y": 1.5 }, "kind": "concave", "h": 1.725, "R": 2.4, "showPoints": true}
```

### `prism`

Triangular glass prism (isosceles, apex on top) with its centroid at the origin. leftFace(t) and rightFace(t) run from the base (0) to the apex (1). Rays cross it without mayTouch; the ref `apexAngle` is available to checks.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `apex` | apex angle in degrees (default 60) |
| `side` | length of the two equal sides (default 2) |
| `text` | text inside, e.g. n = 1.5 |
| `textSize` | 11-13 (default 11) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `apex`, `bottomLeft`, `bottomRight`, `leftFace(t)`, `rightFace(t)`, `base(t)`

```json
{ "id": "prism", "type": "prism", "at": { "x": 2, "y": 1.4 }, "side": 1.905, "apex": 60, "text": "n" }
```

### `slits`

Opaque vertical barrier with `n` equally spaced slits (1 single, 2 double, up to 12), centred on the origin. slit(k) is the centre of slit k, counted from the top starting at 0. Slit spacing `d` is centre to centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `doubleSlit`, `slitBarrier`

| Option | Meaning |
| --- | --- |
| `n` | number of slits, 1-12 (default 2) |
| `d` | slit spacing, centre to centre (default 0.6) |
| `width` | slit width (default 0.25 d) |
| `h` | barrier height (default 2.4) |
| `thickness` | barrier thickness (default 0.1) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `slit(k)`

```json
{ "id": "slits", "type": "slits", "at": { "x": 2, "y": 1.5 }, "n": 1, "h": 2.2, "d": 0.55 }
```

### `screen`

Viewing screen: a thin upright slab whose left face passes through the origin (its middle). at(y) is the point on the face at height y above the axis.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `viewingScreen`

| Option | Meaning |
| --- | --- |
| `h` | height (default 2.4) |
| `thickness` | slab thickness (default 0.08) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `at(y)`

```json
{ "id": "screen", "type": "screen", "at": { "x": 2, "y": 1.5 }, "h": 1.806 }
```

### `fringePattern`

Intensity on a screen from `slits` slits, plotted to the right of a vertical baseline through the origin: I(y) = [sin(Nπy/fringe) / (N sin(πy/fringe))]² × sinc²(πy/envelope). `fringe` is the spacing of the principal maxima on the drawing (λD/d) and `envelope` the distance to the first single-slit minimum (λD/a). max(m) is the peak of order m, base(m) the point below it on the baseline, dark(m) the m-th minimum of the pattern (m = 1, 2, …).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `interferencePattern`, `diffractionPattern`

| Option | Meaning |
| --- | --- |
| `slits` | number of slits N, 1-12 (default 2; 1 gives the single-slit pattern) |
| `fringe` | spacing of principal maxima (default 0.4) |
| `envelope` | distance from the centre to the first single-slit minimum (default none for N ≥ 2, required for N = 1) |
| `h` | height covered (default 2.4) |
| `depth` | length of the central peak (default 0.8) |
| `bands` | also draw the bright bands on the left of the baseline (default false) |
| `color` | curve colour (default ray) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `max(m)`, `base(m)`, `dark(m)`

```json
{ "id": "fringePattern", "type": "fringePattern", "at": { "x": 1.6, "y": 1.5 }, "slits": 1, "fringe": 0.5, "envelope": 0.6, "h": 2.3, "depth": 1, "bands": true}
```

### `lightRay`

Light ray through `points` (source, points on surfaces, end) with an arrowhead in the middle of its segments, as in ray diagrams. Use dashed: true with arrows: "none" for virtual extensions. It may cross optical parts, other rays, and dashed lines or normals without mayTouch; running along another ray is still a collision. Refs: `angle` (first segment), `angleOut` (last segment), `length`.

**Positioning:** by point references · **Aliases:** `ray`

| Option | Meaning |
| --- | --- |
| `points` | points the ray passes through (at least 2) |
| `arrows` | each (default, one per segment) \| first \| last \| none |
| `arrowAt` | arrow position along its segment, 0.1-1 (default 0.5) |
| `dashed` | virtual ray (default false) |
| `color` | palette colour (default ray) |
| `width` | px (default 1.6) |

**Anchors:** `start`, `end`, `mid`, `vertex(k)`, `at(t)`

```json
{ "id": "lightRay", "type": "lightRay", "points": [{ "x": 0.5, "y": 2.3 },{ "x": 2, "y": 1.205 },{ "x": 3.5, "y": 2.1 }]}
{ "id": "lightRay_n", "type": "segment", "from": { "x": 1.95, "y": 0.5 }, "to": { "x": 1.95, "y": 2.5 }, "dashed": true, "color": "guide", "width": 1 }
```

### `eye`

The eye, looking to the left. section: a labelled-diagram cross-section (sclera, cornea, iris with pupil, lens, retina, optic nerve) for image formation. observer: the small side-view eye that marks where an observer looks from. Origin at the centre of the eyeball (section) or of the eye symbol (observer).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `kind` | section (default) \| observer |
| `w` | width (default 2 for section, 0.7 for observer) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cornea`, `pupil`, `lens`, `retina`, `opticNerve`

```json
{ "id": "eye", "type": "eye", "at": { "x": 1.4, "y": 1.5 }, "w": 2.1 }
{ "id": "eye_o", "type": "eye", "kind": "observer", "at": { "x": 3.35, "y": 1.5 }, "w": 0.8 }
```

### `lightSource`

Light source. point: a small bright disc with short radiating lines. laser: a housing with text whose beam leaves at `out` on the right. candle: the usual object of lens and mirror problems, standing on the origin with its flame tip at `tip`. For point and laser the origin is the centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `lamp_source`, `laser`

| Option | Meaning |
| --- | --- |
| `kind` | point (default) \| laser \| candle |
| `size` | point: overall diameter (default 0.6); laser: length (default 1.3); candle: height (default 1.2) |
| `text` | text on the laser housing (default Laser) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `out`, `tip`, `base`

```json
{ "id": "lightSource", "type": "lightSource", "kind": "point", "at": { "x": 1.3, "y": 1.5 }, "size": 1.4 }
{ "id": "lightSource_c", "type": "lightSource", "kind": "candle", "at": { "x": 3.1, "y": 0.8 }, "size": 1.4 }
```

### `polariser`

Polarising filter in the usual oblique view (an ellipse standing across the beam) with grid lines and a double arrow along its transmission axis. `axis` is the transmission angle from the vertical, positive toward the viewer's right.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `polarizer`, `analyser`

| Option | Meaning |
| --- | --- |
| `h` | height (default 2) |
| `axis` | transmission axis, degrees from vertical (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "polariser", "type": "polariser", "at": { "x": 2, "y": 1.5 }, "h": 1.805, "axis": 0 }
```

### `grating`

Diffraction grating, upright and centred on the origin. transmission: a glass plate ruled on its right face. reflection: a blazed (sawtooth) surface facing left. The rulings are symbolic, not to scale; at(y) is a point on the ruled face.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `diffractionGrating`

| Option | Meaning |
| --- | --- |
| `kind` | transmission (default) \| reflection |
| `h` | height (default 2) |
| `thickness` | plate thickness (default 0.16) |
| `rulings` | grooves drawn, 5-60 (default 20) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `at(y)`

```json
{ "id": "grating", "type": "grating", "at": { "x": 2, "y": 1.5 }, "kind": "transmission", "h": 2 }
```

### `opticalFibre`

Step-index optical fibre in section: core (index n1) between cladding (n2), centred on the origin along x. With `ray` (the angle to the axis inside the core) it draws the guided ray, reflected at the core boundary, with the matching entry ray in air by Snell's law. A ray steeper than the guiding limit is rejected. Refs: NA, acceptance (half-angle in air), critical (from the normal), entry.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fibre`, `opticalFiber`, `waveguide`

| Option | Meaning |
| --- | --- |
| `L` | length (default 3.2) |
| `core` | core diameter (default 0.5) |
| `cladding` | outer diameter (default 1) |
| `n1` | core index (default 1.48) |
| `n2` | cladding index (default 1.46) |
| `ray` | ray angle to the axis inside the core, degrees (default no ray) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `entry`, `exit`, `corePoint(t)`, `claddingPoint(t)`, `bounce(k)`

```json
{ "id": "opticalFibre", "type": "opticalFibre", "at": { "x": 2.2, "y": 1.5 }, "L": 2.9, "core": 0.6, "cladding": 1.1, "n1": 1.5, "n2": 1.3, "ray": 28 }
```

### `beamSplitter`

Beam splitter centred on the origin: a glass cube with its semi-reflecting diagonal, or a thin half-silvered plate at 45°. Light arriving from the left is transmitted right and reflected up. Rays cross it without mayTouch.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `size` | cube side or plate length (default 0.8) |
| `kind` | cube (default) \| plate |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "beamSplitter", "type": "beamSplitter", "at": { "x": 2, "y": 1.5 }, "size": 1.2, "kind": "cube" }
```

### `detector`

Light detector: a half-disc whose flat face, centred on the origin, looks to −x (toward light coming from the left), with a signal lead from the back.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `photodetector`

| Option | Meaning |
| --- | --- |
| `size` | face height (default 0.7) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `face`, `lead`

```json
{ "id": "detector", "type": "detector", "at": { "x": 2, "y": 1.5 }, "size": 1.2 }
```

## Chemistry

### `beaker`

Beaker with a pouring lip and graduation marks. Origin at the middle of its base. Anchors: mouth (centre of the opening), surface (centre of the liquid surface), leftAt(t)/rightAt(t) on the walls from the base (0) to the rim (1).

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `w` | outer width (default 1.4) |
| `h` | height (default 1.6) |
| `level` | liquid height as a fraction of the vessel height, 0-0.95 (default 0.5; 0 is empty) |
| `liquid` | liquid colour (default bodyFill) |
| `graduations` | draw volume marks (default true) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `mouth`, `surface`, `leftAt(t)`, `rightAt(t)`

```json
{ "id": "beaker", "type": "beaker", "at": { "x": 2, "y": 0.5 }, "w": 1.404, "h": 1.8, "level": 0.325 }
```

### `flask`

Laboratory flask: conical (Erlenmeyer), roundBottom, flatBottom (Florence) or volumetric with its calibration mark. Origin at the middle of its base. Anchors: mouth (centre of the opening), surface (centre of the liquid surface), leftAt(t)/rightAt(t) on the walls from the base (0) to the rim (1).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `erlenmeyer`, `conicalFlask`, `roundBottomFlask`, `volumetricFlask`

| Option | Meaning |
| --- | --- |
| `kind` | conical (default) \| roundBottom \| flatBottom \| volumetric |
| `w` | greatest width (default 1.4) |
| `h` | height (default 1.8, volumetric 2.2) |
| `level` | liquid height as a fraction of the vessel height, 0-0.95 (default 0.5; 0 is empty) |
| `liquid` | liquid colour (default bodyFill) |
| `stopper` | close the mouth with a stopper (default false) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `mouth`, `surface`, `leftAt(t)`, `rightAt(t)`, `neck`

```json
{ "id": "flask", "type": "flask", "at": { "x": 1.15, "y": 0.45 }, "kind": "conical", "w": 1.35, "h": 1.9 }
{ "id": "flask_b", "type": "flask", "at": { "x": 2.85, "y": 0.45 }, "kind": "roundBottom", "w": 1.3, "h": 2 }
```

### `testTube`

Test tube with a round bottom. Origin at the middle of its base. Anchors: mouth (centre of the opening), surface (centre of the liquid surface), leftAt(t)/rightAt(t) on the walls from the base (0) to the rim (1).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `boilingTube`

| Option | Meaning |
| --- | --- |
| `w` | width (default 0.4) |
| `h` | height (default 1.8) |
| `level` | liquid height as a fraction of the vessel height, 0-0.95 (default 0.5; 0 is empty) |
| `liquid` | liquid colour (default bodyFill) |
| `stopper` | close the mouth with a stopper (default false) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `mouth`, `surface`, `leftAt(t)`, `rightAt(t)`

```json
{ "id": "testTube", "type": "testTube", "at": { "x": 2, "y": 0.5 }, "w": 0.5, "h": 2, "level": 0.205, "stopper": true}
```

### `measuringCylinder`

Measuring cylinder standing on the origin, with numbered graduations. The bottom of its meniscus sits exactly at `volume` on the scale. Refs volume and capacity (plain numbers in the scale's unit); mark(v) is the point on the right wall at scale value v.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `graduatedCylinder`

| Option | Meaning |
| --- | --- |
| `capacity` | full-scale volume (default 100) |
| `volume` | volume of liquid shown (default 60) |
| `major` | numbered step (default capacity/5) |
| `minor` | tick step (default major/5) |
| `numbers` | show the numbers (default true) |
| `w` | tube width (default 0.5) |
| `h` | height (default 2.2) |
| `liquid` | liquid colour (default bodyFill) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `mouth`, `surface`, `mark(v)`

```json
{ "id": "measuringCylinder", "type": "measuringCylinder", "at": { "x": 2, "y": 0.35 }, "volume": 25.702, "h": 2.3 }
```

### `burette`

Burette with its tap and jet; the origin is the jet tip, where drops leave. Numbers run downward from 0 at the top, and the meniscus sits exactly at `reading`. Refs reading and capacity; mark(v) is the point on the right wall at scale value v; `tap` and `mouth` are anchors too.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `buret`

| Option | Meaning |
| --- | --- |
| `capacity` | full scale (default 50) |
| `reading` | scale reading of the meniscus (default 20) |
| `major` | numbered step (default capacity/5) |
| `minor` | tick step (default major/5) |
| `numbers` | show the numbers (default true) |
| `w` | tube width (default 0.26) |
| `h` | overall height (default 2.6) |
| `liquid` | liquid colour (default bodyFill) |
| `open` | tap open, with a drop at the jet (default false) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `tip`, `tap`, `mouth`, `surface`, `mark(v)`

```json
{ "id": "burette", "type": "burette", "at": { "x": 2, "y": 0.3 }, "h": 2.5, "reading": 5.41, "open": true}
```

### `condenser`

Liebig condenser along x (rotate it for the usual downward slope): an inner tube through a water jacket. Vapour enters at vapourIn (left) and distillate leaves at distillateOut (right); cooling water enters the lower port near the outlet (waterIn) and leaves the upper port near the inlet (waterOut), in counterflow. Origin at the centre.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `liebigCondenser`

| Option | Meaning |
| --- | --- |
| `L` | overall length (default 3) |
| `w` | jacket diameter (default 0.5) |
| `rotation` | degrees, counter-clockwise (default 0) |
| `scale` | size factor (default 1) |
| `flip` | mirror top to bottom, before rotation (default false) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `vapourIn`, `distillateOut`, `waterIn`, `waterOut`

```json
{ "id": "condenser", "type": "condenser", "at": { "x": 2, "y": 1.5 }, "L": 3.1, "w": 0.6, "rotation": 0 }
```

### `bunsenBurner`

Bunsen burner standing on the origin: base, gas inlet on the left, collar with its air hole, barrel, and a blue flame with an inner cone. Anchors: barrelTop, flameTip, gasInlet.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `burner`

| Option | Meaning |
| --- | --- |
| `h` | height without the flame (default 1.2) |
| `flame` | draw the flame (default true) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `barrelTop`, `flameTip`, `gasInlet`

```json
{ "id": "bunsenBurner", "type": "bunsenBurner", "at": { "x": 2, "y": 0.4 }, "h": 1.152 }
```

### `retortStand`

Retort stand: a heavy base, a rod, and a boss with an arm to the right that ends in a clamp (two padded jaws, seen from the front) or a support ring. The origin is the foot of the rod on the bench. `clamp` is the middle of the jaws or ring, where the axis of the held apparatus goes; list the stand in that part's mayTouch.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `clampStand`, `ringStand`

| Option | Meaning |
| --- | --- |
| `h` | rod height (default 2.8) |
| `clampHeight` | height of the arm (default 0.7 h) |
| `arm` | distance from the rod to the middle of the jaws (default 1) |
| `kind` | clamp (default) \| ring |
| `grip` | gap between the jaws, or ring diameter (default 0.26 clamp, 0.6 ring) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `clamp`, `rodTop`, `boss`

```json
{ "id": "retortStand", "type": "retortStand", "at": { "x": 1.4, "y": 0.3 }, "h": 2.5, "arm": 1.1, "kind": "clamp" }
```

### `tripod`

Heating tripod with a wire gauze on top; the origin is on the bench midway between its legs and `top` is the middle of the gauze, where a vessel stands.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `tripodGauze`

| Option | Meaning |
| --- | --- |
| `w` | width of the top (default 1.3) |
| `h` | height (default 1.4) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "tripod", "type": "tripod", "at": { "x": 2, "y": 0.5 }, "w": 1.6, "h": 1.8 }
```

### `funnel`

Filter funnel (with optional filter paper) or separating funnel with two liquid layers and a tap. The origin is the tip of the stem; `mouth` is the centre of the opening and `surface` the liquid surface.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `filterFunnel`, `separatingFunnel`

| Option | Meaning |
| --- | --- |
| `kind` | filter (default) \| separating |
| `w` | width (default 1) |
| `h` | height (default 1.5 filter, 2 separating) |
| `level` | liquid level as a fraction of the cone or bulb, 0-0.95 (default 0.5) |
| `paper` | filter paper in a filter funnel (default true) |
| `liquid` | liquid colour; for separating, the lower layer (default bodyFill) |
| `scale` | size factor (default 1) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `tip`, `mouth`, `surface`, `tap`

```json
{ "id": "funnel", "type": "funnel", "at": { "x": 1.2, "y": 0.6 }, "w": 1.3, "h": 1.8 }
{ "id": "funnel_s", "type": "funnel", "kind": "separating", "at": { "x": 2.9, "y": 0.25 }, "w": 1, "h": 2.3 }
```

### `thermometer`

Liquid-in-glass thermometer; the origin is the centre of the bulb. The column ends exactly at `value` on the scale from `min` to `max`. Ref value (plain number); mark(v) is the point on the right of the stem at scale value v, `reading` the top of the column.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `min` | bottom of the scale (default 0) |
| `max` | top of the scale (default 100) |
| `value` | temperature shown (default 60) |
| `major` | numbered step (default a fifth of the range) |
| `numbers` | show the numbers (default true) |
| `h` | height from bulb to top (default 2.2) |
| `w` | stem width (default 0.16) |
| `color` | liquid colour (default force) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `bulb`, `reading`, `mark(v)`

```json
{ "id": "thermometer", "type": "thermometer", "at": { "x": 2, "y": 0.55 }, "h": 2.1, "value": 10.936 }
```

### `electrochemicalCell`

Electrochemical cell, origin at the middle of its base. galvanic: two half-cells in beakers joined by a salt bridge, anode on the left. electrolytic: one vessel with two electrodes. Electrode names go on the electrodes' upper part, ion names in the solutions. Wire a meter or source between the electrode tips `anode` (left) and `cathode` (right).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `galvanicCell`, `voltaicCell`, `electrolyticCell`

| Option | Meaning |
| --- | --- |
| `kind` | galvanic (default) \| electrolytic |
| `w` | overall width (default 3) |
| `h` | overall height (default 2) |
| `leftElectrode` | text beside the left electrode, e.g. Zn |
| `rightElectrode` | text beside the right electrode, e.g. Cu |
| `leftSolution` | text in the left solution, e.g. Zn^{2+} |
| `rightSolution` | text in the right solution, e.g. Cu^{2+} |
| `bridge` | text above the salt bridge, e.g. KNO_3 |
| `leftColor` | left electrode colour (default steel) |
| `rightColor` | right electrode colour (default acceleration, a copper brown; steel for electrolytic) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `anode`, `cathode`, `bridgeTop`, `leftSurface`, `rightSurface`

```json
{ "id": "electrochemicalCell", "type": "electrochemicalCell", "at": { "x": 2, "y": 0.5 }, "w": 3.1, "h": 2, "leftElectrode": "Zn", "rightElectrode": "Cu", "leftSolution": "Zn^{2+}", "rightSolution": "Cu^{2+}", "bridge": "salt bridge" }
```

### `atomShells`

Shell (Bohr) model of an atom or ion: a nucleus with text and one ring per shell carrying its electrons, paired as in school diagrams (up to 8 as pairs at the four compass points; more are spread evenly). shell(k) is the right-hand point of shell k (1 = innermost). Refs: electrons (total), outer (electrons in the last shell).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `bohrAtom`, `bohrModel`, `electronShells`

| Option | Meaning |
| --- | --- |
| `shells` | electrons per shell, inside out, e.g. [2, 8, 1] |
| `nucleus` | text in the nucleus, e.g. Na or 11p |
| `r` | radius of the outer shell (default 1.1) |
| `nucleusRadius` | default 0.26 r |
| `color` | electron colour (default rayAlt) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `nucleus`, `shell(k)`

```json
{ "id": "atomShells", "type": "atomShells", "at": { "x": 2, "y": 1.5 }, "r": 1.15, "shells": [2,8,1], "nucleus": "Na" }
```

### `molecule`

Structural, Lewis or skeletal formula. Either a `preset` (water, carbonDioxide, ammonia, methane, ethane, ethene, ethyne, ethanol, ethanoicAcid, benzene, phenol) or your own `atoms` and `bonds`; coordinates count in bond lengths around the origin. An atom with el "" is a bare skeletal vertex. Bonds stop clear of the element symbols, and lone pairs take the widest free directions. atom(k) and bond(k) are anchors (0-based, in the order given).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `structuralFormula`, `lewisStructure`, `skeletalFormula`

| Option | Meaning |
| --- | --- |
| `preset` | ready-made molecule name |
| `atoms` | [{el: "O", x: 0, y: 0, lonePairs: 2, charge: "−"}, ...] |
| `bonds` | [[i, j, kind], ...] with kind 1 (default), 2, 3, "wedge" (toward the viewer), "hash" (away) or "dotted"; wedge and hash are narrow at atom i |
| `bondLength` | world length of one bond (default 0.7) |
| `lonePairs` | false hides the lone pairs of a preset (default true) |
| `textSize` | 11-13 (default 13) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `atom(k)`, `bond(k)`

```json
{ "id": "molecule", "type": "molecule", "at": { "x": 2, "y": 1.5 }, "preset": "water", "bondLength": 0.75 }
```

### `orbitalBoxes`

Orbital box diagram: each subshell is a row of boxes filled by Hund's rule (one up-arrow per box first, then paired). Subshells sit side by side with their names below; if every entry has a `level`, they are stacked at those heights as an energy diagram with an energy axis. Origin at the centre. Refs: electrons, unpaired, and e0, e1, … (electrons in each entry).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `orbitalDiagram`, `electronConfiguration`

| Option | Meaning |
| --- | --- |
| `orbitals` | [{label: "2p", electrons: 4, level?: 1.2}, ...]; the number of boxes follows from s, p, d, f in the label, or give boxes |
| `box` | box side (default 0.32) |
| `textSize` | 11-13 (default 11) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `orbital(k)`

```json
{ "id": "orbitalBoxes", "type": "orbitalBoxes", "at": { "x": 2, "y": 1.5 }, "box": 0.36, "orbitals": [{ "label": "1s", "electrons": 2 },{ "label": "2s", "electrons": 2 },{ "label": "2p", "electrons": 4 }]}
```

### `atomicOrbital`

Shape of an atomic orbital about the nucleus at the origin: s (sphere), p (two lobes along x), d (four lobes at 45°) or dz2 (two lobes along y and a ring). The two colours are the two signs of the wave function. Rotate p by 90 for p_y.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `orbitalShape`

| Option | Meaning |
| --- | --- |
| `kind` | s (default) \| p \| d \| dz2 |
| `size` | overall extent (default 1.6) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `nucleus`

```json
{ "id": "atomicOrbital", "type": "atomicOrbital", "at": { "x": 2, "y": 1.5 }, "kind": "s", "size": 2 }
```

### `energyProfile`

Reaction energy profile: energy against reaction coordinate from the reactants' level over the transition state to the products' level, drawn to scale, with arrows for the activation energy E_a and the enthalpy change ΔH. An optional `catalysed` barrier adds a dashed lower path. Origin at the bottom-left corner of the axes. Refs Ea, dH, EaCat are computed from the energies (EaCat equals Ea without a catalyst).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `reactionProfile`, `reactionCoordinate`

| Option | Meaning |
| --- | --- |
| `reactants` | energy of the reactants (number or quantity) |
| `products` | energy of the products |
| `transition` | energy of the transition state |
| `catalysed` | energy of the catalysed transition state (optional) |
| `reactantsText` | text on the reactants' level (default Reactants) |
| `productsText` | text on the products' level (default Products) |
| `EaText` | text at the E_a arrow (default E_a) |
| `dHText` | text at the ΔH arrow (default ΔH) |
| `arrows` | draw the E_a and ΔH arrows (default true) |
| `w` | width (default 3.4) |
| `h` | height (default 2.4) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `reactantsLevel`, `productsLevel`, `transitionState`, `catalysedState`, `EaMid`, `dHMid`

```json
{ "id": "energyProfile", "type": "energyProfile", "at": { "x": 0.4, "y": 0.55 }, "w": 3.3, "h": 2.1, "reactants": 50, "products": 10, "transition": 120 }
```

### `unitCell`

Cubic unit cell in oblique projection with hidden edges dashed: simple cubic (sc), body-centred (bcc) or face-centred (fcc; hollow atoms lie on the hidden faces). Origin at the cube centre. Refs: atoms (net atoms per cell: 1, 2, 4), neighbours (coordination number: 6, 8, 12) and packing (touching-sphere fraction).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `crystalCell`, `latticeCell`

| Option | Meaning |
| --- | --- |
| `kind` | sc (default) \| bcc \| fcc |
| `a` | cube edge on the front face (default 1.4) |
| `atomRadius` | drawn atom radius (default 0.075 a; symbolic, not touching) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `corner(k)`

```json
{ "id": "unitCell", "type": "unitCell", "at": { "x": 2, "y": 1.5 }, "kind": "sc", "a": 1.6 }
```

### `elementTile`

Periodic-table tile centred on the origin: atomic number top left, symbol in the middle, name and relative atomic mass below.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `periodicTile`

| Option | Meaning |
| --- | --- |
| `symbol` | element symbol, e.g. Fe |
| `number` | atomic number |
| `mass` | relative atomic mass (optional) |
| `name` | element name (optional) |
| `size` | side (default 1.4) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "elementTile", "type": "elementTile", "at": { "x": 2, "y": 1.5 }, "size": 1.5, "symbol": "Fe", "number": 26, "mass": 55.85, "name": "Iron" }
```

## Computing

### `array`

Array as a row of cells with their indices below, highlighted cells, and named pointers (i, j, low, mid …) as arrows onto cells from above. The origin is the centre of the row. cell(k) is the centre of cell k, cellTop(k) and cellBottom(k) its edges; boundary(k) is the gap line before cell k at the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `arrayCells`, `vectorCells`

| Option | Meaning |
| --- | --- |
| `items` | cell contents: texts or numbers, null for empty |
| `cell` | cell width (default 0.5) |
| `h` | cell height (default 0.5) |
| `indices` | show the indices (default true) |
| `highlight` | indices of shaded cells |
| `pointers` | {name: index, ...}, e.g. {"i": 0, "j": 4} |
| `textSize` | 11-13 (default 12) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cell(k)`, `cellTop(k)`, `cellBottom(k)`, `boundary(k)`

```json
{ "id": "array", "type": "array", "at": { "x": 2, "y": 1.5 }, "items": [2,5,8,12,16,23], "cell": 0.5, "highlight": [1], "pointers": { "lo": 0, "hi": 5 }}
```

### `linkedList`

Singly or doubly linked list: each node is a data cell and pointer cell(s), joined by arrows, with a head pointer and the terminating null drawn as a slash. Origin at the centre. node(k) is the centre of node k; nodeTop(k), nodeBottom(k) its edges; next(k) the pointer cell the outgoing arrow leaves from.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `listNodes`

| Option | Meaning |
| --- | --- |
| `items` | node contents |
| `doubly` | previous pointers too (default false) |
| `node` | node width (default 0.7; doubly 0.95) |
| `h` | node height (default 0.42) |
| `gap` | gap between nodes (default 0.4) |
| `head` | name of the head pointer (default head; empty string for none) |
| `highlight` | indices of shaded nodes |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `node(k)`, `nodeTop(k)`, `nodeBottom(k)`, `next(k)`, `head`

```json
{ "id": "linkedList", "type": "linkedList", "at": { "x": 2, "y": 1.5 }, "items": ["A", "B", "C"], "doubly": true, "node": 0.95, "gap": 0.35 }
```

### `stack`

Stack drawn as an open-topped container, items listed bottom to top, with a top pointer and push/pop arrows. Origin at the bottom centre. cell(k) is the centre of item k (0 = bottom).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `stackCells`

| Option | Meaning |
| --- | --- |
| `items` | contents from bottom to top |
| `capacity` | slots drawn (default number of items + 1) |
| `w` | width (default 1) |
| `h` | slot height (default 0.4) |
| `operations` | draw the push and pop arrows (default true) |
| `pointer` | draw the top pointer (default true) |
| `highlight` | indices of shaded items |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cell(k)`, `mouth`

```json
{ "id": "stack", "type": "stack", "at": { "x": 2, "y": 0.4 }, "items": ["3", "7"], "capacity": 4, "w": 1.1, "h": 0.42 }
```

### `queue`

Queue (FIFO) as an open tube: items leave at the front on the left (dequeue) and join at the rear on the right (enqueue). Origin at the centre. cell(k) is item k counted from the front.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fifo`

| Option | Meaning |
| --- | --- |
| `items` | contents from front to rear |
| `cell` | slot width (default 0.5) |
| `h` | height (default 0.5) |
| `operations` | draw the dequeue and enqueue arrows (default true) |
| `highlight` | indices of shaded items |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cell(k)`, `front`, `rear`

```json
{ "id": "queue", "type": "queue", "at": { "x": 2, "y": 1.5 }, "items": ["A", "B", "C", "D"], "cell": 0.5, "highlight": [0]}
```

### `binaryTree`

Binary tree (search tree, heap, expression tree) from its level-order array: the children of index k are 2k+1 and 2k+2, null leaves a gap. Nodes are spaced so subtrees never overlap. The origin is the centre of the root. node(k) is the centre of the node at array index k, for connectors, pointers and labels. Refs: nodes, height (edges on the longest path).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `heap`, `bst`, `treeNodes`

| Option | Meaning |
| --- | --- |
| `items` | level-order contents, e.g. [8, 3, 10, 1, 6, null, 14] |
| `r` | node radius (default 0.22) |
| `spacing` | horizontal distance between neighbouring leaves on the lowest level (default 2.6 r) |
| `levelGap` | vertical distance between levels (default 3.2 r) |
| `highlight` | array indices of shaded nodes |
| `indices` | show array indices beside the nodes (default false) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `node(k)`

```json
{ "id": "binaryTree", "type": "binaryTree", "at": { "x": 2, "y": 2.25 }, "r": 0.26, "spacing": 0.7, "levelGap": 0.8, "items": [8,3,10,1,6,null,14], "highlight": [1]}
```

### `networkGraph`

Graph of named nodes and edges, optionally directed and weighted (weights sit beside the middle of their edge). Without positions the nodes stand on a circle, the first on top, clockwise. Highlight a path by listing its nodes. Origin at the centre. node(k) is the centre of node k and edge(k) the middle of edge k; nodes are named in the order given.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `graphNodes`, `weightedGraph`

| Option | Meaning |
| --- | --- |
| `nodes` | ["A", "B", ...] or [{name: "A", x: 0, y: 1}, ...] |
| `edges` | [["A", "B", 4], ["B", "C"], ...] with an optional weight |
| `directed` | arrowheads on the second node (default false) |
| `size` | circle radius when positions are not given (default 1.1) |
| `r` | node radius (default 0.2) |
| `path` | node names of a highlighted path, e.g. ["A", "C", "D"] |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `node(k)`, `edge(k)`

```json
{ "id": "networkGraph", "type": "networkGraph", "at": { "x": 2, "y": 1.45 }, "size": 1.1, "r": 0.24, "directed": true, "nodes": ["A", "B", "C", "D", "E"], "edges": [["A", "B",4],["B", "C",2],["C", "D",7],["D", "E",3],["E", "A",1],["A", "C",5]], "path": ["A", "B", "C"]}
```

### `hashTable`

Hash table with separate chaining: a column of numbered buckets, each followed by the chain of its keys. Origin at the top left corner of the bucket column. bucket(k) is the centre of bucket k.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `hashBuckets`

| Option | Meaning |
| --- | --- |
| `buckets` | one list of keys per bucket, e.g. [[21], [], [2, 9], [10]] |
| `cell` | cell width (default 0.55) |
| `h` | row height (default 0.42) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `bucket(k)`

```json
{ "id": "hashTable", "type": "hashTable", "at": { "x": 0.7, "y": 2.55 }, "h": 0.52, "cell": 0.6, "buckets": [["21"],[],["2", "9"],["10"]]}
```

### `memoryMap`

Memory layout as a column of regions, highest address at the top: process address spaces, stack frames, linker maps. Region heights follow `size`; `addresses` label the boundary lines on the left. Origin at the bottom left corner. region(k) is the centre of region k counted from the top.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `memoryLayout`, `addressSpace`, `stackFrame`

| Option | Meaning |
| --- | --- |
| `regions` | [{text: "stack", size?: 1, fill?: colour}, ...] or texts, from the top down |
| `addresses` | texts for the boundaries from the top down (regions + 1 entries, null to skip) |
| `w` | width (default 1.6) |
| `h` | total height (default 2.4) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `region(k)`, `boundary(k)`, `rightOf(k)`

```json
{ "id": "memoryMap", "type": "memoryMap", "at": { "x": 1.5, "y": 0.4 }, "w": 1.7, "h": 2.2, "regions": [{ "text": "stack" },{ "text": "", "size": 1.2, "fill": "surfaceFill" },{ "text": "heap" },{ "text": "data" },{ "text": "text", "fill": "bodyFill" }], "addresses": ["0xFFFF",null,null,null,null, "0x0000"]}
```

### `bitField`

Word layout as a row of bit fields, most significant on the left: instruction formats, IEEE 754 numbers, packet headers, status registers. Field widths are proportional to their bits, bit numbers mark the field ends above, and an optional value row shows the contents. Origin at the centre. field(k) is the centre of field k from the left. Ref bits.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `instructionFormat`, `wordFormat`

| Option | Meaning |
| --- | --- |
| `fields` | [{name: "opcode", bits: 6, value?: "100011"}, ...] from the most significant |
| `w` | overall width (default 3.4) |
| `h` | row height (default 0.45) |
| `numbers` | show the bit numbers (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `field(k)`, `fieldBottom(k)`

```json
{ "id": "bitField", "type": "bitField", "at": { "x": 2, "y": 1.5 }, "w": 3.6, "h": 0.5, "fields": [{ "name": "S", "bits": 3, "value": "1" },{ "name": "exp", "bits": 8, "value": "129" },{ "name": "fraction", "bits": 14, "value": "0.25" }]}
```

### `umlClass`

UML class box with name, attribute and operation compartments; the width follows the longest line. Origin at the centre. Join boxes with a connector between their sides,.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `classBox`

| Option | Meaning |
| --- | --- |
| `name` | class name |
| `stereotype` | line above the name, e.g. interface (written in guillemets) |
| `attributes` | ["- balance: double", ...] |
| `operations` | ["+ deposit(x: double)", ...] |
| `w` | minimum width (default: fits the text) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`

```json
{ "id": "umlClass", "type": "umlClass", "at": { "x": 2, "y": 1.5 }, "name": "Account", "stereotype": "abstract", "attributes": ["- id: int", "- total: double"], "operations": ["+ add(x: double)", "+ total(): double"]}
```

### `sequenceDiagram`

UML sequence diagram: participants across the top with dashed lifelines, and messages down the page in the order given (sync: solid with a filled head, async: solid with an open head, return: dashed with an open head). A message from a participant to itself loops back. `activations` draws bars. The origin is the top centre of the header row. lifeline(k) is the bottom of lifeline k, message(k) the middle of message k.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `lifelines`, `messageSequence`

| Option | Meaning |
| --- | --- |
| `participants` | ["Client", "Server", ...] |
| `messages` | [{from: 0 or name, to: 1 or name, text: "GET /", kind: "sync"}, ...] |
| `gap` | distance between lifelines (default 1.6) |
| `step` | distance between messages (default 0.45) |
| `activations` | [[participant, first message, last message], ...] |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `lifeline(k)`, `message(k)`

```json
{ "id": "sequenceDiagram", "type": "sequenceDiagram", "at": { "x": 2, "y": 2.75 }, "gap": 1.9, "step": 0.47, "participants": ["Client", "Server"], "messages": [{ "from": 0, "to": 1, "text": "SYN" },{ "from": 1, "to": 0, "text": "SYN+ACK", "kind": "return" },{ "from": 0, "to": 1, "text": "ACK", "kind": "sync" }], "activations": [[1,0,1]]}
```

### `neuralNetwork`

Fully connected feed-forward network: one column of neurons per layer, every neuron joined to all of the next layer. Origin at the centre. neuron anchors: input(k) and output(k) count from the top; layer(k) is the top of layer k. Ref weights = number of connections.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `multilayerPerceptron`, `mlp`

| Option | Meaning |
| --- | --- |
| `layers` | neurons per layer, e.g. [3, 4, 2] |
| `names` | text below each layer, e.g. ["input", "hidden", "output"] |
| `w` | width between the first and last layer (default 2.6) |
| `h` | height of the tallest layer (default 1.8) |
| `r` | neuron radius (default 0.14) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `input(k)`, `output(k)`, `layer(k)`

```json
{ "id": "neuralNetwork", "type": "neuralNetwork", "at": { "x": 2, "y": 1.65 }, "layers": [3,4,2], "h": 1.8, "w": 2.5, "names": ["input"]}
```

### `ganttChart`

Schedule on a time axis: one row per task, process, core or instruction, with bars from start to end and text inside. Use it for CPU scheduling, project plans and pipeline diagrams. The origin is the bottom left corner of the chart; time runs right from 0. time(t) is a point on the axis, barEnd(k) the right end of row k's last bar.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `scheduleChart`, `pipelineChart`

| Option | Meaning |
| --- | --- |
| `rows` | [{name: "P1", bars: [[0, 3, "run"], [5, 7]]}, ...] from the top; a bar is [start, end, text?, colour?] |
| `w` | width of the time axis (default 3) |
| `rowHeight` | default 0.42 |
| `end` | end of the time axis (default the last bar) |
| `tick` | tick step (default 1) |
| `unit` | axis name, e.g. t / ms |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `time(t)`, `barEnd(k)`

```json
{ "id": "ganttChart", "type": "ganttChart", "at": { "x": 0.7, "y": 0.9 }, "w": 2.8, "rowHeight": 0.48, "rows": [{ "name": "P1", "bars": [[0,3, "run"],[5,7]]},{ "name": "P2", "bars": [[3,5, "run"]]},{ "name": "P3", "bars": [[7,8.012]]}], "end": 9, "unit": "t / ms" }
```

## Mathematics

### `numberLine`

Number line with ticks and numbers, marked points (closed or open), intervals for inequalities (open or closed ends, or running off to an arrow), and curved jumps for addition and subtraction. Origin at the left end of the scale. x(v) is the point at value v. Values may be expressions such as "1/3".

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `min` | smallest value |
| `max` | largest value |
| `w` | length between them (default 3.4) |
| `step` | numbered step (default about 10 divisions) |
| `minor` | small divisions per step (default 1) |
| `points` | [2, {x: 3.5, open: true, text: "b"}, ...] |
| `intervals` | [{from: -1, to: 3, openFrom: true, openTo: false}, ...]; leave out from or to for an interval without that end |
| `jumps` | [{from: 2, to: 5, text: "+3"}, ...] |
| `color` | colour of points and intervals (default force) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `x(v)`

```json
{ "id": "numberLine", "type": "numberLine", "at": { "x": 0.55, "y": 1.5 }, "min": -3, "max": 5, "w": 2.9, "intervals": [{ "from": -1, "to": 3, "openTo": true}]}
```

### `triangle`

Triangle solved from any three parts: sides a, b, c (opposite A, B, C) and angles A, B, C, e.g. SSS, SAS, ASA or a right triangle {c: 5, a: 3, C: 90}. A is at the origin, B at distance c along +x, C above; rotate as needed. Right angles get a square automatically, other angles an arc where you name them, and sides take texts and equal-length ticks. Anchors: A, B, C, midAB, midBC, midCA, centroid, foot (of the altitude from C). Refs: a, b, c, A, B, C (angles), area, height.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `rightTriangle`

| Option | Meaning |
| --- | --- |
| `a` | side BC |
| `b` | side CA |
| `c` | side AB |
| `A` | angle at A, degrees |
| `B` | angle at B, degrees |
| `C` | angle at C, degrees |
| `names` | vertex names (default ["A", "B", "C"]; [] for none) |
| `sideText` | {a: "3", b: "4", c: "5"} |
| `angleText` | {A: "θ", ...}; an entry also draws the arc |
| `ticks` | {a: 1, b: 1}: equal-length marks |
| `altitude` | draw the dashed altitude from C (default false) |
| `rightMarks` | square at right angles (default true) |
| `fill` | palette colour (default none) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `A`, `B`, `C`, `midAB`, `midBC`, `midCA`, `centroid`, `foot`

```json
{ "id": "triangle", "type": "triangle", "at": { "x": 0.9, "y": 0.7 }, "c": 2.4, "a": 1.8, "B": 90, "sideText": { "a": "3", "c": "4", "b": "5" }, "angleText": { "A": "θ" }}
```

### `regularPolygon`

Regular polygon centred on the origin with circumradius R, one side at the bottom. Optional vertex names (A, B, … anticlockwise from the lower right), apothem, radius lines and an interior-angle mark. vertex(k) and edge(k) (middle of the side after vertex k) are anchors. Refs: side, apothem, area, interior (angle), central (angle).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `nGon`, `hexagon`, `pentagon`

| Option | Meaning |
| --- | --- |
| `n` | number of sides, 3-20 (default 5; hexagon 6) |
| `R` | circumradius (default 1.1) |
| `names` | name the vertices (default false) |
| `apothem` | dashed apothem with its right angle (default false) |
| `radii` | lines from the centre to two neighbouring vertices (default false) |
| `angleText` | text of the interior angle marked at vertex 1 |
| `sideText` | text at the bottom side |
| `fill` | palette colour (default none) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `vertex(k)`, `edge(k)`

```json
{ "id": "regularPolygon", "type": "regularPolygon", "at": { "x": 2, "y": 1.5 }, "n": 5, "R": 1.05, "names": true, "apothem": false, "fill": "surfaceFill" }
```

### `unitCircle`

Unit circle with axes, a radius at `angle`, its point P, the angle arc, and the cosine (horizontal, red) and sine (vertical, blue) of the angle as coloured segments. Origin at the centre. Refs: cos, sin, tan, angle. on(angle) is a point on the circle.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `r` | drawn radius (default 1.1) |
| `angle` | degrees (default 50) |
| `names` | write θ, cos θ, sin θ (default true) |
| `specialAngles` | dots at the multiples of 30° and 45° (default false) |
| `tangent` | also draw tan θ on the line x = 1 (first quadrant only, default false) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `P`, `foot`, `on(angle)`

```json
{ "id": "unitCircle", "type": "unitCircle", "at": { "x": 2, "y": 1.5 }, "r": 1.05, "angle": 40 }
```

### `sector`

Shaded sector, segment or annular sector of a circle centred on the origin, from angle `from` anticlockwise to `to`, with the rest of the circle as a thin outline, the central angle's text and a radius text. Refs: angle, arc (length), area, chord.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `circularSector`, `circularSegment`

| Option | Meaning |
| --- | --- |
| `r` | radius (default 1.1) |
| `from` | start angle, degrees (default 20) |
| `to` | end angle, degrees (default 110) |
| `kind` | sector (default) \| segment (cut off by the chord) |
| `inner` | inner radius for an annular sector (default 0) |
| `circle` | outline of the whole circle (default true) |
| `text` | text at the central angle, e.g. θ |
| `radiusText` | text beside the first radius, e.g. r |
| `fill` | palette colour (default bodyFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `start`, `end`, `arcMid`, `chordMid`, `on(angle)`

```json
{ "id": "sector", "type": "sector", "at": { "x": 2, "y": 1.5 }, "r": 1.15, "from": 20, "to": 100, "text": "θ", "radiusText": "r", "kind": "sector" }
```

### `parallelLines`

Two parallel lines cut by a transversal, with the parallel marks and the eight angles numbered 1-8 (1-4 at the upper crossing, 5-8 at the lower one; each group runs upper left, upper right, lower left, lower right). So 1 and 5 correspond, 3 and 6 are alternate interior angles. Origin midway between the crossings. angle(k) is the place of number k.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `transversal`

| Option | Meaning |
| --- | --- |
| `w` | length of the lines (default 3) |
| `gap` | distance between the lines (default 1) |
| `angle` | transversal angle to the lines, degrees, 30-150 (default 60) |
| `numbers` | write the numbers (default true) |
| `highlight` | angle numbers to mark in colour, e.g. [3, 6] |
| `names` | names of the two lines and the transversal, e.g. ["l", "m", "t"] |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `upper`, `lower`, `angle(k)`

```json
{ "id": "parallelLines", "type": "parallelLines", "at": { "x": 2, "y": 1.5 }, "w": 3.2, "gap": 1.2, "angle": 60, "names": ["l", "m", "t"], "highlight": [3,6]}
```

### `vennDiagram`

Venn diagram of two or three sets in a universe rectangle, centred on the origin, with any regions shaded. Regions are named by the sets they lie in and in no other: "A" is A only, "AB" is A and B but not C, "ABC" all three, "outside" none. So A ∪ B is shade ["A", "B", "AB"], and A ∩ B in a two-set diagram is ["AB"]. The regions are anchors of the same names.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `setRegions`

| Option | Meaning |
| --- | --- |
| `sets` | 2 (default) or 3 |
| `names` | set names (default ["A", "B", "C"]) |
| `shade` | list of regions to shade |
| `texts` | {A: "12", AB: "5", outside: "3", ...}: counts or elements per region |
| `r` | radius of the sets (default 0.75) |
| `universe` | draw the universe rectangle (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `A`, `B`, `C`, `AB`, `AC`, `BC`, `ABC`, `outside`

```json
{ "id": "vennDiagram", "type": "vennDiagram", "at": { "x": 2, "y": 1.4 }, "sets": 3, "r": 0.72, "shade": ["AB", "ABC"], "texts": { "ABC": "2" }}
```

### `cuboid`

Cuboid (or cube) in oblique projection, centred on the origin; the front face is drawn true to scale and the depth foreshortened. vertex(k): 0-3 front face from the lower left anticlockwise, 4-7 the same on the back face. Hidden edges are dashed. Refs: volume and surface (total area).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `cube`, `rectangularPrism`

| Option | Meaning |
| --- | --- |
| `w` | width (default 1.6) |
| `h` | height (default 1.1) |
| `d` | depth (default 1.1) |
| `texts` | {w: "w", h: "h", d: "d"}: texts at the dimensions |
| `hidden` | draw the hidden edges (default true) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `vertex(k)`

```json
{ "id": "cuboid", "type": "cuboid", "at": { "x": 2, "y": 1.5 }, "w": 1.6, "h": 1.005, "d": 1.2, "texts": { "w": "a", "h": "b", "d": "c" }}
```

### `cylinderSolid`

Upright circular cylinder seen from slightly above, centred on the origin. Anchors baseCenter, topCenter and side. Hidden edges are dashed. Refs: volume and surface (total area).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `solidCylinder`

| Option | Meaning |
| --- | --- |
| `r` | radius (default 0.8) |
| `h` | height (default 1.5) |
| `texts` | {r: "r", h: "h"}: texts at the dimensions |
| `hidden` | draw the hidden edges (default true) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `baseCenter`, `topCenter`, `side`

```json
{ "id": "cylinderSolid", "type": "cylinderSolid", "at": { "x": 2, "y": 1.5 }, "r": 0.75, "h": 1.205, "texts": { "r": "r", "h": "h" }}
```

### `coneSolid`

Upright circular cone seen from slightly above; the origin is the centre of its base. Its outline touches the base ellipse tangentially. Anchors apex and baseCenter; extra ref slant (slant height). Hidden edges are dashed. Refs: volume and surface (total area).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `solidCone`

| Option | Meaning |
| --- | --- |
| `r` | base radius (default 0.85) |
| `h` | height (default 1.7) |
| `texts` | {r: "r", h: "h"}: texts at the dimensions |
| `hidden` | draw the hidden edges (default true) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `apex`, `baseCenter`

```json
{ "id": "coneSolid", "type": "coneSolid", "at": { "x": 2, "y": 0.75 }, "r": 0.85, "h": 1.504, "texts": { "r": "r", "h": "h" }}
```

### `sphereSolid`

Sphere centred on the origin with its equator as an ellipse. Anchors north and south. Hidden edges are dashed. Refs: volume and surface (total area).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `solidSphere`, `sphere`

| Option | Meaning |
| --- | --- |
| `r` | radius (default 1) |
| `texts` | {r: "r"}: texts at the dimensions |
| `hidden` | draw the hidden edges (default true) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `north`, `south`

```json
{ "id": "sphereSolid", "type": "sphereSolid", "at": { "x": 2, "y": 1.5 }, "r": 0.952, "texts": { "r": "r" }}
```

### `pyramidSolid`

Right pyramid on a square base in oblique projection; the origin is the centre of the base. Anchors apex, baseCenter; extra ref slant (height of a side face). Hidden edges are dashed. Refs: volume and surface (total area).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `squarePyramid`

| Option | Meaning |
| --- | --- |
| `a` | base edge (default 1.7) |
| `h` | height (default 1.6) |
| `texts` | {a: "a", h: "h"}: texts at the dimensions |
| `hidden` | draw the hidden edges (default true) |
| `fill` | palette colour (default surfaceFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `apex`, `baseCenter`

```json
{ "id": "pyramidSolid", "type": "pyramidSolid", "at": { "x": 2, "y": 0.85 }, "a": 1.7, "h": 1.404, "texts": { "a": "a", "h": "h" }}
```

### `matrix`

Matrix, vector or determinant: entries in aligned columns between square, round or straight brackets, with an optional dividing line for an augmented matrix. Origin at the centre; the size follows the text. cell(k) is entry k in reading order; row(k) and column(k) are the outer ends of a row (left) and column (top). Refs rows, columns.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `rows` | [[1, 2], [3, 4]]: numbers or texts |
| `brackets` | square (default) \| round \| bar \| none |
| `augmented` | number of columns right of a dividing line (default 0) |
| `textSize` | 11-13 (default 13) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cell(k)`, `row(k)`, `column(k)`

```json
{ "id": "matrix", "type": "matrix", "at": { "x": 2, "y": 1.5 }, "rows": [[2,-1,0],[1,3, "a_{23 }"],[0,4,5]], "brackets": "square", "augmented": 1 }
```

### `fractionModel`

Fraction as a bar or a circle divided into equal parts with some shaded, centred on the origin. The text k/n can be written below. Put two bars of the same width above each other to compare fractions. Ref value = shaded/parts.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `fractionBar`, `fractionCircle`

| Option | Meaning |
| --- | --- |
| `parts` | number of equal parts, 1-24 |
| `shaded` | number of shaded parts |
| `kind` | bar (default) \| circle |
| `w` | bar width or circle diameter (default 2.6 / 1.8) |
| `h` | bar height (default 0.5) |
| `text` | text below (default shaded/parts; empty string for none) |
| `fill` | shading colour (default bodyFill) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `part(k)`

```json
{ "id": "fractionModel", "type": "fractionModel", "at": { "x": 2, "y": 2.45 }, "h": 0.4, "parts": 4, "shaded": 3 }
{ "id": "fractionModel_c", "type": "fractionModel", "at": { "x": 2, "y": 1.05 }, "kind": "circle", "w": 1.15, "parts": 4, "shaded": 3 }
```

### `bars`

Bars on an axes element: a bar chart (one value per category at x = 1, 2, 3, … unless x is given) or, with `edges`, a histogram whose touching bars span the class boundaries. Bars start at data y = 0. For category names give the axes an x range of 0.4 to n + 0.6 with ticks: [] and list `names`. bar(k) is the middle of the top of bar k. Refs total and max of the values, and area (histogram: Σ height × width).

**Positioning:** by point references · **Aliases:** `barChart`, `histogram`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `values` | bar heights in data units |
| `x` | bar centres in data units (default 1, 2, 3, …) |
| `edges` | class boundaries for a histogram (values + 1 numbers) |
| `width` | bar width in data units (default 0.7) |
| `names` | category names below the axis |
| `showValues` | write the value above each bar (default false) |
| `fill` | palette colour (default bodyFill) |

**Anchors:** `bar(k)`, `base(k)`

```json
{ "id": "bars", "type": "bars", "axes": "bars_ax", "values": [4,7,5,2], "showValues": true, "edges": [0,10,20,30,40]}
{ "id": "bars_ax", "type": "axes", "at": { "x": 0.8, "y": 0.8 }, "w": 2.7, "h": 1.6, "x": { "min": 0, "max": 40, "ticks": [0,10,20,30,40]}, "y": { "min": 0, "max": 9, "ticks": [0,4,8]}}
```

### `boxPlot`

Box-and-whisker plot on an axes element from its five-number summary, horizontal along x or vertical along y, at `level` on the other axis, with optional outliers and mean. Anchors min, q1, median, q3, max are at those data values. Refs: median, iqr, range.

**Positioning:** by point references · **Aliases:** `boxAndWhisker`

| Option | Meaning |
| --- | --- |
| `axes` | axes id |
| `summary` | [min, Q1, median, Q3, max] in data units |
| `level` | position on the other axis (default 1) |
| `width` | box width in data units of the other axis (default 0.6) |
| `outliers` | list of outlying values |
| `mean` | value marked with a cross |
| `orientation` | horizontal (default) \| vertical |
| `fill` | palette colour (default bodyFill) |

**Anchors:** `min`, `q1`, `median`, `q3`, `max`

```json
{ "id": "boxPlot", "type": "boxPlot", "axes": "boxPlot_ax", "summary": [12,20,25,34,46], "level": 1, "outliers": [57], "mean": 30 }
{ "id": "boxPlot_ax", "type": "axes", "at": { "x": 0.6, "y": 1 }, "w": 2.8, "h": 1.2, "x": { "min": 0, "max": 60, "ticks": [0,20,40,60]}, "y": { "min": 0, "max": 2, "ticks": []}}
```

### `pieChart`

Pie (or ring) chart centred on the origin: slices proportional to their values, clockwise from the top, with percentages inside the slices that are large enough and names outside. slice(k) is the middle of slice k's rim. Ref total; share0, share1, … are the fractions.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `values` | positive numbers |
| `names` | slice names outside the rim |
| `r` | radius (default 1) |
| `percent` | write percentages inside (default true) |
| `inner` | inner radius for a ring chart (default 0) |
| `fills` | palette colours of the slices (default a neutral set) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `slice(k)`

```json
{ "id": "pieChart", "type": "pieChart", "at": { "x": 2, "y": 1.5 }, "r": 1, "values": [45,30,15,10], "names": ["A", "B"], "inner": 0.45 }
```

### `probabilityTree`

Probability tree growing to the right from the origin: each branch carries its probability and ends in an outcome name; the probabilities at every fork must add up to 1. With products: true each path's probability is multiplied out at its end. leaf(k) is the end of path k from the top. Refs p0, p1, … are the path probabilities, total their sum.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `treeDiagram`

| Option | Meaning |
| --- | --- |
| `branches` | [{name: "R", p: 0.6, branches: [{name: "R", p: "5/9"}, ...]}, ...]; p may be a number or an expression such as "3/5", which is written as given |
| `levelWidth` | horizontal length of a branch (default 1.3) |
| `leafGap` | vertical distance between path ends (default 0.5) |
| `products` | write the path probabilities at the ends (default false) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `leaf(k)`, `root`

```json
{ "id": "probabilityTree", "type": "probabilityTree", "at": { "x": 0.45, "y": 1.5 }, "levelWidth": 0.95, "leafGap": 0.62, "products": true, "branches": [{ "name": "H", "p": 0.5, "branches": [{ "name": "H", "p": 0.5 },{ "name": "T", "p": 0.5 }]},{ "name": "T", "p": 0.5, "branches": [{ "name": "H", "p": 0.5 },{ "name": "T", "p": 0.5 }]}]}
```

## Biology and earth science

### `biologicalCell`

Simplified animal or plant cell in section, centred on the origin: membrane, cytoplasm, nucleus with nucleolus, mitochondria, endoplasmic reticulum, Golgi body, ribosomes and a vacuole; the plant cell adds a cell wall, a large central vacuole and chloroplasts. Each organelle is an anchor for leader callouts (list the cell in their mayTouch). For an animal cell, wall and chloroplast fall back to the membrane.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `animalCell`, `plantCell`

| Option | Meaning |
| --- | --- |
| `kind` | animal (default) \| plant |
| `w` | width (default 3) |
| `h` | height (default 2.2) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `nucleus`, `nucleolus`, `membrane`, `cytoplasm`, `mitochondrion`, `ribosome`, `golgi`, `er`, `vacuole`, `wall`, `chloroplast`

```json
{ "id": "biologicalCell", "type": "biologicalCell", "at": { "x": 2, "y": 1.5 }, "kind": "animal", "w": 3.2, "h": 2.4 }
```

### `cellMembrane`

Phospholipid bilayer in section along x: two rows of lipids with their heads outward and tails meeting in the middle, with an optional protein in the centre: a channel (open pore), a carrier (closed on one side) or a pump. Origin at the centre; outside is above. Anchors: outside, inside (just clear of the heads), pore, head, tail, protein.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `phospholipidBilayer`, `membrane`

| Option | Meaning |
| --- | --- |
| `w` | length (default 3.4) |
| `h` | thickness (default 0.9) |
| `protein` | none \| channel (default) \| carrier \| pump |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `outside`, `inside`, `pore`, `head`, `tail`, `protein`

```json
{ "id": "cellMembrane", "type": "cellMembrane", "at": { "x": 2, "y": 1.5 }, "w": 3.5, "h": 1.1, "protein": "channel" }
```

### `neuron`

Motor neuron, cell body on the left and axon running right: branching dendrites, nucleus, myelinated axon with nodes of Ranvier, and axon terminals. Origin at the middle of the cell. Anchors: dendrite, soma, nucleus, axonHillock, axon, myelin, node (of Ranvier), terminal.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `nerveCell`

| Option | Meaning |
| --- | --- |
| `w` | overall length (default 3.6) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `dendrite`, `soma`, `nucleus`, `axonHillock`, `axon`, `myelin`, `node`, `terminal`

```json
{ "id": "neuron", "type": "neuron", "at": { "x": 2, "y": 1.5 }, "w": 3.7 }
```

### `dna`

DNA along x, centred on the origin. ladder: the flat base-pair diagram; you give the top strand 5′ to 3′ and the complementary strand (A-T, G-C) is worked out, with two bars for A-T and three for G-C hydrogen bonds. helix: the double helix seen from the side, with rungs. pair(k) is the middle of base pair k. Refs pairs and gc (fraction of G-C pairs).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `dnaLadder`, `doubleHelix`

| Option | Meaning |
| --- | --- |
| `sequence` | bases of the top strand, 1-24 letters A C G T (default ATGCCA) |
| `kind` | ladder (default) \| helix |
| `w` | length (default 0.5 per base pair, helix 3.4) |
| `h` | width across the strands (default 1.3, helix 0.8) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `pair(k)`, `fivePrime`, `threePrime`

```json
{ "id": "dna", "type": "dna", "at": { "x": 2, "y": 1.5 }, "sequence": "ATGCCA", "w": 2.9, "h": 1.4 }
```

### `chromosome`

Chromosome standing upright, centred on its centromere at the origin: two sister chromatids after replication, or a single chromatid. Give two chromosomes different fills to show the maternal and paternal copy.

**Positioning:** placed (origin by `at` / `place`)

| Option | Meaning |
| --- | --- |
| `h` | height (default 1.6) |
| `duplicated` | two sister chromatids (default true) |
| `armRatio` | short arm / long arm, 0.2-1 (default 0.6) |
| `fill` | palette colour (default ray) |
| `rotation` | degrees, counter-clockwise (default 0) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `centromere`, `shortArm`, `longArm`

```json
{ "id": "chromosome", "type": "chromosome", "at": { "x": 1.4, "y": 1.5 }, "h": 2, "armRatio": 0.5 }
{ "id": "chromosome_s", "type": "chromosome", "at": { "x": 2.7, "y": 1.5 }, "h": 2, "duplicated": false, "fill": "rayAlt" }
```

### `punnettSquare`

Punnett square worked out from the two parents' genotypes: gametes along the edges, offspring in the cells (dominant allele written first), for one gene (Aa × Aa, 2 × 2) or two (AaBb × AaBb, 4 × 4). Cells whose phenotype is recessive for every gene are shaded. Origin at the top left corner of the cells; parent 1 runs across the top. cell(k) counts in reading order. Refs: cells, recessive (cells with all genes recessive), dominant (cells with every dominant phenotype).

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `punnett`

| Option | Meaning |
| --- | --- |
| `parent1` | genotype across the top, e.g. Aa or AaBb (upper case = dominant) |
| `parent2` | genotype down the side |
| `cell` | cell size (default 0.7) |
| `shade` | shade the all-recessive cells (default true) |
| `names` | [text for parent 1, text for parent 2], e.g. ["♀ Aa", "♂ Aa"] |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `cell(k)`

```json
{ "id": "punnettSquare", "type": "punnettSquare", "at": { "x": 1.4, "y": 2.1 }, "cell": 0.8, "parent1": "Aa", "parent2": "Aa", "names": ["Aa"]}
```

### `pedigree`

Pedigree chart with the standard symbols: squares are males, circles females, filled symbols affected, half-filled carriers; couples are joined by a line from which their children hang. Origin at the top centre; generations get Roman numerals on the left. person(k) is the centre of person k in the order given.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `familyTree`, `pedigreeChart`

| Option | Meaning |
| --- | --- |
| `people` | [{sex: "m" \| "f" \| "?", generation: 1, x: 0, affected?: true, carrier?: true, name?: text}, ...]; x counts in symbol spacings |
| `couples` | [[father index, mother index, [child indices]], ...] |
| `r` | half size of a symbol (default 0.17) |
| `levelGap` | distance between generations (default 0.85) |
| `spacing` | world length of one x step (default 0.7) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `person(k)`

```json
{ "id": "pedigree", "type": "pedigree", "at": { "x": 2.15, "y": 2.35 }, "spacing": 0.75, "people": [{ "sex": "m", "generation": 1, "x": 1, "carrier": true},{ "sex": "f", "generation": 1, "x": 2, "carrier": true},{ "sex": "f", "generation": 2, "x": 0 },{ "sex": "m", "generation": 2, "x": 1, "affected": true},{ "sex": "f", "generation": 2, "x": 2, "carrier": true},{ "sex": "m", "generation": 2, "x": 3, "carrier": true}], "couples": [[0,1,[2,3,4,5]]]}
```

### `cladogram`

Cladogram (phylogenetic tree) from nested groups, drawn as square brackets with the root on the left and the taxa aligned on the right. A group is a list; an optional {trait, group} names the shared derived character at the branch leading to that group. Origin at the root, on the left. tip(k) is the end of taxon k from the top. Ref taxa.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `phylogeneticTree`

| Option | Meaning |
| --- | --- |
| `tree` | nested lists of names, e.g. ["shark", ["frog", ["lizard", "mouse"]]], or {trait: "lungs", group: [...]} in place of a list |
| `w` | length from the root to the tips (default 2.2) |
| `h` | height (default 0.5 per taxon) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `root`, `tip(k)`

```json
{ "id": "cladogram", "type": "cladogram", "at": { "x": 0.25, "y": 1.5 }, "w": 2.75, "h": 2.1, "tree": ["shark",{ "trait": "lungs", "group": ["frog",{ "trait": "hair", "group": ["cat", "bat"]}]}]}
```

### `rockLayers`

Cross-section through rock layers with the usual lithology patterns (sandstone dots, shale dashes, limestone bricks, conglomerate pebbles, coal black, igneous crosses), listed from the top down, thicknesses to scale. An optional fault offsets them: the block above the fault plane (the hanging wall) moves down by a positive throw (normal fault) or up by a negative one (reverse fault). Origin at the bottom left corner. layer(k) is the middle of layer k at the left edge.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `strata`, `stratigraphicSection`

| Option | Meaning |
| --- | --- |
| `layers` | [{rock: "sandstone" \| "shale" \| "limestone" \| "conglomerate" \| "coal" \| "igneous" \| "none", t: thickness, text?: name}, ...] from the top down |
| `w` | width (default 3) |
| `h` | height (default 2) |
| `fault` | {x: position along the width 0-1 (default 0.5), dip: degrees 30-85 (default 60), throw: vertical offset in thickness units} |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `layer(k)`, `rightOf(k)`, `faultTop`

```json
{ "id": "rockLayers", "type": "rockLayers", "at": { "x": 0.25, "y": 0.5 }, "w": 2.2, "h": 2, "layers": [{ "rock": "sandstone", "t": 1, "text": "sandstone" },{ "rock": "shale", "t": 0.9, "text": "shale" },{ "rock": "limestone", "t": 1.1, "text": "limestone" },{ "rock": "igneous", "t": 0.9, "text": "granite" }], "fault": { "throw": 0.5, "dip": 65 }}
```

### `earthInterior`

The Earth in section, centred on the origin, with the radii of the inner core (1221 km), outer core (3480 km) and mantle to scale; the crust (about 35 km) is a line. Names can be written at the right, joined by leader lines. Anchors: crust, mantle, outerCore, innerCore.

**Positioning:** placed (origin by `at` / `place`) · **Aliases:** `earthLayers`

| Option | Meaning |
| --- | --- |
| `r` | drawn radius (default 1.1) |
| `names` | write the layer names (default true) |

**Anchors:** `center`, `top`, `bottom`, `left`, `right`, `crust`, `mantle`, `outerCore`, `innerCore`

```json
{ "id": "earthInterior", "type": "earthInterior", "at": { "x": 1.2, "y": 1.5 }, "r": 0.951 }
```
