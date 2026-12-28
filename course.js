// Streckenform aus Querkraft, Neigung und Tempo. Ohne Browser-APIs, damit `node --test` sie prüfen kann.
// Eine berechnete Form ab dem Start in Metern, keine Karte: Positionen werden nie gespeichert.
import { G, GAP, compensatedAxes, dot, normalize } from './core.js';
import { distanceTrace } from './share.js';

const MIN_LENGTH = 100, MIN_SPEED = 3; // Meter, m/s: Darunter ist die Kurvenrichtung aus der Querkraft wertlos.
const REACH = 150, TURN = 20, SEARCH = 60; // Meter
// An drei echten Fahrten bestimmt: dieselbe Stelle höchstens 0,44, falsche Stellen mindestens 0,63.
const MAX_MISS = 0.47, STRAIGHT = 6e-3, FAR = 2e-4;

/**
 * Ein Punkt je Meter: { t, d, x, y, z, h, p, v } mit Richtung `h` und Steigung `p` in Radiant, `v` in m/s.
 * `speed` ist schon um den GPS-Verzug bereinigt. `null`, wenn Tempo oder Messwerte dafür nicht reichen.
 */
export function buildCourse(samples, calibration, speed) {
  if (samples.length < 2 || !distanceTrace(speed, samples.at(-1).t)) return null;
  let next = 0, d = 0, x = 0, y = 0, z = 0, h = 0, last = samples[0];
  const speedAt = t => {
    while (next < speed.length && speed[next][0] < t) next += 1;
    const [a, b] = [speed[next - 1], speed[next]];
    return !a ? b[1] : !b ? a[1] : a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0]);
  };
  const course = [];
  for (const s of samples) {
    const dt = s.t - last.t, v = speedAt(s.t);
    if (dt > GAP) return null; // In der Lücke ist die Richtung unbekannt.
    last = s;
    if (v > MIN_SPEED) h += compensatedAxes(calibration, s)[1] * G / v * dt;
    const p = -Math.asin(Math.max(-1, Math.min(1, dot(normalize(s.g), calibration.forward))));
    d += v * dt;
    x += Math.sin(h) * v * dt;
    y += Math.cos(h) * v * dt;
    z += Math.sin(p) * v * dt;
    while (course.length <= d) course.push({ t: s.t, d: course.length, x, y, z, h, p, v });
  }
  return course.length >= MIN_LENGTH ? course : null;
}

/** Wie weit die Strecke auf den letzten Metern dreht und wie sich die Steigung ändert. */
const shape = (course, i) => {
  const a = course[i - TURN], b = course[i];
  return a && b ? [b.h - a.h, b.p - a.p] : null;
};

/** Meter zur Zeit `t`. */
export function distanceAt(course, t) {
  const i = course.findIndex(p => p.t >= t);
  if (i <= 0) return i < 0 ? course.length - 1 : 0;
  const a = course[i - 1], b = course[i];
  return b.t > a.t ? a.d + (t - a.t) / (b.t - a.t) : b.d;
}

/** Merkmale rund um das Ziel, zum Wiederfinden in anderen Fahrten. Einfaches JSON zum Speichern. */
export function describeFinish(course, t) {
  const d = distanceAt(course, t), center = Math.round(d), round = x => Math.round(x * 1e4) / 1e4;
  const around = [];
  for (let offset = -REACH; offset <= REACH; offset += 1) around.push(shape(course, center + offset)?.map(round) ?? null);
  return { d, around };
}

/** Zeit, zu der eine andere Fahrt dasselbe Ziel erreicht, oder `null`, wenn die Strecke dort nicht passt. */
export function findFinish(course, { d, around }) {
  if (!course) return null;
  const center = Math.round(d), reach = Math.round(SEARCH + d * 0.03);
  const known = around.filter(Boolean).length, size = around.reduce((sum, a) => sum + (a ? a[0] ** 2 + a[1] ** 2 : 0), 0) / known;
  let best = { miss: Infinity, shift: 0 };
  for (let shift = -reach; shift <= reach; shift += 1) {
    let sum = 0, count = 0;
    around.forEach((a, i) => {
      const b = a && shape(course, center + shift + i - REACH);
      if (!b) return;
      sum += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
      count += 1;
    });
    // Mindestens die Hälfte muss überlappen, sonst passt am Ende der Fahrt fast alles.
    // Auf einer Geraden sieht alles gleich aus, dort gewinnt die geringste Verschiebung.
    const miss = sum / count + FAR * (shift / reach) ** 2;
    if (count >= known / 2 && miss < best.miss) best = { miss, shift };
  }
  const at = d + best.shift, a = course[Math.floor(at)], b = course[Math.ceil(at)];
  if (!a || !b || best.miss > MAX_MISS ** 2 * Math.max(size, STRAIGHT)) return null;
  return a.t + (b.t - a.t) * (at - a.d);
}
