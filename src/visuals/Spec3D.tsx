import { useEffect, useRef, type MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { recordCanvas } from './record';
import type { Compiled3D, Prim, Vec } from '../../core/visual-3d';
import { axisBox, graphEye, graphFrame, heightRamp } from '../../vendor/kinetra/packages/core/src/graph/surface.ts';
import { paperInk } from './pen';
import type { Vars } from '../../core/expr';

/** What the surrounding visual tells the 3D view each frame. `dirty` is set whenever values, time or step change. */
export type Clock = { values: Vars; t: number; step?: number; dirty: boolean };
export type Scene3DHandle = { capture(): Promise<Blob | null>; resetView(): void; zoomBy(factor: number): void; record(seconds: number, turntable: boolean): Promise<{ blob: Blob; ext: string }> };

const BG = '#161615', PAPER_BG = '#fbf9f4';
const ramp = heightRamp.map(c => new THREE.Color(c));
function heat(f: number, out: THREE.Color) { const x = Math.max(0, Math.min(0.9999, f)) * (ramp.length - 1), i = Math.floor(x); return out.copy(ramp[i]).lerp(ramp[i + 1], x - i); }

const unitSphere = new THREE.SphereGeometry(1, 36, 24), unitBox = new THREE.BoxGeometry(1, 1, 1), unitCyl = new THREE.CylinderGeometry(1, 1, 1, 36), unitCone = new THREE.ConeGeometry(1, 1, 36);
const boxEdges = new THREE.EdgesGeometry(unitBox), Y = new THREE.Vector3(0, 1, 0);
// A printed sign: a flat bar; "+" adds a second bar across it.
const bar = new THREE.BoxGeometry(1, 0.26, 0.06);
const shared = new Set<THREE.BufferGeometry>([unitSphere, unitBox, unitCyl, unitCone, boxEdges, bar]);

type Slot = { sig: string; obj: THREE.Object3D; update(p: Prim): void };
/** Primitives with the same signature can be updated in place instead of rebuilt. */
const sigOf = (p: Prim) => p.k === 'mesh' ? `mesh${p.rows}x${p.cols}${p.wire}${p.colormap}` : p.k === 'line' ? `line${p.pts.length}${p.dash}` : p.k === 'poly' ? `poly${p.pts.length}` : p.k === 'cyl' ? (p.cone ? 'cone' : 'cyl') + (p.mat ?? '') : p.k === 'glyph' ? `glyph${p.sign}` : p.k + (('mat' in p && p.mat) || '');

/** Orbitable Three.js view of a model-authored 3D scene. Drag to orbit, scroll or pinch to zoom, right-drag to pan. */
export default function Spec3D({ scene, clock, handle, onError, label, light = false }: { light?: boolean; scene: Compiled3D; clock: MutableRefObject<Clock>; handle: MutableRefObject<Scene3DHandle | null>; onError: (message: string) => void; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  // The backdrop, the box round the graph and every drawing colour follow the colour theme.
  const backdrop = useRef<THREE.Scene | null>(null), lightRef = useRef(light);
  lightRef.current = light;
  useEffect(() => { if (backdrop.current) { backdrop.current.background = new THREE.Color(light ? PAPER_BG : BG); clock.current.dirty = true; } }, [light]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch { onError('3D is unavailable on this device, so a still drawing of the scene is shown.'); return; }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.localClippingEnabled = true;
    element.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer(); labels.domElement.className = 'scene-labels'; element.appendChild(labels.domElement);

    const three = new THREE.Scene(); three.background = new THREE.Color(lightRef.current ? PAPER_BG : BG); backdrop.current = three;
    // Reflections for metal, glass and plastic: a soft studio room, only on objects given a material.
    const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    three.add(new THREE.HemisphereLight(0xffffff, 0x8b8fa8, 1.7));
    const key = new THREE.DirectionalLight(0xffffff, 1.9); three.add(key);
    const rim = new THREE.DirectionalLight(0x9fb0ff, 0.35); rim.position.set(-12, 6, -10); three.add(rim);
    // Data is laid out z-up (as in maths); the group turns it into Three's y-up world.
    const world = new THREE.Group(); world.rotation.x = -Math.PI / 2; three.add(world);
    const axes = new THREE.Group(); world.add(axes);
    const content = new THREE.Group(); world.add(content);
    const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.05, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.dampingFactor = 0.09; controls.autoRotate = scene.autoRotate; controls.autoRotateSpeed = 1.2;
    const resolution = new THREE.Vector2(1, 1), lineMaterials = new Set<LineMaterial>();

    let frame = graphFrame(scene.bounds(clock.current.values, clock.current.t), scene.equal), boundsKey = '';
    const W3 = (p: Vec) => new THREE.Vector3(...frame.toWorld(p));
    // A surface ends where it leaves the box's height, cut clean along the floor or the top.
    const cuts = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Plane(new THREE.Vector3(0, -1, 0), 0)];
    const radius = (r: number) => r * (scene.equal ? frame.scale[0] : (frame.scale[0] + frame.scale[1] + frame.scale[2]) / 3);
    const resetView = () => {
      const ext = Math.hypot(...frame.half) || 5, d = ext * 2.9 / scene.camera.zoom, p = graphEye(scene.camera, d);
      camera.position.set(p[0], p[2], -p[1]); controls.target.set(0, 0, 0); camera.near = d / 200; camera.far = d * 20; camera.updateProjectionMatrix(); controls.update();
      if (!scene.axes) return;
      // The box, with room for its numbers, is centred in the frame and fills it.
      const [hx, hy, hz] = frame.half, corners = [-1, 1].flatMap(i => [-1, 1].flatMap(j => [-1, 1].map(k => new THREE.Vector3(i * (hx + 1.1), k * hz, j * (hy + 1.1))))), side = new THREE.Vector3(), rise = new THREE.Vector3(), back = new THREE.Vector3();
      for (let n = 0; n < 8; n++) {
        camera.updateMatrixWorld(); camera.matrixWorld.extractBasis(side, rise, back);
        const seen = corners.map(c => c.clone().project(camera)), xs = seen.map(c => c.x), ys = seen.map(c => c.y), l = Math.min(...xs), r = Math.max(...xs), lo = Math.min(...ys), hi = Math.max(...ys);
        const far = camera.position.distanceTo(controls.target), reach = far * Math.tan(camera.fov * Math.PI / 360), grow = Math.max((r - l) / 1.86, (hi - lo) / 1.84) / Math.min(1, scene.camera.zoom);
        const move = side.clone().multiplyScalar((l + r) / 2 * reach * camera.aspect).addScaledVector(rise, (lo + hi) / 2 * reach);
        controls.target.add(move); camera.position.add(move).addScaledVector(back, far * (grow - 1));
      }
      controls.update();
    };

    const looks: Record<string, THREE.MeshPhysicalMaterialParameters> = {
      metal: { metalness: 0.92, roughness: 0.26, envMap: env, envMapIntensity: 1.1 }, copper: { metalness: 0.95, roughness: 0.3, envMap: env }, gold: { metalness: 0.95, roughness: 0.24, envMap: env },
      glass: { metalness: 0, roughness: 0.06, transmission: 0.88, thickness: 0.6, ior: 1.45, envMap: env, envMapIntensity: 1.2 }, plastic: { metalness: 0, roughness: 0.32, clearcoat: 0.6, clearcoatRoughness: 0.2, envMap: env, envMapIntensity: 0.6 },
      rubber: { metalness: 0, roughness: 0.92 }, wood: { metalness: 0, roughness: 0.72 }, matte: { metalness: 0, roughness: 0.85 },
    };
    const material = (p: Prim, extra: THREE.MeshStandardMaterialParameters = {}) => {
      const o = p.opacity * p.dim;
      if (p.mat && looks[p.mat]) return new THREE.MeshPhysicalMaterial({ color: p.color, transparent: o < 1, opacity: o, depthWrite: o >= 0.95, ...extra, ...looks[p.mat] });
      return new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5, metalness: 0.05, transparent: o < 1, opacity: o, depthWrite: o >= 0.95, ...extra });
    };
    const fatLine = (pts: THREE.Vector3[], color: string, width: number, opacity: number, dash: boolean) => {
      const g = new LineGeometry(); g.setPositions(pts.flatMap(v => [v.x, v.y, v.z]));
      const m = new LineMaterial({ color, linewidth: width, transparent: opacity < 1, opacity, dashed: dash, dashSize: 0.25, gapSize: 0.18, worldUnits: false }); m.resolution.copy(resolution); lineMaterials.add(m);
      const l = new Line2(g, m); if (dash) l.computeLineDistances();
      if (opacity > 0.5) { const gm = new LineMaterial({ color, linewidth: width, transparent: true, opacity: 0.3 * opacity, depthTest: false, depthWrite: false, worldUnits: false }); gm.resolution.copy(resolution); lineMaterials.add(gm); const x = new Line2(g, gm); x.renderOrder = 10; l.add(x); }
      return l;
    };
    // X-ray: a faint copy drawn over everything, so points, slopes and paths hidden behind a surface still read.
    const ghost = (parent: THREE.Mesh, color: string, dim: number) => { const g = new THREE.Mesh(parent.geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32 * dim, depthTest: false, depthWrite: false })); g.renderOrder = 10; parent.add(g); return g; };
    const tag = (text: string, color: string, size = 12, cls = 'scene-label') => { const el = document.createElement('span'); el.className = cls; el.textContent = text; el.style.color = color; el.style.fontSize = size + 'px'; return new CSS2DObject(el); };
    const orient = (obj: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, r: number) => { const d = b.clone().sub(a), len = d.length() || 1e-6; obj.position.copy(a).addScaledVector(d, 0.5); obj.quaternion.setFromUnitVectors(Y, d.divideScalar(len)); obj.scale.set(r, len, r); };

    function build(p: Prim): Slot {
      switch (p.k) {
        case 'mesh': {
          const n = p.rows * p.cols, g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3), idx: number[] = [];
          for (let i = 0; i < p.rows - 1; i++) for (let j = 0; j < p.cols - 1; j++) { const a = i * p.cols + j, b = a + 1, c = a + p.cols, d = c + 1; idx.push(a, b, d, a, d, c); }
          g.setIndex(idx); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          if (p.colormap) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
          const group = new THREE.Group(), clippingPlanes = p.clip ? cuts : [];
          const surface = new THREE.Mesh(g, material(p, { side: THREE.DoubleSide, vertexColors: p.colormap, color: p.colormap ? '#ffffff' : p.color, depthWrite: true, roughness: 0.55, metalness: 0, clippingPlanes, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
          // A fine mesh drawn on the surface shows how it bends, the way a hand-drawn one would.
          const every = Math.max(1, Math.round((p.rows - 1) / (p.wire ? 20 : 12))), lines: number[] = [];
          for (let i = 0; i < p.rows; i += every) for (let j = 0; j < p.cols - 1; j++) lines.push(i * p.cols + j, i * p.cols + j + 1);
          for (let j = 0; j < p.cols; j += every) for (let i = 0; i < p.rows - 1; i++) lines.push(i * p.cols + j, (i + 1) * p.cols + j);
          const lg = new THREE.BufferGeometry(); lg.setAttribute('position', g.getAttribute('position')); lg.setIndex(lines);
          const inkOf = (m: { wire: boolean; dim: number }) => (m.wire ? 0.55 : 0.3) * m.dim;
          const wire = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#10142c', transparent: true, opacity: inkOf(p), clippingPlanes }));
          // See-through surfaces first lay down depth alone, so only their nearest layer blends and no triangles pop.
          const prepass = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, side: THREE.DoubleSide, transparent: true, clippingPlanes, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
          prepass.renderOrder = -1; surface.renderOrder = 0; wire.renderOrder = 1;
          group.add(prepass, surface, wire);
          const color = new THREE.Color();
          let holes = false;
          return { sig: '', obj: group, update(q) {
            const m = q as Extract<Prim, { k: 'mesh' }>, attr = g.getAttribute('position') as THREE.BufferAttribute, arr = attr.array as Float32Array;
            let lo = Infinity, hi = -Infinity;
            const gone = new Uint8Array(n), hz = frame.half[2];
            for (let i = 0; i < n; i++) {
              const w = frame.toWorld([m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]]);
              if (!w.every(Number.isFinite)) { gone[i] = 1; arr[i * 3] = arr[i * 3 + 1] = arr[i * 3 + 2] = 0; continue; }
              arr[i * 3] = w[0]; arr[i * 3 + 1] = w[1]; arr[i * 3 + 2] = w[2];
              const h = m.clip ? Math.max(-hz, Math.min(hz, w[2])) : w[2]; lo = Math.min(lo, h); hi = Math.max(hi, h);
            }
            // Where the surface has no value it has no triangles either.
            if (holes || gone.includes(1)) {
              holes = gone.includes(1);
              const keep = (from: number[], per: number) => { const out: number[] = []; for (let i = 0; i < from.length; i += per) { const part = from.slice(i, i + per); if (!part.some(k => gone[k])) out.push(...part); } return out; };
              g.setIndex(keep(idx, 3)); lg.setIndex(keep(lines, 2));
            }
            attr.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere(); lg.boundingSphere = g.boundingSphere;
            if (m.colormap) { const ca = g.getAttribute('color') as THREE.BufferAttribute, span = hi - lo || 1; for (let i = 0; i < n; i++) { heat((arr[i * 3 + 2] - lo) / span, color); ca.setXYZ(i, color.r, color.g, color.b); } ca.needsUpdate = true; }
            const o = m.opacity * m.dim; (surface.material as THREE.MeshStandardMaterial).opacity = o; (surface.material as THREE.MeshStandardMaterial).transparent = o < 1; (wire.material as THREE.LineBasicMaterial).opacity = inkOf(m);
          } };
        }
        case 'line': {
          const group = new THREE.Group();
          return { sig: `line${p.pts.length}${p.dash}`, obj: group, update(q) {
            const l = q as Extract<Prim, { k: 'line' }>;
            for (const c of [...group.children]) { group.remove(c); c.traverse(o => { const m = (o as Line2).material as LineMaterial; lineMaterials.delete(m); m.dispose(); }); (c as Line2).geometry.dispose(); }
            if (l.pts.length > 1) group.add(fatLine(l.pts.map(W3), l.color, l.width, l.opacity * l.dim, l.dash));
          } };
        }
        case 'point': {
          const m = new THREE.Mesh(unitSphere, material(p, { emissive: p.color, emissiveIntensity: 0.35 })); ghost(m, p.color, p.dim);
          return { sig: 'point', obj: m, update(q) { const pt = q as Extract<Prim, { k: 'point' }>; m.position.copy(W3(pt.p)); m.scale.setScalar(0.045 * pt.size); (m.material as THREE.MeshStandardMaterial).opacity = pt.dim; (m.material as THREE.MeshStandardMaterial).transparent = pt.dim < 1; } };
        }
        case 'arrow': {
          const g = new THREE.Group(), mat = material(p), shaft = new THREE.Mesh(unitCyl, mat), head = new THREE.Mesh(unitCone, mat); g.add(shaft, head); if (p.dim === 1) { ghost(shaft, p.color, p.opacity); ghost(head, p.color, p.opacity); }
          return { sig: 'arrow', obj: g, update(q) {
            const ar = q as Extract<Prim, { k: 'arrow' }>, a = W3(ar.from), b = W3(ar.to), len = a.distanceTo(b);
            g.visible = len > 1e-4; if (!g.visible) return;
            const hl = Math.min(0.6, len * 0.3), dir = b.clone().sub(a).normalize(), neck = b.clone().addScaledVector(dir, -hl);
            orient(shaft, a, neck, Math.min(0.075, len * 0.06)); orient(head, neck, b, Math.min(0.2, hl * 0.45));
            mat.opacity = ar.opacity * ar.dim; mat.transparent = mat.opacity < 1;
          } };
        }
        case 'sphere': {
          const m = new THREE.Mesh(unitSphere, material(p, { roughness: 0.38 }));
          return { sig: 'sphere', obj: m, update(q) { const s = q as Extract<Prim, { k: 'sphere' }>; m.position.copy(W3(s.c)); m.scale.set(s.r * frame.scale[0], s.r * frame.scale[1], s.r * frame.scale[2]); const mt = m.material as THREE.MeshStandardMaterial; mt.color.set(s.color); mt.opacity = s.opacity * s.dim; mt.transparent = mt.opacity < 1; } };
        }
        case 'box': {
          const g = new THREE.Group(), mat = material(p), m = new THREE.Mesh(unitBox, mat), e = new THREE.LineSegments(boxEdges, new THREE.LineBasicMaterial({ color: p.color, transparent: true, opacity: 0.9 * p.dim })); g.add(m, e);
          return { sig: 'box', obj: g, update(q) { const b = q as Extract<Prim, { k: 'box' }>; g.position.copy(W3(b.c)); g.scale.set(b.s[0] * frame.scale[0] || 1e-4, b.s[1] * frame.scale[1] || 1e-4, b.s[2] * frame.scale[2] || 1e-4); mat.opacity = b.opacity * b.dim; } };
        }
        case 'cyl': {
          const m = new THREE.Mesh(p.cone ? unitCone : unitCyl, material(p, { roughness: 0.42 }));
          return { sig: p.cone ? 'cone' : 'cyl', obj: m, update(q) { const c = q as Extract<Prim, { k: 'cyl' }>; orient(m, W3(c.a), W3(c.b), radius(c.r)); const mt = m.material as THREE.MeshStandardMaterial; mt.color.set(c.color); mt.opacity = c.opacity * c.dim; mt.transparent = mt.opacity < 1; } };
        }
        case 'poly': {
          const g = new THREE.Group();
          return { sig: `poly${p.pts.length}`, obj: g, update(q) {
            const pl = q as Extract<Prim, { k: 'poly' }>;
            for (const c of [...g.children]) { g.remove(c); const o = c as THREE.Mesh; if (!shared.has(o.geometry)) o.geometry?.dispose(); (o.material as THREE.Material)?.dispose(); }
            const pts = pl.pts.map(W3), geo = new THREE.BufferGeometry().setFromPoints(pts), idx: number[] = [];
            for (let i = 1; i < pts.length - 1; i++) idx.push(0, i, i + 1);
            geo.setIndex(idx); geo.computeVertexNormals();
            g.add(new THREE.Mesh(geo, material(pl, { side: THREE.DoubleSide })), new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: pl.color, transparent: true, opacity: pl.dim })));
          } };
        }
        case 'glyph': {
          // Unlit, like ink printed on the surface, and lifted a hair off it so it never flickers.
          const g = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color: p.color, transparent: p.dim < 1, opacity: p.dim }), a = new THREE.Mesh(bar, mat); g.add(a);
          if (p.sign > 0) { const b2 = new THREE.Mesh(bar, mat); b2.rotation.z = Math.PI / 2; g.add(b2); }
          const basis = new THREE.Matrix4(), x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3();
          return { sig: `glyph${p.sign}`, obj: g, update(q) {
            const gl = q as Extract<Prim, { k: 'glyph' }>, k = frame.scale;
            z.set(gl.n[0] * k[0], gl.n[1] * k[1], gl.n[2] * k[2]).normalize(); x.set(gl.t[0] * k[0], gl.t[1] * k[1], gl.t[2] * k[2]); x.addScaledVector(z, -x.dot(z)).normalize(); y.crossVectors(z, x);
            basis.makeBasis(x, y, z); g.quaternion.setFromRotationMatrix(basis);
            const size = gl.size * (k[0] + k[1] + k[2]) / 3 * 2; g.scale.setScalar(size);
            g.position.copy(W3(gl.p)).addScaledVector(z, size * 0.06);
            mat.color.set(gl.color); mat.opacity = gl.dim; mat.transparent = gl.dim < 1;
          } };
        }
        case 'text': {
          const o = tag(p.text, p.color, p.size);
          return { sig: 'text', obj: o, update(q) { const t = q as Extract<Prim, { k: 'text' }>; o.position.copy(W3(t.p)); o.element.textContent = t.text; o.element.style.opacity = String(t.dim); } };
        }
      }
    }

    let slots: Slot[] = [], drawnLight = lightRef.current;
    const clear = (group: THREE.Group) => {
      group.traverse(o => {
        const m = o as THREE.Mesh;
        if (m.geometry && !shared.has(m.geometry)) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) { lineMaterials.delete(x as LineMaterial); x.dispose(); }
        if (o instanceof CSS2DObject) o.element.remove();
      });
      group.clear();
    };
    // The box round the graph: its walls and numbers move to the far sides as the view turns.
    let boxKey = '';
    const drawAxes = () => {
      if (!scene.axes) return;
      const from = camera.position.clone().sub(controls.target).normalize(), box = axisBox(scene.bounds(clock.current.values, clock.current.t), scene.equal, [from.x, -from.z, from.y], scene.labels), key = box.key + boundsKey + lightRef.current;
      if (key === boxKey) return;
      boxKey = key; clear(axes);
      const { grid, edges, marks } = box.build(), paper = lightRef.current;
      const lines = (list: [Vec, Vec][], color: string) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(list.flat(2), 3)); axes.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }))); };
      lines(grid, paper ? '#e2ddd1' : '#2b2b29'); lines(edges, paper ? '#a9a498' : '#6b6a64');
      for (const m of marks) { const far = m.kind === 'tick' ? 0.75 : 1.9, o = tag(m.text, '', m.kind === 'tick' ? 12 : 14, m.kind === 'tick' ? 'scene-tick' : 'scene-axis'); o.position.set(m.p[0] + m.out[0] * far, m.p[1] + m.out[1] * far, m.p[2] + m.out[2] * far); axes.add(o); }
    };

    const sync = () => {
      const c = clock.current, b = scene.bounds(c.values, c.t), bk = JSON.stringify(b);
      if (bk !== boundsKey) { const first = !boundsKey; boundsKey = bk; frame = graphFrame(b, scene.equal); cuts[0].constant = cuts[1].constant = frame.half[2] * 1.001; if (first) resetView(); }
      // Changing the colour theme redraws everything in its colours.
      if (drawnLight !== lightRef.current) { drawnLight = lightRef.current; clear(content); slots = []; }
      const prims = scene.primitives(c.values, c.t, c.step).map(p => (drawnLight && p.k !== 'mesh' ? { ...p, color: paperInk(p.color) } : p));
      if (prims.length !== slots.length || prims.some((p, i) => slots[i].sig !== sigOf(p))) {
        clear(content); slots = prims.map(p => ({ ...build(p), sig: sigOf(p) })); for (const s of slots) content.add(s.obj);
      }
      prims.forEach((p, i) => slots[i].update(p));
    };

    const resize = () => { const w = element.clientWidth, h = element.clientHeight || w * 0.55; renderer.setSize(w, h); labels.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); resolution.set(w, h); lineMaterials.forEach(m => m.resolution.copy(resolution)); needs = true; };
    // The main light stays over the viewer's left shoulder, so a surface is never seen from its dark side.
    const frameView = () => { drawAxes(); key.position.set(-5, 9, 8).applyQuaternion(camera.quaternion).add(new THREE.Vector3(0, 6, 0)); };
    let raf = 0, needs = true, visible = true, film: HTMLCanvasElement | null = null;
    controls.addEventListener('change', () => { needs = true; });
    const observer = new ResizeObserver(resize); observer.observe(element); resize();
    // Out of view (or the window hidden) the loop sleeps instead of ticking at the display rate; coming back wakes it.
    const wake = () => { if (!raf) raf = requestAnimationFrame(tick); };
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; needs = true; wake(); }); io.observe(element);
    document.addEventListener('visibilitychange', wake);
    const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (quiet) controls.autoRotate = false;
    const tick = () => {
      if ((!visible || document.hidden) && !film) { raf = 0; return; }
      raf = requestAnimationFrame(tick);
      if (clock.current.dirty) { clock.current.dirty = false; try { sync(); } catch { /* a failing formula leaves the last good frame */ } needs = true; }
      if (controls.update()) needs = true;
      if (controls.autoRotate) needs = true;
      if (film) needs = true;
      if (!needs) return;
      needs = false;
      frameView();
      renderer.render(three, camera); labels.render(three, camera);
      if (film) paint(film);
    };
    clock.current.dirty = true;
    raf = requestAnimationFrame(tick);

    handle.current = {
      zoomBy: factor => {
        const offset = camera.position.clone().sub(controls.target);
        offset.setLength(THREE.MathUtils.clamp(offset.length() / factor, camera.near * 2, camera.far * 0.9));
        camera.position.copy(controls.target).add(offset);
        controls.update();
        needs = true;
      },
      resetView: () => { resetView(); needs = true; },
      // The PNG is the WebGL frame with every label painted on, so exports read like the live view.
      capture: () => new Promise(resolve => {
        frameView(); renderer.render(three, camera); labels.render(three, camera);
        const out = document.createElement('canvas'); out.width = renderer.domElement.width; out.height = renderer.domElement.height;
        paint(out);
        out.toBlob(resolve, 'image/png');
      }),
      // Films what is on screen with its labels; a still model turns once around while recording.
      record: (seconds, turntable) => {
        const out = document.createElement('canvas'); out.width = renderer.domElement.width; out.height = renderer.domElement.height; paint(out); film = out; wake();
        if (turntable) { controls.autoRotate = true; controls.autoRotateSpeed = 60 / seconds; }
        return recordCanvas(out, seconds).finally(() => { film = null; controls.autoRotate = scene.autoRotate && !quiet; controls.autoRotateSpeed = 1.2; });
      },
    };
    function paint(out: HTMLCanvasElement) {
        const src = renderer.domElement;
        const ctx = out.getContext('2d')!; ctx.drawImage(src, 0, 0, out.width, out.height);
        const scale = out.width / (element!.clientWidth || out.width), v = new THREE.Vector3();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        three.traverse(o => {
          if (!(o instanceof CSS2DObject) || !o.element.textContent) return;
          v.setFromMatrixPosition(o.matrixWorld).project(camera);
          if (v.z > 1) return;
          const x = (v.x + 1) / 2 * src.width, y = (1 - v.y) / 2 * src.height, text = o.element.textContent, size = parseFloat(o.element.style.fontSize || '12') * scale;
          ctx.font = `${size}px 'Mowafy Sans',system-ui,sans-serif`;
          if (o.element.className === 'scene-label') { const w = ctx.measureText(text).width + 12 * scale; ctx.fillStyle = lightRef.current ? '#fffffff0' : '#161615dd'; ctx.fillRect(x - w / 2, y - size * 0.85, w, size * 1.7); }
          ctx.fillStyle = o.element.style.color || getComputedStyle(o.element).color; ctx.fillText(text, x, y);
        });
    }
    return () => {
      cancelAnimationFrame(raf); observer.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', wake); controls.dispose();
      clear(content); clear(axes); env.dispose(); pmrem.dispose(); renderer.dispose(); handle.current = null; element.replaceChildren();
    };
  }, [scene]);
  return <div className="visual-3d" ref={host} role="img" aria-label={`${label}. Three-dimensional view: drag to orbit, scroll to zoom, right-drag to pan.`} />;
}
