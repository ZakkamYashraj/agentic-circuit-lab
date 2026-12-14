/* Agentic Circuit Lab · 3D layer (three.js)
 *
 * Every visualization on the page is a small three.js scene drawn by ONE shared WebGL renderer.
 * Each scene ("view") owns a plain 2D <canvas> inside its panel; after the shared renderer draws the
 * scene, the pixels are copied into that canvas. This keeps a single WebGL context for the whole page
 * (browsers cap the number of contexts), lets HTML captions sit on top of the 3D views, and only
 * renders views that are on screen.
 *
 * Built into index.html by tools/build.mjs (esbuild → IIFE → window.Q3).
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { chip as chipTwin } from './chipview.js';

/* ------------------------------------------------------------------ helpers */
const C = { psi: '#5ef2ff', ent: '#ff4fd8', vio: '#9d7bff', amp: '#ffc94d', ok: '#7dffb0', err: '#ff5470', ink: '#eeeaff', mut: '#a39fc4', dim: '#6c6890' };
const QC = ['#5ef2ff', '#ff4fd8', '#ffc94d', '#7dffb0', '#9d7bff', '#ff8a5c', '#8fb4ff', '#f5f5f5'];
const MONO = '"Martian Mono", ui-monospace, monospace', DISP = 'Tektur, "Chakra Petch", sans-serif';
const RM = matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => RM.matches;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOut = t => 1 - Math.pow(1 - t, 3);
const back = t => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const col = c => new THREE.Color(c);
const TAU = Math.PI * 2;
const gateColor = t => t == 'h' ? C.psi : t == 'x' ? C.amp : t == 'y' ? C.ok : C.vio;

/* phase → colour (hue wheel). 0 = cyan-ish so a plain "+" amplitude matches the lab's main colour */
function phaseColor(ph) {
  const h = (((ph / TAU) % 1) + 1) % 1;
  return new THREE.Color().setHSL((0.5 + h) % 1, 0.95, 0.62);
}

/* ------------------------------------------------------------------ shared renderer */
let GLR = null, GL_OK = null;
function gl() {
  if (GLR) return GLR;
  const cv = document.createElement('canvas');
  GLR = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: false, powerPreference: 'high-performance' });
  GLR.setPixelRatio(1);
  GLR.outputColorSpace = THREE.SRGBColorSpace;
  GLR.setSize(64, 64, false);
  return GLR;
}
let ENV = null;
/* one studio environment map shared by every scene, so metal and glass parts get real reflections */
function envMap() {
  if (ENV !== null) return ENV;
  try { const pm = new THREE.PMREMGenerator(gl()); ENV = pm.fromScene(new RoomEnvironment(), .04).texture; pm.dispose(); } catch (e) { ENV = false; }
  return ENV;
}
function supported() {
  if (GL_OK != null) return GL_OK;
  try { const c = document.createElement('canvas'); GL_OK = !!(c.getContext('webgl2') || c.getContext('webgl')); if (GL_OK) gl(); }
  catch (e) { GL_OK = false; }
  return GL_OK;
}

/* ------------------------------------------------------------------ textures: labels, glows */
const TEX = new Map();
function textTexture(text, o = {}) {
  const size = o.size || 48, font = o.font || MONO, weight = o.weight || 600, color = o.color || C.ink;
  const k = [text, size, font, weight, color, o.bg || '', o.border || ''].join('|');
  if (TEX.has(k)) return TEX.get(k);
  const pad = o.bg ? size * .45 : size * .2;
  const c = document.createElement('canvas'), x = c.getContext('2d');
  x.font = `${weight} ${size}px ${font}`;
  const lines = String(text).split('\n');
  const w = Math.ceil(Math.max(...lines.map(l => x.measureText(l).width)) + pad * 2), lh = size * 1.18;
  const h = Math.ceil(lh * lines.length + pad * 2 - (lh - size));
  c.width = w; c.height = h;
  x.font = `${weight} ${size}px ${font}`;
  if (o.bg) {
    x.fillStyle = o.bg; const r = Math.min(h / 2, size * .35);
    x.beginPath(); x.roundRect(1, 1, w - 2, h - 2, r); x.fill();
    if (o.border) { x.strokeStyle = o.border; x.lineWidth = Math.max(2, size / 16); x.stroke(); }
  }
  x.fillStyle = color; x.textBaseline = 'top'; x.textAlign = 'center';
  if (o.glow) { x.shadowColor = color; x.shadowBlur = size * .35; }
  lines.forEach((l, i) => x.fillText(l, w / 2, pad + i * lh));
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  t.userData = { aspect: w / h };
  TEX.set(k, t);
  return t;
}
/** A camera-facing text label. `h` is its height in world units. */
function label(text, o = {}) {
  const t = textTexture(text, o);
  const m = new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: o.depthTest ?? true, opacity: o.opacity ?? 1 });
  const s = new THREE.Sprite(m); const h = o.h || .3;
  s.scale.set(h * t.userData.aspect, h, 1);
  s.renderOrder = o.order ?? 5;
  if (o.center) s.center.set(...o.center);
  s.userData.h = h;
  return s;
}
function setLabel(s, text, o = {}) {
  const t = textTexture(text, o); if (s.material.map === t) return;
  s.material.map = t; s.material.needsUpdate = true; const h = o.h || s.userData.h || .3; s.scale.set(h * t.userData.aspect, h, 1);
}
/** A flat label lying in a plane (for text printed on the chip / floor). */
function decal(text, o = {}) {
  const t = textTexture(text, o), h = o.h || .25;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(h * t.userData.aspect, h), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, opacity: o.opacity ?? 1 }));
  m.renderOrder = 3;
  return m;
}
let GLOW = null;
function glowTex() {
  if (GLOW) return GLOW;
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,255,255,.55)'); g.addColorStop(.6, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  GLOW = new THREE.CanvasTexture(c); GLOW.colorSpace = THREE.SRGBColorSpace; return GLOW;
}
function glow(color, size = 1, opacity = .8) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(), color: col(color), transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  s.scale.set(size, size, 1); s.renderOrder = 4; return s;
}
let BG = new Map();
function bgTex(top = '#120f2a', bot = '#05040b') {
  const k = top + bot; if (BG.has(k)) return BG.get(k);
  const c = document.createElement('canvas'); c.width = 4; c.height = 256; const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, top); g.addColorStop(1, bot); x.fillStyle = g; x.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; BG.set(k, t); return t;
}

/* ------------------------------------------------------------------ geometry helpers */
const UP = new THREE.Vector3(0, 1, 0);
/** a cylinder from a to b */
function beam(a, b, r, mat) {
  const d = new THREE.Vector3().subVectors(b, a), L = d.length() || 1e-6;
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 12, 1, true), mat);
  m.scale.y = L; m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}
function placeBeam(m, a, b) {
  const d = new THREE.Vector3().subVectors(b, a), L = d.length() || 1e-6;
  m.scale.y = L; m.position.copy(a).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(UP, d.normalize());
}
function emissive(color, intensity = 1, o = {}) {
  return new THREE.MeshStandardMaterial({ color: col(o.base || '#0b0918'), emissive: col(color), emissiveIntensity: intensity, roughness: o.rough ?? .35, metalness: o.metal ?? .1, transparent: o.opacity != null, opacity: o.opacity ?? 1, depthWrite: o.depthWrite ?? true });
}
function basic(color, opacity = 1, add = false) {
  return new THREE.MeshBasicMaterial({ color: col(color), transparent: opacity < 1 || add, opacity, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: !add && opacity >= 1 });
}
function disposeTree(o) {
  o.traverse(c => { if (c.geometry) c.geometry.dispose(); if (c.material) { (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => m.dispose()); } });
}
function floorGrid(w, d, color = '#2a2550', step = .5) {
  const pts = [];
  for (let x = -w / 2; x <= w / 2 + 1e-6; x += step) pts.push(x, 0, -d / 2, x, 0, d / 2);
  for (let z = -d / 2; z <= d / 2 + 1e-6; z += step) pts.push(-w / 2, 0, z, w / 2, 0, z);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col(color), transparent: true, opacity: .5 }));
}

/* ------------------------------------------------------------------ View: one scene in one panel */
const VIEWS = new Set();
let io = null, ro = null;
function observers() {
  if (io) return;
  io = new IntersectionObserver(es => es.forEach(e => { const v = e.target.__view; if (v) v.onScreen = e.isIntersecting; }), { rootMargin: '80px' });
  ro = new ResizeObserver(es => es.forEach(e => { const v = e.target.__view; if (v) v.needResize = true; }));
}
class View {
  constructor(el, o = {}) {
    observers();
    this.el = el; el.__view = this; el.classList.add('v3');
    this.cv = document.createElement('canvas'); this.cv.className = 'v3c'; el.prepend(this.cv);
    this.ctx = this.cv.getContext('2d');
    this.scene = new THREE.Scene();
    this.scene.background = bgTex(o.top, o.bot);
    if (o.fog !== false) this.scene.fog = new THREE.Fog(o.fogColor || '#07060f', o.fogNear || 14, o.fogFar || 40);
    this.cam = new THREE.PerspectiveCamera(o.fov || 32, 1, .05, 300);
    this.target = new THREE.Vector3(); this.home = { yaw: o.yaw ?? 0, pitch: o.pitch ?? .5, dist: o.dist ?? 10 };
    this.orb = { ...this.home }; this.goal = { ...this.home }; this.goalTarget = new THREE.Vector3();
    this.drag = { yaw: 0, pitch: 0 }; this.sway = o.sway ?? .05; this.maxDpr = o.dpr || 1.5;
    this.anims = []; this.t = 0; this.onScreen = false; this.needResize = true; this.picks = []; this.hover = null;
    this.dprScale = 1;
    const env = envMap(); if (env) { this.scene.environment = env; this.scene.environmentIntensity = o.env ?? .45; }
    this.scene.add(new THREE.HemisphereLight('#bfb6ff', '#140f2a', 1.2));
    const d = new THREE.DirectionalLight('#ffffff', 1.4); d.position.set(4, 8, 6); this.scene.add(d);
    const p = new THREE.PointLight(o.rim || C.ent, 18, 30, 1.6); p.position.set(-6, 4, -4); this.scene.add(p);
    if (o.controls !== false) this.controls();
    io.observe(el); ro.observe(el); VIEWS.add(this);
    start();
  }
  controls() {
    const el = this.el; let st = null, moved = 0;
    el.style.touchAction = 'pan-y';
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button,a,input,select,.v3ui')) return;
      st = { x: e.clientX, y: e.clientY, yaw: this.drag.yaw, pitch: this.drag.pitch, id: e.pointerId }; moved = 0;
    });
    addEventListener('pointermove', e => {
      if (st && e.pointerId === st.id) {
        const dx = e.clientX - st.x, dy = e.clientY - st.y; moved = Math.max(moved, Math.hypot(dx, dy));
        if (moved > 4 && e.pointerType === 'mouse') { el.classList.add('grabbing'); this.drag.yaw = st.yaw - dx * .008; this.drag.pitch = clamp(st.pitch + dy * .006, -.45, .9); this.userAt = performance.now(); }
      } else if (e.target === this.cv || this.cv.contains(e.target)) this.pointer(e, false);
    });
    addEventListener('pointerup', e => {
      if (!st || e.pointerId !== st.id) return;
      el.classList.remove('grabbing');
      if (moved < 6) this.pointer(e, true);
      st = null;
    });
    el.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.onHover && this.onHover(null); el.style.cursor = ''; } });
    el.addEventListener('dblclick', e => { if (e.target.closest('button,a,input,select,.v3ui')) return; this.drag.yaw = 0; this.drag.pitch = 0; });
  }
  pick(e) {
    if (!this.picks.length) return null;
    const r = this.cv.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, this.cam);
    const hit = ray.intersectObjects(this.picks, false)[0];
    return hit ? hit.object : null;
  }
  pointer(e, click) {
    if (!this.picks.length) return;
    const o = this.pick(e);
    if (click) { if (o && o.userData.onPick) o.userData.onPick(); return; }
    if (o !== this.hover) { this.hover = o; this.el.style.cursor = o ? 'pointer' : ''; this.onHover && this.onHover(o); }
  }
  /** run fn(k) for k = 0..1 over `dur` ms (eased by `ez`); returns a promise */
  anim(dur, fn, ez = ease, delay = 0) {
    return new Promise(res => {
      if (reduced()) dur = Math.min(dur, 1);
      this.anims.push({ t0: performance.now() + delay, dur: Math.max(1, dur), fn, ez, res });
    });
  }
  frameTo(target, dist, yaw, pitch, instant) {
    this.goalTarget.copy(target); this.goal.dist = dist; if (yaw != null) this.goal.yaw = yaw; if (pitch != null) this.goal.pitch = pitch;
    if (instant || reduced()) { this.target.copy(target); Object.assign(this.orb, this.goal); }
  }
  resize() {
    const r = this.el.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, this.maxDpr) * this.dprScale;
    this.w = Math.max(2, Math.round(r.width)); this.h = Math.max(2, Math.round(r.height));
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.cam.aspect = this.w / this.h; this.cam.updateProjectionMatrix();
    this.needResize = false; if (this._fit) this.fit(...this._fit, true); this.onResize && this.onResize();
  }
  active() { return this.onScreen && this.el.offsetParent !== null && !this.paused && !(BLOCK && BLOCK !== this); }
  step(now, dt) {
    if (this.needResize) this.resize();
    this.t += dt;
    for (let i = this.anims.length - 1; i >= 0; i--) {
      const a = this.anims[i]; if (now < a.t0) continue;
      const k = clamp((now - a.t0) / a.dur); a.fn(a.ez(k), k);
      if (k >= 1) { this.anims.splice(i, 1); a.res(); }
    }
    this.update && this.update(dt, this.t);
    // camera: smooth towards goal, plus a slow idle sway, plus the user's drag offset
    const s = reduced() ? 1 : 1 - Math.pow(.02, dt);
    this.target.lerp(this.goalTarget, s);
    for (const k of ['yaw', 'pitch', 'dist']) this.orb[k] = lerp(this.orb[k], this.goal[k], s);
    const sw = reduced() ? 0 : this.sway;
    const yaw = this.orb.yaw + this.drag.yaw + Math.sin(this.t * .23) * sw, pitch = clamp(this.orb.pitch + this.drag.pitch + Math.sin(this.t * .31) * sw * .4, -.6, 1.45);
    const d = this.orb.dist;
    this.cam.position.set(this.target.x + d * Math.sin(yaw) * Math.cos(pitch), this.target.y + d * Math.sin(pitch), this.target.z + d * Math.cos(yaw) * Math.cos(pitch));
    this.cam.lookAt(this.target);
  }
  render() {
    const r = gl(), W = this.cv.width, H = this.cv.height, dom = r.domElement;
    if (dom.width < W || dom.height < H) r.setSize(Math.max(W, dom.width), Math.max(H, dom.height), false);
    r.setViewport(0, 0, W, H); r.setScissor(0, 0, W, H); r.setScissorTest(true);
    r.render(this.scene, this.cam);
    this.ctx.clearRect(0, 0, W, H);
    this.ctx.drawImage(dom, 0, dom.height - H, W, H, 0, 0, W, H);
  }
  /** fit a box of size (w,h) at `center` to the view */
  fit(center, w, h, yaw, pitch, margin = 1.12, instant) {
    this._fit = [center.clone(), w, h, yaw, pitch, margin];
    const vf = this.cam.fov * Math.PI / 180, aspect = (this.w || 400) / (this.h || 300);
    const dh = (h * margin / 2) / Math.tan(vf / 2), dw = (w * margin / 2) / (Math.tan(vf / 2) * aspect);
    this.frameTo(center, Math.max(dh, dw, 2), yaw, pitch, instant);
  }
}
let BLOCK = null; // when set, only this view renders (the full-screen intro)
let RAF = 0, last = 0, FRAME_MS = [];
function frameLoop(now) {
  RAF = requestAnimationFrame(frameLoop);
  const dt = Math.min(.05, (now - (last || now)) / 1000); last = now;
  if (document.hidden) return;
  const t0 = performance.now();
  for (const v of VIEWS) {
    if (!v.el.isConnected) { VIEWS.delete(v); continue; }
    if (!v.active()) continue;
    v.step(now, dt); v.render();
  }
  // adaptive quality: if frames get slow, render at a lower resolution
  FRAME_MS.push(performance.now() - t0); if (FRAME_MS.length > 60) {
    const avg = FRAME_MS.reduce((a, b) => a + b, 0) / FRAME_MS.length; FRAME_MS = [];
    const want = avg > 14 ? .7 : avg < 6 ? 1 : null;
    if (want != null) for (const v of VIEWS) if (v.dprScale !== want) { v.dprScale = want; v.needResize = true; }
  }
}
function start() { if (!RAF) RAF = requestAnimationFrame(frameLoop); }

/* ================================================================== CIRCUIT: a 3D gate lattice
 * Wires run left → right along x, one per qubit, stacked in depth (q0 at the back).
 * Gates are blocks standing on the wires; a CNOT is a control bead joined to a flat ⊕ ring.
 */
const CW = 1.05, WS = 1.0;
function letterTex(L, color, bad) {
  const k = 'L' + L + color + (bad ? 'b' : ''); if (TEX.has(k)) return TEX.get(k);
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = bad ? '#2a0a14' : '#0d0b1f'; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = color; x.lineWidth = 8; x.strokeRect(4, 4, 120, 120);
  x.fillStyle = color; x.font = `800 76px ${DISP}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.shadowColor = color; x.shadowBlur = 14;
  x.fillText(L, 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; TEX.set(k, t); return t;
}
const geoCache = {};
const G3 = (k, f) => geoCache[k] || (geoCache[k] = f());
function cnot3(c, t, color, x = 0) {
  const g = new THREE.Group(), m = emissive(color, 1.1, { opacity: 1 }); m.transparent = true;
  const ctrl = new THREE.Mesh(G3('ctrl', () => new THREE.SphereGeometry(.14, 20, 14)), m); ctrl.position.set(x, 0, c * WS); g.add(ctrl);
  const z0 = c * WS, z1 = t * WS, dir = Math.sign(z1 - z0);
  g.add(beam(new THREE.Vector3(x, 0, z0), new THREE.Vector3(x, 0, z1 + dir * .27), .035, m));
  const ring = new THREE.Mesh(G3('ring', () => new THREE.TorusGeometry(.27, .045, 12, 40)), m); ring.rotation.x = -Math.PI / 2; ring.position.set(x, 0, z1); g.add(ring);
  g.add(beam(new THREE.Vector3(x - .27, 0, z1), new THREE.Vector3(x + .27, 0, z1), .03, m));
  const disc = new THREE.Mesh(G3('disc', () => new THREE.CircleGeometry(.25, 32)), basic('#0b0918', .85)); disc.rotation.x = -Math.PI / 2; disc.position.set(x, -.01, z1); g.add(disc);
  const h = glow(color, .9, .35); h.position.set(x, 0, z1); g.add(h);
  return g;
}
function gate3(g, expand, bad) {
  const grp = new THREE.Group();
  if (g.t !== 'cx' && g.t !== 'sw') {
    const color = bad ? C.err : gateColor(g.t), L = g.t.toUpperCase();
    const face = new THREE.MeshBasicMaterial({ map: letterTex(L, color, bad), transparent: true });
    const side = new THREE.MeshPhysicalMaterial({ color: col(color).multiplyScalar(.25), emissive: col(color), emissiveIntensity: .28, metalness: .2, roughness: .12, clearcoat: 1, clearcoatRoughness: .08, transparent: true, opacity: 1 });
    const box = new THREE.Mesh(G3('gbox', () => new THREE.BoxGeometry(.62, .62, .62)), [side, side, face, side, face, side]);
    box.position.set(0, .0, g.q[0] * WS); grp.add(box);
    const sock = new THREE.Mesh(G3('gsock', () => new THREE.BoxGeometry(.78, .08, .78)), new THREE.MeshStandardMaterial({ color: '#8a86b8', metalness: .95, roughness: .25, transparent: true }));
    sock.position.set(0, -.36, g.q[0] * WS); grp.add(sock);
    const e = new THREE.LineSegments(G3('gedge', () => new THREE.EdgesGeometry(new THREE.BoxGeometry(.62, .62, .62))), new THREE.LineBasicMaterial({ color: col(color), transparent: true }));
    e.position.copy(box.position); grp.add(e);
    const h = glow(color, 1.3, .22); h.position.copy(box.position); grp.add(h);
  } else if (g.t === 'cx') {
    grp.add(cnot3(g.q[0], g.q[1], bad ? C.err : g.swap ? C.ent : C.ink));
  } else if (expand) {
    const [a, b] = g.q;
    grp.add(cnot3(a, b, C.ent, 0), cnot3(b, a, C.ent, CW), cnot3(a, b, C.ent, 2 * CW));
    const lo = Math.min(a, b) * WS, hi = Math.max(a, b) * WS;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(2 * CW + .9, .9, hi - lo + .9), basic(C.ent, .07));
    shell.position.set(CW, 0, (lo + hi) / 2); grp.add(shell);
    const se = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry), new THREE.LineBasicMaterial({ color: col(C.ent), transparent: true, opacity: .55 }));
    se.position.copy(shell.position); grp.add(se);
    const l = label('SWAP = 3 CNOT', { color: C.ent, h: .26, size: 40 }); l.position.set(CW, .75, lo - .2); grp.add(l);
  } else {
    const [a, b] = g.q, m = emissive(C.ent, 1.2); m.transparent = true;
    grp.add(beam(new THREE.Vector3(0, 0, a * WS), new THREE.Vector3(0, 0, b * WS), .04, m));
    for (const q of [a, b]) for (const s of [-1, 1]) {
      const bar = beam(new THREE.Vector3(-.2, 0, q * WS - .2 * s), new THREE.Vector3(.2, 0, q * WS + .2 * s), .045, m); grp.add(bar);
    }
  }
  return grp;
}
function setOpacity(o, a) {
  o.traverse(c => { const ms = c.material ? (Array.isArray(c.material) ? c.material : [c.material]) : []; ms.forEach(m => { if (m.userData.o0 == null) m.userData.o0 = m.opacity; m.opacity = m.userData.o0 * a; m.transparent = true; }); });
}

class Circuit extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .78, dist: 9, sway: .035, fogNear: 18, fogFar: 46, ...o });
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.wires = new THREE.Group(); this.root.add(this.wires);
    this.gates = new Map(); this.n = 0; this.W = 0; this.flowers = [];
    this.floor = null; this.opts = o;
  }
  columns(gates, n, expand) {
    const lv = new Array(n).fill(0), cols = []; let W = 0;
    gates.forEach(g => {
      const qs = (g.t == 'cx' || g.t == 'sw') ? g.q : [g.q[0]], lo = Math.min(...qs), hi = Math.max(...qs); let c = 0;
      for (let q = lo; q <= hi; q++) c = Math.max(c, lv[q]);
      const w = (expand && g.t == 'sw') ? 3 : 1; for (let q = lo; q <= hi; q++) lv[q] = c + w; cols.push(c); W = Math.max(W, c + w);
    });
    return { cols, W };
  }
  buildWires(n, mode, l2p, len) {
    disposeTree(this.wires); this.wires.clear();
    for (let q = 0; q < n; q++) {
      let color = QC[q], txt = 'q' + q;
      if (mode == 'physical' && l2p) { const l = l2p.indexOf(q); color = l >= 0 ? QC[l] : C.mut; txt = 'c' + q + (l >= 0 ? ' · q' + l : ''); }
      const m = emissive(color, mode == 'physical' ? .45 : .8, { opacity: .9, metal: .7, rough: .2 });
      const w = new THREE.Mesh(G3('wire', () => new THREE.CylinderGeometry(.034, .034, 1, 12)), m);
      w.rotation.z = Math.PI / 2; w.userData.q = q; w.position.z = q * WS; this.wires.add(w);
      const lb = label(txt, { color, h: .3, size: 44, weight: 700 }); lb.position.set(-1.0, .02, q * WS); lb.center.set(1, .5); this.wires.add(lb);
      const k = label('|0⟩', { color: C.dim, h: .22, size: 36 }); k.position.set(-.5, .02, q * WS); k.center.set(.5, .5); k.scale.multiplyScalar(.8); this.wires.add(k);
      if (this.opts.slots) {
        const hit = new THREE.Mesh(new THREE.BoxGeometry(1, .5, WS * .9), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.z = q * WS; hit.userData.slot = q; hit.userData.onPick = () => this.o.slots && this.o.slots(q); this.wires.add(hit);
      }
    }
    if (this.floor) { this.root.remove(this.floor); disposeTree(this.floor); }
    this.floor = new THREE.Group();
    const gr = floorGrid(60, n * WS + 3, '#231e48', .5); gr.position.set(20, -.42, (n - 1) * WS / 2); this.floor.add(gr);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(1, .08, n * WS + .9), new THREE.MeshPhysicalMaterial({ color: '#1d1a3c', metalness: .6, roughness: .3, clearcoat: .8, clearcoatRoughness: .2, emissive: col('#0e0b26'), emissiveIntensity: .6 }));
    plate.position.set(0, -.44, (n - 1) * WS / 2); plate.userData.plate = true; this.floor.add(plate);
    const pe = new THREE.LineSegments(new THREE.EdgesGeometry(plate.geometry), new THREE.LineBasicMaterial({ color: '#8f86ff', transparent: true, opacity: .35 })); pe.position.copy(plate.position); pe.userData.plate = true; this.floor.add(pe);
    this.root.add(this.floor);
    this.wireLen(len);
  }
  wireLen(len) {
    if (this.floor) this.floor.children.forEach(c => { if (c.userData.plate) { c.scale.x = len + 2.4; c.position.x = len / 2 - .9; } });
    this.wires.children.forEach(w => { if (w.geometry && w.geometry.type == 'CylinderGeometry') { w.scale.y = len + 1.2; w.position.x = len / 2 - .6; } if (w.userData.slot != null) { w.scale.x = len + 1.4; w.position.x = len / 2 - .3; } });
  }
  /** same arguments as the old SVG drawCircuit(): gates, n, {mode,l2p,expand,hl,bad,stagger,onGate,slots,dim} */
  set(gates, n, o = {}) {
    this.o = o;
    const { cols, W } = this.columns(gates, n, o.expand);
    const sig = n + '|' + (o.mode || 'l') + '|' + (o.l2p || []).join(',');
    const len = Math.max(W, o.minCols || 6) * CW;
    if (sig !== this.sig) { this.sig = sig; this.buildWires(n, o.mode, o.l2p, len); for (const [, e] of this.gates) { this.root.remove(e); disposeTree(e); } this.gates.clear(); }
    else this.wireLen(len);
    this.n = n; this.W = W;
    const seen = new Set();
    this.picks = this.wires.children.filter(w => w.userData.slot != null);
    gates.forEach((g, i) => {
      seen.add(g.id);
      const bad = !!(o.bad && o.bad.has(g.id)), s = g.t + g.q.join(',') + (o.expand ? 'e' : '') + (g.swap ? 's' : '') + (bad ? 'b' : '');
      let e = this.gates.get(g.id); const x = cols[i] * CW, fresh = !e;
      if (e && e.userData.s !== s) { this.root.remove(e); disposeTree(e); e = null; }
      if (!e) {
        e = gate3(g, o.expand, bad); e.userData.s = s; e.userData.id = g.id; e.position.set(x, 0, 0); this.root.add(e); this.gates.set(g.id, e);
        e.userData.lift = 0; e.userData.flash = 0;
        if (fresh && !reduced()) {
          e.scale.setScalar(.01); e.position.y = 2.2;
          const d = o.stagger ? i * 90 : 0;
          this.anim(650, k => { e.scale.setScalar(Math.max(.01, k)); e.userData.drop = 2.2 * (1 - k); }, back, d).then(() => e.userData.drop = 0);
          e.userData.drop = 2.2;
        }
      }
      e.userData.x = x; e.userData.hl = !!(o.hl && o.hl.has(g.id)); e.userData.i = i; e.userData.g = g;
      e.userData.dim = !!(o.dim && o.dim.has(g.id));
      if (o.onGate) e.traverse(c => { if (c.isMesh) { c.userData.onPick = () => o.onGate(e.userData.i, e.userData.g); this.picks.push(c); } });
    });
    for (const [id, e] of this.gates) if (!seen.has(id)) {
      this.gates.delete(id);
      this.anim(380, k => { e.scale.setScalar(Math.max(.001, 1 - k)); e.position.y = -k * .8; }).then(() => { this.root.remove(e); disposeTree(e); });
    }
    const wv = Math.max(W, o.minCols || 6) * CW;
    this.fitTo(wv, n);
  }
  fitTo(wv, n) {
    this.span = wv;
    const cx = (wv - CW) / 2 - .45, cz = (n - 1) * WS / 2;
    this.fit(new THREE.Vector3(cx, 0, cz), wv + 2.4, Math.max(n * WS + .6, 2.6), 0, .78, 1.08, !this.fitted);
    this.fitted = true;
  }
  update(dt, t) {
    for (const [, e] of this.gates) {
      const u = e.userData; const lift = u.hl ? .28 + Math.sin(t * 5) * .05 : 0; u.lift = lerp(u.lift, lift, 1 - Math.pow(.001, dt));
      e.position.x = lerp(e.position.x, u.x, 1 - Math.pow(.0005, dt));
      e.position.y = (u.drop || 0) + u.lift;
      u.flash = Math.max(0, (u.flash || 0) - dt * 2.5);
      const a = u.dim ? .22 : 1;
      if (u.a !== a) { setOpacity(e, a); u.a = a; }
      e.traverse(c => { if (c.isSprite) c.material.opacity = (u.hl ? .75 : .3) * a + u.flash * .9; });
    }
    for (let i = this.flowers.length - 1; i >= 0; i--) {
      const f = this.flowers[i]; f.k += dt / f.dur; const x = -0.6 + f.k * (this.span + .6);
      f.s.position.x = x; f.s.material.opacity = Math.sin(Math.PI * clamp(f.k)) * .95;
      for (const [, e] of this.gates) if (Math.abs(e.position.x - x) < .12) e.userData.flash = 1;
      if (f.k >= 1) { this.root.remove(f.s); f.s.material.dispose(); this.flowers.splice(i, 1); }
    }
  }
  /** a light sheet sweeps the circuit (used while the agent checks each CNOT) */
  sweep(color = C.amp, dur = 1200) {
    const sh = new THREE.Mesh(new THREE.PlaneGeometry(this.n * WS + .8, 1.4), basic(color, .45, true));
    sh.rotation.y = Math.PI / 2; sh.position.set(-.5, .1, (this.n - 1) * WS / 2); this.root.add(sh);
    const g = glow(color, 1.6, .9); sh.add(g);
    this.anim(dur, k => { sh.position.x = -.5 + k * (this.span + .3); for (const [, e] of this.gates) if (Math.abs(e.position.x - sh.position.x) < .15) e.userData.flash = 1; }, t => t).then(() => { this.root.remove(sh); disposeTree(sh); });
  }
  /** probability "flows" left → right along each wire (used while simulating) */
  flow(dur = 1.2) {
    for (let q = 0; q < this.n; q++) { const s = glow(QC[q % 8], .7, .9); s.position.set(-.6, 0, q * WS); this.root.add(s); this.flowers.push({ s, k: -q * .06, dur }); }
  }
}

/* ================================================================== CHIP: the hardware coupling map as a 3D processor
 * Physical qubit sites are metal pads on a board, couplers (wires) are glowing bars between them,
 * and the logical qubits q0, q1, … are coloured tokens that physically hop between pads during SWAPs.
 */
const EDGE_COL = { ok: C.ok, act: C.amp, sw: C.ent, path: C.amp, hover: '#ffffff' };
/* a flat meander (like a superconducting resonator / coupler) from a to b, as a tube lying on the chip */
function meander(a, b, amp = .16, turns = 5, r = .028, mat, lead = .2) {
  const d = new THREE.Vector3().subVectors(b, a), L = d.length(), u = d.clone().normalize(), n = new THREE.Vector3(-u.z, 0, u.x), pts = [a.clone()];
  const s0 = Math.min(lead, L * .25), s1 = L - s0, seg = (s1 - s0) / turns;
  pts.push(a.clone().addScaledVector(u, s0));
  for (let k = 0; k < turns; k++) { const t0 = s0 + k * seg, sg = k % 2 ? -1 : 1;
    pts.push(a.clone().addScaledVector(u, t0).addScaledVector(n, amp * sg)); pts.push(a.clone().addScaledVector(u, t0 + seg).addScaledVector(n, amp * sg)); }
  pts.push(a.clone().addScaledVector(u, s1)); pts.push(b.clone());
  const path = new THREE.CurvePath(); for (let i = 0; i + 1 < pts.length; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
  return new THREE.Mesh(new THREE.TubeGeometry(path, pts.length * 6, r, 6, false), mat);
}
function crossGeo() { const g1 = new THREE.BoxGeometry(1.0, .07, .2), g2 = new THREE.BoxGeometry(.2, .07, 1.0); return [g1, g2]; }
class Chip extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .95, dist: 9, sway: .04, fogNear: 16, fogFar: 44, rim: C.vio, ...o });
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.board = new THREE.Group(); this.root.add(this.board);
    this.tok = new Map(); this.edgeM = new Map(); this.fx = new THREE.Group(); this.root.add(this.fx); this.trails = [];
  }
  layout(T) {
    let dmin = 1;
    for (const [a, b] of T.edges) { const d = Math.hypot(T.pos[a][0] - T.pos[b][0], T.pos[a][1] - T.pos[b][1]); if (d > 1e-6) dmin = Math.min(dmin, d); }
    if (!T.edges.length) dmin = .3;
    let s = 1.75 / dmin, sz = s;
    if (T.kind == 'ring' || T.kind == 'full') s = sz = Math.max(4.6, s);
    if (T.kind == 'grid') sz = s * .5;
    this.P = i => new THREE.Vector3((T.pos[i][0] - .5) * s, 0, (T.pos[i][1] - .5) * sz);
    const xs = T.pos.map(p => (p[0] - .5) * s), zs = T.pos.map(p => (p[1] - .5) * sz);
    this.bb = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }
  build(T) {
    disposeTree(this.board); this.board.clear(); this.edgeM.clear();
    for (const [, t] of this.tok) { this.root.remove(t); disposeTree(t); } this.tok.clear();
    this.layout(T); const { x0, x1, z0, z1 } = this.bb, w = x1 - x0 + 2.2, d = z1 - z0 + 3.4, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2 + .6;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, .3, d), new THREE.MeshStandardMaterial({ color: '#141033', roughness: .55, metalness: .6, emissive: col('#0d0a24'), emissiveIntensity: .6 }));
    slab.position.set(cx, -.2, cz); this.board.add(slab);
    const rim = new THREE.LineSegments(new THREE.EdgesGeometry(slab.geometry), new THREE.LineBasicMaterial({ color: col(C.vio), transparent: true, opacity: .55 }));
    rim.position.copy(slab.position); this.board.add(rim);
    // the silicon die: a lighter plate with a dotted ground plane, sitting in the package
    const dw = w - .5, dd = d - .5;
    const die = new THREE.Mesh(new THREE.BoxGeometry(dw, .06, dd), new THREE.MeshStandardMaterial({ color: '#3b3f6e', roughness: .35, metalness: .55, emissive: col('#1a1c3e'), emissiveIntensity: .7 }));
    die.position.set(cx, -.06, cz); this.board.add(die);
    { const pts = [], st = .16; for (let x = -dw / 2 + .12; x < dw / 2 - .1; x += st) for (let z = -dd / 2 + .12; z < dd / 2 - .1; z += st) pts.push(cx + x, -.025, cz + z);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      this.board.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#7b78b8', size: .028, transparent: true, opacity: .55 }))); }
    const dieRim = new THREE.LineSegments(new THREE.EdgesGeometry(die.geometry), new THREE.LineBasicMaterial({ color: '#a8a3ff', transparent: true, opacity: .35 })); dieRim.position.copy(die.position); this.board.add(dieRim);
    // gold bond pads on the die edge, wire-bonded to the package pins
    const gold = new THREE.MeshStandardMaterial({ color: '#e7b65c', metalness: .95, roughness: .28, emissive: col('#5a3d10'), emissiveIntensity: .5 });
    const wireM = new THREE.MeshStandardMaterial({ color: '#d8d4ee', metalness: .9, roughness: .3 });
    const nb = Math.max(3, Math.round(dw / .55));
    for (let i = 0; i < nb; i++) for (const sd of [-1, 1]) {
      const x = cx - dw / 2 + (i + .5) * dw / nb, zp = cz + sd * (dd / 2 - .14), zq = cz + sd * (d / 2 + .05);
      const bp = new THREE.Mesh(G3('bpad', () => new THREE.BoxGeometry(.16, .02, .12)), gold); bp.position.set(x, -.02, zp); this.board.add(bp);
      const a = new THREE.Vector3(x, -.01, zp), b = new THREE.Vector3(x, -.05, zq), m = a.clone().add(b).multiplyScalar(.5); m.y = .28;
      this.board.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, m, b), 12, .008, 4, false), wireM));
    }
    // feed line along the front edge: every qubit's readout resonator hangs off it
    const feedZ = cz + dd / 2 - .42, metal = new THREE.MeshStandardMaterial({ color: '#c9c6ea', metalness: .9, roughness: .25, emissive: col('#2b2a55'), emissiveIntensity: .4 });
    this.board.add(beam(new THREE.Vector3(cx - dw / 2 + .2, -.02, feedZ), new THREE.Vector3(cx + dw / 2 - .2, -.02, feedZ), .022, metal));
    // pins along the long sides: purely decorative, they make the slab read as a chip
    const pinM = new THREE.MeshStandardMaterial({ color: '#8f86c8', metalness: .9, roughness: .3 });
    const np = Math.max(3, Math.round(w / .45));
    for (let i = 0; i < np; i++) for (const sd of [-1, 1]) { const p = new THREE.Mesh(G3('pin', () => new THREE.BoxGeometry(.12, .06, .35)), pinM); p.position.set(x0 - 1.1 + (i + .5) * w / np, -.3, cz + sd * (d / 2 + .12)); this.board.add(p); }
    const tag = decal('QPU · ' + ({ line: 'LINE', ring: 'RING', full: 'ALL-TO-ALL', grid: 'GRID', hex: 'HEAVY-HEX' }[T.kind] || T.kind.toUpperCase()) + ' · ' + T.n + 'q', { color: C.dim, h: .22, size: 40 });
    tag.rotation.x = -Math.PI / 2; tag.position.set(x0 - .9 + tag.geometry.parameters.width / 2, -.04, z1 + .85); this.board.add(tag);
    // couplers
    this.picks = [];
    for (const [a, b] of T.edges) {
      const k = a < b ? a + '-' + b : b + '-' + a;
      const m = emissive('#7d70ff', .55, { metal: .6, rough: .25 }), pa = this.P(a).setY(-.005), pb = this.P(b).setY(-.005), dv = pb.clone().sub(pa), Ld = dv.length(), un = dv.clone().normalize();
      const e = Ld > 1.3 ? meander(pa.clone().addScaledVector(un, .5), pb.clone().addScaledVector(un, -.5), .13, Math.max(3, Math.round((Ld - 1) / .22)), .03, m, .12) : beam(pa, pb, .04, m);
      e.userData = { cur: col('#7d70ff'), want: col('#7d70ff'), r: .06, wr: .06, flat: true }; this.board.add(e); this.edgeM.set(k, e);
      if (this.onEdge) { const hit = beam(this.P(a), this.P(b), .32, new THREE.MeshBasicMaterial({ visible: false })); hit.userData.onPick = () => this.onEdge(a, b); hit.userData.k = k; this.board.add(hit); this.picks.push(hit); }
    }
    for (let i = 0; i < T.n; i++) {
      const p = this.P(i);
      // a transmon: cross-shaped capacitor pad in a cleared pocket, with its readout resonator meandering to the feed line
      const pocket = new THREE.Mesh(G3('pocket', () => new THREE.BoxGeometry(1.25, .02, 1.25)), new THREE.MeshStandardMaterial({ color: '#15132e', roughness: .6, metalness: .2 })); pocket.position.copy(p).setY(-.03); this.board.add(pocket);
      const [g1, g2] = [G3('cr1', () => crossGeo()[0]), G3('cr2', () => crossGeo()[1])];
      for (const g of [g1, g2]) { const c = new THREE.Mesh(g, metal); c.position.copy(p).setY(-.005); this.board.add(c); }
      const jj = new THREE.Mesh(G3('jj', () => new THREE.BoxGeometry(.12, .05, .12)), emissive(C.psi, .9)); jj.position.copy(p).setY(.02); jj.rotation.y = Math.PI / 4; this.board.add(jj);
      if (feedZ - p.z > .9) this.board.add(meander(new THREE.Vector3(p.x, -.01, p.z + .5), new THREE.Vector3(p.x, -.01, feedZ), .12, Math.max(3, Math.round((feedZ - p.z - .5) / .18)), .016, metal, .08));
      const ring = new THREE.Mesh(G3('padring', () => new THREE.TorusGeometry(.55, .015, 8, 48)), basic(C.vio, .5)); ring.rotation.x = -Math.PI / 2; ring.position.copy(p).setY(.0); this.board.add(ring);
      const l = decal('c' + i, { color: C.mut, h: .24, size: 40 }); l.rotation.x = -Math.PI / 2; l.position.copy(p).add(new THREE.Vector3(0, .07, .78)); this.board.add(l);
    }
    this.fit(new THREE.Vector3(cx, 0, cz + .2), w + .2, d * .8 + .8, 0, .9, .98, true);
  }
  token(l) {
    const g = new THREE.Group(), c = QC[l % 8];
    const s = new THREE.Mesh(G3('tok', () => new THREE.SphereGeometry(.3, 32, 24)), new THREE.MeshPhysicalMaterial({ color: col(c).multiplyScalar(.35), emissive: col(c), emissiveIntensity: .8, roughness: .08, metalness: .05, clearcoat: 1, clearcoatRoughness: .04 }));
    g.add(s); const h = glow(c, 1.5, .55); g.add(h); g.userData.halo = h;
    const lb = label('q' + l, { color: c, h: .32, size: 44, weight: 800 }); lb.position.y = .62; g.add(lb);
    return g;
  }
  /** same data as the old SVG drawChip(): T, {l2p, edges:{'a-b':'ok'|'act'|'sw'}, bad:[[a,b]], glow:[l], onEdge} */
  set(T, st = {}) {
    const tsig = T.kind + T.n + (st.onEdge ? 'e' : '');
    this.onEdge = st.onEdge || null;
    if (tsig !== this.tsig) { this.tsig = tsig; this.T = T; this.build(T); }
    const ec = st.edges || {};
    for (const [k, e] of this.edgeM) { const c = ec[k]; e.userData.want = col(c ? EDGE_COL[c] || C.amp : '#7d70ff'); e.userData.wr = c ? (c == 'sw' ? .12 : .1) : .06; e.userData.cls = c; }
    // missing-wire arcs
    disposeTree(this.fx); this.fx.clear(); this.arcs = [];
    (st.bad || []).forEach(([a, b]) => {
      const pa = this.P(a).setY(.35), pb = this.P(b).setY(.35), mid = pa.clone().add(pb).multiplyScalar(.5); mid.y = 1.2 + pa.distanceTo(pb) * .35;
      const curve = new THREE.QuadraticBezierCurve3(pa, mid, pb);
      const m = basic(C.err, .9); const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, .035, 8, false), m); this.fx.add(tube);
      const l = label('no wire', { color: C.err, h: .3, size: 40, bg: 'rgba(30,6,14,.85)', border: C.err }); l.position.copy(curve.getPoint(.5)).add(new THREE.Vector3(0, .32, 0)); this.fx.add(l);
      this.arcs.push({ m, curve, dot: (() => { const d = glow(C.err, .5, 1); this.fx.add(d); return d; })() });
    });
    const want = new Set();
    (st.l2p || []).forEach((p, l) => {
      want.add(l); let t = this.tok.get(l); const to = this.P(p).setY(.42);
      if (!t) {
        t = this.token(l); this.root.add(t); this.tok.set(l, t); t.position.copy(to).setY(3.2); t.userData.at = p;
        this.anim(700, k => t.position.y = lerp(3.2, .42, k), easeOut, l * 90);
      } else if (t.userData.at !== p) this.move(t, to);
      t.userData.at = p; t.userData.glow = !!(st.glow && st.glow.includes(l));
    });
    for (const [l, t] of this.tok) if (!want.has(l)) { this.root.remove(t); disposeTree(t); this.tok.delete(l); }
  }
  move(t, to) {
    const from = t.position.clone(), d = to.clone().sub(from), L = Math.hypot(d.x, d.z) || 1;
    const nrm = new THREE.Vector3(-d.z / L, 0, d.x / L), off = Math.min(.6, L * .28), hop = .9 + L * .12;
    t.userData.moving = true;
    return this.anim(950, k => {
      const b = Math.sin(Math.PI * k);
      t.position.copy(from).addScaledVector(d, k).addScaledVector(nrm, b * off); t.position.y = .42 + b * hop;
      if (Math.random() < .7) this.trail(t.position, t.userData.color || QC[0], t);
    }).then(() => { t.userData.moving = false; t.position.copy(to); });
  }
  trail(p, c, t) {
    const color = t.children[0].material.emissive.getStyle();
    const s = glow(color, .35, .7); s.position.copy(p); this.root.add(s); this.trails.push({ s, life: .6 });
  }
  /** expanding rings on a sequence of pads: the router's path search */
  pulse(nodes, gap = 200, color = C.amp) {
    nodes.forEach((n, i) => setTimeout(() => {
      if (!this.P) return; const r = new THREE.Mesh(G3('pring', () => new THREE.TorusGeometry(.5, .04, 8, 48)), basic(color, .9, true));
      r.rotation.x = -Math.PI / 2; r.position.copy(this.P(n)).setY(.08); this.root.add(r);
      this.anim(800, k => { r.scale.setScalar(1 + k * 1.3); r.material.opacity = .9 * (1 - k); }, easeOut).then(() => { this.root.remove(r); r.material.dispose(); });
    }, i * gap));
  }
  update(dt, t) {
    const s = 1 - Math.pow(.004, dt);
    for (const [k, e] of this.edgeM) {
      const u = e.userData; u.cur.lerp(u.want, s); e.material.emissive.copy(u.cur); u.r = lerp(u.r, u.wr, s);
      let ei = u.cls ? 1.3 + Math.sin(t * 6) * .25 : .55; if (this.hover && this.hover.userData.k === k) { e.material.emissive.set('#ffffff'); ei = 1.4; }
      e.material.emissiveIntensity = ei;
      if (!u.flat) { const L = e.scale.y; e.scale.set(u.r / .06, L, u.r / .06); }
    }
    for (const [, tk] of this.tok) { const g = tk.userData.glow; tk.userData.halo.material.opacity = g ? .7 + Math.sin(t * 6) * .25 : .45; const sc = g ? 2.1 + Math.sin(t * 6) * .3 : 1.4; tk.userData.halo.scale.set(sc, sc, 1); if (!tk.userData.moving) tk.position.y = .42 + Math.sin(t * 2 + tk.userData.at) * .04; }
    for (const a of this.arcs || []) { a.m.opacity = .55 + Math.sin(t * 7) * .35; a.dot.position.copy(a.curve.getPoint((t * .6) % 1)); }
    for (let i = this.trails.length - 1; i >= 0; i--) { const tr = this.trails[i]; tr.life -= dt; tr.s.material.opacity = Math.max(0, tr.life / .6) * .7; tr.s.scale.setScalar(.35 * tr.life / .6 + .05); if (tr.life <= 0) { this.root.remove(tr.s); tr.s.material.dispose(); this.trails.splice(i, 1); } }
  }
}

/* ================================================================== LOOP: Plan → Generate → Simulate → Analyze → Refine as an orbit */
const STAGES = [{ n: 'Plan', c: '#9d7bff' }, { n: 'Generate', c: '#5ef2ff' }, { n: 'Simulate', c: '#7dffb0' }, { n: 'Analyze', c: '#ffc94d' }, { n: 'Refine', c: '#ff4fd8' }];
class Loop extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .72, dist: 9, sway: .06, fogNear: 14, fogFar: 40, ...o });
    this.R = o.R || 2.3; this.auto = !!o.auto; this.big = !!o.big;
    const R = this.R, root = this.root = new THREE.Group(); this.scene.add(root);
    const track = new THREE.Mesh(new THREE.TorusGeometry(R, .022, 8, 160), basic('#8f83ff', .45)); track.rotation.x = -Math.PI / 2; root.add(track);
    const track2 = new THREE.Mesh(new THREE.TorusGeometry(R, .09, 8, 160), basic(C.vio, .08, true)); track2.rotation.x = -Math.PI / 2; root.add(track2);
    // direction chevrons along the track
    this.chev = [];
    for (let i = 0; i < 20; i++) { const c = new THREE.Mesh(G3('chev', () => new THREE.ConeGeometry(.05, .14, 6)), basic('#bdb4ff', .5)); root.add(c); this.chev.push(c); }
    this.nodes = STAGES.map((st, i) => {
      const a = this.ang(i), g = new THREE.Group(); g.position.set(R * Math.cos(a), 0, R * Math.sin(a));
      const m = new THREE.MeshStandardMaterial({ color: col(st.c).multiplyScalar(.25), emissive: col(st.c), emissiveIntensity: .45, roughness: .3, metalness: .2, flatShading: true });
      const core = new THREE.Mesh(G3('node', () => new THREE.IcosahedronGeometry(.34, 1)), m); g.add(core);
      const cage = new THREE.LineSegments(G3('nodecage', () => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(.5, 0))), new THREE.LineBasicMaterial({ color: col(st.c), transparent: true, opacity: .45 })); g.add(cage);
      const h = glow(st.c, 1.6, .25); g.add(h);
      const num = label(String(i + 1), { color: '#0b0918', h: .26, size: 44, weight: 800, depthTest: false, order: 8 }); num.visible = false; g.add(num);
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const lb = label((i + 1) + ' · ' + st.n.toUpperCase(), { color: st.c, h: this.big ? .36 : .42, size: 44, weight: 700 }); lb.position.copy(out.multiplyScalar(this.big ? .95 : 1.05)).setY(-.05 + (Math.sin(a) < -.5 ? .25 : 0)); g.add(lb);
      root.add(g); return { g, core, cage, h, m, lb, num, act: 0 };
    });
    // centre: a tiny GHZ "register" spinning, plus the loop counter
    this.reg = new THREE.Group(); root.add(this.reg);
    [C.psi, C.ent, C.amp].forEach((c, i) => { const s = new THREE.Mesh(G3('regs', () => new THREE.SphereGeometry(.13, 16, 12)), emissive(c, 1)); s.userData.i = i; this.reg.add(s); });
    this.links = new THREE.Mesh(new THREE.TorusGeometry(.42, .01, 6, 60), basic(C.vio, .6)); this.reg.add(this.links);
    this.ctr = label(o.title || 'LOOP 1', { color: C.ink, h: .5, size: 64, font: DISP, weight: 800 }); this.ctr.position.set(0, .95, 0); root.add(this.ctr);
    this.sub = label('READY', { color: C.mut, h: .22, size: 36 }); this.sub.position.set(0, .55, 0); root.add(this.sub);
    // the travelling pulse (the agent's "attention")
    this.pulseG = new THREE.Group(); root.add(this.pulseG);
    this.pulseG.add(new THREE.Mesh(new THREE.SphereGeometry(.1, 16, 12), basic('#ffffff')));
    this.orbGlow = glow(C.ent, 1.1, .95); this.pulseG.add(this.orbGlow);
    this.tail = []; for (let i = 0; i < 14; i++) { const s = glow(C.ent, .5 * (1 - i / 14) + .1, .6 * (1 - i / 14)); root.add(s); this.tail.push(s); }
    this.hist = [];
    this.angle = -90; this.goalAngle = -90; this.si = 0; this.ripples = [];
    this.fit(new THREE.Vector3(0, .2, .15), R * 2 + (this.big ? 5.6 : 6.2), R * 2 * .62 + 2, 0, .72, 1.0, true);  // wide enough for the side labels ("2 · GENERATE" was clipped)
  }
  ang(i) { return i / 5 * TAU - Math.PI / 2; }
  /** move the pulse to stage `si` (0..4); `iter` = loop number */
  to(si, iter, text, forward = true) {
    const target = si / 5 * 360 - 90; let from = this.goalAngle, to = target;
    if (forward) { while (to < from - .01) to += 360; } else { while (to > from + .01) to -= 360; }
    if (forward && iter > (this.iter || 0) && this.iter) this.ripple();
    this.goalAngle = to; this.si = si; this.iter = iter;
    setLabel(this.ctr, text || 'LOOP ' + iter, { color: text == 'DONE' ? C.ok : C.ink, h: .5, size: 64, font: DISP, weight: 800 });
    setLabel(this.sub, STAGES[si].n.toUpperCase(), { color: STAGES[si].c, h: .22, size: 36 });
    this.orbGlow.material.color.set(STAGES[si].c);
  }
  ripple() {
    const r = new THREE.Mesh(new THREE.TorusGeometry(this.R, .05, 8, 120), basic(C.ent, .8, true)); r.rotation.x = -Math.PI / 2; this.root.add(r);
    this.anim(1100, k => { r.scale.setScalar(1 + k * .35); r.material.opacity = .8 * (1 - k); }, easeOut).then(() => { this.root.remove(r); disposeTree(r); });
  }
  update(dt, t) {
    if (this.auto) { this.angle = (t * 24) % 360 - 90; const idx = Math.round(((this.angle + 90) % 360) / 72) % 5; if (idx !== this.si) { this.si = idx; this.onStage && this.onStage(idx); setLabel(this.sub, STAGES[idx].n.toUpperCase(), { color: STAGES[idx].c, h: .22, size: 36 }); this.orbGlow.material.color.set(STAGES[idx].c); } }
    else { const d = this.goalAngle - this.angle; this.angle += d * (reduced() ? 1 : 1 - Math.pow(.015, dt)); }
    const a = this.angle * Math.PI / 180, R = this.R;
    this.pulseG.position.set(R * Math.cos(a), .05 + Math.sin(t * 4) * .04, R * Math.sin(a));
    this.hist.unshift(this.pulseG.position.clone()); if (this.hist.length > 40) this.hist.pop();
    this.tail.forEach((s, i) => { const p = this.hist[Math.min(this.hist.length - 1, i * 2)]; if (p) s.position.copy(p); });
    this.chev.forEach((c, i) => { const u = ((i / this.chev.length) + t * .02) % 1, aa = u * TAU; c.position.set(R * Math.cos(aa), 0, R * Math.sin(aa)); c.rotation.set(0, 0, 0); c.quaternion.setFromUnitVectors(UP, new THREE.Vector3(-Math.sin(aa), 0, Math.cos(aa))); });
    this.nodes.forEach((n, i) => {
      const on = i === this.si ? 1 : 0; n.act = lerp(n.act, on, 1 - Math.pow(.003, dt));
      const s = 1 + n.act * .45; n.g.scale.setScalar(s); n.core.rotation.y += dt * (.4 + n.act * 2); n.cage.rotation.y -= dt * (.3 + n.act); n.cage.rotation.x += dt * .2;
      n.m.emissiveIntensity = .4 + n.act * 1.1; n.h.material.opacity = .18 + n.act * .6; const hs = 1.4 + n.act * 1.2; n.h.scale.set(hs, hs, 1);
    });
    this.reg.rotation.y += dt * 1.2; this.reg.children.forEach(c => { if (c.userData.i != null) { const aa = c.userData.i / 3 * TAU + t * 1.4; c.position.set(.42 * Math.cos(aa), Math.sin(t * 3 + c.userData.i) * .05, .42 * Math.sin(aa)); } });
    this.links.rotation.x = Math.PI / 2;
  }
}

/* ================================================================== BARS: probabilities / counts as a 3D skyline
 * Height = probability. In statevector mode the colour of a bar is the PHASE of its amplitude (hue wheel),
 * so states like |0⟩ − |1⟩ and |0⟩ + |1⟩ look different even though their heights match.
 */
const BAR_H = 3;
class Bars extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .38, dist: 10, sway: .05, fogNear: 18, fogFar: 50, ...o });
    this.root = new THREE.Group(); this.scene.add(this.root); this.bars = new Map(); this.drops = []; this.extra = new THREE.Group(); this.root.add(this.extra);
    this.floor = new THREE.Group(); this.root.add(this.floor); this.fw = 0;
  }
  floorFor(w) {
    if (Math.abs(w - this.fw) < .01) return; this.fw = w; disposeTree(this.floor); this.floor.clear();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, .12, 2.4), new THREE.MeshStandardMaterial({ color: '#120e2c', metalness: .5, roughness: .5, emissive: col('#0b0820') }));
    plate.position.y = -.07; this.floor.add(plate);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(plate.geometry), new THREE.LineBasicMaterial({ color: col(C.vio), transparent: true, opacity: .4 })); e.position.copy(plate.position); this.floor.add(e);
    for (const f of [.25, .5, .75, 1]) {
      const pts = [new THREE.Vector3(-w / 2 - .5, f * BAR_H, -.6), new THREE.Vector3(w / 2 + .5, f * BAR_H, -.6)];
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col('#3a3270'), transparent: true, opacity: .55 })); this.floor.add(l);
      const t = label(f.toFixed(2), { color: C.mut, h: .26, size: 36 }); t.position.set(-w / 2 - .85, f * BAR_H, -.6); this.floor.add(t);
    }
  }
  /** items: [{k,label,v(0..1),txt,cls:'goal'|'bad'|'', ph (phase, optional), color}] · o: {ref:{v,text}, groups:[{x0,x1,text}], max} */
  set(items, o = {}) {
    const n = Math.max(1, items.length), sp = o.sp || Math.min(1.05, 11 / n), bw = sp * .62;
    const gap = o.groupGap || 0;
    const xs = items.map((it, i) => (i - (n - 1) / 2) * sp + (it.gx || 0) * gap);
    const w = n * sp + (o.groups ? gap : 0);
    this.floorFor(Math.max(w, 3));
    const keep = new Set();
    items.forEach((it, i) => {
      const k = String(it.k); keep.add(k); let b = this.bars.get(k);
      const c = it.color ? col(it.color) : it.cls == 'goal' ? col(C.ok) : it.cls == 'bad' ? col(C.err) : it.ph != null ? phaseColor(it.ph) : col(C.psi);
      if (!b) {
        b = new THREE.Group();
        const m = new THREE.MeshPhysicalMaterial({ color: c.clone().multiplyScalar(.5), emissive: c.clone(), emissiveIntensity: .5, roughness: .12, metalness: .15, clearcoat: 1, clearcoatRoughness: .06, transparent: true, opacity: .92 });
        const box = new THREE.Mesh(G3('bar', () => new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0)), m); b.add(box);
        const cap = glow(c.getStyle(), 1, .7); b.add(cap);
        const val = label(' ', { color: C.ink, h: .22, size: 34, depthTest: false, order: 9 }); b.add(val);
        const nm = label(it.label, { color: C.mut, h: Math.min(.32, sp * .3), size: 40, weight: 600, depthTest: false, order: 9 }); nm.position.set(0, -.16, 1.3); nm.center.set(.5, 1); b.add(nm);  // in front of the floor plate and drawn on top, so the basis label is never hidden
        b.userData = { box, cap, val, nm, h: 0, wh: 0, c: c.clone(), x: xs[i] };
        b.position.x = xs[i]; this.root.add(b); this.bars.set(k, b);
      }
      const u = b.userData; u.wh = Math.max(.0001, clamp(it.v, 0, 1.2) * BAR_H); u.x = xs[i]; u.c.copy(c); u.bw = bw;
      if (u.txt !== it.txt) { setLabel(u.val, it.txt || ' ', { color: C.ink, h: Math.min(.34, sp * .3), size: 40, weight: 700 }); u.txt = it.txt; }
      if (u.lb !== it.label) { setLabel(u.nm, it.label, { color: C.mut, h: Math.min(.32, sp * .3), size: 40, weight: 600 }); u.lb = it.label; }
      if (o.instant) u.h = u.wh;
    });
    for (const [k, b] of this.bars) if (!keep.has(k)) { this.bars.delete(k); this.anim(300, q => b.scale.setScalar(Math.max(.001, 1 - q))).then(() => { this.root.remove(b); disposeTree(b); }); }
    // extras: reference line, group titles
    disposeTree(this.extra); this.extra.clear();
    if (o.ref) {
      const y = o.ref.v * BAR_H; const pl = new THREE.Mesh(new THREE.PlaneGeometry(w + 1, 1.6), basic(o.ref.color || C.ok, .08)); pl.rotation.x = -Math.PI / 2; pl.position.set(0, y, 0); this.extra.add(pl);
      const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-w / 2 - .5, y, .8), new THREE.Vector3(w / 2 + .5, y, .8)]), new THREE.LineBasicMaterial({ color: col(o.ref.color || C.ok) })); this.extra.add(ln);
      if (o.ref.text) { const t = label(o.ref.text, { color: o.ref.color || C.ok, h: .22, size: 34 }); t.position.set(w / 2 + .4, y + .2, .8); t.center.set(1, 0); this.extra.add(t); }
    }
    (o.groups || []).forEach(gp => { const t = label(gp.text, { color: gp.color || C.ink, h: .3, size: 40, weight: 700 }); t.position.set(gp.x, BAR_H * (o.max || 1) + .55, 0); this.extra.add(t); });
    const top = BAR_H * Math.max(.5, o.max || Math.max(...items.map(i => i.v), .3));
    this.fit(new THREE.Vector3(0, top * .42, .3), Math.max(w, 3) + 1.8, top + 1.4, o.yaw ?? 0, o.pitch ?? .38, 1.1, !this.fitted); this.fitted = true;
  }
  /** shots "rain" into the bars (purely visual; real numbers come from the simulator) */
  rain(dur = 1.2) {
    const list = [...this.bars.values()]; if (!list.length || reduced()) return;
    const tot = list.reduce((s, b) => s + b.userData.wh, 0) || 1, end = performance.now() + dur * 1000;
    const spawn = () => {
      if (performance.now() > end || !this.onScreen) return;
      for (let j = 0; j < 3; j++) {
        let r = Math.random() * tot, b = list[0]; for (const x of list) { r -= x.userData.wh; if (r <= 0) { b = x; break; } }
        const s = glow(b.userData.c.getStyle(), .22, .95); s.position.set(b.userData.x + (Math.random() - .5) * .2, BAR_H + 1.6, (Math.random() - .5) * .3); this.root.add(s);
        this.drops.push({ s, b, v: 0 });
      }
      setTimeout(spawn, 30);
    };
    spawn();
  }
  update(dt, t) {
    const s = 1 - Math.pow(.002, dt);
    for (const [, b] of this.bars) {
      const u = b.userData; u.h = lerp(u.h, u.wh, s); b.position.x = lerp(b.position.x, u.x, s);
      u.box.scale.set(u.bw, Math.max(.0001, u.h), u.bw); u.box.material.emissive.lerp(u.c, s); u.box.material.color.copy(u.box.material.emissive).multiplyScalar(.5);
      u.cap.position.y = u.h; u.cap.material.color.copy(u.box.material.emissive); u.cap.material.opacity = u.h > .02 ? .55 + Math.sin(t * 3 + u.x) * .15 : 0; u.cap.scale.setScalar(u.bw * 2.2);
      u.val.position.set(0, u.h + .28, 0);
    }
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i]; d.v += dt * 14; d.s.position.y -= d.v * dt;
      if (d.s.position.y <= d.b.userData.h) { this.root.remove(d.s); d.s.material.dispose(); this.drops.splice(i, 1); d.b.userData.box.material.emissiveIntensity = 1.4; }
    }
    for (const [, b] of this.bars) { const m = b.userData.box.material; m.emissiveIntensity = lerp(m.emissiveIntensity, .55, 1 - Math.pow(.05, dt)); }
  }
}

/* ================================================================== BLOCH SPHERES
 * Bloch vector (x, y, z) is drawn with z up (|0⟩ north, |1⟩ south), x toward the viewer, y to the right.
 * For a qubit that is part of an entangled state the vector is SHORTER than 1 (its reduced state is mixed):
 * that is exactly what the spheres in the state panel and the entanglement lab show.
 */
const bw = v => new THREE.Vector3(v[1], v[2], v[0]); // Bloch → world
function blochSphere(R = 1, o = {}) {
  const g = new THREE.Group(), c = o.color || C.psi;
  const shell = new THREE.Mesh(G3('bshell', () => new THREE.SphereGeometry(1, 48, 32)), new THREE.MeshPhysicalMaterial({ color: col(c).multiplyScalar(.2), emissive: col(c), emissiveIntensity: .06, transparent: true, opacity: .2, roughness: .05, metalness: .1, clearcoat: 1, clearcoatRoughness: .05, depthWrite: false, side: THREE.DoubleSide }));
  shell.scale.setScalar(R); g.add(shell);
  const circ = (f, op) => { const pts = []; for (let i = 0; i <= 96; i++) pts.push(f(i / 96 * TAU).multiplyScalar(R)); return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: col(c), transparent: true, opacity: op })); };
  g.add(circ(a => new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), .7));
  g.add(circ(a => new THREE.Vector3(0, Math.cos(a), Math.sin(a)), .22));
  g.add(circ(a => new THREE.Vector3(Math.cos(a), Math.sin(a), 0), .22));
  const ax = [[0, 1, 0], [1, 0, 0], [0, 0, 1]].map(d => { const v = new THREE.Vector3(...d).multiplyScalar(R * 1.15); return new THREE.Line(new THREE.BufferGeometry().setFromPoints([v.clone().negate(), v]), new THREE.LineBasicMaterial({ color: col(C.mut), transparent: true, opacity: .3 })); });
  ax.forEach(a => g.add(a));
  if (o.labels !== false) {
    const L = (t, v, cc = C.mut) => { const l = label(t, { color: cc, h: R * (o.lh || .2), size: 40, weight: 700 }); l.position.copy(bw(v).multiplyScalar(R * 1.32)); g.add(l); };
    L('|0⟩', [0, 0, 1], C.ink); L('|1⟩', [0, 0, -1], C.ink);
    if (o.full !== false) { L('|+⟩', [1, 0, 0]); L('|−⟩', [-1, 0, 0]); L('|+i⟩', [0, 1, 0]); L('|−i⟩', [0, -1, 0]); }
  }
  // the state arrow
  const am = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: col(o.arrow || C.ent), emissiveIntensity: .9, roughness: .3 });
  const shaft = new THREE.Mesh(G3('bshaft', () => new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, .5, 0)), am);
  const head = new THREE.Mesh(G3('bhead', () => new THREE.ConeGeometry(1, 1, 18).translate(0, .5, 0)), am);
  const tip = glow(o.arrow || C.ent, R * .55, .9);
  const shadow = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), new THREE.LineDashedMaterial({ color: col(o.arrow || C.ent), dashSize: R * .06, gapSize: R * .05, transparent: true, opacity: .55 }));
  const drop = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(1, 0, 0)]), shadow.material);
  const mixed = glow(C.amp, R * .5, 0);
  g.add(shaft, head, tip, shadow, drop, mixed);
  const cur = new THREE.Vector3(0, 1, 0);
  g.userData = {
    R, cur, want: new THREE.Vector3(0, 1, 0),
    setVec(v, instant) { g.userData.want.copy(bw(v)); if (instant) cur.copy(g.userData.want); },
    tick(dt, t) {
      cur.lerp(g.userData.want, instant(dt));
      const L = cur.length(), dir = L > 1e-4 ? cur.clone().divideScalar(L) : new THREE.Vector3(0, 1, 0), len = L * R;
      const hl = Math.min(R * .2, len * .45), sl = Math.max(0, len - hl), rr = R * .035;
      shaft.scale.set(rr, Math.max(1e-4, sl), rr); shaft.quaternion.setFromUnitVectors(UP, dir);
      head.scale.set(R * .085, Math.max(1e-4, hl), R * .085); head.position.copy(dir).multiplyScalar(sl); head.quaternion.copy(shaft.quaternion);
      shaft.visible = head.visible = L > .04;
      tip.position.copy(cur).multiplyScalar(R); tip.material.opacity = L > .04 ? .9 : 0;
      const pe = new THREE.Vector3(cur.x, 0, cur.z).multiplyScalar(R);
      shadow.geometry.setFromPoints([new THREE.Vector3(), pe]); shadow.computeLineDistances();
      drop.geometry.setFromPoints([pe, cur.clone().multiplyScalar(R)]); drop.computeLineDistances();
      shadow.visible = drop.visible = L > .04;
      mixed.material.opacity = L < .3 ? (.3 - L) / .3 * (.55 + Math.sin(t * 5) * .3) : 0;
    }
  };
  function instant(dt) { return reduced() ? 1 : 1 - Math.pow(.0005, dt); }
  return g;
}
/** reduced Bloch vectors of every qubit of a statevector {n, re, im} */
function blochVectors(S) {
  const out = [];
  for (let q = 0; q < S.n; q++) {
    const m = 1 << q; let rr = 0, ri = 0, p0 = 0, p1 = 0;
    for (let i = 0; i < (1 << S.n); i++) {
      const a2 = S.re[i] * S.re[i] + S.im[i] * S.im[i];
      if (i & m) { p1 += a2; continue; } p0 += a2;
      const j = i | m; // ρ01 += a_i · conj(a_j)
      rr += S.re[i] * S.re[j] + S.im[i] * S.im[j]; ri += S.im[i] * S.re[j] - S.re[i] * S.im[j];
    }
    out.push([2 * rr, -2 * ri, p0 - p1]);
  }
  return out;
}
class BlochRow extends View {
  constructor(el, o = {}) { super(el, { pitch: .3, dist: 8, sway: .08, fogNear: 20, fogFar: 60, ...o }); this.root = new THREE.Group(); this.scene.add(this.root); this.sph = []; }
  /** S: statevector {n, re, im} */
  set(S) {
    const vs = blochVectors(S), n = S.n, sp = 2.9;
    if (this.sph.length !== n) {
      disposeTree(this.root); this.root.clear(); this.sph = [];
      for (let q = 0; q < n; q++) {
        const g = blochSphere(1, { color: QC[q], arrow: QC[q], full: false, lh: .26 }); g.position.x = (q - (n - 1) / 2) * sp; this.root.add(g);
        const l = label('q' + q, { color: QC[q], h: .34, size: 44, weight: 800 }); l.position.set(g.position.x, -1.55, 0); this.root.add(l);
        const r = label(' ', { color: C.mut, h: .24, size: 34 }); r.position.set(g.position.x, -1.95, 0); this.root.add(r);
        this.sph.push({ g, r });
      }
      this.fit(new THREE.Vector3(0, -.45, 0), n * sp, 4.4, 0, .3, 1.0, true);
    }
    vs.forEach((v, q) => {
      const L = Math.hypot(...v); this.sph[q].g.userData.setVec(v);
      setLabel(this.sph[q].r, L < .05 ? 'entangled · length 0' : 'length ' + L.toFixed(2), { color: L < .05 ? C.amp : C.mut, h: .24, size: 34 });
    });
    return vs;
  }
  update(dt, t) { this.sph.forEach((s, i) => { s.g.userData.tick(dt, t); s.g.rotation.y = Math.sin(t * .3 + i) * .08; }); }
}
/** Learn lab: one big draggable Bloch sphere, with the rotation axis and the path of the arrow */
class BlochLab extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .32, yaw: .55, dist: 6.4, sway: .05, ...o });
    this.s = blochSphere(1.45, { lh: .16 }); this.scene.add(this.s);
    this.trailG = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .9, vertexColors: true })); this.scene.add(this.trailG);
    this.axis = new THREE.Group(); this.scene.add(this.axis); this.axis.visible = false;
    const am = basic(C.amp, .8); const rod = new THREE.Mesh(new THREE.CylinderGeometry(.018, .018, 4.2, 8), am); this.axis.add(rod);
    this.axisL = label('rotation axis', { color: C.amp, h: .2, size: 36 }); this.axisL.position.y = 2.25; this.axis.add(this.axisL);
    this.flashS = glow('#ffffff', 1, 0); this.scene.add(this.flashS);
    this.fit(new THREE.Vector3(0, 0, 0), 4.4, 4.4, .55, .32, 1, true);
  }
  /** vec: Bloch vector · trail: [[x,y,z]...] · axis: [x,y,z] or null · axisText */
  set(vec, trail, axis, axisText) {
    this.s.userData.setVec(vec, true);
    const pts = (trail || []).map(v => bw(v).multiplyScalar(1.45 * 1.002));
    this.trailG.geometry.dispose(); this.trailG.geometry = new THREE.BufferGeometry().setFromPoints(pts.length > 1 ? pts : [new THREE.Vector3(), new THREE.Vector3()]);
    const cols = []; pts.forEach((p, i) => { const k = (i + 1) / pts.length; cols.push(1 * k, .31 * k, .85 * k); }); if (pts.length > 1) this.trailG.geometry.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    this.trailG.visible = pts.length > 1;
    if (axis) { this.axis.visible = true; this.axis.quaternion.setFromUnitVectors(UP, bw(axis).normalize()); if (axisText) setLabel(this.axisL, axisText, { color: C.amp, h: .2, size: 36 }); }
    else this.axis.visible = false;
  }
  flash(v) { this.flashS.position.copy(bw(v).multiplyScalar(1.45)); this.anim(600, k => { this.flashS.material.opacity = 1 - k; this.flashS.scale.setScalar(.5 + k * 2.5); }, easeOut); }
  update(dt, t) { this.s.userData.tick(dt, t); }
}

/* ================================================================== ENTANGLEMENT LAB: two Bloch spheres + amplitudes + a link whose brightness is the concurrence */
class EntLab extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .34, dist: 11, sway: .05, ...o });
    this.A = blochSphere(1.05, { color: QC[0], arrow: QC[0], full: false, lh: .22 }); this.A.position.set(-3.1, .9, 0);
    this.B = blochSphere(1.05, { color: QC[1], arrow: QC[1], full: false, lh: .22 }); this.B.position.set(3.1, .9, 0);
    this.scene.add(this.A, this.B);
    const la = label('q0', { color: QC[0], h: .34, size: 44, weight: 800 }); la.position.set(-3.1, -.55, 0);
    const lb = label('q1', { color: QC[1], h: .34, size: 44, weight: 800 }); lb.position.set(3.1, -.55, 0); this.scene.add(la, lb);
    this.ra = label(' ', { color: C.mut, h: .22, size: 34 }); this.ra.position.set(-3.1, -.92, 0);
    this.rb = label(' ', { color: C.mut, h: .22, size: 34 }); this.rb.position.set(3.1, -.92, 0); this.scene.add(this.ra, this.rb);
    // the link: beads along a twisting double helix between the two spheres
    this.beads = []; for (let i = 0; i < 70; i++) { const s = glow(i % 2 ? C.ent : C.psi, .22, 0); this.scene.add(s); this.beads.push(s); }
    this.cl = label(' ', { color: C.ent, h: .3, size: 40, weight: 700 }); this.cl.position.set(0, 2.55, 0); this.scene.add(this.cl);
    // amplitude bars in the middle
    this.bars = []; this.barRoot = new THREE.Group(); this.barRoot.position.set(0, -1.05, .2); this.scene.add(this.barRoot);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.MeshStandardMaterial({ color: '#333', emissive: col(C.psi), emissiveIntensity: .6, transparent: true, opacity: .92 });
      const b = new THREE.Mesh(G3('bar', () => new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0)), m); b.position.x = (i - 1.5) * .78; this.barRoot.add(b);
      const l = label(['|00⟩', '|10⟩', '|01⟩', '|11⟩'][i], { color: C.mut, h: .2, size: 36 }); l.position.set(b.position.x, -.2, .3); this.barRoot.add(l);
      this.bars.push({ b, h: 0, wh: 0, c: col(C.psi) });
    }
    this.C = 0; this.Cw = 0;
    this.fit(new THREE.Vector3(0, .35, 0), 9.2, 4.4, 0, .34, 1.02, true);
  }
  /** S: 2-qubit statevector {n:2, re, im} */
  set(S) {
    const v = blochVectors(S); this.A.userData.setVec(v[0]); this.B.userData.setVec(v[1]);
    const L = x => Math.hypot(...x);
    setLabel(this.ra, L(v[0]) < .05 ? 'alone: a coin flip' : 'arrow length ' + L(v[0]).toFixed(2), { color: L(v[0]) < .05 ? C.amp : C.mut, h: .22, size: 34 });
    setLabel(this.rb, L(v[1]) < .05 ? 'alone: a coin flip' : 'arrow length ' + L(v[1]).toFixed(2), { color: L(v[1]) < .05 ? C.amp : C.mut, h: .22, size: 34 });
    // concurrence of a pure 2-qubit state: C = 2 |a00·a11 − a01·a10|  (index = q0 + 2·q1)
    const a = i => [S.re[i], S.im[i]], mul = (x, y) => [x[0] * y[0] - x[1] * y[1], x[0] * y[1] + x[1] * y[0]];
    const p = mul(a(0), a(3)), q = mul(a(1), a(2)); this.Cw = Math.min(1, 2 * Math.hypot(p[0] - q[0], p[1] - q[1]));
    setLabel(this.cl, this.Cw > .02 ? `entangled · C = ${this.Cw.toFixed(2)}` : 'not entangled · C = 0', { color: this.Cw > .02 ? C.ent : C.mut, h: .3, size: 40, weight: 700 });
    for (let i = 0; i < 4; i++) { const pr = S.re[i] ** 2 + S.im[i] ** 2; this.bars[i].wh = pr * 2.4; this.bars[i].c = pr > 1e-9 ? phaseColor(Math.atan2(S.im[i], S.re[i])) : col('#444'); }
  }
  update(dt, t) {
    this.A.userData.tick(dt, t); this.B.userData.tick(dt, t);
    this.C = lerp(this.C, this.Cw, 1 - Math.pow(.01, dt));
    const n = this.beads.length;
    this.beads.forEach((s, i) => {
      const u = (Math.floor(i / 2) / (n / 2 - 1)), ph = (i % 2) * Math.PI, x = -2.05 + u * 4.1, env = Math.sin(Math.PI * u);
      const a = u * TAU * 2.5 - t * 3 + ph; s.position.set(x, .9 + Math.sin(a) * .35 * env, Math.cos(a) * .35 * env);
      s.material.opacity = this.C * (.55 + .4 * Math.sin(t * 4 + i));
    });
    this.bars.forEach(b => { b.h = lerp(b.h, b.wh, 1 - Math.pow(.003, dt)); b.b.scale.set(.5, Math.max(1e-4, b.h), .5); b.b.material.emissive.lerp(b.c, .1); });
  }
}

/* ================================================================== NOISE LAB: success as a 3D surface over (CNOT count × error rate) */
const NX = k => (k - 7) * .58, NZ = p => (p / .08 - .5) * 5.2, NY = s => s * 3.2;
class NoiseSurf extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .5, yaw: -.62, dist: 12, sway: .06, fogNear: 22, fogFar: 60, ...o });
    this.root = new THREE.Group(); this.scene.add(this.root);
    const g = new THREE.PlaneGeometry(1, 1, 40, 32); this.surfG = g;
    this.surf = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: .78, roughness: .4, metalness: .1, emissive: col('#ffffff'), emissiveIntensity: .12 }));
    this.wire = new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .06 }));
    this.root.add(this.surf, this.wire);
    // axes
    const ax = (a, b, c) => { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: col(c || C.mut), transparent: true, opacity: .7 })); this.root.add(l); };
    const x0 = NX(2), x1 = NX(12), z0 = NZ(0), z1 = NZ(.08);
    ax(new THREE.Vector3(x0, 0, z1 + .3), new THREE.Vector3(x1, 0, z1 + .3)); ax(new THREE.Vector3(x0 - .3, 0, z0), new THREE.Vector3(x0 - .3, 0, z1)); ax(new THREE.Vector3(x0 - .3, 0, z0), new THREE.Vector3(x0 - .3, NY(1), z0));
    [2, 4, 6, 8, 10, 12].forEach(k => { const l = label(String(k), { color: C.mut, h: .24, size: 36 }); l.position.set(NX(k), -.25, z1 + .6); this.root.add(l); });
    [0, .02, .04, .06, .08].forEach(p => { const l = label((p * 100).toFixed(0) + '%', { color: C.mut, h: .22, size: 36 }); l.position.set(x0 - .75, -.1, NZ(p)); this.root.add(l); });
    [0, .5, 1].forEach(s => { const l = label(s.toFixed(1), { color: C.mut, h: .22, size: 36 }); l.position.set(x0 - .75, NY(s), z0); this.root.add(l); });
    const t1 = label('CNOTs in the circuit →', { color: C.ink, h: .28, size: 40 }); t1.position.set(0, -.75, z1 + 1.1); this.root.add(t1);
    const t2 = label('two-qubit error →', { color: C.ink, h: .28, size: 40 }); t2.position.set(x0 - 1.6, .2, 0); this.root.add(t2);
    const t3 = label('success ↑', { color: C.ink, h: .28, size: 40 }); t3.position.set(x0 - .4, NY(1) + .45, z0); this.root.add(t3);
    const floor = floorGrid(x1 - x0 + 1, z1 - z0 + 1, '#2a2550', .58); floor.position.set((x0 + x1) / 2, 0, 0); this.root.add(floor);
    // the current error-rate slice
    this.slice = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0 + .8, NY(1) + .4), basic(C.ent, .07)); this.slice.position.set((x0 + x1) / 2, NY(1) / 2 + .1, 0); this.root.add(this.slice);
    this.curve = new THREE.Group(); this.root.add(this.curve); this.pts = new THREE.Group(); this.root.add(this.pts);
    this.sliceL = label(' ', { color: C.ent, h: .26, size: 38, weight: 700 }); this.root.add(this.sliceL);
    this.z = 0; this.zw = 0; this.ro = -1; this.endY = 2;
    this.fit(new THREE.Vector3(-.6, 1.3, .3), 10.5, 7.4, -.62, .5, 1.0, true);
  }
  surface(ro) {
    const g = this.surfG, pos = g.attributes.position, colr = [];
    for (let i = 0; i < pos.count; i++) {
      // read the fixed grid coordinates from uv: position is overwritten below, so reading it back fed NaN into the next rebuild
      const u = g.attributes.uv.getX(i), v = 1 - g.attributes.uv.getY(i), k = 2 + u * 10, p = v * .08, s = Math.pow(1 - p, k) * Math.pow(1 - ro, 3);
      pos.setXYZ(i, NX(k), NY(s), NZ(p));
      const c = new THREE.Color().setHSL(.02 + s * .38, .9, .38 + s * .2); colr.push(c.r, c.g, c.b);
    }
    pos.needsUpdate = true; g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.computeVertexNormals();
    this.wire.geometry.dispose(); this.wire.geometry = new THREE.WireframeGeometry(g);
  }
  /** p2: two-qubit error, ro: readout error, pts: [{k, p, se}] simulated runs */
  set(p2, ro, pts) {
    if (ro !== this.ro) { this.surface(ro); this.ro = ro; }
    this.zw = NZ(p2);
    disposeTree(this.curve); this.curve.clear();
    const cp = []; for (let k = 2; k <= 12.001; k += .25) cp.push(new THREE.Vector3(NX(k), NY(Math.pow(1 - p2, k) * Math.pow(1 - ro, 3)) + .02, 0));
    this.curve.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cp), 80, .035, 8, false), basic(C.ent)));
    disposeTree(this.pts); this.pts.clear();
    pts.forEach((p, i) => {
      const s = new THREE.Mesh(G3('npt', () => new THREE.SphereGeometry(.13, 18, 12)), emissive(C.psi, 1)); s.position.set(NX(p.k), NY(p.p), 0); this.pts.add(s);
      const eb = beam(new THREE.Vector3(NX(p.k), NY(Math.max(0, p.p - 2 * p.se)), 0), new THREE.Vector3(NX(p.k), NY(Math.min(1, p.p + 2 * p.se)), 0), .02, basic(C.psi, .8)); this.pts.add(eb);
      const st = beam(new THREE.Vector3(NX(p.k), 0, 0), new THREE.Vector3(NX(p.k), NY(p.p), 0), .008, basic(C.psi, .25)); this.pts.add(st);
      const l = label(p.p.toFixed(3), { color: C.ink, h: .2, size: 32 }); l.position.set(NX(p.k), NY(p.p) + .35, 0); this.pts.add(l);
      const h = glow(C.psi, .7, .6); h.position.copy(s.position); this.pts.add(h);
      s.scale.setScalar(.01); this.anim(400, k => s.scale.setScalar(Math.max(.01, k)), back, i * 60);
    });
    this.endY = NY(Math.pow(1 - p2, 12) * Math.pow(1 - ro, 3));
    setLabel(this.sliceL, `you are here: ${(p2 * 100).toFixed(1)}% error`, { color: C.ent, h: .26, size: 38, weight: 700 });
    if (this.z === 0 && !this.inited) { this.z = this.zw; this.inited = true; }
  }
  update(dt) {
    this.z = lerp(this.z, this.zw, 1 - Math.pow(.002, dt));
    this.slice.position.z = this.curve.position.z = this.pts.position.z = this.z; this.sliceL.position.set(NX(12) + .9, this.endY + .45, this.z);
  }
}

/* ================================================================== MITIGATION: raw, readout-corrected and zero-noise-extrapolated points in 3D */
class Mit extends View {
  constructor(el, o = {}) { super(el, { pitch: .3, yaw: -.4, dist: 9, sway: .06, ...o }); this.root = new THREE.Group(); this.scene.add(this.root); }
  set(b) {
    disposeTree(this.root); this.root.clear();
    const X = s => (s - 2.5) * 1.05, Y = p => p * 3;
    const fl = floorGrid(6.5, 2.4, '#2a2550', .5); this.root.add(fl);
    const ideal = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 2.4), basic(C.ok, .08)); ideal.rotation.x = -Math.PI / 2; ideal.position.y = Y(1); this.root.add(ideal);
    const il = label('ideal = 1.000', { color: C.ok, h: .24, size: 36 }); il.position.set(X(5) + .3, Y(1) + .22, 0); this.root.add(il);
    [0, 1, 3, 5].forEach(s => { const l = label(s == 0 ? 'zero noise' : s + '× noise', { color: C.mut, h: .22, size: 34 }); l.position.set(X(s), -.3, .9); this.root.add(l); });
    [0, .5, 1].forEach(p => { const l = label(p.toFixed(1), { color: C.dim, h: .2, size: 32 }); l.position.set(X(0) - .7, Y(p), -1); this.root.add(l); });
    let i = 0;
    const dot = (s, p, c, z, d) => {
      const m = new THREE.Mesh(G3('mdot', () => new THREE.SphereGeometry(.14, 18, 12)), emissive(c, 1)); m.position.set(X(s), Y(p), z); this.root.add(m);
      const st = beam(new THREE.Vector3(X(s), 0, z), new THREE.Vector3(X(s), Y(p), z), .03, basic(c, .45)); this.root.add(st);
      const h = glow(c, .8, .7); h.position.copy(m.position); this.root.add(h);
      m.scale.setScalar(.01); st.scale.y = .0001; const sy = Y(p);
      this.anim(450, k => { m.scale.setScalar(Math.max(.01, k)); st.scale.y = Math.max(1e-4, sy * k); st.position.y = sy * k / 2; }, back, d);
    };
    b.pts.forEach(p => { dot(p.s, p.raw, C.mut, -.35, (i++) * 220); if (b.useRO) dot(p.s, p.cor, C.amp, .35, 700 + i * 220); });
    if (b.useZNE) {
      const y0 = Y(clamp(b.fr.a, 0, 1.05)), y5 = Y(b.fr.a + b.fr.b * 5), z = b.useRO ? .35 : -.35;
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(X(5), y5, z), new THREE.Vector3(X(0), y0, z)), 40, .04, 8, false), basic(C.ok));
      tube.geometry.setDrawRange(0, 0); this.root.add(tube); const cnt = tube.geometry.index.count;
      const end = new THREE.Mesh(new THREE.SphereGeometry(.2, 20, 14), emissive(C.ok, 1.3)); end.position.set(X(0), y0, z); end.scale.setScalar(.01); this.root.add(end);
      const eg = glow(C.ok, 1.4, 0); eg.position.copy(end.position); this.root.add(eg);
      const el = label('ZNE → ' + b.zne.toFixed(3), { color: C.ok, h: .28, size: 40, weight: 700 }); el.position.set(X(0), y0 + .5, z); el.material.opacity = 0; this.root.add(el);
      this.anim(900, k => tube.geometry.setDrawRange(0, Math.floor(cnt * k / 6) * 6), ease, 1600).then(() => this.anim(400, k => { end.scale.setScalar(Math.max(.01, k)); eg.material.opacity = k * .9; el.material.opacity = k; }, back));
    }
    this.fit(new THREE.Vector3(0, 1.55, 0), 7.6, 4.9, -.4, .3, 1.05, true);
  }
}

/* ================================================================== HERO: the agent loop orbiting above an interference field */
class Hero extends Loop {
  constructor(el, o = {}) {
    super(el, { auto: true, big: true, R: 2.6, title: 'AGENT', top: '#0a0818', bot: '#05040b', fogNear: 10, fogFar: 26, ...o });
    this.sway = .09;
    const W = 74, H = 44; this.fw = W; this.fh = H;
    const g = new THREE.BufferGeometry(), pos = new Float32Array(W * H * 3), colr = new Float32Array(W * H * 3);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const k = (j * W + i) * 3; pos[k] = (i / (W - 1) - .5) * 15; pos[k + 1] = -1.6; pos[k + 2] = (j / (H - 1) - .5) * 9 - 1; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    this.field = new THREE.Points(g, new THREE.PointsMaterial({ size: .07, vertexColors: true, transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex() }));
    this.scene.add(this.field);
    this.src2 = new THREE.Vector2(3, 1);
    el.addEventListener('pointermove', e => { const r = el.getBoundingClientRect(); this.src2.set(((e.clientX - r.left) / r.width - .5) * 14, ((e.clientY - r.top) / r.height - .5) * 8); });
    this.fit(new THREE.Vector3(0, -.3, .3), 11.8, 7.2, 0, .5, 1.0, true);  // 10.2 clipped the "2 · GENERATE" label
  }
  update(dt, t) {
    super.update(dt, t);
    const p = this.field.geometry.attributes.position, c = this.field.geometry.attributes.color, s1x = Math.cos(t * .3) * 3 - 2, s1z = Math.sin(t * .4) * 1.5 - 1;
    for (let i = 0; i < p.count; i++) {
      const x = p.array[i * 3], z = p.array[i * 3 + 2], r1 = Math.hypot(x - s1x, z - s1z), r2 = Math.hypot(x - this.src2.x, z - this.src2.y);
      const a = Math.cos(r1 * 2.3 - t * 2.2) / (1 + r1 * .15) + Math.cos(r2 * 2.3 - t * 2.2) / (1 + r2 * .15), I = clamp(a * a / 4);
      p.array[i * 3 + 1] = -1.6 + a * .22;
      c.array[i * 3] = .25 + I * .55; c.array[i * 3 + 1] = .2 + I * .75; c.array[i * 3 + 2] = .55 + I * .45;
    }
    p.needsUpdate = true; c.needsUpdate = true;
  }
}

/* ================================================================== INTRO: |0⟩ → superposition → entangled register → measurement */
class Intro extends View {
  constructor(el, o = {}) {
    super(el, { controls: false, pitch: .18, dist: 8, sway: 0, fov: 38, dpr: 1, fogNear: 12, fogFar: 40, top: '#0b0920', bot: '#030208', ...o });
    this.one = blochSphere(1.6, { lh: .14 }); this.scene.add(this.one);
    this.reg = [0, 1, 2].map(i => { const s = blochSphere(.62, { color: [C.psi, C.ent, C.amp][i], arrow: [C.psi, C.ent, C.amp][i], labels: false }); this.scene.add(s); return s; });
    this.regL = [0, 1, 2].map(i => { const l = label('q' + i, { color: C.mut, h: .24, size: 40 }); this.scene.add(l); return l; });
    this.threads = []; for (let j = 0; j < 3; j++) for (let i = 0; i < 60; i++) { const s = glow([C.psi, C.ent, C.vio][j], .16, 0); this.scene.add(s); this.threads.push({ s, j, i }); }
    const N = 900, g = new THREE.BufferGeometry(), pos = new Float32Array(N * 3), v = [];
    for (let i = 0; i < N; i++) { const r = 4 + Math.random() * 14, a = Math.random() * TAU, y = (Math.random() - .5) * 10; pos.set([r * Math.cos(a), y, r * Math.sin(a)], i * 3); v.push(0); }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); this.base = pos.slice();
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ size: .09, color: '#b9b0ff', transparent: true, opacity: .8, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex() })); this.scene.add(this.dust);
    this.shock = new THREE.Mesh(new THREE.TorusGeometry(1, .03, 8, 120), basic('#ffffff', 0, true)); this.scene.add(this.shock);
    this.flashS = glow('#ffffff', 40, 0); this.flashS.position.set(0, 0, 3); this.scene.add(this.flashS);
    this.T = 0; this.frameTo(new THREE.Vector3(0, 0, 0), 8, 0, .18, true);
  }
  /** t: seconds since the intro started (the page drives the timeline and the text cues) */
  setT(t) { this.T = t; }
  update(dt) {
    const t = this.T, seg = (a, b) => clamp((t - a) / (b - a));
    this.goal.yaw = t * .12 - .3; this.goal.dist = 8 - seg(0, 7) * 1.2;
    // 1 · one qubit, H gate: arrow tips from the north pole to the equator and precesses
    const s1 = seg(.3, 1.1) * (1 - seg(2.5, 2.9));
    this.one.visible = s1 > 0.001; this.one.scale.setScalar(Math.max(.001, (.6 + .4 * ease(seg(.3, 1.1))) * s1));
    const th = Math.PI / 2 * ease(seg(1.1, 2.1)), ph = t * 2.4;
    this.one.userData.setVec([Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)], true); this.one.userData.tick(dt, t); this.one.rotation.y = t * .2;
    // 2 · the register: three qubits, entangled threads between them
    const s2 = seg(2.4, 3.0) * (1 - seg(4.1, 4.7)), sp = ease(seg(2.4, 3.2)) * 2.6;
    this.reg.forEach((s, i) => { s.visible = s2 > .001; s.position.set((i - 1) * sp, 0, 0); s.scale.setScalar(Math.max(.001, s2)); s.userData.setVec([0, 0, Math.cos(t * 3) > 0 ? 1 : -1]); s.userData.tick(dt, t); this.regL[i].position.set((i - 1) * sp, -1.05, 0); this.regL[i].material.opacity = s2; });
    for (const b of this.threads) { const u = b.i / 59, x = -sp + 2 * sp * u, a = u * Math.PI * 6 + t * 5 + b.j * 2.1, env = Math.sin(Math.PI * u) * .38; b.s.position.set(x, Math.sin(a) * env, Math.cos(a) * env); b.s.material.opacity = s2 * .85; }
    // 3 · measurement: a shock ring and a flash; dust is blown outwards
    const m = seg(5.3, 6.4); this.shock.visible = t > 5.3 && t < 6.6; this.shock.scale.setScalar(.5 + m * 14); this.shock.material.opacity = .9 * (1 - m); this.shock.rotation.x = Math.PI / 2 - .2;
    this.flashS.material.opacity = t > 5.3 ? Math.max(0, .75 - (t - 5.3) * 2.4) : 0;
    const p = this.dust.geometry.attributes.position, push = t > 5.3 ? Math.pow(seg(5.3, 7.2), .6) * 9 : 0, fade = seg(0, .8) * (1 - seg(6.3, 7.2));
    for (let i = 0; i < p.count; i++) { const bx = this.base[i * 3], by = this.base[i * 3 + 1], bz = this.base[i * 3 + 2], r = Math.hypot(bx, bz), a = Math.atan2(bz, bx) + t * .05 * (8 / r); const rr = r + push; p.array[i * 3] = rr * Math.cos(a); p.array[i * 3 + 1] = by + Math.sin(t + i) * .05; p.array[i * 3 + 2] = rr * Math.sin(a); }
    p.needsUpdate = true; this.dust.material.opacity = .8 * fade;
  }
}

/* ================================================================== NETWORK: the real-life problem (a factory digital twin: IoT gateways + interference links) in 3D
 * Each gateway is one qubit. Its colour is its radio channel (0 = channel A, 1 = channel B, null = undecided / superposition).
 * A link between two gateways is interference: it turns green when the two gateways are on different channels (the link is "cut").
 */
const BAND = [C.psi, C.ent];
class Net extends View {
  constructor(el, o = {}) {
    super(el, { pitch: .78, dist: 10, sway: .05, rim: C.psi, ...o });
    this.root = new THREE.Group(); this.scene.add(this.root); this.tw = []; this.ln = []; this.sig = '';
  }
  build(G) {
    disposeTree(this.root); this.root.clear(); this.tw = []; this.ln = []; this.picks = [];
    const P = p => new THREE.Vector3(p[0], 0, p[1]);
    const xs = G.nodes.map(n => n.pos[0]), zs = G.nodes.map(n => n.pos[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2, w = Math.max(...xs) - Math.min(...xs) + 3, d = Math.max(...zs) - Math.min(...zs) + 3;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, .2, d), new THREE.MeshStandardMaterial({ color: '#0f0c26', roughness: .7, metalness: .3, emissive: col('#090720') }));
    plate.position.set(cx, -.12, cz); this.root.add(plate);
    const gr = floorGrid(w - .2, d - .2, '#2e2862', .4); gr.position.set(cx, -.01, cz); this.root.add(gr);
    // factory floor context: a conveyor line through the machine cells, safety lanes, and a machine housing under every gateway
    const conv = new THREE.MeshStandardMaterial({ color: '#2a2450', roughness: .5, metalness: .6, emissive: col('#120e30') });
    const ord = G.nodes.map((n, i) => i).sort((a, b) => G.nodes[a].pos[0] - G.nodes[b].pos[0]);
    for (let k = 0; k + 1 < ord.length; k++) {
      const a = P(G.nodes[ord[k]].pos), b = P(G.nodes[ord[k + 1]].pos), L = a.distanceTo(b);
      const belt = new THREE.Mesh(G3('belt', () => new THREE.BoxGeometry(1, .08, .22)), conv); belt.scale.x = L; belt.position.copy(a).add(b).multiplyScalar(.5).setY(.04); belt.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x); this.root.add(belt);
    }
    [-1, 1].forEach(sd => { const lane = new THREE.Mesh(new THREE.PlaneGeometry(w - .6, .06), basic('#ffc94d', .35)); lane.rotation.x = -Math.PI / 2; lane.position.set(cx, .005, cz + sd * (d / 2 - .35)); this.root.add(lane); });
    const hm = new THREE.MeshStandardMaterial({ color: '#3a3470', roughness: .45, metalness: .55, emissive: col('#15103a') });
    G.nodes.forEach(n => { const m = new THREE.Mesh(G3('mach', () => new THREE.BoxGeometry(.9, .5, .7).translate(0, .25, 0)), hm); m.position.copy(P(n.pos)); this.root.add(m); });
    G.edges.forEach(([a, b, wgt]) => {
      const pa = P(G.nodes[a].pos).setY(1.55), pb = P(G.nodes[b].pos).setY(1.55), mid = pa.clone().add(pb).multiplyScalar(.5); mid.y += .35 + pa.distanceTo(pb) * .12;
      const curve = new THREE.QuadraticBezierCurve3(pa, mid, pb);
      const m = basic(C.err, .9); const t = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, .025 + wgt * .018, 8, false), m); this.root.add(t);
      const lb = label(String(wgt), { color: C.ink, h: .28, size: 40, weight: 800, bg: 'rgba(12,10,30,.85)', border: '#5a5290' }); lb.position.copy(curve.getPoint(.5)).add(new THREE.Vector3(0, .25, 0)); this.root.add(lb);
      const beads = [0, 1, 2].map(() => { const g = glow(C.err, .3, .9); this.root.add(g); return g; });
      this.ln.push({ a, b, wgt, m, curve, beads, lb });
    });
    G.nodes.forEach((n, i) => {
      const g = new THREE.Group(); g.position.copy(P(n.pos)); this.root.add(g);
      const mastM = new THREE.MeshStandardMaterial({ color: '#cfc9ff', metalness: .8, roughness: .3 });
      const mast = new THREE.Mesh(G3('mast', () => new THREE.CylinderGeometry(.04, .1, 1.4, 8).translate(0, .7, 0)), mastM); g.add(mast);
      const base = new THREE.Mesh(G3('mbase', () => new THREE.CylinderGeometry(.32, .36, .12, 24)), new THREE.MeshStandardMaterial({ color: '#2c2558', metalness: .8, roughness: .3 })); base.position.y = .56; g.add(base);
      const headM = new THREE.MeshStandardMaterial({ color: '#222', emissive: col('#ffffff'), emissiveIntensity: .9, roughness: .3 });
      const head = new THREE.Mesh(G3('mhead', () => new THREE.SphereGeometry(.2, 20, 14)), headM); head.position.y = 1.55; g.add(head);
      const rings = [0, 1].map(k => { const r = new THREE.Mesh(G3('wave', () => new THREE.TorusGeometry(.4, .018, 6, 40)), basic('#ffffff', .6, true)); r.rotation.x = -Math.PI / 2; r.position.y = 1.55; g.add(r); return r; });
      const h = glow('#ffffff', 1.4, .5); h.position.y = 1.55; g.add(h);
      const nm = label(n.name, { color: C.ink, h: .3, size: 40, weight: 700 }); nm.position.y = 2.15; g.add(nm);
      const q = label('q' + i, { color: C.mut, h: .24, size: 36 }); q.position.y = 2.48; g.add(q);
      const bl = label(' ', { color: C.ink, h: .24, size: 36, weight: 700 }); bl.position.set(0, .3, .7); g.add(bl);
      const hit = new THREE.Mesh(new THREE.CylinderGeometry(.5, .5, 2.2, 8), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 1.1; g.add(hit);
      hit.userData.onPick = () => this.onTower && this.onTower(i); this.picks.push(hit);
      this.tw.push({ g, headM, h, rings, bl, cur: col('#ffffff'), want: col('#ffffff'), band: null });
    });
    this.fit(new THREE.Vector3(cx, .9, cz + .3), w, d * .75 + 1.6, 0, .78, 1.0, true);
  }
  /** G: {nodes:[{name,pos:[x,z]}], edges:[[a,b,w]]} · bands: [0|1|null] · o: {onTower} */
  set(G, bands, o = {}) {
    const sig = JSON.stringify(G); if (sig !== this.sig) { this.sig = sig; this.build(G); }
    this.onTower = o.onTower || null;
    this.tw.forEach((t, i) => {
      const b = bands ? bands[i] : null; t.band = b; t.want = col(b == null ? '#ffffff' : BAND[b]);
      setLabel(t.bl, b == null ? 'channel ?' : b ? 'channel B' : 'channel A', { color: b == null ? C.mut : BAND[b], h: .24, size: 36, weight: 700 });
    });
    this.ln.forEach(l => { const bA = bands ? bands[l.a] : null, bB = bands ? bands[l.b] : null; l.state = bA == null || bB == null ? 'u' : bA !== bB ? 'cut' : 'bad'; });
  }
  update(dt, t) {
    const s = 1 - Math.pow(.003, dt);
    this.tw.forEach((w, i) => {
      if (w.band == null) w.want.setHSL(((t * .15 + i * .2) % 1), .7, .75);
      w.cur.lerp(w.want, s); w.headM.emissive.copy(w.cur); w.h.material.color.copy(w.cur);
      w.rings.forEach((r, k) => { const u = ((t * .6 + k * .5 + i * .13) % 1); r.scale.setScalar(.6 + u * 2.2); r.material.opacity = .55 * (1 - u); r.material.color.copy(w.cur); });
    });
    this.ln.forEach((l, j) => {
      const c = l.state == 'cut' ? C.ok : l.state == 'bad' ? C.err : '#9d93d8';
      l.m.color.lerp(col(c), s); l.m.opacity = l.state == 'bad' ? .6 + Math.sin(t * 8 + j) * .35 : .85;
      l.beads.forEach((b, k) => { b.material.color.copy(l.m.color); b.position.copy(l.curve.getPoint(((t * (l.state == 'bad' ? .9 : .35)) + k / 3 + j * .07) % 1)); b.material.opacity = l.state == 'cut' ? .5 : .95; });
    });
  }
}

/* ================================================================== LANDSCAPE: the expected cut over the two QAOA angles, with the optimizer's path */
class Land extends View {
  constructor(el, o = {}) { super(el, { pitch: .62, yaw: -.55, dist: 11, sway: .06, ...o }); this.root = new THREE.Group(); this.scene.add(this.root); }
  /** grid: rows over β, cols over γ, values = expected cut · lo/hi: colour range · path: [[gi, bj, val]] in grid units · best index */
  set(L) {
    disposeTree(this.root); this.root.clear();
    const NXc = L.grid[0].length, NYc = L.grid.length, W = 6, D = 4, H = 2.6, lo = L.lo, hi = L.hi;
    const X = i => (i / (NXc - 1) - .5) * W, Z = j => (.5 - j / (NYc - 1)) * D, Y = v => (v - lo) / (hi - lo) * H;
    const g = new THREE.PlaneGeometry(W, D, NXc - 1, NYc - 1), pos = g.attributes.position, colr = [];
    for (let j = 0; j < NYc; j++) for (let i = 0; i < NXc; i++) {
      const k = j * NXc + i, v = L.grid[NYc - 1 - j][i], u = clamp((v - lo) / (hi - lo));
      pos.setXYZ(k, X(i), Y(v), Z(NYc - 1 - j));
      const c = new THREE.Color().setHSL(.72 - u * .5, .85, .3 + u * .3); colr.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); g.computeVertexNormals();
    this.root.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .45, metalness: .1, emissive: col('#ffffff'), emissiveIntensity: .1, transparent: true, opacity: .88 })));
    this.root.add(new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: .07 })));
    const fl = floorGrid(W, D, '#2a2550', .5); fl.position.y = -.02; this.root.add(fl);
    const t1 = label('γ · cost angle →', { color: C.ink, h: .26, size: 40 }); t1.position.set(0, -.3, D / 2 + .55); this.root.add(t1);
    const t2 = label('β · mixer angle →', { color: C.ink, h: .26, size: 40 }); t2.position.set(-W / 2 - 1, -.2, 0); this.root.add(t2);
    const t3 = label('expected cut ↑', { color: C.ink, h: .26, size: 40 }); t3.position.set(-W / 2 - .3, H + .4, -D / 2); this.root.add(t3);
    const stem = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-W / 2, 0, -D / 2), new THREE.Vector3(-W / 2, H, -D / 2)]), new THREE.LineBasicMaterial({ color: col(C.mut) })); this.root.add(stem);
    [lo, (lo + hi) / 2, hi].forEach(v => { const l = label(v.toFixed(1), { color: C.mut, h: .2, size: 34 }); l.position.set(-W / 2 - .35, Y(v), -D / 2); this.root.add(l); });
    // the optimizer path
    const pts = (L.path || []).map(([i, j, v]) => new THREE.Vector3(X(i), Y(v) + .08, Z(j)));
    if (pts.length > 1) {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), pts.length * 8, .04, 8, false), basic('#ffffff'));
      const cnt = tube.geometry.index.count; tube.geometry.setDrawRange(0, 0); this.root.add(tube);
      const dots = pts.map((p, k) => { const d = new THREE.Mesh(G3('ldot', () => new THREE.SphereGeometry(.08, 12, 8)), basic(k == 0 ? C.amp : '#ffffff')); d.position.copy(p); d.scale.setScalar(.01); this.root.add(d); return d; });
      const st = label('start', { color: C.amp, h: .22, size: 36 }); st.position.copy(pts[0]).add(new THREE.Vector3(0, .35, 0)); this.root.add(st);
      const end = pts[pts.length - 1], beacon = beam(end.clone(), end.clone().add(new THREE.Vector3(0, 1.4, 0)), .03, basic(C.ok, .9)); beacon.scale.y = .001; this.root.add(beacon);
      const bl = label(L.bestText || 'best', { color: C.ok, h: .26, size: 40, weight: 700, bg: 'rgba(8,24,16,.85)', border: C.ok }); bl.position.copy(end).add(new THREE.Vector3(0, 1.65, 0)); bl.material.opacity = 0; this.root.add(bl);
      this.anim(1800, k => { tube.geometry.setDrawRange(0, Math.floor(cnt * k / 6) * 6); dots.forEach((d, q) => { if (q / (dots.length - 1) <= k + .001) d.scale.setScalar(1); }); }, t => t, 300)
        .then(() => this.anim(500, k => { beacon.scale.y = Math.max(.001, 1.4 * k); beacon.position.y = end.y + .7 * k; bl.material.opacity = k; }, back));
    }
    this.fit(new THREE.Vector3(0, 1.1, .2), W + 2, D + 2.2, -.55, .62, 1.02, true);
  }
}

/* ================================================================== public API (window.Q3) */
const make = Cls => (el, o) => supported() ? new Cls(el, o) : null;
export const ok = () => supported();
export const circuit = make(Circuit), chip = make(Chip), loop = make(Loop), bars = make(Bars), blochRow = make(BlochRow),
  blochLab = make(BlochLab), ent = make(EntLab), net = make(Net), land = make(Land), noise = make(NoiseSurf), mit = make(Mit), hero = make(Hero), intro = make(Intro);
export function block(v) { BLOCK = v || null; }
export { blochVectors, phaseColor };
/** realistic chip-package view (src/chipview.js); same set()/pulse() interface as chip() */
export { chipTwin };
export function phaseCss(ph) { return '#' + phaseColor(ph).getHexString(); }
