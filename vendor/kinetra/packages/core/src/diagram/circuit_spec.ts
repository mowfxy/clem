/**
 * What an author writes to draw a circuit: the netlist types shared by the layout engines, the checker and the
 * readback. Positions are grid units, x to the right and y DOWN, as read off the source figure.
 */

export type GridPoint = [number, number];
/** A grid position, or a terminal of a placed part such as "Q1.c". */
export type PointRef = GridPoint | string;
export type Side = "above" | "below" | "left" | "right";
export type Heading = "right" | "down" | "left" | "up";

/** A pin of a box ("ic", "network"): its terminal name, or the name with what is printed at it. */
export type BoxPin = string | {
  /** The key used in `terminals`. */
  name: string;
  /** The text inside the box at this pin; defaults to the name, "" prints none. */
  label?: string;
  /** The pin number printed outside the box. */
  number?: number | string;
  /** An inversion bubble. */
  inverted?: boolean;
  /** A clock wedge. */
  clock?: boolean;
  /** Distance from the middle of the side in grid units (right or down positive). Defaults to an even 0.5 pitch. */
  offset?: number;
};

export interface CircuitElement {
  id?: string;
  /** See docs/circuits.md for every kind and its terminals. */
  kind: string;
  /** Two-terminal parts: node names. Voltage sources and batteries have + at `to`; current sources and diodes point from `from` to `to`. */
  from?: string;
  to?: string;
  /** Any part: terminal name → node name, such as { b: "1", c: "2", e: "0" }. Two-terminal parts accept { "+", "-" } or { a, k } here. */
  terminals?: Record<string, string>;
  /** One-terminal parts (ground, supply, terminal, net-label, antenna): the node they sit on. */
  node?: string;
  /** Name such as "R1", "V_s" or "4i_o" (underscores make subscripts). */
  label?: string;
  value?: number;
  unit?: string;
  /**
   * Where the symbol's centre sits, in grid units, or where one of its terminals sits: { "-": [2, 1] }.
   * Transistors are centred on the line through collector and emitter (drain and source), level with the base (gate).
   */
  at?: GridPoint | { [terminal: string]: GridPoint };
  /** Two-terminal parts: the way from `from` to `to`. One-terminal parts: the way the symbol points. */
  direction?: Heading;
  /** Turns the symbol clockwise, after mirroring. */
  rotate?: 0 | 90 | 180 | 270;
  /** true or "x" swaps left and right; "y" swaps top and bottom. */
  mirror?: boolean | "x" | "y";
  /** The corners the branch runs through, in grid units, from the `from` node to the `to` node. */
  via?: GridPoint[];
  /** Which side of the symbol its label sits on, as in the figure. */
  labelSide?: Side;
  /** A current through the element: an arrow on its lead, labelled with this text. */
  current?: string;
  /** Which end of the element the current arrow sits at: "from" (default) or "to". */
  currentAt?: "from" | "to";
  /** The way the current arrow points: "from-to" (default) or "to-from". */
  currentDirection?: "from-to" | "to-from";
  /** Parts with named terminals: arrows on their leads, { c: "I_C", e: { label: "I_E", direction: "out" } } (default "in", into the part). */
  currents?: Record<string, string | { label: string; direction?: "in" | "out" }>;
  /** A voltage across the element, labelled with this text: + beside the `from` end unless `voltagePlus` is "to". */
  voltage?: string;
  voltagePlus?: "from" | "to";
  voltageSide?: Side;
  /** Switches and pushbuttons. */
  closed?: boolean;
  /** SPDT and DPDT switches: the throw the blade touches, "a" (default) or "b". */
  position?: "a" | "b";
  /** "us" (zigzag resistors, shaped gates) or "iec" (rectangles). Defaults to the figure's `symbols`. */
  symbols?: "us" | "iec";
  /** Op-amps: the input drawn on top. Default "-". */
  top?: "+" | "-";
  /** MOSFETs: "arrow" (default, arrow on the source), "enhancement", "depletion" or "bubble". Transformers: "iron" (default) or "air". Supplies: "bar" (default) or "arrow". */
  variant?: string;
  /** Transistors: whether the circle is drawn. */
  circle?: boolean;
  /** Transformers: the winding ends with a polarity dot, default ["p1", "s1"]; false draws none. */
  dots?: string[] | false;
  /** Boxes: the pins on each side, in order from the top or the left. */
  pins?: { left?: BoxPin[]; right?: BoxPin[]; top?: BoxPin[]; bottom?: BoxPin[] };
  /** Boxes: width and height in grid units. */
  size?: [number, number];
  /** Buses: the corners of the thick line; `taps` places each terminal on it. */
  points?: GridPoint[];
  taps?: Record<string, GridPoint>;
  /** Dependent sources: the controlling quantity and its multiplier (used by the solver; read from the label when absent). */
  control?: string;
  gain?: number;
  /** Solver parameters: beta, vbe, vcesat (BJT); vt, k, lambda (MOSFET); idss, vp (JFET); ratio (transformer); wiper (potentiometer, 0 to 1). */
  params?: Record<string, number>;
}

export interface CircuitSpec {
  title?: string;
  elements: CircuitElement[];
  /** The reference node drawn as the bottom rail. Defaults to a node named 0, gnd or ground. */
  ground?: string;
  /** Left-to-right order of the other nodes along the top rail. Defaults to the order with the fewest long or crossing connections. */
  order?: string[];
  /**
   * Where each node sits, copied from the source figure: grid units, x right, y DOWN. A list of positions is a node
   * drawn as a wire through them (a ground rail); a list of such lists is a node drawn as several wires. Points of a
   * wire may name a terminal ("Q1.c"). Without `at` on every part, every node needs a position; elements run straight between their nodes.
   */
  layout?: Record<string, GridPoint | PointRef[] | PointRef[][]>;
  /** A dot at every node ("all"), at junctions plus interior rail points ("taps"), or only at junctions (default). */
  dots?: "junctions" | "all" | "taps";
  /** Names printed beside the nodes: true for every node, or the label for each node listed. */
  nodeLabels?: boolean | Record<string, string>;
  /** False leaves out the earth symbol, for figures that do not mark a ground. */
  earth?: boolean;
  /** The symbol set: "us" (default) or "iec". */
  symbols?: "us" | "iec";
  /** How wires that cross without connecting are drawn: "plain" (default) or "hop". */
  crossings?: "plain" | "hop";
  /** Current arrows on plain wires. */
  currents?: { label: string; at: PointRef; direction: Heading }[];
  /** Voltages between two points of the figure, open terminals included: + beside `plus`, − beside `minus` (node names, terminals or positions). */
  voltages?: { label: string; plus: PointRef; minus: PointRef; at?: GridPoint }[];
  /** Mesh-current loops: at a position, or in the middle of the elements they run through (ids or labels). */
  meshes?: { label: string; at?: GridPoint; loop?: string[]; direction?: "cw" | "ccw" }[];
  /** Boxes around part of the circuit: around the listed elements, or between two corners. */
  boxes?: { label?: string; around?: string[]; from?: GridPoint; to?: GridPoint; style?: "dashed" | "solid"; labelSide?: Side }[];
  /** Free text such as "Stage 1". */
  notes?: { text: string; at: GridPoint }[];
}

/** Thrown when a figure cannot be drawn as written; `code` and `parts` say what to change. */
export class CircuitError extends Error {
  code: string;
  parts: string[];
  constructor(code: string, message: string, parts: string[] = []) {
    super(`Circuit: ${message}`);
    this.name = "CircuitError";
    this.code = code;
    this.parts = parts;
  }
}
export interface CircuitWarning {
  code: string;
  message: string;
  /** Ids of the elements concerned. */
  parts?: string[];
}
