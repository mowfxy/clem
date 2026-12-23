import { useEffect, useRef } from 'react';

/** The site's backdrop: the app's horizon (src/glass/HorizonField.tsx), alive. Earth's limb is worked out one character
 *  cell at a time on the graphics card, then drawn twice: as soft light, and as type over it. The sunrise follows the
 *  pointer along the limb, a click sends a ripple through the characters, and scrolling moves the camera between the
 *  views below. It draws 30 times a second at most, not at all in a hidden tab, and only when something moved under
 *  reduced motion. Without WebGL the gradient in site.css stands in. */
const RAMP = ' .·:;+*#';
/** Where the planet sits (centre and radius, in window heights from the middle), how far round the sun is, how bright. */
type View = [x: number, y: number, r: number, sun: number, gain: number];
const wide: Record<'hero' | 'rest' | 'dawn', View> = { hero: [-1.12, -1.77, 2.24, 1.12, 1], rest: [-1.75, -2.3, 2.75, 0.75, 0.23], dawn: [0, -2.42, 2.5, 1.571, 1.12] };
const tall: typeof wide = { hero: [-0.62, -1.62, 1.86, 1.2, 1], rest: [-1.3, -2.2, 2.6, 0.8, 0.22], dawn: [0, -1.86, 1.98, 1.571, 1.05] };

const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const SCENE = `precision highp float;uniform vec2 res;uniform vec2 cell;uniform float t;uniform float v[5];uniform vec2 ptr;uniform vec3 rip;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}
vec3 band(float d){vec3 c=mix(vec3(0),vec3(.42,.03,.02),smoothstep(-.05,.02,d));c=mix(c,vec3(.86,.2,.04),smoothstep(.02,.07,d));c=mix(c,vec3(.98,.66,.2),smoothstep(.07,.12,d));c=mix(c,vec3(.68,.76,.84),smoothstep(.12,.21,d));c=mix(c,vec3(.12,.45,.62),smoothstep(.2,.34,d));c=mix(c,vec3(.03,.24,.62),smoothstep(.32,.48,d));c=mix(c,vec3(.01,.06,.24),smoothstep(.46,.72,d));return mix(c,vec3(0),smoothstep(.68,1.05,d));}
void main(){vec2 g=floor(gl_FragCoord.xy);vec2 px=(g+.5)*cell;vec2 p=(px-res*.5)/res.y;vec2 q=p-vec2(v[0],v[1]);float l=length(q),a=atan(q.y,q.x);
float w=fbm(vec2(a*9.+t*.03,l*5.-t*.02));float da=(a-v[3])*v[2];float s=exp(-da*da*1.5);float d=(l-v[2])+(w-.5)*.035;
vec3 c=band(d/mix(.42,.86,s))*mix(.2,1.,s);
c+=vec3(1.,.78,.5)*exp(-(da*da*30.+d*d*150.))*.95+vec3(1.,.5,.2)*exp(-(da*da*3.+d*d*22.))*.28*step(-.02,d);
float in_=smoothstep(.0,-.05,d);float cl=fbm(vec2(a*16.-t*.012,l*11.));c+=in_*exp(d*7.)*s*vec3(.34,.1,.04)*smoothstep(.42,.75,cl)*1.4;
float k=h(g);float st=step(.955,k)*(1.-in_)*smoothstep(.25,.9,d);float tw=.5+.5*sin(t*(1.+k*3.)+k*90.);vec3 sc=mix(vec3(1.,.55,.4),vec3(.5,.75,1.),h(g+3.));c+=st*sc*tw*.42;
float m=length((px-ptr)/res.y);c*=1.+.75*exp(-m*m*26.);c+=vec3(.05,.09,.16)*exp(-m*m*34.)*(1.-in_*.5);
float rr=length((px-rip.xy)/res.y)-rip.z*.95;c+=(c*1.8+vec3(.05,.09,.13))*exp(-rr*rr*420.)*max(0.,1.-rip.z*.8)*step(.001,rip.z);
c*=v[4];float lum=dot(c,vec3(.3,.59,.11));float j=h(g+floor(t*2.+k*9.)*.37);gl_FragColor=vec4(sqrt(clamp(c,0.,1.)),clamp(sqrt(lum)*1.02+(j-.5)*.2*step(.004,lum),0.,1.));}`;
const TYPE = `precision highp float;uniform vec2 res;uniform vec2 cell;uniform vec2 grid;uniform sampler2D scene;uniform sampler2D atlas;
void main(){vec2 u=gl_FragCoord.xy/cell;vec4 soft=texture2D(scene,u/grid);vec4 c=texture2D(scene,(floor(u)+.5)/grid);
float i=floor(c.a*${(RAMP.length - 1).toFixed(1)}+.5);vec2 f=fract(u);float a=texture2D(atlas,vec2((i+f.x)/${RAMP.length.toFixed(1)},f.y)).a;
vec3 under=soft.rgb*soft.rgb*.62;vec3 ink=min(c.rgb*1.12,1.);gl_FragColor=vec4(mix(under,ink,a*(.35+.5*c.a)),1.);}`;

const ease = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
const mix = (a: View, b: View, k: number) => a.map((x, i) => x + (b[i] - x) * k) as View;

export function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, gl = canvas.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' });
    if (!gl) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    const program = (frag: string) => {
      const p = gl.createProgram()!;
      for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); }
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      return gl.getProgramParameter(p, gl.LINK_STATUS) ? { p, u: (name: string) => gl.getUniformLocation(p, name) } : null;
    };
    const scene = program(SCENE), type = program(TYPE);
    if (!scene || !type) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const texture = () => { const x = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, x); for (const [k, val] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, val); return x; };
    const target = texture(), atlas = texture(), frame = gl.createFramebuffer();
    let cw = 8, ch = 14, cols = 1, rows = 1, raf = 0, last = 0, clock = 40, gone = false, dirty = true;
    const pointer = { x: -9999, y: -9999, sun: 0, to: 0 }, ripple = { x: 0, y: 0, at: 0 };

    const size = () => {
      const dpr = Math.min(1.5, devicePixelRatio || 1), w = innerWidth, h = innerHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      cw = Math.round(Math.max(6.5, Math.min(9, w / 190)) * dpr); ch = Math.round(cw * 1.6);
      cols = Math.ceil(canvas.width / cw); rows = Math.ceil(canvas.height / ch);
      const sheet = document.createElement('canvas'); sheet.width = cw * RAMP.length; sheet.height = ch;
      const c = sheet.getContext('2d')!; c.font = `500 ${cw * 1.75}px 'Mowafy Sans', sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#fff';
      [...RAMP].forEach((g, i) => c.fillText(g, (i + 0.5) * cw, ch / 2));
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.bindTexture(gl.TEXTURE_2D, atlas); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sheet);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.bindTexture(gl.TEXTURE_2D, target); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
      dirty = true;
    };
    /** The camera, from how far the page has moved: the first screen, the quiet stretch behind the content, the sunrise at the end. */
    const view = (): View => {
      const set = innerWidth < innerHeight ? tall : wide, h = innerHeight, away = mix(set.hero, set.rest, ease(scrollY / (h * 0.85)));
      const end = document.querySelector('[data-dawn]')?.getBoundingClientRect();
      if (!end) return away;
      // The last sunrise is tied to its headline: the limb climbs with it and stays just above the words.
      const dawn = [...set.dawn] as View; dawn[1] = 0.5 - (end.top - 0.11 * h) / h - dawn[2];
      return mix(away, dawn, ease((h * 1.15 - end.top) / (h * 0.55)));
    };
    const draw = () => {
      const s = canvas.height / innerHeight, v = view();
      pointer.sun += (pointer.to - pointer.sun) * 0.05; v[3] -= pointer.sun * 0.2;
      const age = ripple.at ? (performance.now() - ripple.at) / 1000 : 0;
      gl.useProgram(scene.p); gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.viewport(0, 0, cols, rows);
      gl.uniform2f(scene.u('res'), canvas.width, canvas.height); gl.uniform2f(scene.u('cell'), cw, ch); gl.uniform1f(scene.u('t'), clock); gl.uniform1fv(scene.u('v'), v);
      gl.uniform2f(scene.u('ptr'), pointer.x * s, canvas.height - pointer.y * s); gl.uniform3f(scene.u('rip'), ripple.x * s, canvas.height - ripple.y * s, age < 1.3 ? age : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.useProgram(type.p); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(type.u('cell'), cw, ch); gl.uniform2f(type.u('grid'), cols, rows); gl.uniform1i(type.u('scene'), 0); gl.uniform1i(type.u('atlas'), 1);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlas); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, target);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.drawn = '';
    };
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 32 || (still.matches && !dirty)) return;
      if (!still.matches) clock += Math.min(0.1, (now - last) / 1000);
      last = now; dirty = false; draw();
    };
    const touch = () => { dirty = true; };
    const move = (e: PointerEvent) => { if (still.matches || e.pointerType === 'touch') return; pointer.x = e.clientX; pointer.y = e.clientY; pointer.to = (e.clientX / innerWidth - 0.5) * 2; };
    const leave = () => { pointer.x = pointer.y = -9999; pointer.to = 0; };
    const press = (e: PointerEvent) => { if (!still.matches) { ripple.x = e.clientX; ripple.y = e.clientY; ripple.at = performance.now(); } };
    const lost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(raf); canvas.style.display = 'none'; };
    void document.fonts.load("500 14px 'Mowafy Sans'").catch(() => {}).then(() => { if (!gone) { size(); raf = requestAnimationFrame(tick); } });
    addEventListener('resize', size); addEventListener('scroll', touch, { passive: true }); addEventListener('pointermove', move, { passive: true }); addEventListener('pointerdown', press, { passive: true });
    document.documentElement.addEventListener('pointerleave', leave); canvas.addEventListener('webglcontextlost', lost);
    return () => { gone = true; cancelAnimationFrame(raf); removeEventListener('resize', size); removeEventListener('scroll', touch); removeEventListener('pointermove', move); removeEventListener('pointerdown', press); document.documentElement.removeEventListener('pointerleave', leave); canvas.removeEventListener('webglcontextlost', lost); };
  }, []);
  return <canvas ref={ref} className="cs-sky" aria-hidden="true" />;
}
