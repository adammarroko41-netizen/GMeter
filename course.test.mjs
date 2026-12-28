// Ausführen: node --test web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { G } from './core.js';
import { buildCourse, describeFinish, distanceAt, findFinish } from './course.js';

const calibration = { restForce: [0, 1, 0], forward: [0, 0, -1] };
/** Fahrt mit festem Tempo `v`. `turn(d)`: Krümmung in 1/m (+ rechts), `slope(d)`: Steigung in Radiant. */
function ride(v, meters, turn = () => 0, slope = () => 0, hz = 60) {
  const samples = Array.from({ length: Math.floor(meters / v * hz) + 1 }, (_, i) => {
    const t = i / hz, d = v * t, p = slope(d);
    return { t, u: [-turn(d) * v * v / G, 0, 0], g: [0, -Math.cos(p), Math.sin(p)] };
  });
  const speed = Array.from({ length: Math.ceil(meters / v) + 1 }, (_, i) => [i, v]);
  return { samples, speed, course: buildCourse(samples, calibration, speed) };
}
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} statt ${b}`);
const winding = d => 0.012 * Math.sin(d / 40) + 0.006 * Math.sin(d / 17);
const other = d => 0.012 * Math.cos(d / 23) * Math.sin(d / 71);

test('Rechtskreis kommt wieder am Start an und liegt rechts davon', () => {
  const radius = 50, { course } = ride(15, 2 * Math.PI * radius, () => 1 / radius);
  near(course.at(-1).x, 0, 2);
  near(course.at(-1).y, 0, 2);
  near(Math.max(...course.map(p => p.x)), 2 * radius, 2);
});

test('Steigung ergibt Höhe, bergauf ist oben', () => {
  near(ride(20, 500, undefined, () => 0.1).course.at(-1).z, 500 * Math.sin(0.1), 1);
});

test('Ein Ziel wird in einer langsameren Fahrt an derselben Stelle gefunden', () => {
  const fast = ride(25, 1000, winding), slow = ride(20, 1000, winding);
  const place = JSON.parse(JSON.stringify(describeFinish(fast.course, 28)));
  near(findFinish(fast.course, place), 28, 0.05);
  near(findFinish(slow.course, place), 35, 0.15);
});

test('Auf einer Geraden zählt die gefahrene Länge', () => {
  near(findFinish(ride(20, 1000).course, describeFinish(ride(25, 1000).course, 28)), 35, 0.1);
});

test('Andere Strecke, zu kurze Fahrt oder fehlende Form: kein Ziel', () => {
  const place = describeFinish(ride(25, 1000, winding).course, 28);
  assert.equal(findFinish(ride(25, 1000, other).course, place), null);
  assert.equal(findFinish(ride(25, 500, winding).course, place), null);
  assert.equal(findFinish(null, place), null);
});

test('Ohne Tempo, mit Lücke oder im Stand gibt es keine Strecke', () => {
  const { samples, speed } = ride(20, 400);
  assert.equal(buildCourse(samples, calibration, []), null);
  assert.equal(buildCourse(samples.filter(s => s.t < 5 || s.t > 6), calibration, speed), null);
  assert.equal(buildCourse(samples, calibration, speed.map(([t]) => [t, 0])), null);
  assert.equal(buildCourse([], calibration, speed), null);
});

test('distanceAt bleibt innerhalb der Strecke', () => {
  const { course } = ride(20, 400);
  assert.equal(distanceAt(course, -1), 0);
  near(distanceAt(course, 10), 200, 1);
  assert.equal(distanceAt(course, 999), course.length - 1);
});
