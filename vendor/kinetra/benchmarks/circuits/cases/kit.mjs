// Shorthand for netlists. `d` is the way from the `from` node to the `to` node: r, d, l or u.
const WAY = { r: 'right', d: 'down', l: 'left', u: 'up' };
const two = (kind) => (id, from, to, at, d, label, more = {}) => ({ id, kind, from, to, ...(at ? { at } : {}), ...(d ? { direction: WAY[d] } : {}), ...(label === undefined ? {} : { label }), ...more });
export const R = two('resistor'), C = two('capacitor'), L = two('inductor'), V = two('voltage-source'), I = two('current-source'), AC = two('ac-source'), B = two('battery'), D = two('diode'), Z = two('zener'), LED = two('led'), SW = two('switch'), EV = two('dependent-voltage-source'), EI = two('dependent-current-source'), A = two('ammeter'), VM = two('voltmeter'), LAMP = two('lamp');
export const X = (kind, ...a) => two(kind)(...a);
export const M = (kind) => (id, terminals, at, label, more = {}) => ({ id, kind, terminals, at, ...(label === undefined ? {} : { label }), ...more });
export const NPN = M('npn'), PNP = M('pnp'), NMOS = M('nmos'), PMOS = M('pmos'), OA = M('opamp'), XF = M('transformer'), IC = M('ic');
const one = (kind) => (id, node, at, label, more = {}) => ({ id, kind, node, ...(at ? { at } : {}), ...(label === undefined ? {} : { label }), ...more });
export const G = one('ground'), VCC = one('supply'), T = one('terminal');
export const list = []; let category = '';
export const section = (c) => { category = c; };
/** One circuit: what the author read off the picture (netlist) and, written apart from it, what the picture shows (target). */
export const circuit = (name, netlist, target) => list.push({ name, category, netlist, target });
