// Ausführen: node --test web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { RunDetector, alignSpeed, describe, gpsTime, positionSpeed, restNoise, runTimeText, runWeight } from './track.js';

/** Aufrecht montiertes Handy, Rückseite nach vorn. `parts`: [Dauer, längs, quer, Rauschen]. */
function drive(parts, start = 0, hz = 60) {
  let seed = 1, t = start;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 * 2 - 1; };
  return parts.flatMap(([seconds, long, lat = 0, noise = 0.003]) => Array.from({ length: Math.round(seconds * hz) }, () => {
    const at = v => (typeof v === 'function' ? v(t) : v) + random() * noise;
    const s = { t, u: [-at(lat), -random() * noise, at(long)], g: [0, -1, 0] };
    t += 1 / hz;
    return s;
  }));
}
const detector = () => new RunDetector({ restForce: [0, 1, 0], noise: 0.003 });
/** Speist Messwerte und je Sekunde das Tempo ein. */
function run(d, samples, speedAt = () => null) {
  const events = [];
  let next = samples[0].t;
  for (const s of samples) {
    if (s.t >= next) {
      const v = speedAt(s.t);
      if (v !== null) d.addSpeed(s.t, v);
      next += 1;
    }
    const e = d.add(s);
    if (e) events.push({ ...e, detectedAt: s.t });
  }
  return events;
}
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} statt ${b} ± ${eps}`);
const types = events => events.map(e => e.type);
const standing = t => (t >= 30 ? 0 : 15);
/** 3 s Stand, Fahrt, Bremsen, Stand ab t = 30. */
const lap = [[3, 0], [4, 0.4, 0, 0.03], [20, 0, 0.6, 0.05], [3, -0.6, 0, 0.05]];

test('Ruhewert ist die Streuung im Stand', () => {
  near(restNoise(drive([[2, 0, 0, 0]])), 0, 1e-9);
  near(restNoise(drive([[2, t => (Math.round(t * 60) % 2 ? 0.02 : -0.02), 0, 0]])), 0.02, 1e-3);
});

test('Hartes Anfahren startet beim Beginn der Bewegung', () => {
  const [e, ...rest] = run(detector(), drive([[3, 0], [3, 0.4]]));
  assert.equal(e.type, 'start');
  near(e.samples[0].t, 3, 0.2);
  near(e.samples.at(-1).t, e.detectedAt, 1e-9);
  assert.equal(rest.length, 0);
});

test('Sanftes Anfahren startet', () => {
  const events = run(detector(), drive([[3, 0], [4, 0.1]]));
  assert.deepEqual(types(events), ['start']);
  near(events[0].samples[0].t, 3, 0.3);
});

test('Sehr sanftes Anrollen startet spätestens durch GPS', () => {
  const events = run(detector(), drive([[3, 0], [6, 0.06]]), t => Math.max(0, t - 3) * 0.6);
  assert.deepEqual(types(events), ['start']);
  assert.ok(events[0].samples[0].t >= 2.9);
});

test('Türenschlagen startet nicht', () => {
  assert.deepEqual(run(detector(), drive([[3, 0], [0.5, t => 0.3 * Math.sin(2 * Math.PI * 8 * t)], [5, 0]])), []);
});

test('Stillstand stoppt und wird zurückdatiert', () => {
  const events = run(detector(), drive([...lap, [6, 0]]), standing);
  assert.deepEqual(types(events), ['start', 'stop']);
  near(events[1].at, 30, 0.3);
  assert.ok(events[1].detectedAt >= 33 - 0.3);
});

test('Gleichmäßige Fahrt stoppt nicht', () => {
  assert.deepEqual(types(run(detector(), drive([[3, 0], [4, 0.4], [30, 0, 0, 0]]), () => 20)), ['start']);
});

test('Gleichmäßiges Rollen vor dem Halt zählt noch zur Fahrt', () => {
  const events = run(detector(), drive([[3, 0], [4, 0.4], [23, 0, 0, 0.001], [6, 0, 0, 0.001]]), t => (t >= 30 ? 0 : 3));
  near(events[1].at, 30, 1.1); // Tempo kommt nur einmal je Sekunde
});

test('Stand am Hang stoppt', () => {
  assert.deepEqual(types(run(detector(), drive([...lap, [6, 0.1]]), standing)), ['start', 'stop']);
});

test('Ohne aktuelles Tempo kein Stopp', () => {
  assert.deepEqual(types(run(detector(), drive([...lap, [10, 0]]), t => (t < 28.5 ? 15 : t < 29.5 ? 0 : null))), ['start']);
  assert.deepEqual(types(run(detector(), drive([...lap, [10, 0]]))), ['start']);
});

test('Kein Stopp in den ersten 5 s', () => {
  const events = run(detector(), drive([[3, 0], [1, 0.4], [1, -0.4], [8, 0]]), t => (t >= 5 ? 0 : 3));
  assert.ok(events[1].detectedAt >= events[0].samples[0].t + 5);
});

test('Lücke beim Warten ist kein Start', () => {
  const d = detector();
  // Vor der Lücke beginnt eine Bewegung, danach steht das Auto.
  assert.deepEqual(run(d, [...drive([[3, 0], [0.3, 0.3]]), ...drive([[5, 0]], 13.3)]), []);
});

test('Stopp von Hand zählt bis zum Beginn des Stillstands', () => {
  const d = detector();
  run(d, drive([...lap, [3, 0], [1, 0, 0, 0.2]]));
  near(d.manualEnd(34), 30, 0.3);
});

test('Stopp von Hand mitten in der Fahrt gilt sofort', () => {
  const d = detector();
  run(d, drive([[3, 0], [4, 0.4, 0, 0.05], [13, 0, 0.6, 0.1]]));
  assert.equal(d.manualEnd(20), 20);
});

test('Stopp von Hand kurz nach dem Start greift nicht auf den Stand davor zurück', () => {
  const d = detector();
  run(d, drive([[3, 0], [1.5, 0.4, 0, 0.05]]));
  assert.equal(d.manualEnd(4.5), 4.5);
});

test('Gewicht aus Feld G, Tank, Mitfahrern und Zuladung', () => {
  const car = { mass: 1500, tank: 50, fuel: 'petrol' };
  const run = { car, fuelPercent: 50, passengers: 2, load: 20, weight: null };
  assert.equal(runWeight(run), 1655); // −15 + 150 + 20
  assert.equal(runWeight({ ...run, car: { ...car, fuel: 'electric' } }), 1670);
  assert.equal(runWeight({ ...run, car: { ...car, tank: null } }), 1670);
  assert.equal(runWeight({ ...run, fuelPercent: null }), 1670);
  assert.equal(runWeight({ ...run, weight: 1700 }), 1700);
  assert.equal(runWeight({ ...run, car: null }), null);
  assert.equal(runWeight({ ...run, car: { ...car, mass: null } }), null);
});

test('Timeline im Klartext', () => {
  assert.equal(describe([-1.2, -0.5, 0], 23.3), '1,2 G Bremsen · 0,5 G links · 84 km/h');
  assert.equal(describe([0.4, 0.02, 0], null), '0,4 G Gas');
  assert.equal(describe([0, 0.8, 0], null), '0,8 G rechts');
  assert.equal(describe([0, 0, 0], null), 'keine nennenswerten Kräfte');
});

test('GPS-Zeit in Sensorzeit', () => {
  assert.equal(gpsTime(101500, 100000, 1.2), 1.5);
  assert.equal(gpsTime(101500, 100000, 60), 60); // Uhren laufen über 3 s auseinander
});

test('Fahrzeit mit einer Nachkommastelle', () => {
  assert.equal(runTimeText(83.27), '1:23,3');
  assert.equal(runTimeText(59.97), '1:00,0');
  assert.equal(runTimeText(5), '0:05,0');
});

test('Tempo aus GPS, ersatzweise aus zwei Positionen', () => {
  const at = (timestamp, latitude, speed = null, accuracy = 5) => ({ timestamp, coords: { latitude, longitude: 11, speed, accuracy } });
  assert.equal(positionSpeed(null, at(0, 48, 12)), 12);
  assert.equal(positionSpeed(null, at(0, 48)), null);
  assert.equal(positionSpeed(at(0, 48), at(1000, 48)), 0);
  near(positionSpeed(at(0, 48), at(1000, 48.0001)), 11.1, 0.1);
  near(positionSpeed(at(0, 48), at(1000, 48.0001, -1)), 11.1, 0.1); // iOS: −1 heißt unbekannt
  assert.equal(positionSpeed(at(0, 48), at(20000, 48)), null); // zu alt zum Vergleichen
  assert.equal(positionSpeed(at(0, 48), at(1000, 48, 0, 200)), null); // zu ungenau
});

test('Sanft anrollen, dann Gas: Die Zeit beginnt beim Anrollen', () => {
  for (const creep of [0.05, 0.07]) {
    const [e] = run(detector(), drive([[3, 0], [2, creep], [3, 0.3]]));
    near(e.samples[0].t, 3, 0.3);
  }
});

test('Kleiner Ruck vor dem Start zählt nicht zur Fahrzeit', () => {
  const [e] = run(detector(), drive([[3, 0], [0.3, 0.06], [1.2, 0], [3, 0.4]]));
  near(e.samples[0].t, 4.5, 0.2);
});

test('Ein einzelner GPS-Sprung im Stand startet nicht', () => {
  assert.deepEqual(run(detector(), drive([[12, 0]]), t => (Math.round(t) === 5 ? 3 : 0)), []);
});

test('Einzelne GPS-Zacken im Stand verhindern den Stopp nicht', () => {
  const events = run(detector(), drive([...lap, [10, 0]]), t => (t < 30 ? 15 : Math.round(t) % 3 === 0 ? 1.2 : 0));
  assert.deepEqual(types(events), ['start', 'stop']);
  near(events[1].at, 30, 0.3);
});

test('Weiches Ausrollen zählt bis zum echten Stillstand', () => {
  for (const [noise, brake, rolling] of [[0.003, 0.03, 0.01], [0.01, 0.05, 0.01], [0.02, 0.1, 0.02], [0.025, 0.1, 0.03]]) {
    const d = new RunDetector({ restForce: [0, 1, 0], noise });
    const events = run(d, drive([[3, 0], [4, 0.4, 0, 0.1], [20, 0, 0.6, 0.15], [3, -brake, 0, rolling], [8, 0, 0, noise]]),
      t => (t < 27 ? 15 : Math.max(0, (30 - t) * 1.5)));
    assert.deepEqual(types(events), ['start', 'stop']);
    near(events[1].at, 30, 0.4);
  }
});

test('Stopp von Hand ohne GPS nimmt höchstens 5 s weg', () => {
  const d = detector();
  run(d, drive([[3, 0], [4, 0.4, 0, 0.05], [13, 0, 0.6, 0.1], [10, 0, 0, 0.01]]));
  assert.ok(d.manualEnd(30) >= 25);
});

test('Tempo aus Positionen nur bei genauem GPS', () => {
  const at = (timestamp, latitude, accuracy) => ({ timestamp, coords: { latitude, longitude: 11, speed: null, accuracy } });
  assert.equal(positionSpeed(at(0, 48, 40), at(1000, 48.000135, 8)), null); // GPS wird erst genauer, das Auto steht
});

test('GPS-Tempo wird um den Verzug vorgezogen und beginnt wieder bei 0', () => {
  assert.deepEqual(alignSpeed([[0, 0], [1, 2], [2, 12], [3, 20]], 1.5), [[0, 7], [0.5, 12], [1.5, 20]]);
  assert.deepEqual(alignSpeed([[2, 5]], 0.5), [[1.5, 5]]);
  assert.deepEqual(alignSpeed([[0.2, 5]], 0.5), [[0, 5]]);
  assert.deepEqual(alignSpeed([], 0.5), []);
});
