import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { CSS2DRenderer, CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
const C = {
  core: 0x38E1FF, shell: 0xBFD6FF, ring: 0x8B5CF6, pad: 0xE7B65C, wire: 0x1C3A7A, flow: 0x38E1FF,
  good: 0x34F5B0, bad: 0xFF4D6D, amber: 0xFFB547, pulse: 0xA78BFA, trace: 0x2B6BFF, board: 0x0A0F30, unknown: 0x5B6390,
};

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const arcPoint = (a, b, t, h) => { const p = new THREE.Vector3().lerpVectors(a, b, t); p.y += Math.sin(Math.PI * t) * h; return p; };
function label(text, cls) { const el = document.createElement("div"); el.className = cls; el.textContent = text; const o = new CSS2DObject(el); o.userData.text = text; return o; }
function softDot() { const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"); const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.35, "rgba(255,255,255,.55)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; }
const DOT = softDot();
let RENDERER = null;
const QR = 0.34, LBL_Y = 0.92;
const TOP = -0.40;                       // die surface height
const angDist = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const v2 = (x, z) => ({ x, z });
const along = (p, ang, d) => v2(p.x + Math.cos(ang) * d, p.z + Math.sin(ang) * d);
function meander(start, ang, len, amp, k) {          // square serpentine, perpendicular to ang
  const out = [], nx = -Math.sin(ang), nz = Math.cos(ang);
  for (let i = 0; i < k; i++) {
    const sg = i % 2 ? -1 : 1, a0 = along(start, ang, (len * i) / k), a1 = along(start, ang, (len * (i + 1)) / k);
    out.push(v2(a0.x + nx * amp * sg, a0.z + nz * amp * sg), v2(a1.x + nx * amp * sg, a1.z + nz * amp * sg));
  }
  out.push(along(start, ang, len)); return out;
}
function makeChip(def, P, edges, size, center) {
  const kind = def.chip.kind || "line", flat = kind === "line";
  const W = size.x + 3.4, D = size.z + (flat ? 5.0 : 3.6);
  const cz = center.z - (flat ? 0.9 : 0.3), x0 = center.x - W / 2, z0 = cz - D / 2, x1 = x0 + W, z1 = z0 + D;
  const s = Math.min(2048 / Math.max(W, D), 280), cw = Math.round(W * s), chh = Math.round(D * s);
  const cv = document.createElement("canvas"); cv.width = cw; cv.height = chh; const g = cv.getContext("2d");
  const X = (x) => (x - x0) * s, Z = (z) => (z - z0) * s;
  const METAL = "#93A7C9", SUB = "#0C0F27";
  const CW = 0.045, GAP = 0.03;
  const group = new THREE.Group(), paths = {}, pads = [];

  // --- geometry of every line on the die
  const qs = P.map((p) => v2(p.x, p.z));
  const nbrAng = qs.map((q, i) => edges.filter((e) => e.includes(i)).map(([a, b]) => { const o = qs[a === i ? b : a]; return Math.atan2(o.z - q.z, o.x - q.x); }));
  const cands = [...Array(36)].map((_, k) => (k * Math.PI) / 18);
  const lines = [];   // {pts, open:bool}
  const crossRot = nbrAng.map((angs) => (angs.length ? angs[0] : 0));
  // couplers (bus resonators)
  for (const [a, b] of edges) {
    const A = qs[a], B = qs[b], ang = Math.atan2(B.z - A.z, B.x - A.x), L = Math.hypot(B.x - A.x, B.z - A.z);
    const st = along(A, ang, 0.31), en = along(A, ang, L - 0.31), inner = L - 0.62;
    let pts = [st];
    if (kind !== "full" && inner > 0.9) { const m = Math.min(inner * 0.55, 1.1), k = Math.max(4, Math.round(m / 0.14)); const s1 = along(st, ang, (inner - m) / 2); pts.push(s1, ...meander(s1, ang, m, 0.15, k)); }
    pts.push(en); lines.push({ pts });
    paths[`${Math.min(a, b)}-${Math.max(a, b)}`] = (a < b ? pts : [...pts].reverse()).map((p) => new THREE.Vector3(p.x, TOP + 0.016, p.z));
  }
  const edgeN = (p) => { const d = [[p.x - x0, Math.PI], [x1 - p.x, 0], [p.z - z0, -Math.PI / 2], [z1 - p.z, Math.PI / 2]].sort((a, b) => a[0] - b[0])[0]; return d[1]; };
  const edgeGap = (p) => Math.min(p.x - x0, x1 - p.x, p.z - z0, z1 - p.z);
  const stubs = [];
  const toEdge = (p, ang) => {
    const m = 0.34, dx = Math.cos(ang), dz = Math.sin(ang); let t = 1e9;
    if (dx > 1e-6) t = Math.min(t, (x1 - m - p.x) / dx); if (dx < -1e-6) t = Math.min(t, (x0 + m - p.x) / dx);
    if (dz > 1e-6) t = Math.min(t, (z1 - m - p.z) / dz); if (dz < -1e-6) t = Math.min(t, (z0 + m - p.z) / dz);
    return along(p, ang, t);
  };
  qs.forEach((q, i) => {
    const v = { x: q.x - center.x, z: q.z - center.z }, hasOut = flat || Math.hypot(v.x, v.z) > 0.3;
    const out = flat ? Math.PI / 2 : Math.atan2(v.z, v.x);
    const score = (c, avoid, pref, w) => Math.min(1.05, ...avoid.map((a) => angDist(c, a))) + (hasOut || pref !== out ? w * Math.cos(c - pref) : 0);
    const rA = cands.reduce((best, c) => (score(c, nbrAng[i], out, 0.35) > score(best, nbrAng[i], out, 0.35) ? c : best), cands[0]);
    const dA = cands.reduce((best, c) => (score(c, [...nbrAng[i], rA], flat ? rA + Math.PI : rA + 0.85, 0.25) > score(best, [...nbrAng[i], rA], flat ? rA + Math.PI : rA + 0.85, 0.25) ? c : best), cands[0]);
    // readout resonator: meander then out to a bond pad
    const r0 = along(q, rA, 0.3), r1 = along(q, rA, 0.52), rm = meander(r1, rA, 0.5, 0.12, 6), rEnd = toEdge(r1, rA);
    if (edgeGap(r1) < 2.3) { lines.push({ pts: [r0, r1, ...rm, rEnd] }); pads.push({ p: rEnd, ang: edgeN(rEnd) }); }
    else { const e = rm[rm.length - 1]; lines.push({ pts: [r0, r1, ...rm] }); stubs.push({ p: e, ang: rA }); }
    // XY drive line: capacitively coupled (stops short of the pocket)
    const d0 = along(q, dA, 0.5), dEnd = toEdge(d0, dA);
    if (edgeGap(d0) < 2.3) { lines.push({ pts: [d0, dEnd] }); pads.push({ p: dEnd, ang: edgeN(dEnd) }); }
    else { const e = along(d0, dA, 0.75); lines.push({ pts: [d0, e] }); stubs.push({ p: e, ang: dA }); }
  });

  // --- paint the die
  g.fillStyle = METAL; g.fillRect(0, 0, cw, chh);
  g.fillStyle = SUB; // flux-trapping holes
  const hs = 0.13 * s, hr = Math.max(1.2, 0.011 * s);
  for (let y = hs / 2; y < chh; y += hs) for (let x = hs / 2; x < cw; x += hs) { g.beginPath(); g.arc(x, y, hr, 0, 7); g.fill(); }
  g.strokeStyle = SUB; g.lineWidth = 0.07 * s; g.strokeRect(0, 0, cw, chh);  // dicing street
  g.lineCap = "round"; g.lineJoin = "round";
  const poly = (pts, w, col) => { g.strokeStyle = col; g.lineWidth = w * s; g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(X(p.x), Z(p.z)) : g.moveTo(X(p.x), Z(p.z)))); g.stroke(); };
  const rrect = (cx, cz2, w, hgt, r, ang, col) => { g.save(); g.translate(X(cx), Z(cz2)); g.rotate(ang); g.fillStyle = col; g.beginPath(); g.roundRect(-w * s / 2, -hgt * s / 2, w * s, hgt * s, r * s); g.fill(); g.restore(); };
  // gaps (etched substrate)
  qs.forEach((q, i) => rrect(q.x, q.z, 0.86, 0.86, 0.12, crossRot[i], SUB));
  lines.forEach((l) => poly(l.pts, CW + 2 * GAP, SUB));
  pads.forEach(({ p, ang }) => rrect(p.x, p.z, 0.34, 0.3, 0.03, ang, SUB));
  // metal
  lines.forEach((l) => poly(l.pts, CW, METAL));
  pads.forEach(({ p, ang }) => rrect(p.x, p.z, 0.26, 0.22, 0.02, ang, METAL));
  stubs.forEach(({ p, ang }) => rrect(p.x, p.z, 0.2, 0.2, 0.02, ang, METAL));
  qs.forEach((q, i) => { for (const k of [0, 1]) rrect(q.x, q.z, 0.56, 0.075, 0.035, crossRot[i] + (k * Math.PI) / 2, METAL); });
  // markings: chip ID and alignment crosses
  g.fillStyle = SUB; g.font = `600 ${0.13 * s}px ui-monospace, Menlo, monospace`; g.textBaseline = "top";
  g.fillText(`ACL-Q${def.chip.n} · ${kind.toUpperCase()} · SIM`, X(x0 + 0.2), Z(z0 + 0.16));
  for (const [ax, az] of [[x0 + 0.2, z1 - 0.2], [x1 - 0.2, z1 - 0.2], [x1 - 0.2, z0 + 0.2]]) { rrect(ax, az, 0.16, 0.025, 0, 0, SUB); rrect(ax, az, 0.025, 0.16, 0, 0, SUB); }

  // metalness/roughness map from the paint: metal = shiny, substrate = matte
  const mr = document.createElement("canvas"); mr.width = cw; mr.height = chh; const mg = mr.getContext("2d");
  const src = g.getImageData(0, 0, cw, chh), dst = mg.createImageData(cw, chh);
  for (let k = 0; k < src.data.length; k += 4) { const metal = src.data[k] > 90; dst.data[k + 1] = metal ? 80 : 205; dst.data[k + 2] = metal ? 235 : 0; dst.data[k + 3] = 255; }
  mg.putImageData(dst, 0, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = RENDERER.capabilities.getMaxAnisotropy();
  const mrt = new THREE.CanvasTexture(mr); mrt.anisotropy = tex.anisotropy;
  const top = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: tex, metalnessMap: mrt, roughnessMap: mrt, metalness: 1, roughness: 1, envMapIntensity: 0.16 }));  // three r163+ RoomEnvironment is brighter: 0.5 washed the die out
  top.rotation.x = -Math.PI / 2; top.position.set(center.x, TOP, cz); group.add(top);
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, 0.06, D), new THREE.MeshStandardMaterial({ color: 0x23283F, roughness: 0.6, metalness: 0.3 }));
  body.position.set(center.x, TOP - 0.031, cz); group.add(body);

  // --- package: gold-plated copper sample holder, PCB launcher frame, coax ports, dilution-fridge stages
  const PAD = 1.0, PW = W + 2 * PAD, PD = D + 2 * PAD, PTOP = TOP - 0.08, SLAB = 0.26, FY = PTOP + 0.045;
  const goldM = new THREE.MeshStandardMaterial({ color: 0xC99A3E, metalness: 1, roughness: 0.34, envMapIntensity: 0.95 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x0B1030, roughness: 0.6, metalness: 0.15 });
  const silverM = new THREE.MeshStandardMaterial({ color: 0xC9D4E8, metalness: 1, roughness: 0.28, envMapIntensity: 1 });
  const box = (w, hh, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), m); o.position.set(x, y, z); group.add(o); return o; };
  box(PW, SLAB, PD, goldM, center.x, PTOP - SLAB / 2, cz);
  const rim = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(PW, SLAB, PD)), new THREE.LineBasicMaterial({ color: 0xFFE2A0, transparent: true, opacity: 0.35 }));
  rim.position.set(center.x, PTOP - SLAB / 2, cz); group.add(rim);
  const sy = PTOP + 0.015;                                  // dark PCB launcher frame around the die
  box(W + 1.5, 0.03, 0.62, darkM, center.x, sy, z0 - 0.42); box(W + 1.5, 0.03, 0.62, darkM, center.x, sy, z1 + 0.42);
  box(0.62, 0.03, D + 0.1, darkM, x0 - 0.42, sy, cz); box(0.62, 0.03, D + 0.1, darkM, x1 + 0.42, sy, cz);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {      // corner screws
    const sc = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.07, 6), new THREE.MeshStandardMaterial({ color: 0x8C6A24, metalness: 1, roughness: 0.4 }));
    sc.position.set(center.x + sx * (PW / 2 - 0.3), PTOP + 0.03, cz + sz * (PD / 2 - 0.3)); group.add(sc); }
  const gold = goldM, bondMat = new THREE.LineBasicMaterial({ color: 0xE9EDF8, transparent: true, opacity: 0.9 });
  const fingerGeo = new THREE.BoxGeometry(0.2, 0.02, 0.12), ports = [];
  const bond = (from, nrm, tan, nWires, port) => {
    const land = new THREE.Vector3(nrm.x ? (nrm.x > 0 ? x1 : x0) + nrm.x * 0.42 : from.x, FY, nrm.z ? (nrm.z > 0 ? z1 : z0) + nrm.z * 0.42 : from.z);
    const f = new THREE.Mesh(fingerGeo, gold); f.position.copy(land); f.rotation.y = nrm.x ? Math.PI / 2 : 0; group.add(f);
    for (let w = 0; w < nWires; w++) {
      const o = (w - (nWires - 1) / 2) * 0.05, a = new THREE.Vector3(from.x + tan.x * o, TOP + 0.005, from.z + tan.z * o), b = land.clone().add(new THREE.Vector3(tan.x * o, 0, tan.z * o));
      const c = a.clone().lerp(b, 0.35); c.y = TOP + 0.32;
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(a, c, b).getPoints(20)), bondMat)); }
    if (port && (nrm.x || nrm.z < 0)) ports.push({ x: nrm.x ? center.x + nrm.x * PW / 2 : land.x, z: nrm.x ? land.z : cz - PD / 2, nx: nrm.x, nz: nrm.z });
  };
  const edgeOf = (p) => { const d = [[p.x - x0, -1, 0], [x1 - p.x, 1, 0], [p.z - z0, 0, -1], [z1 - p.z, 0, 1]].sort((a, b) => a[0] - b[0])[0]; return { x: d[1], z: d[2] }; };
  pads.forEach(({ p }) => { const n = edgeOf(p); bond(v2(p.x + n.x * 0.1, p.z + n.z * 0.1), n, { x: Math.abs(n.z), z: Math.abs(n.x) }, 2, true); });
  const near = (x, z) => pads.some(({ p }) => Math.hypot(p.x - x, p.z - z) < 0.5);
  for (let x = x0 + 0.35; x < x1 - 0.2; x += 0.55) for (const [z, nz] of [[z0 + 0.12, -1], [z1 - 0.12, 1]]) if (!near(x, z)) bond(v2(x, z), { x: 0, z: nz }, { x: 1, z: 0 }, 1);
  for (let z = z0 + 0.35; z < z1 - 0.2; z += 0.55) for (const [x, nx] of [[x0 + 0.12, -1], [x1 - 0.12, 1]]) if (!near(x, z)) bond(v2(x, z), { x: nx, z: 0 }, { x: 0, z: 1 }, 1);

  // mixing-chamber plate (the cold stage the holder is bolted to), with engraved rings and a bolt circle
  const R0 = Math.hypot(PW, PD) / 2 + 1.7, ptex = (rings, bolts) => {
    const c = document.createElement("canvas"); c.width = c.height = 1024; const g2 = c.getContext("2d");
    g2.fillStyle = "#7B5E27"; g2.fillRect(0, 0, 1024, 1024); g2.strokeStyle = "rgba(20,12,2,.6)"; g2.lineWidth = 2.5;
    rings.forEach((f) => { g2.beginPath(); g2.arc(512, 512, f * 500, 0, 7); g2.stroke(); });
    g2.fillStyle = "rgba(50,30,4,.75)"; for (let i = 0; i < bolts; i++) { const a2 = (i / bolts) * 6.2832; g2.beginPath(); g2.arc(512 + Math.cos(a2) * 455, 512 + Math.sin(a2) * 455, 8, 0, 7); g2.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(R0, R0, 0.26, 96), [new THREE.MeshStandardMaterial({ color: 0x8A6A2E, metalness: 1, roughness: 0.4 }),
    new THREE.MeshStandardMaterial({ map: ptex([0.2, 0.42, 0.68, 0.84, 0.97], 24), metalness: 1, roughness: 0.5, envMapIntensity: 0.55 }), new THREE.MeshStandardMaterial({ color: 0x6E5220, metalness: 1, roughness: 0.5 })]);
  plate.position.set(center.x, PTOP - SLAB - 0.13, cz); group.add(plate);
  const edgeGlow = new THREE.Mesh(new THREE.TorusGeometry(R0, 0.035, 8, 160), new THREE.MeshBasicMaterial({ color: 0x4CC9FF, transparent: true, opacity: 0.75 }));
  edgeGlow.rotation.x = Math.PI / 2; edgeGlow.position.set(center.x, PTOP - SLAB - 0.01, cz); group.add(edgeGlow);
  const mc = label("MIXING CHAMBER · 10 mK", "pl"); mc.position.set(center.x, PTOP + 0.02, cz + PD / 2 - 0.32);  // front edge of the gold holder: inside the frame at every panel size group.add(mc);

  // dilution-fridge hardware: three rear support rods standing on the plate, annular gold stages above, coax lines clamped to the rods
  const FZ = cz, tiers = [[10.5, R0 * 0.95], [13.6, R0 * 0.8], [16.7, R0 * 0.65], [19.8, R0 * 0.5]];
  const steelM = new THREE.MeshStandardMaterial({ color: 0x2A2F3F, metalness: 1, roughness: 0.38, envMapIntensity: 0.9 });
  const rodAng = [-Math.PI / 2 - 0.95, -Math.PI / 2, -Math.PI / 2 + 0.95], RR = R0 * 0.84, rods = rodAng.map((a2) => ({ x: center.x + Math.cos(a2) * RR, z: FZ + Math.sin(a2) * RR, a: a2 }));
  const stages = [];
  tiers.forEach(([ty, r], i) => {                            // annular stage plates (big hole, so the chip stays visible from above)
    const sh = new THREE.Shape(); sh.absarc(0, 0, r, 0, Math.PI * 2, false); const hole = new THREE.Path(); hole.absarc(0, 0, r * 0.78, 0, Math.PI * 2, true); sh.holes.push(hole);
    const d = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.14, bevelEnabled: false, curveSegments: 64 }), goldM);
    d.rotation.x = -Math.PI / 2; d.position.set(center.x, TOP + ty - 0.07, FZ); group.add(d); stages.push(d); });
  const topY = TOP + tiers[tiers.length - 1][0], baseY = plate.position.y + 0.13;
  rods.forEach((r) => {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, topY - baseY, 14), goldM); rod.position.set(r.x, (topY + baseY) / 2, r.z); group.add(rod);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.16, 6), goldM); collar.position.set(r.x, baseY + 0.08, r.z); group.add(collar);       // base flange bolted to the plate
    const nutm = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 6), silverM); nutm.position.set(r.x, baseY + 0.19, r.z); group.add(nutm);
    for (const [ty] of tiers) { const cl2 = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.12, 14), silverM); cl2.position.set(r.x, TOP + ty, r.z); group.add(cl2); } });
  const out = new THREE.Vector3();                           // coax lines: SMA port -> rod clamp -> up the rod
  ports.forEach((pt, i) => {
    out.set(pt.nx, 0, pt.nz); const dirv = out.clone(), tip = new THREE.Vector3(pt.x + dirv.x * 0.42, PTOP + 0.2, pt.z + dirv.z * 0.42);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.5, 16), goldM); body.rotation.set(dirv.z ? Math.PI / 2 : 0, 0, dirv.x ? Math.PI / 2 : 0);
    body.position.set(pt.x + dirv.x * 0.2, PTOP + 0.2, pt.z + dirv.z * 0.2); group.add(body);
    { const bh = SLAB + 0.2, bw = 0.42, bl = 0.62, blk = new THREE.Mesh(new THREE.BoxGeometry(dirv.x ? bl : bw, bh, dirv.x ? bw : bl), goldM);   // bracket: plate -> connector, bolted to the holder wall
      blk.position.set(pt.x + dirv.x * (bl / 2 - 0.02), PTOP - SLAB + bh / 2 - 0.0, pt.z + dirv.z * (bl / 2 - 0.02)); group.add(blk);
      const fl = new THREE.Mesh(new THREE.BoxGeometry(dirv.x ? 0.06 : 0.6, 0.6, dirv.x ? 0.6 : 0.06), silverM); fl.position.set(pt.x + dirv.x * 0.03, PTOP + 0.2, pt.z + dirv.z * 0.03); group.add(fl); }
    const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 6), silverM); nut.rotation.copy(body.rotation); nut.position.set(pt.x + dirv.x * 0.05, PTOP + 0.2, pt.z + dirv.z * 0.05); group.add(nut);
    // route to the nearest rod; each line gets its own slot around the rod so lines never intersect
    let best = rods[0], bd = 1e9; rods.forEach((r) => { const dd = Math.hypot(r.x - tip.x, r.z - tip.z); if (dd < bd) { bd = dd; best = r; } });
    const slot = ports.filter((q, k) => k < i && Math.hypot(q.x - pt.x, q.z - pt.z) < 1e9).length % 5, sa = best.a + Math.PI + (slot - 2) * 0.55;
    const att = new THREE.Vector3(best.x + Math.cos(sa) * 0.16, PTOP + 1.3 + slot * 0.22, best.z + Math.sin(sa) * 0.16);
    const mid1 = tip.clone().add(dirv.clone().multiplyScalar(0.55)).add(new THREE.Vector3(0, 0.45, 0));
    const mid2 = tip.clone().lerp(att, 0.62); mid2.y = att.y - 0.35;
    const cab = i % 2 ? silverM : goldM;
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([tip, mid1, mid2, att], false, "catmullrom", 0.5), 64, 0.042, 8), cab));
    const ferr = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.16, 12), goldM); ferr.position.copy(tip).addScaledVector(dirv, 0.02); ferr.rotation.copy(body.rotation); group.add(ferr);
    const topC = new THREE.Vector3(att.x, TOP + tiers[0][0] - 0.1, att.z);
    const vc = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, topC.y - att.y, 8), cab); vc.position.set(att.x, (topC.y + att.y) / 2, att.z); group.add(vc);
    const ay = att.y + 1.15 + slot * 0.18, atn = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.46, 14), steelM); atn.position.set(att.x, ay, att.z); group.add(atn);  // inline attenuator
    for (const dy of [-0.2, 0.2]) { const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.05, 14), goldM); ring.position.set(att.x, ay + dy, att.z); group.add(ring); }
    for (const cyy of [att.y + 0.04, att.y + 2.4]) { const cb = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.2), silverM); cb.position.set((att.x + best.x) / 2, cyy, (att.z + best.z) / 2); cb.lookAt(best.x, cyy, best.z); group.add(cb); } });

  // cold mist hugging the plate
  const MN = 40, mistG = new THREE.BufferGeometry(), mp = new Float32Array(MN * 3); let sd = 11; const rn = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < MN; i++) { const rr = Math.sqrt(rn()) * R0 * 0.95, aa = rn() * 6.2832; mp[i * 3] = center.x + Math.cos(aa) * rr; mp[i * 3 + 1] = PTOP + 0.05 + rn() * 1.3; mp[i * 3 + 2] = cz + Math.sin(aa) * rr; }
  mistG.setAttribute("position", new THREE.BufferAttribute(mp, 3));
  const mist = new THREE.Points(mistG, new THREE.PointsMaterial({ size: 0.16, map: DOT, color: 0x9FDFFF, transparent: true, opacity: 0.03, depthWrite: false, blending: THREE.AdditiveBlending }));
  group.add(mist);
  return { group, paths, mist, stages, pivot: new THREE.Vector3(center.x, 0, cz) };
}

function makeQubit(p, hidden, colHex) {
  const BASE = colHex ?? C.core;
  const g = new THREE.Group(); g.position.copy(p);
  // glass shell
  const shell = new THREE.Mesh(new THREE.SphereGeometry(QR, 48, 32), new THREE.MeshPhysicalMaterial({
    color: C.shell, roughness: 0.05, metalness: 0, transmission: 0.0, transparent: true, opacity: 0.18,
    clearcoat: 1, clearcoatRoughness: 0.05, iridescence: 0.9, iridescenceIOR: 1.6, envMapIntensity: 1.4, depthWrite: false }));
  g.add(shell);
  // fresnel rim: the sphere glows at its edge and is clear in the middle
  const fres = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide,
    uniforms: { uCol: { value: new THREE.Color(BASE) }, uK: { value: 1.0 } },
    vertexShader: "varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix*vec4(position,1.); vN = normalize(normalMatrix*normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix*mv; }",
    fragmentShader: "uniform vec3 uCol; uniform float uK; varying vec3 vN; varying vec3 vV; void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4); gl_FragColor = vec4(uCol*(0.12 + 1.5*f)*uK, 0.1 + 0.85*f); }" });
  const rimS = new THREE.Mesh(new THREE.SphereGeometry(QR * 1.02, 48, 32), fres); g.add(rimS);
  // Bloch-sphere grid (latitude / longitude lines)
  const grid = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.SphereGeometry(QR * 0.97, 14, 9)), new THREE.LineBasicMaterial({ color: BASE, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending }));
  g.add(grid);
  // state arrow (Bloch vector) on its own pivot so it can precess
  const arrowPivot = new THREE.Group(); g.add(arrowPivot);
  const arrowMat = new THREE.MeshBasicMaterial({ color: BASE });
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, QR * 0.82, 8), arrowMat); shaft.position.y = QR * 0.41; arrowPivot.add(shaft);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.12, 12), arrowMat); tip.position.y = QR * 0.82 + 0.05; arrowPivot.add(tip);
  arrowPivot.rotation.z = 0.7;
  // glowing core
  const coreMat = new THREE.MeshBasicMaterial({ color: BASE });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), coreMat); g.add(core);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: DOT, color: BASE, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending }));
  glow.scale.set(1.5, 1.5, 1); g.add(glow);
  // Bloch-style orbit ring
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.012, 8, 80), new THREE.MeshBasicMaterial({ color: C.ring, transparent: true, opacity: 0.8 }));
  ring.rotation.x = Math.PI / 2.4; g.add(ring);
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.009, 8, 80), new THREE.MeshBasicMaterial({ color: 0xBFEFFF, transparent: true, opacity: 0.55 }));
  ring2.rotation.set(Math.PI / 3, 0, 0.6); g.add(ring2);
  const sat = new THREE.Sprite(new THREE.SpriteMaterial({ map: DOT, color: 0xFFFFFF, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending })); sat.scale.set(0.2, 0.2, 1); g.add(sat);
  const sat2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: DOT, color: C.ring, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending })); sat2.scale.set(0.17, 0.17, 1); g.add(sat2);
  // warning halo
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.03, 12, 80), new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0 }));
  halo.rotation.x = Math.PI / 2; halo.position.y = -0.3; g.add(halo);
  return { group: g, shell, fres, grid, arrowPivot, arrowMat, ring2, sat, sat2, core, coreMat, glow, ring, halo, flash: 0, flashColor: new THREE.Color(C.pulse), base: new THREE.Color(BASE) };
}

function makeWire(pts) {
  const g = new THREE.Group(), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum.at(-1), path = new THREE.CurvePath();
  for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
  const glow = new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(16, pts.length * 6), 0.03, 8, false),
    new THREE.MeshBasicMaterial({ color: C.flow, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending }));
  g.add(glow);
  const N = Math.max(6, Math.round(total * 4)), pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  const pm = new THREE.PointsMaterial({ size: 0.13, map: DOT, color: C.flow, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending });
  g.add(new THREE.Points(pg, pm));
  return { group: g, glow, pts: g.children[1], path: pts, cum, total, N, phase: Math.random(), speed: 0.55 / Math.max(1, total), hot: 0 };
}
const _tmp = new THREE.Vector3();
function sampleWire(w, t) {
  const d = t * w.total; let i = 1; while (i < w.cum.length - 1 && w.cum[i] < d) i++;
  const seg = w.cum[i] - w.cum[i - 1] || 1; return _tmp.lerpVectors(w.path[i - 1], w.path[i], (d - w.cum[i - 1]) / seg);
}
function updateWire(w, time) {
  const arr = w.pts.geometry.attributes.position.array, hot = w.hotNow ?? w.hot;
  for (let i = 0; i < w.N; i++) { const p = sampleWire(w, (i / w.N + w.phase + time * w.speed * (1 + hot * 2.5)) % 1); arr[i * 3] = p.x; arr[i * 3 + 1] = p.y + 0.01; arr[i * 3 + 2] = p.z; }
  w.pts.geometry.attributes.position.needsUpdate = true;
  w.pts.material.color.setHex(w.col); w.glow.material.color.setHex(w.col); w.glow.material.opacity = 0.4 + hot * 0.5;
}

/* ======================================================= the view (same interface as the page's Q3.chip) */
const EN = ["#5ef2ff", "#ff4fd8", "#ffc94d", "#7dffb0", "#9d7bff", "#ff8a5c", "#6ea8ff", "#f5f06a"];
const EDGE = { ok: 0x7dffb0, act: 0xffc94d, sw: 0xff4fd8, path: 0xffc94d };
let STYLED = false;
function injectStyle() {
  if (STYLED) return; STYLED = true;
  const s = document.createElement("style");
  s.textContent = `.cvt .ql{font:700 12px var(--mono,monospace);color:#0A0E2A;background:linear-gradient(180deg,#FFFFFF,#DCE4FF);padding:2px 8px;border-radius:999px;box-shadow:0 2px 10px rgba(94,242,255,.35);white-space:nowrap}
  .cvt .pl{font:600 11px var(--mono,monospace);color:#C9D3F0;letter-spacing:.04em;white-space:nowrap;text-shadow:0 1px 2px #000,0 0 6px rgba(0,0,0,.9)}
  .cvt .tag{font:700 10.5px var(--mono,monospace);color:#fff;background:linear-gradient(90deg,#FF4D6D,#FF7A59);padding:3px 9px;border-radius:999px;box-shadow:0 0 16px rgba(255,77,109,.55);white-space:nowrap}
  .cvt canvas.v3c{position:absolute;inset:0;width:100%;height:100%;display:block}`;
  document.head.appendChild(s);
}
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

class ChipView {
  constructor(el) {
    injectStyle(); this.el = el; el.classList.add("v3", "cvt");
    const r = this.r = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    RENDERER = r; r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.domElement.className = "v3c"; el.prepend(r.domElement);
    this.lr = new CSS2DRenderer(); const le = this.lr.domElement; le.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:hidden"; el.appendChild(le);
    const scene = this.scene = new THREE.Scene();
    { const c = document.createElement("canvas"); c.width = 16; c.height = 512; const g = c.getContext("2d"); const gr = g.createLinearGradient(0, 0, 0, 512);
      gr.addColorStop(0, "#03040B"); gr.addColorStop(0.55, "#0A0F33"); gr.addColorStop(1, "#05061A"); g.fillStyle = gr; g.fillRect(0, 0, 16, 512);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; scene.background = t;
      const pm = new THREE.PMREMGenerator(r); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; 
      scene.environmentIntensity = 0.22; }  // three r163+ lights RoomEnvironment much brighter; 0.22 matches the r160 look (no washed-out die, no bloom hotspot)
    scene.fog = new THREE.FogExp2(0x070A22, 0.004);
    this.cam = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
    this.controls = new OrbitControls(this.cam, r.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enableZoom: false, enablePan: false, maxPolarAngle: Math.PI * 0.47, minPolarAngle: 0.25, minAzimuthAngle: -1.0, maxAzimuthAngle: 1.0 });
    r.domElement.style.touchAction = "pan-y"; r.domElement.style.cursor = "grab";
    scene.add(new THREE.HemisphereLight(0xCFE0FF, 0x1A1408, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(4, 9, 6); scene.add(key);
    this.cold = new THREE.PointLight(0xBFE8FF, 1.6, 14); scene.add(this.cold);
    this.rimA = new THREE.PointLight(0xA9C4FF, 2.2, 22); this.rimB = new THREE.PointLight(0xC9B8FF, 2.2, 22); scene.add(this.rimA, this.rimB);
    { const N = 300, g = new THREE.BufferGeometry(), p = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) { const rr = 30 + Math.random() * 40, th = Math.random() * 6.283, ph = Math.random() * 1.7; p[i * 3] = rr * Math.sin(ph) * Math.cos(th); p[i * 3 + 1] = rr * Math.cos(ph) - 6; p[i * 3 + 2] = rr * Math.sin(ph) * Math.sin(th) - 10; }
      g.setAttribute("position", new THREE.BufferAttribute(p, 3)); scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.1, map: DOT, color: 0x9FB4FF, transparent: true, opacity: 0.5, depthWrite: false, fog: false }))); }
    this.composer = new EffectComposer(r); this.composer.addPass(new RenderPass(scene, this.cam));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(512, 512), 0.5, 0.45, 0.8)); this.composer.addPass(new OutputPass());
    this.world = null; this.wires = {}; this.tokens = new Map(); this.anims = []; this.fx = []; this.trails = []; this.hoverKey = null; this.t = 0; this.last = 0; this.on = false; this.sig = "";
    this.ray = new THREE.Raycaster(); this.mouse = new THREE.Vector2(); this.down = null;
    const cv = r.domElement;
    cv.addEventListener("pointerdown", (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener("pointerup", (e) => { const d = this.down; this.down = null; if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; const h = this.pick(e); if (h && this.onEdge) this.onEdge(h.userData.a, h.userData.b); });
    cv.addEventListener("pointermove", (e) => { if (this.down) return; const h = this.onEdge ? this.pick(e) : null; this.hoverKey = h ? h.userData.key : null; cv.style.cursor = h ? "pointer" : "grab"; });
    cv.addEventListener("pointerleave", () => { this.hoverKey = null; });
    cv.addEventListener("dblclick", () => { this.controls.reset(); });
    new ResizeObserver(() => this.resize()).observe(el);
    new IntersectionObserver((en) => { this.on = en[0].isIntersecting; if (this.on) this.kick(); }, { threshold: 0.01 }).observe(el);
    this.resize();
  }
  kick() { if (this.raf) return; const loop = (ts) => { this.raf = 0; if (!this.on || document.hidden) return; this.frame(ts); this.raf = requestAnimationFrame(loop); }; this.raf = requestAnimationFrame(loop); }
  resize() { const b = this.el.getBoundingClientRect(), w = Math.max(2, Math.round(b.width)), h = Math.max(2, Math.round(b.height)); this.w = w; this.h = h;
    this.r.setSize(w, h, false); this.composer.setSize(w, h); this.lr.setSize(w, h); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); if (this.fitArgs) this.fit(); }
  pick(e) { const b = this.r.domElement.getBoundingClientRect(); this.mouse.set(((e.clientX - b.left) / b.width) * 2 - 1, -((e.clientY - b.top) / b.height) * 2 + 1);
    this.ray.setFromCamera(this.mouse, this.cam); return this.ray.intersectObjects(this.hits || [], false)[0]?.object || null; }
  disposeWorld() {
    if (!this.world) return;
    this.world.traverse((o) => { if (o.isCSS2DObject) o.element.remove(); o.geometry?.dispose?.(); if (o.material) [].concat(o.material).forEach((m) => m.dispose?.()); });
    this.scene.remove(this.world); this.world = null; this.ghosts = new Map(); this.tokens = new Map(); this.wires = {}; this.trails = []; this.fx = [];
  }
  layout(T) {
    let e = 1; for (const [a, b] of T.edges) { const c = Math.hypot(T.pos[a][0] - T.pos[b][0], T.pos[a][1] - T.pos[b][1]); if (c > 1e-6) e = Math.min(e, c); }
    if (!T.edges.length) e = 0.3; let n = 1.75 / e, i = n; if (T.kind === "ring" || T.kind === "full") n = i = Math.max(4.6, n); if (T.kind === "grid") i = n * 0.5;
    return T.pos.map((p) => new THREE.Vector3((p[0] - 0.5) * n, 0, (p[1] - 0.5) * i));
  }
  build(T) {
    this.disposeWorld(); const world = this.world = new THREE.Group(); this.scene.add(world);
    const P = this.P = this.layout(T), edges = T.edges;
    const box = new THREE.Box3().setFromPoints(P), size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const def = { chip: { kind: T.kind, n: T.n } };
    const chip = makeChip(def, P, edges, size, center); world.add(chip.group); this.mist = chip.mist; this.stages = chip.stages;
    this.wires = {}; for (const k in chip.paths) { const w = makeWire(chip.paths[k]); w.col = 0x5ef2ff; world.add(w.group); this.wires[k] = w; }
    // invisible, fat hit-areas along each coupler for clicking
    this.hits = edges.map(([a, b]) => { const A = P[a], B = P[b], len = A.distanceTo(B), m = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, len, 8), new THREE.MeshBasicMaterial({ visible: false }));
      m.position.lerpVectors(A, B, 0.5); m.position.y = -0.38; m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(B, A).normalize());
      m.userData = { a, b, key: `${Math.min(a, b)}-${Math.max(a, b)}` }; world.add(m); return m; });
    P.forEach((p, i) => { const l = label(`c${i}`, "pl"); l.position.copy(p).add(new THREE.Vector3(0, -0.12, 0.82)); world.add(l); });
    this.fxGroup = new THREE.Group(); world.add(this.fxGroup);
    // camera
    const flat = T.kind === "line", W = size.x + 3.4 + 2, D = size.z + (flat ? 5.0 : 3.6) + 2, cz = center.z - (flat ? 0.9 : 0.3);
    this.fitArgs = { W, D, cx: center.x, cz }; this.fit();
    this.cold.position.set(center.x, 3.5, cz + 1); this.rimA.position.set(center.x - 5, 9, cz - 9); this.rimB.position.set(center.x + 5, 9, cz - 9);
  }
  fit() {                                   // fit the package exactly into the panel: project its corners, then scale and centre
    const { W: W0, D: D0, cx, cz } = this.fitArgs, cam = this.cam, asp = this.w / this.h, tf = Math.tan((cam.fov * Math.PI) / 360), W = W0 - 1.4, D = D0 - 1.4, pitch = Math.max(0.6, Math.min(1.0, 0.6 + (1.8 - asp) * 0.4));
    const pts = []; for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [-0.55, 1.35]) pts.push(new THREE.Vector3(cx + (sx * W) / 2, y, cz + (sz * D) / 2));
    const t = new THREE.Vector3(cx, -0.2, cz), v = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(); let dist = 12;
    for (let it = 0; it < 18; it++) {
      cam.position.set(t.x, t.y + dist * Math.sin(pitch), t.z + dist * Math.cos(pitch)); cam.lookAt(t); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const p of pts) { v.copy(p).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const half = Math.max((x1 - x0) / 2, (y1 - y0) / 2); dist *= half / 0.97;
      right.setFromMatrixColumn(cam.matrixWorld, 0); up.setFromMatrixColumn(cam.matrixWorld, 1);
      t.addScaledVector(right, ((x0 + x1) / 2) * dist * tf * asp).addScaledVector(up, ((y0 + y1) / 2) * dist * tf);
    }
    cam.position.set(t.x, t.y + dist * Math.sin(pitch), t.z + dist * Math.cos(pitch)); this.controls.target.copy(t); this.controls.update(); this.controls.saveState();
  }
  makeToken(l) {
    const col = new THREE.Color(EN[l % 8]), q = makeQubit(new THREE.Vector3(), false, col.getHex()); q.group.position.set(0, 0, 0);
    const lab = label(`q${l}`, "ql"); lab.position.set(0, LBL_Y, 0); q.group.add(lab);
    q.base.copy(col); q.flashColor.setHex(0xFFFFFF); q.col = col; q.l = l; q.halo.material.color.setHex(0xffc94d); return q;
  }
  set(T, o = {}) {
    const sig = T.kind + T.n + JSON.stringify(T.edges); if (sig !== this.sig) { this.sig = sig; this.build(T); }
    this.onEdge = o.onEdge || null; const es = o.edges || {};
    for (const k in this.wires) { const c = es[k], w = this.wires[k]; w.col = c ? EDGE[c] || 0xffc94d : 0x5ef2ff; w.cls = c; w.hot = c === "sw" ? 1 : c === "act" || c === "path" ? 0.8 : c === "ok" ? 0.25 : 0; }
    // missing wires: dashed red arc + tag + travelling dot
    this.fx.forEach((f) => { this.fxGroup.remove(f.line, f.dot); f.line.traverse((x) => { if (x.geometry) x.geometry.dispose(); }); f.tag.element.remove(); this.fxGroup.remove(f.tag); }); this.fx = [];
    (o.bad || []).forEach(([a, b], ui) => { const A = this.P[a], B = this.P[b], h = Math.min(0.95 + 0.12 * A.distanceTo(B) + 0.28 * ui, 1.55);
      const pts = [...Array(49)].map((_, i) => arcPoint(A, B, i / 48, h));
      // dashed glowing tube (a 1px dashed line vanished at panel size): 14 dashes along the arc, one shared material so the blink stays cheap
      const line = new THREE.Group(), dm = new THREE.MeshBasicMaterial({ color: C.bad, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }); line.material = dm;
      const crv = new THREE.CatmullRomCurve3(pts), ND = 14;
      for (let k = 0; k < ND; k++) { const u0 = k / ND, u1 = u0 + 0.6 / ND, sub = [0, 1, 2, 3, 4].map((q) => crv.getPoint(u0 + (u1 - u0) * q / 4));
        line.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(sub), 6, 0.035, 6, false), dm)); }
      this.fxGroup.add(line);
      const tag = label("no wire", "tag"); tag.position.copy(arcPoint(A, B, 0.5, h)).add(new THREE.Vector3(0, 0.42, 0)); this.fxGroup.add(tag);
      const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: DOT, color: C.bad, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); dot.scale.set(0.35, 0.35, 1); this.fxGroup.add(dot);
      this.fx.push({ line, tag, dot, pts }); });
    // logical-qubit tokens (Bloch spheres) on physical sites
    const keep = new Set(); (o.l2p || []).forEach((phys, l) => { keep.add(l); let tk = this.tokens.get(l); const dest = this.P[phys].clone();
      if (!tk) { tk = this.makeToken(l); tk.at = phys; this.world.add(tk.group); this.tokens.set(l, tk); const y0 = 3.2; tk.group.position.set(dest.x, y0, dest.z); tk.dropping = true; const d0 = l * 90;
        this.anim(700, (u) => { tk.group.position.y = y0 * (1 - easeOut(u)); }, d0).then(() => { tk.dropping = false; }); }
      else if (tk.at !== phys) { tk.at = phys; this.hop(tk, dest); }
      tk.goal = !!(o.glow && o.glow.includes(l)); });
    for (const [l, tk] of this.tokens) if (!keep.has(l)) { this.world.remove(tk.group); tk.group.traverse((x) => { if (x.isCSS2DObject) x.element.remove(); }); this.tokens.delete(l); }
    // idle qubits on every site no token occupies, so the chip never looks empty
    if (!this.ghosts) this.ghosts = new Map(); const occ = new Set((o.l2p || []));
    this.P.forEach((p, i) => { const g = this.ghosts.get(i);
      if (occ.has(i)) { if (g) { this.world.remove(g.group); this.ghosts.delete(i); } return; }
      if (g) return; const col = new THREE.Color(0x7B86C9), q = makeQubit(new THREE.Vector3(), false, col.getHex());
      q.group.position.set(p.x, 0, p.z); q.group.scale.setScalar(0.82); q.base.copy(col); q.col = col; q.l = 100 + i; q.dim = true; q.glow.material.opacity = 0.18; q.ring.visible = false; q.ring2.visible = false; q.sat.visible = false; q.sat2.visible = false;
      this.world.add(q.group); this.ghosts.set(i, q); });
    this.kick();
  }
  anim(dur, fn, delay = 0) { return new Promise((res) => this.anims.push({ t0: performance.now() + delay, dur, fn, res })); }
  hop(tk, dest) {
    const from = tk.group.position.clone(), d = dest.clone().sub(from), len = Math.hypot(d.x, d.z) || 1, side = new THREE.Vector3(-d.z / len, 0, d.x / len), off = Math.min(0.6, len * 0.28), lift = 0.9 + len * 0.12; tk.moving = true;
    this.anim(950, (u) => { const s = Math.sin(Math.PI * u), e = u; tk.group.position.copy(from).addScaledVector(d, e).addScaledVector(side, s * off); tk.group.position.y = s * lift; if (Math.random() < 0.7) this.trail(tk.group.position, tk.col); })
      .then(() => { tk.moving = false; tk.group.position.copy(dest); tk.flash = 1; });
  }
  trail(pos, col) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: DOT, color: col, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending })); s.position.copy(pos); s.scale.setScalar(0.4); this.world.add(s); this.trails.push({ s, life: 0.6 }); }
  pulse(nodes, ms = 200, col = 0xffc94d) {
    nodes.forEach((n, k) => setTimeout(() => { if (!this.P || !this.world) return; const p = this.P[n]; if (!p) return;
      for (const [d, c] of [[0, col], [0.25, 0xFFFFFF]]) { const m = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 64), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
        m.rotation.x = Math.PI / 2; m.position.set(p.x, -0.3, p.z); this.world.add(m);
        this.anim(850, (u) => { m.scale.setScalar(0.7 + u * 3.2); m.material.opacity = (1 - u) * 0.95; }, d * 400).then(() => { this.world.remove(m); m.geometry.dispose(); m.material.dispose(); }); }
      for (const [, tk] of this.tokens) if (tk.at === n) tk.flash = 1; }, k * ms));
  }
  frame(ts) {
    const dt = Math.min(0.05, (ts - (this.last || ts)) / 1000); this.last = ts; this.t += dt; const time = this.t, now = performance.now();
    for (let i = this.anims.length - 1; i >= 0; i--) { const a = this.anims[i]; if (now < a.t0) continue; const u = Math.min(1, (now - a.t0) / a.dur); a.fn(u); if (u >= 1) { this.anims.splice(i, 1); a.res(); } }
    for (const k in this.wires) { const w = this.wires[k]; const hv = this.hoverKey === k; const hot = hv ? 1 : w.hot; w.hotNow = hot; updateWire(w, time); if (hv) { w.pts.material.color.setHex(0xFFFFFF); w.glow.material.color.setHex(0xFFFFFF); } }
    if (this.mist) { this.mist.rotation.y = time * 0.015; }
    for (const [, tk] of this.tokens) animQubit(tk, time, dt);
    for (const [, g] of this.ghosts || []) animQubit(g, time, dt);
    for (const f of this.fx) { f.line.material.opacity = 0.55 + Math.sin(time * 7) * 0.35; const p = f.pts[Math.floor(((time * 0.6) % 1) * 48)]; f.dot.position.copy(p); }
    for (let i = this.trails.length - 1; i >= 0; i--) { const t = this.trails[i]; t.life -= dt; t.s.material.opacity = Math.max(0, t.life / 0.6) * 0.7; t.s.scale.setScalar(0.05 + 0.35 * t.life / 0.6); if (t.life <= 0) { this.world.remove(t.s); t.s.material.dispose(); this.trails.splice(i, 1); } }
    this.controls.update();
    // a tall (phone) panel puts the camera above the fridge stages: hide any stage plate that would sit between camera and chip
    if (this.stages) for (const s of this.stages) s.visible = this.cam.position.y < s.position.y - 0.6;
    this.composer.render(); this.lr.render(this.scene, this.cam);
  }
}
function animQubit(q, time, dt) {
  const i = q.l, col = q.col.clone(); if (q.flash > 0.01) { col.lerp(q.flashColor, Math.min(1, q.flash * 0.6)); q.flash *= 0.94; } else q.flash = 0;
  q.ring.rotation.z = time * 0.6 + i; q.ring.material.color.setHex(C.ring); q.ring.material.opacity = 0.8;
  q.halo.material.opacity = q.goal ? 0.55 + 0.35 * Math.sin(time * 5) : 0;
  q.coreMat.color.copy(col); q.glow.material.color.copy(col);
  q.fres.uniforms.uCol.value.copy(col); q.fres.uniforms.uK.value = (q.dim ? 0.45 : 1) * (0.9 + 0.7 * q.flash + (q.goal ? 0.35 : 0) + 0.15 * Math.sin(time * 2 + i));
  q.grid.material.color.copy(col); q.grid.rotation.y = time * 0.25 + i; q.arrowMat.color.copy(col);
  q.arrowPivot.rotation.y = time * 1.3 + i * 1.7; q.arrowPivot.rotation.z = 0.7 + 0.35 * Math.sin(time * 0.9 + i) + 0.6 * q.flash;
  q.ring2.rotation.z = -time * 0.8 + i; const sa = time * 1.6 + i * 2, r1 = 0.47, r2 = 0.4;
  q.sat.position.set(Math.cos(sa) * r1, Math.sin(sa) * r1 * Math.cos(Math.PI / 2.4), Math.sin(sa) * r1 * Math.sin(Math.PI / 2.4));
  q.sat2.position.set(Math.cos(-sa * 1.3) * r2 * Math.cos(0.6), Math.sin(-sa * 1.3) * r2 * Math.cos(Math.PI / 3), Math.sin(-sa * 1.3) * r2 * Math.sin(Math.PI / 3));
  const s = (q.goal ? 1.6 : 1.3) + 0.1 * Math.sin(time * 2.2 + i) + 0.5 * q.flash; q.glow.scale.set(s, s, 1); if (q.dim) q.glow.material.opacity = 0.16;
  if (!q.moving && !q.dropping) q.group.position.y = Math.sin(time * 2 + i) * 0.04;
}
export function chip(el) { return new ChipView(el); }
