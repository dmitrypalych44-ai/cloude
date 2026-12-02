import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../src/layout.js';

const near = (a, b, eps = 0.011) => Math.abs(a - b) <= eps;

test('стена: 9,0 м + 7,0 м = 16 м, сегменты без разрывов', () => {
  const { floorPart, wallPart, segments } = L.WALL;
  assert.ok(near(floorPart.x1 - floorPart.x0, 9.0));
  assert.ok(near(wallPart.x1 - wallPart.x0, 7.0));
  assert.equal(floorPart.x1, wallPart.x0);
  let x = L.WALL.x0;
  for (const s of segments) {
    assert.ok(near(s.x0, x), `разрыв у ${s.label}`);
    x = s.x1;
  }
  assert.ok(near(x, L.WALL.x1));
});

test('интервалы между блоками по плану = 3,10 м', () => {
  const [c, d, f] = L.SECTIONS;
  assert.ok(near(L.STAND.x0 - L.FLOOR_RACK.x1, 3.1));
  assert.ok(near(c.parts[0].x0 - L.STAND.x1, 3.1));
  assert.ok(near(d.parts[0].x0 - c.parts.at(-1).x1, 3.1));
  assert.ok(near(f.parts[0].x0 - d.parts.at(-1).x1, 3.1));
});

test('длины рядов: 13,00 м (колонка 1) и 14,00 м (стенд и витрины)', () => {
  assert.ok(near(L.FLOOR_RACK.z1 - L.FLOOR_RACK.z0, 13.0));
  assert.ok(near(L.STAND.z1 - L.STAND.z0, 14.0));
  for (const s of L.SECTIONS) assert.ok(near(s.z1 - s.z0, 14.0));
});

test('витрины: число панелей совпадает с планом (7/6, 7/5, 7/7)', () => {
  const counts = L.SECTIONS.map((s) => s.parts.filter((p) => !p.strip).map((p) => p.labels.length));
  assert.deepEqual(counts, [
    [7, 6],
    [7, 5],
    [7, 7],
  ]);
});

test('стеллажи RL: 13,2 м + 2,9 м = 16,1 м, шесть секций', () => {
  const xs = L.RACK.xs;
  assert.equal(xs.length - 1, 6);
  assert.ok(near(xs[5], 13.2));
  assert.ok(near(xs[6], 16.1));
  assert.equal(L.RACK.heights.length, 6);
});

test('синие стенки: 9 блоков, первая группа в 1,00 м от витрин', () => {
  assert.equal(L.BLUE.groups.length * L.BLUE.zs.length, 9);
  assert.ok(near(L.BLUE.zs[0][0] - L.SECTIONS[0].z1, 1.0));
});

test('приёмка лево стоит в правом углу, за витриной F', () => {
  assert.ok(L.RECEPTION.x0 >= L.SECTIONS[2].parts[0].x0);
  assert.ok(L.RECEPTION.z0 > L.SECTIONS[2].z1);
});

test('нумерация: идентификаторы уникальны, количество по группам', () => {
  const ids = L.ELEMENTS.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const byKind = (k) => L.ELEMENTS.filter((e) => e.kind === k).length;
  assert.equal(byKind('wall'), 11);
  assert.equal(byKind('rack'), 8);
  assert.equal(byKind('low'), 9);
  assert.equal(byKind('zone'), 1);
});

test('габариты: длина ≥ ширины > 0, высота > 0; стеллажи RL в сумме 16,1 м', () => {
  for (const e of L.ELEMENTS) {
    assert.ok(e.length >= e.width && e.width > 0 && e.height > 0, e.id);
  }
  const rl = L.ELEMENTS.filter((e) => e.id.startsWith('СТ-') && Number(e.id.slice(3)) >= 3);
  assert.ok(near(rl.reduce((s, e) => s + e.length, 0), 16.1));
  assert.ok(near(L.ELEMENTS.find((e) => e.id === 'С-1').length, 9.0));
  assert.ok(near(L.ELEMENTS.find((e) => e.id === 'С-2').length, 7.0));
});
