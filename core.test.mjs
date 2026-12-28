// Ausführen: node --test web/core.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from './core.js';

const near = (a, b, eps = 1e-9) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) <= eps, `${a} statt ${b}`));
const upright = { forward: [0, 0, -1], up: [0, 1, 0] };
/** Messwert, wie CoreMotion ihn liefert: `u` ist der Bewegung entgegengesetzt. */
const sample = (m, t = 0, f = 0, r = 0, u = 0) => {
  const a = c.add(c.add(c.scale(m.forward, f), c.scale(c.cross(m.forward, m.up), r)), c.scale(m.up, u));
  return { t, u: c.scale(a, -1), g: c.scale(m.up, -1) };
};
const calibration = m => c.makeCalibration(m.up, m.forward);
const range = (from, to, hz = 60) => Array.from({ length: Math.round((to - from) * hz) + 1 }, (_, i) => from + i / hz);

test('Vorzeichen mit rohen CoreMotion-Werten', () => {
  const k = c.makeCalibration([0, 1, 0], c.SIDES.back);
  const at = (u, mode = 'car') => c.axes(k, { t: 0, u, g: [0, -1, 0] }, mode);
  near(at([0, 0, 0]), [0, 0, 0]);
  near(at([0, 0, 0], 'coaster'), [0, 0, 1]);
  near(at([0, 0, 0.5]), [0.5, 0, 0]);   // Gas
  near(at([0, 0, -1]), [-1, 0, 0]);     // Bremse
  near(at([-1.2, 0, 0]), [0, 1.2, 0]);  // Rechtskurve
  near(at([1.2, 0, 0]), [0, -1.2, 0]);  // Linkskurve
  near(at([0, 1, 0], 'coaster'), [0, 0, 0]); // freier Fall
});

test('Alle Montagelagen ergeben dieselben Werte', () => {
  const k = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  for (const m of [upright, { forward: [0, 1, 0], up: [0, 0, 1] }, { forward: [0, 0, -1], up: [1, 0, 0] },
    { forward: [0, s, -k], up: [0, k, s] }]) {
    near(c.axes(calibration(m), sample(m, 0, 0.4, -0.9, 0.2), 'car'), [0.4, -0.9, 0.2]);
  }
});

test('Vorzeichen des Browsers wird erkannt', () => {
  assert.equal(c.motionSign([0, -1, 0], 90, 0), 1);   // iOS, aufrecht
  assert.equal(c.motionSign([0, 1, 0], 90, 0), -1);   // Webstandard, aufrecht
  assert.equal(c.motionSign([0, 0, -1], 0, 0), 1);    // iOS, flach
  assert.equal(c.motionSign([-1, 0, 0], 0, 90), -1);  // Webstandard, linke Kante oben
  assert.equal(c.motionSign([1, 0, 0], 90, 0), 0);    // passt nicht zusammen
});

test('Nullen lehnt Bewegung und falsche Seite ab', () => {
  near(c.measureRest(range(0, 2).map((t, i) => sample(upright, t, 0, i % 2 ? 0.01 : -0.01))), [0, 1, 0], 1e-3);
  assert.throws(() => c.measureRest(range(0, 2).map((t, i) => sample(upright, t, 0, i % 2 ? 0.1 : -0.1))), { code: 'notStill' });
  assert.throws(() => c.measureRest(range(0, 1).map(t => sample(upright, t))), { code: 'tooFewSamples' });
  assert.throws(() => c.makeCalibration([0, 1, 0], c.SIDES.top), { code: 'sideTooVertical' });
});

test('Fahrtrichtung durch Anfahren', () => {
  const learner = new c.ForwardLearner([0, 1, 0]);
  let direction = null;
  for (const t of range(0, 3)) direction ??= learner.add(sample(upright, t, 0.3));
  near(direction, [0, 0, -1], 1e-6);
  const weaving = new c.ForwardLearner([0, 1, 0]);
  assert.throws(() => range(0, 4).forEach(t => weaving.add(sample(upright, t, 0.3, t % 1 < 0.5 ? 0.5 : -0.5))), { code: 'directionUnclear' });
});

test('Ausreißer, gehaltener Wert und Lücken', () => {
  const a = new c.SessionAnalyzer();
  range(0, 2).forEach((t, i) => a.add(t, [i === 60 ? -9 : -0.8, 0.6, 0]));
  range(10, 10.3).forEach(t => a.add(t, [0, 1.5, 0])); // zu kurz für „gehalten“
  const s = a.summary;
  assert.ok(Math.abs(s.peak.braking - 0.8) < 1e-9);
  assert.ok(Math.abs(s.peak.right - 1.5) < 1e-9);
  assert.ok(s.held.right < 0.61);
  assert.ok(Math.abs(s.duration - 2.3) < 1e-6);
});

test('Verrutschtes Handy', () => {
  const k = calibration(upright);
  const tilted = (deg, from, to) => range(from, to).map(t => {
    const r = deg * Math.PI / 180, g = [0, -Math.cos(r), -Math.sin(r)];
    return { t, u: [0, 0, 0], g };
  });
  assert.equal(c.analyze(tilted(10, 0, 10), k, 'car').mountMoved, null);
  const off = c.analyze([...tilted(0, 0, 5), ...tilted(90, 5.02, 8)], k, 'car');
  assert.equal(off.mountMoved.returned, false);
  assert.ok(off.peak.combined < 0.01);
  assert.equal(c.analyze([...tilted(0, 0, 5), ...tilted(45, 5.02, 7), ...tilted(0, 7.02, 9)], k, 'car').mountMoved.returned, true);
  assert.equal(c.analyze(tilted(180, 0, 5), k, 'coaster').mountMoved, null);
});

test('Aufnahmezeit über Pausen und rückwärts laufende Uhr', () => {
  const clock = new c.RecordingClock();
  assert.equal(clock.next(100), 0);
  assert.equal(clock.next(100.5), 0.5);
  assert.equal(clock.next(100.5), null);
  clock.markGap(0); clock.markGap(12);
  assert.equal(clock.next(100.6), 12.5);
});

test('Export', () => {
  const meta = { mode: 'car', origin: 'sensor', calibration: calibration(upright) };
  const samples = [sample(upright, 0, 0.5), sample(upright, 0.02, 0.5)];
  const csv = c.exportSession(meta, samples, 'csv').trim().split('\n');
  assert.equal(csv[0].split(',').length, 17);
  assert.ok(csv[1].startsWith('0.000000,sensor,0.500000,0.000000,0.000000,0.500000'));
  assert.equal(JSON.parse(c.exportSession(meta, samples, 'json')).samples[1].long_g, 0.5);
});

test('Kreis zeigt, wohin es dich drückt: Gas unten, Bremsen oben, Rechtskurve links', () => {
  // Bildschirm: x nach rechts, y nach unten.
  near(c.circleOffset([1, 0]), [0, 1]);
  near(c.circleOffset([-1, 0]), [0, -1]);
  near(c.circleOffset([0, 1]), [-1, 0]);
  near(c.circleOffset([0, -1]), [1, 0]);
});

test('Gefälle zählt im Auto nicht als Bremsen, in der Achterbahn bleibt die Schwerkraft', () => {
  // Gleichmäßig 10 % bergab: keine Beschleunigung, aber die Schwerkraft kippt nach vorn.
  const k = { restForce: [0, 1, 0], forward: [0, 0, -1] }, n = Math.hypot(1, 0.1);
  const s = { t: 0, u: [0, 0, 0], g: [0, -1 / n, -0.1 / n] };
  near(c.axes(k, s, 'car'), [0, 0, 0]);
  assert.ok(c.axes(k, s, 'coaster')[0] < -0.09);
});
