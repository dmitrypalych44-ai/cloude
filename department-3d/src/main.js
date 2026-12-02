import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import * as L from './layout.js';

// ---------- рендерер, сцена, камера ----------
const canvas = document.getElementById('scene');
const overlayRoot = document.getElementById('overlays');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color('#f3f3ef');

const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 500);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 3;
controls.maxDistance = 140;

// ---------- свет ----------
scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b9b1, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(-14, 30, 18);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -28, right: 28, top: 28, bottom: -28, near: 1, far: 100 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.02;
sun.target.position.set(9.5, 0, 8);
scene.add(sun, sun.target);

// ---------- пол ----------
{
  const f = L.FLOOR;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(f.x1 - f.x0, f.z1 - f.z0),
    new THREE.MeshStandardMaterial({ color: '#ebebe6', roughness: 0.95 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((f.x0 + f.x1) / 2, -0.002, (f.z0 + f.z1) / 2);
  floor.receiveShadow = true;
  scene.add(floor);
}

const root = new THREE.Group();
const dimsGroup = new THREE.Group();
scene.add(root, dimsGroup);

// ---------- материалы и примитивы ----------
const matCache = new Map();
function material(color, kind) {
  const key = `${color}|${kind || ''}`;
  if (!matCache.has(key)) {
    let opts = { color, roughness: 0.6, metalness: 0.05 };
    if (kind === 'mirror') opts = { color: '#1c2026', roughness: 0.08, metalness: 0.85 };
    if (kind === 'flat') opts = { color, roughness: 0.9, metalness: 0 };
    matCache.set(key, new THREE.MeshStandardMaterial(opts));
  }
  return matCache.get(key);
}
const edgeMat = new THREE.LineBasicMaterial({ color: 0x333333, transparent: true, opacity: 0.45 });

// Параллелепипед по координатам min/max (метры).
function box(x0, x1, y0, y1, z0, z1, color, o = {}) {
  const geo = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  const mesh = new THREE.Mesh(geo, material(color, o.kind));
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.castShadow = o.cast !== false;
  mesh.receiveShadow = true;
  if (o.edges) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat));
  root.add(mesh);
  return mesh;
}

// Текстура-табличка с текстом (размеры плиток и подписи).
const texCache = new Map();
function labelTexture(text, aspect, bg, fg) {
  const key = [text, aspect.toFixed(3), bg, fg].join('|');
  if (texCache.has(key)) return texCache.get(key);
  const h = 128;
  const w = Math.max(64, Math.round(h * aspect));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.beginPath();
  g.roundRect(3, 3, w - 6, h - 6, 22);
  g.fill();
  g.fillStyle = fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const font = (px) => `700 ${px}px Arial, Helvetica, sans-serif`;
  let px = 72;
  g.font = font(px);
  const tw = g.measureText(text).width;
  if (tw > w * 0.9) {
    px = Math.floor((px * w * 0.9) / tw);
    g.font = font(px);
  }
  g.fillText(text, w / 2, h / 2 + 4);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  texCache.set(key, tex);
  return tex;
}
function labelPlane(text, width, height, bg = 'rgba(255,255,255,0.95)', fg = '#1a1a1a') {
  const mat = new THREE.MeshBasicMaterial({
    map: labelTexture(text, width / height, bg, fg),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
}

// ---------- наложения (HTML) ----------
const overlays = [];
function overlay(text, pos, cls, parent = overlayRoot) {
  const el = document.createElement('div');
  el.className = `hud ${cls}`;
  el.innerHTML = text;
  parent.appendChild(el);
  overlays.push({ el, pos: new THREE.Vector3(...pos) });
}

// ---------- стена с плиткой (красная) и пожарный выход ----------
function buildWall() {
  const W = L.WALL;
  box(W.x0, W.x1, 0, W.height, W.z0, W.z1, '#8b1a1a', { edges: true });
  for (const s of W.segments) {
    const p = labelPlane(s.label, (s.x1 - s.x0) * 0.86, 0.5, 'rgba(255,255,255,0.95)', '#8b1a1a');
    p.position.set((s.x0 + s.x1) / 2, 1.6, W.z1 + 0.012);
    root.add(p);
  }
  for (const part of [W.floorPart, W.wallPart]) {
    const w = part.x1 - part.x0;
    const p = labelPlane(part.title, w * 0.92, 0.42, 'rgba(60,0,0,0.45)', '#ffffff');
    p.position.set((part.x0 + part.x1) / 2, 3.0, W.z1 + 0.012);
    root.add(p);
  }
  // Пожарный выход: красный контур на полу и подпись
  const f = L.FIRE_EXIT;
  const t = 0.07;
  const red = '#c62828';
  box(f.x0, f.x1, 0.01, 0.03, f.z0, f.z0 + t, red, { cast: false });
  box(f.x0, f.x1, 0.01, 0.03, f.z1 - t, f.z1, red, { cast: false });
  box(f.x0, f.x0 + t, 0.01, 0.03, f.z0, f.z1, red, { cast: false });
  box(f.x1 - t, f.x1, 0.01, 0.03, f.z0, f.z1, red, { cast: false });
  const exitLabel = labelPlane('ПОЖАРНЫЙ ВЫХОД', 1.9, 0.36, 'rgba(255,255,255,0.0)', red);
  exitLabel.rotation.x = -Math.PI / 2;
  exitLabel.position.set((f.x0 + f.x1) / 2, 0.035, (f.z0 + f.z1) / 2);
  root.add(exitLabel);
}

// ---------- колонка 1: напольная плитка 13 м, паллета, жёлтое основание ----------
function buildFloorRack() {
  const A = L.FLOOR_RACK;
  box(A.x0, A.x1, 0, A.height, A.z0, A.z1, A.color, { edges: true });
  for (const z of A.dividers) box(A.x0 - 0.01, A.x1 + 0.01, 0, A.height, z - 0.01, z + 0.01, '#8e8e8e', { edges: false });
  box(L.YELLOW_BASE.x0, L.YELLOW_BASE.x1, 0, 0.2, L.YELLOW_BASE.z0, L.YELLOW_BASE.z1, '#ffd400');
  const P = L.PALLET;
  box(P.x0, P.x1, 0, P.height, P.z0, P.z1, '#7a4a22', { edges: true });
  // Упаковки плитки на паллете: сетка 3 × 3
  const cw = (P.x1 - P.x0) / 3;
  const cd = (P.z1 - P.z0) / 3;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      box(P.x0 + i * cw + 0.02, P.x0 + (i + 1) * cw - 0.02, P.height, P.height + 0.05, P.z0 + j * cd + 0.02, P.z0 + (j + 1) * cd - 0.02, '#c9a27a', { edges: false });
    }
  }
}

// ---------- колонка 2: стенд 60 полки + зеркало ----------
function buildStand() {
  const S = L.STAND;
  const bayL = (S.z1 - S.z0) / S.bays;
  for (const [hx0, hx1] of S.halves) {
    for (let k = 0; k <= S.bays; k++) {
      const z = S.z0 + k * bayL;
      for (const x of [hx0 + 0.02, hx1 - 0.02]) {
        box(x - 0.025, x + 0.025, 0, S.height, z - 0.025, z + 0.025, '#8c8c8c', { edges: false });
      }
    }
    for (let b = 0; b < S.bays; b++) {
      const za = S.z0 + b * bayL + 0.03;
      const zb = S.z0 + (b + 1) * bayL - 0.03;
      for (const y of S.levels) box(hx0 + 0.03, hx1 - 0.03, y - 0.02, y + 0.02, za, zb, '#ece3d0', { edges: false });
    }
  }
  const M = S.mirror;
  box(M.x0, M.x1, 0.96, 0.99, M.z0, M.z1, '#1c2026', { kind: 'mirror', edges: true });
}

// ---------- витрины с размерами плиток ----------
function buildSections() {
  for (const sec of L.SECTIONS) {
    for (const p of sec.parts) {
      if (p.strip) {
        box(p.x0, p.x1, 0, L.HEIGHTS.strip, sec.z0, sec.z1, p.color, { edges: true });
        continue;
      }
      const n = p.labels.length;
      const step = (sec.z1 - sec.z0) / n;
      for (let i = 0; i < n; i++) {
        const za = sec.z0 + i * step + 0.015;
        const zb = sec.z0 + (i + 1) * step - 0.015;
        box(p.x0, p.x1, 0, L.HEIGHTS.display, za, zb, p.color, { edges: true });
        const zc = (za + zb) / 2;
        const lw = Math.min((zb - za) * 0.8, 1.6);
        const lh = 0.34;
        const left = labelPlane(p.labels[i], lw, lh);
        left.position.set(p.x0 - 0.006, 1.3, zc);
        left.rotation.y = -Math.PI / 2;
        const right = labelPlane(p.labels[i], lw, lh);
        right.position.set(p.x1 + 0.006, 1.3, zc);
        right.rotation.y = Math.PI / 2;
        root.add(left, right);
      }
    }
  }
}

// ---------- синие невысокие стенки выбора плитки (9 шт.) ----------
function buildBlue() {
  const B = L.BLUE;
  for (const g of B.groups) {
    for (const [z0, z1] of B.zs) {
      box(g.x0, g.x1, 0, B.height, z0, z1, '#0a16d6', { edges: true });
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(g.x1 - g.x0, 0.05, (z1 - z0) * 1.02),
        material('#8189ff', 'flat'),
      );
      top.position.set((g.x0 + g.x1) / 2, B.height + 0.02, (z0 + z1) / 2);
      top.rotation.x = 0.16;
      top.castShadow = true;
      root.add(top);
    }
  }
}

// ---------- приёмка лево (пурпурный блок) и рабочие места ----------
function buildReception() {
  const R = L.RECEPTION;
  box(R.x0, R.x1, 0, R.height, R.z0, R.z1, '#9c3568', { edges: true });
  for (const t of L.RECEPTION_TABLES) {
    box(t.x - 0.25, t.x + 0.25, L.HEIGHTS.table - 0.04, L.HEIGHTS.table, t.z - 0.25, t.z + 0.25, '#d9d9d9', { edges: true });
    box(t.x - 0.03, t.x + 0.03, 0, L.HEIGHTS.table - 0.04, t.z - 0.03, t.z + 0.03, '#555555', { edges: false });
    for (const sx of [-0.42, 0.42]) {
      for (const sz of [-0.42, 0.42]) {
        const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.42, 16), material('#3a3a3a'));
        stool.position.set(t.x + sx, R.height + 0.21, t.z + sz);
        stool.castShadow = true;
        root.add(stool);
      }
    }
  }
  const Y = L.YELLOW_BOX;
  box(Y.x0, Y.x1, 0, Y.height, Y.z0, Y.z1, '#ffd400', { edges: true });
}

// ---------- нижний ряд стеллажей RL (16,1 м) ----------
function buildRack() {
  const R = L.RACK;
  const d = 0.05;
  for (let i = 0; i < R.labels.length; i++) {
    const x0 = R.xs[i];
    const x1 = R.xs[i + 1];
    const h = R.heights[i];
    const c = '#7d7d7d';
    for (const x of [x0 + 0.04, x1 - 0.04]) {
      for (const z of [R.z0 + d / 2, R.z1 - d / 2]) {
        box(x - 0.03, x + 0.03, 0, h, z - d / 2, z + d / 2, c, { edges: false });
      }
    }
    for (const y of [0.05, h / 2, h - 0.03]) {
      box(x0, x1, y - 0.025, y + 0.025, R.z0, R.z1, c, { edges: true });
    }
    const lab = labelPlane(`${R.labels[i]} · ${h.toFixed(1).replace('.', ',')} м`, Math.min((x1 - x0) * 0.85, 2.2), 0.3, 'rgba(255,255,255,0.95)', '#333333');
    lab.position.set((x0 + x1) / 2, Math.min(0.9, h * 0.4), R.z1 + 0.01);
    root.add(lab);
  }
}

// ---------- круглые значки на плане и основной поток ----------
function buildMarkers() {
  const ringMat = new THREE.MeshBasicMaterial({ color: '#2b2b2b' });
  for (const m of L.MARKERS) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.34, 48), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(m.x, 0.012, m.z);
    const h = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.02), ringMat);
    h.rotation.x = -Math.PI / 2;
    h.position.set(m.x, 0.013, m.z);
    const v = new THREE.Mesh(new THREE.PlaneGeometry(0.02, 0.6), ringMat);
    v.rotation.x = -Math.PI / 2;
    v.position.set(m.x, 0.013, m.z);
    root.add(ring, h, v);
    if (m.ref) overlay(m.ref, [m.x, 0.5, m.z], 'zone');
  }
}

function buildFlowArrow() {
  const F = L.FLOW_ARROW;
  const shape = new THREE.Shape();
  const len = F.x1 - F.x0;
  const head = 0.55;
  shape.moveTo(0, -0.2);
  shape.lineTo(len - head, -0.2);
  shape.lineTo(len - head, -0.45);
  shape.lineTo(len, 0);
  shape.lineTo(len - head, 0.45);
  shape.lineTo(len - head, 0.2);
  shape.lineTo(0, 0.2);
  shape.closePath();
  const arrow = new THREE.Mesh(new THREE.ShapeGeometry(shape), material('#d01010', 'flat'));
  arrow.rotation.x = -Math.PI / 2;
  arrow.position.set(F.x0, 0.03, F.z);
  root.add(arrow);
}

// ---------- размерные линии (как на плане), поверх геометрии ----------
const dimMat = new THREE.LineBasicMaterial({ color: 0xc62828, depthTest: false, depthWrite: false, transparent: true });
function buildDimensions() {
  for (const d of L.DIMENSIONS) {
    const [ax, az] = d.a;
    const [bx, bz] = d.b;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    const nx = (-dz / len) * 0.22;
    const nz = (dx / len) * 0.22;
    const y = 0.05;
    const pts = [
      ax, y, az, bx, y, bz, // основная линия
      ax - nx, y, az - nz, ax + nx, y, az + nz, // засечки
      bx - nx, y, bz - nz, bx + nx, y, bz + nz,
    ];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const line = new THREE.LineSegments(geo, dimMat);
    line.renderOrder = 10;
    dimsGroup.add(line);
    overlay(d.label, [(ax + bx) / 2, 0.3, (az + bz) / 2], 'dim');
  }
}

// Номер элемента и габариты (длина × ширина × высота), над каждым блоком.
const fmt = (v) => v.toFixed(2).replace('.', ',');
function buildTags() {
  L.ELEMENTS.forEach((e, i) => {
    // Два блока: номер и габариты. Чётные/нечётные подписи разнесены по высоте, чтобы не слипались.
    const text = `<b>${e.id}</b><br>${fmt(e.length)} × ${fmt(e.width)} × ${fmt(e.height)} м`;
    const stagger = (i % 2) * 0.9;
    overlay(text, [(e.x0 + e.x1) / 2, e.h + 0.3 + stagger, (e.z0 + e.z1) / 2], `tag tag-${e.kind}`);
  });
}

function buildZoneLabels() {
  for (const z of L.ZONE_LABELS) {
    const isNote = z.pos[1] < 0.5;
    overlay(z.text, z.pos, isNote ? 'note' : 'zone');
  }
}

buildWall();
buildFloorRack();
buildStand();
buildSections();
buildBlue();
buildReception();
buildRack();
buildMarkers();
buildFlowArrow();
buildDimensions();
buildZoneLabels();
buildTags();

// ---------- виды камеры ----------
const VIEWS = {
  overview: { pos: [-7, 30, 42], target: [9.0, 0.5, 8.5] },
  plan: { pos: [9.5, 52, 8.32], target: [9.5, 0, 8.3] },
  entrance: { pos: [-16, 11, 6], target: [9.5, 0.8, 8] },
  receiving: { pos: [26, 15, 27], target: [9.5, 0.8, 7] },
};
let anim = null;
function flyTo(name) {
  const v = VIEWS[name];
  anim = {
    t0: performance.now(),
    dur: 900,
    fromP: camera.position.clone(),
    fromT: controls.target.clone(),
    toP: new THREE.Vector3(...v.pos),
    toT: new THREE.Vector3(...v.target),
  };
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
}
controls.addEventListener('start', () => {
  anim = null;
});
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => flyTo(b.dataset.view)));

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ---------- переключатели ----------
const toggles = {
  dims: document.getElementById('tg-dims'),
  labels: document.getElementById('tg-labels'),
  tags: document.getElementById('tg-tags'),
};
function applyToggles() {
  document.body.classList.toggle('nodims', !toggles.dims.checked);
  document.body.classList.toggle('nolabels', !toggles.labels.checked);
  document.body.classList.toggle('notags', !toggles.tags.checked);
  dimsGroup.visible = toggles.dims.checked;
}
toggles.dims.addEventListener('change', applyToggles);
toggles.labels.addEventListener('change', applyToggles);
toggles.tags.addEventListener('change', applyToggles);
applyToggles();

flyTo('overview');
camera.position.set(...VIEWS.overview.pos);
controls.target.set(...VIEWS.overview.target);
anim = null;
controls.update();

// ---------- наложения: проекция точек на экран ----------
const tmp = new THREE.Vector3();
function updateOverlays() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  for (const o of overlays) {
    tmp.copy(o.pos).project(camera);
    const visible = tmp.z < 1 && Math.abs(tmp.x) < 1.1 && Math.abs(tmp.y) < 1.1;
    o.el.style.display = visible ? '' : 'none';
    if (visible) {
      const sx = ((tmp.x + 1) / 2) * w;
      const sy = ((1 - tmp.y) / 2) * h;
      o.el.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }
}

// ---------- цикл рендера ----------
function frame(now) {
  if (anim) {
    const k = Math.min(1, (now - anim.t0) / anim.dur);
    const e = easeInOut(k);
    camera.position.lerpVectors(anim.fromP, anim.toP, e);
    controls.target.lerpVectors(anim.fromT, anim.toT, e);
    if (k >= 1) anim = null;
  }
  controls.update();
  renderer.render(scene, camera);
  updateOverlays();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
});

window.__dept = { camera, controls, renderer, scene, flyTo, VIEWS };
