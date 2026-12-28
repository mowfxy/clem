# Copying a circuit from a picture

`renderCircuit(netlist)` draws exactly what the netlist says, or throws a `CircuitError` with `code`, `message` and
`parts`. It never moves a part you placed. `circuitReadback(netlist)` says in plain facts what was drawn.

## Procedure

1. **List the parts.** Go through the picture row by row, left to right. Give every part an `id`. Count them.
2. **Name the nodes.** A node is everything joined by plain wire. Trace each wire to all its ends. Wires that cross
   **without a dot are two nodes**; a dot, a T or a corner is one node. Call the ground node `"0"`.
3. **Lay a grid over the picture.** `[x, y]`, x to the right, **y down**, one unit per part along a wire. Parts that
   line up in the picture get the same x or y. Fractions are fine.
4. **Write each part** with `at` (its centre) and its nodes. For a two-terminal part add `direction`, the way from
   its `from` node to its `to` node.
5. **Write rails** in `layout`: a wire that runs through several points, such as a ground rail `"0": [[0,2],[4,2]]`.
6. **Copy the marks:** labels, values, polarity, current arrows, mesh loops, terminals, grounds. Copy a mark only if
   the picture has it.
7. **Check.** Send `circuitReadback(netlist).text` back with the picture. Compare part by part: neighbours, nodes,
   which end is +, where arrows point. Correct the netlist and repeat until nothing differs.

## Direction and polarity

| Part | `from` → `to` |
| --- | --- |
| voltage source, battery | − to **+** (`to` is the + end) |
| current source, any diode | the way the arrow or triangle points |
| polarised capacitor | + to − |
| everything else | free; `voltage` and `current` use it |

Safer when unsure: `"terminals": {"+": "a", "-": "0"}` for sources and polarised capacitors, `{"a": …, "k": …}` for diodes.

- `"current": "i_1"` draws an arrow from `from` to `to`. Reverse it with `"currentDirection": "to-from"`; move it to
  the other end with `"currentAt": "to"`.
- `"voltage": "v_o"` puts + at `from`. Use `"voltagePlus": "to"` if the picture has it the other way round.
- `labelSide` and `voltageSide`: `above`, `below`, `left`, `right`. Give them only where the picture's side matters.

## Parts

**Two terminals** (`from`, `to`): resistor, variable-resistor, thermistor, ldr, varistor, impedance (a plain box),
capacitor, polarized-capacitor, variable-capacitor, inductor, iron-core-inductor, variable-inductor, voltage-source,
current-source, ac-source, pulse-source, dependent-voltage-source, dependent-current-source, battery, diode, zener,
schottky, led, photodiode, varactor, diac, switch, pushbutton (`closed: true`), fuse, lamp, crystal, motor, generator,
speaker, microphone, buzzer, relay-coil, ammeter, voltmeter, galvanometer, ohmmeter, wire, and `open` (two open
terminals with a `voltage` across them; its nodes need `layout` positions).

**Named terminals** (`terminals`, `at`; add `rotate: 90|180|270` clockwise, `mirror: "x"` left-right, `"y"` top-bottom):

| Kind | Terminals, as drawn without turning |
| --- | --- |
| npn, igbt | b (igbt: g) left, c top, e bottom |
| pnp | b left, **e top**, c bottom |
| nmos, njfet | g left, d top, s bottom; optional b (bulk) right |
| pmos, pjfet | g left, **s top**, d bottom |
| opamp | `-` upper left, `+` lower left (`"top": "+"` swaps them), out right; optional `v+` top, `v-` bottom |
| transformer | p1 upper left, p2 lower left, s1 upper right, s2 lower right; taps pct, sct; `dots: ["p1","s2"]` or `false`; `variant: "air"` |
| potentiometer | a top, b bottom, w right |
| spdt | com left, a upper right, b lower right; `position: "a"\|"b"` |
| dpdt | com1, a1, b1 above com2, a2, b2 |
| thyristor, triac | a (mt1) left, k (mt2) right, g below |
| relay | coil1, coil2 on the left; com below, no and nc above on the right |
| wattmeter | i1 left, i2 right, v1 top, v2 bottom |
| and, or, nand, nor, xor, xnor | in1, in2, … left from the top, out right |
| not, buffer, schmitt | in1 left, out right |
| two-port | in+, in- left; out+, out- right |
| ic, network | your own: `pins: {"left": ["D", {"name": "CLK", "clock": true}], "right": ["Q", {"name": "Qn", "inverted": true, "number": 6}]}`, `size: [w, h]` |
| bus | `points` of the thick line, `terminals`, `taps: {"D0": [3, 1]}` |

MOSFET `variant`: `arrow` (on the source, default), `enhancement`, `depletion`, `bubble` (logic style). `circle: true|false`
draws or drops the transistor's circle.

**Where terminals sit:** a transistor's `at` is on its collector–emitter (drain–source) line, level with the base, so a
part above the collector has the **same x**. Op-amp and two-input gate inputs are **0.25 above and below** `at`: with an
op-amp at `[3, 2]`, the part on its − input is at y = 1.75. Transformer windings end 0.5 above and below. Box pins are 0.5
apart. Or pin one terminal instead of the centre: `"at": {"-": [2, 1]}`.

**One terminal** (`node`, `at`): ground, chassis-ground, signal-ground, supply (`label: "V_{CC}"`,
`direction: "down"` for a negative rail), terminal (open circle with a label), net-label, antenna. Grounds of one kind are
joined without a wire, and so are supplies with the same label: write one symbol for each one in the picture.

## The figure

| Key | Use |
| --- | --- |
| `layout` | node positions: `[x, y]`, one wire `[[x,y],[x,y]]`, or several wires `[[[…],[…]], [[…],[…]]]` |
| `symbols: "iec"` | rectangles for resistors, IEC sources and gates; default `"us"`. Also per part |
| `crossings: "hop"` | crossing wires hop over each other |
| `earth: false` | no automatic ground symbol (a node named 0 gets one unless a ground part is given) |
| `nodeLabels: {"a": "v_1"}` | names printed at nodes |
| `dots: "all"` | a dot at every node |
| `meshes: [{"label": "i_1", "at": [1, 1], "direction": "cw"}]` | mesh loops, `cw` or `ccw` |
| `voltages: [{"label": "v_o", "plus": [3, 0], "minus": [3, 2]}]` | a voltage between two points, nodes or terminals such as `"Q1.c"` |
| `currents: [{"label": "I", "at": [2, 0], "direction": "right"}]` | an arrow on a plain wire |
| `boxes: [{"label": "Filter", "around": ["R1", "C1"]}]` | dashed box, or `from`/`to` corners |
| `notes: [{"text": "Stage 1", "at": [1, -1]}]` | free text |

Slanted branches: leave out `direction`, give both nodes a `layout` position and the part `at` halfway between them.
Labels take `R_1`, `V_{th}` and LaTeX such as `\\frac{R}{2}`. `value` and `unit` print as "4.7 kΩ".

## Example 1: two meshes

Picture: 10 V source on the left (+ up), 2 Ω and 6 Ω along the top, 8 Ω in the middle, 5 V source on the right (+ up),
clockwise mesh currents. Nodes: `a` top left, `b` top middle, `c` top right, `0` the bottom rail.

```json
{
  "layout": {"a": [0, 0], "b": [2, 0], "c": [4, 0], "0": [[0, 2], [4, 2]]},
  "elements": [
    {"id": "V1", "kind": "voltage-source", "from": "0", "to": "a", "value": 10, "unit": "V", "at": [0, 1], "direction": "up"},
    {"id": "R1", "kind": "resistor", "from": "a", "to": "b", "value": 2, "unit": "Ω", "at": [1, 0], "direction": "right"},
    {"id": "R3", "kind": "resistor", "from": "b", "to": "0", "value": 8, "unit": "Ω", "at": [2, 1], "direction": "down"},
    {"id": "R2", "kind": "resistor", "from": "b", "to": "c", "value": 6, "unit": "Ω", "at": [3, 0], "direction": "right"},
    {"id": "V2", "kind": "voltage-source", "from": "0", "to": "c", "value": 5, "unit": "V", "at": [4, 1], "direction": "up"}
  ],
  "meshes": [{"label": "i_1", "at": [1, 1]}, {"label": "i_2", "at": [3, 1]}]
}
```

## Example 2: common-emitter amplifier

R1 and R2 share x = 2; R_C, the transistor and R_E share x = 3; the base is level with C1.

```json
{
  "layout": {"vcc": [[2, 0.3], [3, 0.3]], "c": [3, 1.5], "0": [[2, 3.8], [3, 3.8]]},
  "elements": [
    {"id": "Q1", "kind": "npn", "label": "Q_1", "terminals": {"b": "b", "c": "c", "e": "e"}, "at": [3, 2]},
    {"id": "R1", "kind": "resistor", "from": "vcc", "to": "b", "label": "R_1", "at": [2, 1], "direction": "down"},
    {"id": "R2", "kind": "resistor", "from": "b", "to": "0", "label": "R_2", "at": [2, 3], "direction": "down"},
    {"id": "RC", "kind": "resistor", "from": "vcc", "to": "c", "label": "R_C", "at": [3, 1], "direction": "down"},
    {"id": "RE", "kind": "resistor", "from": "e", "to": "0", "label": "R_E", "at": [3, 3], "direction": "down"},
    {"id": "C1", "kind": "capacitor", "from": "in", "to": "b", "label": "C_1", "at": [1.3, 2], "direction": "right"},
    {"id": "C2", "kind": "capacitor", "from": "c", "to": "out", "label": "C_2", "at": [3.8, 1.5], "direction": "right"},
    {"kind": "supply", "node": "vcc", "label": "V_{CC}", "at": [2.5, 0.3]},
    {"kind": "ground", "node": "0", "at": [2.5, 3.8]},
    {"kind": "terminal", "node": "in", "label": "v_i", "at": [0.7, 2]},
    {"kind": "terminal", "node": "out", "label": "v_o", "at": [4.6, 1.5]}
  ]
}
```

## Example 3: inverting op-amp

The op-amp is at `[3, 2]`, so R_1 on its − input is at y = 1.75.

```json
{
  "elements": [
    {"id": "U1", "kind": "opamp", "terminals": {"-": "n", "+": "0", "out": "out"}, "at": [3, 2]},
    {"id": "R1", "kind": "resistor", "from": "in", "to": "n", "label": "R_1", "at": [1.4, 1.75], "direction": "right"},
    {"id": "Rf", "kind": "resistor", "from": "n", "to": "out", "label": "R_f", "at": [3, 0.9], "direction": "right"},
    {"kind": "ground", "node": "0", "at": [2.3, 2.7]},
    {"kind": "terminal", "node": "in", "label": "v_i", "at": [0.6, 1.75]},
    {"kind": "terminal", "node": "out", "label": "v_o", "at": [4.4, 2]}
  ]
}
```

## Common mistakes

- One node name for two wires that only cross, or two names for one wire.
- A source upside down: `to` is the + end, and `direction` runs from − to +.
- y counted upward. It grows **down**.
- Marks, dots or grounds the picture does not have.
- Leaving out `at`: the circuit is then right but arranged by the engine.

## Errors and warnings

| Code | What to do |
| --- | --- |
| `E_NO_POSITION` | give the named part `at` (and `direction`), or its node a `layout` position |
| `E_POSITION`, `E_THROUGH` | two things share a place, or a wire of yours runs through a symbol: move one |
| `E_ROUTE`, `E_ROOM` | too tight: spread the parts, or draw the wire in `layout` |
| `E_OPEN`, `E_SHORT` | the figure would show another circuit: check the node names and `layout` wires |
| `E_TERMINAL`, `E_KIND`, `E_REF`, `E_INPUT` | fix the name or value the message quotes |
| `W_SMALL_JOG` | a wire steps slightly: line the neighbour up with the terminal |
| `W_CROWDED`, `W_CLOSE`, `W_LABEL_SIDE`, `W_LOOSE_END`, `W_PLACED`, `W_OFF_WIRE` | drawn, but look at the named part |

## Changing a drawn circuit

`editCircuit(netlist, edits)` returns `{ok: true, netlist}` or `{ok: false, errors}`. `id` may be the element's label.
`{"op": "set", "id": "R_1", "props": {"value": 4000}}`, `move` (`dx`, `dy` or `to`), `label` (`label`, `side`), `add`
(`element`), `remove` (`join: true` closes the gap), `connect` (`terminal`, `node`), `node` (`to`, `rename`, `label`),
`figure` (`props`). `circuitPlacement(netlist)` gives every box, terminal, wire, label and free area in grid units.

## Solving

`solveNetlist` (DC) and `solveNetlistAC(netlist, {"frequency": 50})` take the same netlist: ideal op-amps and
transformers (`"10:1"` or `params.ratio`), BJTs (`params: {"beta": 100}`), MOSFETs (`{"k": 0.001, "vt": 1}`), JFETs
(`{"idss": 0.008, "vp": -4}`), Zeners (value = breakdown voltage). Assumed values are listed in `notes`. Parts without a
standard model, such as ICs and logic gates, are drawn but not solved: `circuitSolvability(netlist)` names them.
