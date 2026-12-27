// Ausführen: node --test web/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from './core.js';
import { MAX_BYTES, ShareError, decodeRun, encodeRun } from './share.js';

const max = { id: '11111111-2222-3333-4444-555555555555', name: 'Max', photo: 'data:image/jpeg;base64,/9j/4AAQ' };
const car = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', model: 'Golf', engine: '2.0 TDI', ps: 150,
  drive: 'front', tires: 'summer', fuel: 'diesel', tank: 50, mass: 1400 };
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} statt ${b} ± ${eps}`);

/** Gültige Fahrt: 10 s bei 60 Hz, ab Sekunde 5 eine Bremsung. */
function sample() {
  const samples = Array.from({ length: 601 }, (_, i) => ({ t: i / 60, u: [0.01, 0, i >= 300 && i < 420 ? -0.6 : 0.1], g: [0, -1, 0] }));
  const calibration = { restForce: [0, 1, 0], forward: [0, 0, -1], date: '2026-12-01T10:00:00.000Z' };
  const meta = { formatVersion: 1, id: '01234567-89ab-cdef-0123-456789abcdef', date: '2026-12-02T11:00:00.000Z', mode: 'car', origin: 'sensor',
    sampleRate: 60, calibration, status: 'complete', summary: analyze(samples, calibration, 'car'),
    run: { auto: true, end: samples.at(-1).t, driver: 'Alt', track: 'Ring', car, fuelPercent: 60, passengers: 1, load: 20, surface: 'wet', weight: null } };
  return { meta, data: { samples, speed: Array.from({ length: 11 }, (_, i) => [i, 10 + i]) } };
}
/** Gültige Datei mit einer Änderung. */
function broken(change) {
  const { meta, data } = sample();
  const file = JSON.parse(encodeRun(meta, data, max));
  change(file);
  return JSON.stringify(file);
}

test('Geteilte Fahrt ergibt dieselben Werte', () => {
  const { meta, data } = sample();
  const out = decodeRun(encodeRun(meta, data, max, '2026-12-03T12:00:00.000Z'));
  assert.equal(out.data.samples.length, data.samples.length);
  assert.deepEqual(out.data.speed, data.speed);
  near(out.meta.summary.held.braking, meta.summary.held.braking, 1e-3);
  near(out.meta.run.end, meta.run.end, 1e-6);
  assert.deepEqual(out.meta.run.car, meta.run.car);
  assert.deepEqual(out.meta.driver, max);
  assert.equal(out.meta.sharedAt, '2026-12-03T12:00:00.000Z');
  assert.equal(out.meta.imported, true);
  assert.equal(out.meta.status, 'complete');
  assert.equal(out.meta.mode, 'car');
  assert.equal(out.meta.run.driver, undefined);
});
test('Alte Session ohne Angaben lässt sich teilen', () => {
  const { meta, data } = sample();
  delete meta.run;
  const { run } = decodeRun(encodeRun(meta, data, max)).meta;
  assert.equal(run.end, null);
  assert.equal(run.track, '');
  assert.equal(run.car, null);
});
test('Nicht gewertete Fahrt bleibt nicht gewertet', () => {
  assert.equal(decodeRun(broken(f => { f.run.counts = false; })).meta.run.counts, false);
  assert.equal(decodeRun(broken(() => {})).meta.run.counts, undefined);
});
test('Größte Werte und Kennzeichen kommen nie aus der Datei', () => {
  const { meta } = decodeRun(broken(f => { f.summary = { held: { combined: 99 } }; f.imported = false; f.run.extra = 1; f.driver.extra = 1; }));
  assert.ok(meta.summary.held.combined < 2);
  assert.equal(meta.imported, true);
  assert.equal(meta.run.extra, undefined);
  assert.equal(meta.driver.extra, undefined);
});
test('Steuerzeichen in Texten werden Leerzeichen', () =>
  assert.equal(decodeRun(broken(f => { f.driver.name = 'Ma\nx\u0007\u2028'; })).meta.driver.name, 'Ma x  '));
test('Unbrauchbare Dateien werden abgelehnt', () => {
  const cases = {
    'kein JSON': 'hallo', 'null': 'null', 'fremdes JSON': '{"a":1}',
    'Kennung': broken(f => { f.id = '"><img src=x>'; }),
    'Fahrerkennung': broken(f => { f.driver.id = 'x'; }),
    'Datum': broken(f => { f.date = 'gestern'; }),
    'Herkunft': broken(f => { f.origin = 'x'; }),
    'Länge': broken(f => { f.samples.pop(); }),
    'zu wenige': broken(f => { f.samples = f.samples.slice(0, 7); }),
    'Text statt Zahl': broken(f => { f.samples[8] = '1'; }),
    'Zeit rückwärts': broken(f => { f.samples[7] = 0; }),
    'Kraft zu groß': broken(f => { f.samples[1] = 51; }),
    'Tempo zu groß': broken(f => { f.speed[1] = 151; }),
    'Ende vor letztem Messwert': broken(f => { f.run.end = 1; }),
    'Montage': broken(f => { f.calibration.forward = [0, 0, 0]; }),
    'Name zu lang': broken(f => { f.driver.name = 'x'.repeat(41); }),
    'Bild': broken(f => { f.driver.photo = 'https://example.com/x.jpg'; }),
    'Antrieb': broken(f => { f.run.car.drive = 'x'; }),
    'Gewicht': broken(f => { f.run.weight = 1e9; }),
    'Modell leer': broken(f => { f.run.car.model = ' '; }),
    'Wertung': broken(f => { f.run.counts = 'nein'; }),
    'Fahrt fehlt': broken(f => { delete f.run; }),
    'Bild zu groß': broken(f => { f.driver.photo = 'data:image/jpeg;base64,' + 'A'.repeat(40000); }),
    'Ende zu spät': broken(f => { f.run.end = 14401; }),
    'Tempozeit rückwärts': broken(f => { f.speed[4] = 0; }),
    'Teilzeitpunkt': broken(f => { f.sharedAt = 'bald'; }),
  };
  for (const [name, text] of Object.entries(cases)) assert.throws(() => decodeRun(text), ShareError, name);
});
test('Neuere Version verlangt ein Update', () =>
  assert.throws(() => decodeRun(broken(f => { f.version = 2; })), /Öffne GMeter zweimal mit Internet/));
test('Größe zählt in UTF-8-Bytes', () =>
  assert.throws(() => decodeRun('ü'.repeat(MAX_BYTES / 2 + 1)), /zu lang/));
test('Achterbahn und zu lange Fahrten lassen sich nicht teilen', () => {
  const { meta, data } = sample();
  assert.throws(() => encodeRun({ ...meta, mode: 'coaster' }, data, max), ShareError);
  const long = { ...data, samples: Array.from({ length: 500000 }, (_, i) => ({ ...data.samples[0], t: i / 60 })) };
  assert.throws(() => encodeRun(meta, long, max), /zu lang/);
});
test('Fahrt ohne gemessene Abtastrate lässt sich teilen', () => {
  const { meta, data } = sample();
  assert.equal(decodeRun(encodeRun({ ...meta, sampleRate: 0 }, data, max)).meta.sampleRate, 0);
});
test('Was der Empfänger nicht lesen könnte, wird nicht geteilt', () => {
  const { meta, data } = sample();
  const [first, second] = data.samples;
  assert.throws(() => encodeRun(meta, { ...data, samples: [first] }, max),
    /zu wenige Messwerte/);
  assert.throws(() => encodeRun(meta, { ...data, samples: [first, { ...second, t: 14401 }] }, max), /zu lang/);
  assert.throws(() => encodeRun({ ...meta, run: { ...meta.run, weight: 1e9 } }, data, max), /lässt sich nicht teilen/);
});
test('GPS-Ausreißer beim Tempo werden weggelassen', () => {
  const { meta, data } = sample();
  const out = decodeRun(encodeRun(meta, { ...data, speed: [[0, 10], [1, 151], [2, 12]] }, max));
  assert.deepEqual(out.data.speed, [[0, 10], [2, 12]]);
});
test('Unbekannte Felder verlassen das Gerät nicht', () => {
  const { meta, data } = sample();
  meta.calibration.secret = meta.run.secret = 1;
  meta.run.car = { ...car, secret: 1 };
  assert.doesNotMatch(encodeRun(meta, data, { ...max, secret: 1 }), /secret/);
});
