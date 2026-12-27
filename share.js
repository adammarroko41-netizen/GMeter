// Dateiformat zum Teilen von Fahrten. Ohne Browser-APIs, damit `node --test` es prüfen kann.
// Die Datei kommt von außen: `decodeRun` übernimmt jedes Feld einzeln und prüft es.
import { analyze, length } from './core.js';

export const MAX_BYTES = 10 * 1024 * 1024;
export class ShareError extends Error {}

const FOREIGN = 'Das ist keine GMeter-Fahrt.';
const DAMAGED = 'Die Datei ist beschädigt.';
const NEWER = 'Die Datei kommt aus einer neueren Version. Öffne GMeter zweimal mit Internet und versuche es noch einmal.';
const TOO_LONG = 'Die Fahrt ist zu lang zum Teilen.';
const ONLY_CAR = 'Nur Auto-Fahrten lassen sich teilen.';
const TOO_SHORT = 'Die Fahrt hat zu wenige Messwerte zum Teilen.';
const NOT_SHAREABLE = 'Diese Fahrt lässt sich nicht teilen.';

const MAX_TIME = 14400, MAX_SPEED = 150;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
const NO_RUN = { auto: false, end: null, track: '', car: null, fuelPercent: null, passengers: 0, load: 0, surface: 'dry', weight: null };

const tooBig = text => new TextEncoder().encode(text).length > MAX_BYTES;
const round = digits => x => Math.round(x * 10 ** digits) / 10 ** digits;
const time = round(6), force = round(5), tempo = round(2);

export function encodeRun(meta, data, profile, sharedAt = new Date().toISOString()) {
  if (meta.mode !== 'car') throw new ShareError(ONLY_CAR);
  if (data.samples.length < 2) throw new ShareError(TOO_SHORT);
  if (time(data.samples.at(-1).t) > MAX_TIME) throw new ShareError(TOO_LONG);
  try {
    const run = runFrom(meta.run ?? NO_RUN, 0); // Nur bekannte Felder verlassen das Gerät.
    if (run.end !== null) run.end = time(run.end);
    const text = JSON.stringify({
      format: 'gmeter-run', version: 1, sharedAt, driver: { id: profile.id, name: profile.name, photo: profile.photo },
      id: meta.id, date: meta.date, origin: meta.origin, sampleRate: meta.sampleRate,
      calibration: calibrationFrom(meta.calibration), run,
      samples: data.samples.flatMap(s => [time(s.t), ...s.u.map(force), ...s.g.map(force)]),
      // Ein GPS-Ausreißer soll nicht die ganze Fahrt unlesbar machen.
      speed: data.speed.filter(([, v]) => tempo(v) <= MAX_SPEED).flatMap(([t, v]) => [time(t), tempo(v)]),
    });
    decodeRun(text); // Nie verschicken, was der Empfänger nicht öffnen kann.
    return text;
  } catch (error) {
    throw error.message === TOO_LONG ? error : new ShareError(NOT_SHAREABLE);
  }
}

// MARK: Prüfung

function need(ok) { if (!ok) throw new ShareError(DAMAGED); }
const object = v => { need(v !== null && typeof v === 'object' && !Array.isArray(v)); return v; };
const list = v => { need(Array.isArray(v)); return v; };
const number = (v, min, max) => { need(Number.isFinite(v) && v >= min && v <= max); return v; };
const optional = (v, min, max) => (v === null ? null : number(v, min, max));
const oneOf = (v, ...values) => { need(values.includes(v)); return v; };
const bool = v => oneOf(v, true, false);
const id = v => { need(typeof v === 'string' && UUID.test(v)); return v; };
const date = v => { need(typeof v === 'string' && Number.isFinite(Date.parse(v))); return new Date(v).toISOString(); };
const string = (v, max) => { need(typeof v === 'string' && v.length <= max); return v.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' '); };
const photo = v => { need(v === null || (typeof v === 'string' && v.length <= 40000 && PHOTO.test(v))); return v; };
const vector = (v, min, max) => {
  const out = list(v).map(x => number(x, -max, max));
  need(out.length === 3);
  number(length(out), min, max);
  return out;
};

// Grenzen wie in `carForm` und `runForm` in index.html.
const model = v => { const name = string(v, 60); need(name.trim() !== ''); return name; };
const carFrom = c => ({ id: id(c.id), model: model(c.model), engine: string(c.engine, 60), ps: optional(c.ps, 1, 3000),
  drive: oneOf(c.drive, 'front', 'rear', 'all'), tires: oneOf(c.tires, 'summer', 'winter'),
  fuel: oneOf(c.fuel, 'petrol', 'diesel', 'electric'), tank: optional(c.tank, 0, 200), mass: optional(c.mass, 200, 5000) });

function runFrom(r, lastTime) {
  const run = { auto: bool(r.auto), end: optional(r.end, lastTime, MAX_TIME), track: string(r.track, 60),
    car: r.car === null ? null : carFrom(object(r.car)), fuelPercent: optional(r.fuelPercent, 0, 100),
    passengers: optional(r.passengers, 0, 8), load: optional(r.load, 0, 1000), surface: oneOf(r.surface, 'dry', 'wet'),
    weight: optional(r.weight, 200, 7000) };
  if (r.counts !== undefined) run.counts = bool(r.counts); // Fehlt es, zählt die Fahrt.
  return run;
}

const calibrationFrom = c => ({ restForce: vector(c.restForce, 0.5, 1.5), forward: vector(c.forward, 0.9, 1.1), date: date(c.date) });

function samplesFrom(flat) {
  need(list(flat).length % 7 === 0 && flat.length >= 14);
  const samples = [];
  for (let i = 0; i < flat.length; i += 7) {
    const t = number(flat[i], 0, MAX_TIME);
    need(i === 0 || t > flat[i - 7]);
    const f = flat.slice(i + 1, i + 7).map(x => number(x, -50, 50));
    samples.push({ t, u: f.slice(0, 3), g: f.slice(3) });
  }
  return samples;
}

function speedFrom(flat) {
  need(list(flat).length % 2 === 0);
  const speed = [];
  for (let i = 0; i < flat.length; i += 2) {
    const t = number(flat[i], 0, MAX_TIME);
    need(i === 0 || t >= flat[i - 2]);
    speed.push([t, number(flat[i + 1], 0, MAX_SPEED)]);
  }
  return speed;
}

export function decodeRun(text) {
  if (tooBig(text)) throw new ShareError(TOO_LONG);
  let file;
  try { file = JSON.parse(text); } catch { throw new ShareError(FOREIGN); }
  if (file?.format !== 'gmeter-run') throw new ShareError(FOREIGN);
  if (file.version > 1) throw new ShareError(NEWER);
  need(file.version === 1);

  const driver = object(file.driver), calibration = calibrationFrom(object(file.calibration));
  const data = { samples: samplesFrom(file.samples), speed: speedFrom(file.speed) };
  const meta = {
    formatVersion: 1, id: id(file.id), date: date(file.date), mode: 'car', origin: oneOf(file.origin, 'sensor', 'demo'),
    sampleRate: number(file.sampleRate, 0, 1000), calibration, status: 'complete',
    summary: analyze(data.samples, calibration, 'car'), run: runFrom(object(file.run), data.samples.at(-1).t),
    imported: true, driver: { id: id(driver.id), name: string(driver.name, 40), photo: photo(driver.photo) }, sharedAt: date(file.sharedAt),
  };
  return { meta, data };
}
