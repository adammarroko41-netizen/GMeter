// Automatische Fahrt: Start und Stopp erkennen. Ohne Browser-APIs, damit `node --test` sie prüfen kann.
// Alle Zeiten sind Sensorzeit in Sekunden, Tempo in m/s, Kräfte in G.
import { G, GAP, LowPassFilter, add, dot, feltForce, length, normalize, scale, sub } from './core.js';

// Startwerte aus dem Entwurf, im Auto noch zu bestätigen.
const BUFFER = 5, ONSET = 0.04, CONFIRM_SPEED = 1.5, CONFIRM_WITHIN = 2, GPS_START = 2;
const MIN_RUN = 5, STILL = 3, STILL_SPEED = 1, SPEED_AGE = 3, WINDOW = 0.5, MIN_NOISE = 0.02;

const spread = forces => {
  const mean = scale(forces.reduce(add, [0, 0, 0]), 1 / forces.length);
  return Math.sqrt(forces.reduce((sum, f) => sum + length(sub(f, mean)) ** 2, 0) / forces.length);
};

/** Streuung der spürbaren Kraft im Stand, samt Leerlaufvibration. */
export const restNoise = samples => spread(samples.map(feltForce));

export class RunDetector {
  #rest; #up; #limit; #filter = new LowPassFilter(2); #last = null;
  #buffer = []; #candidate = null; #gpsStart = false; #startedAt = null; #stopped = false;
  #window = []; #quiet = null; #lastQuiet = null; // Ruhephasen { from, to }
  #speedAt = null; #fastAt = null; #slowSince = null;

  constructor({ restForce, noise }) {
    this.#rest = restForce;
    this.#up = normalize(restForce);
    this.#limit = Math.max(MIN_NOISE, 3 * noise);
  }

  addSpeed(t, v) {
    this.#speedAt = t;
    if (v >= STILL_SPEED) { this.#fastAt = t; this.#slowSince = null; } else this.#slowSince ??= t;
    if (v >= GPS_START && this.#startedAt === null) this.#gpsStart = true;
  }

  add(s) {
    const dt = this.#last === null ? 0 : s.t - this.#last;
    if (dt < 0 || (dt === 0 && this.#last !== null)) return null;
    this.#last = s.t;
    if (dt > GAP) {
      this.#buffer = [];
      this.#candidate = null;
      this.#window = [];
      this.#quiet = null;
    }
    const felt = feltForce(s);
    this.#trackQuiet(s.t, felt);
    return this.#startedAt === null ? this.#waiting(s, felt, dt > GAP ? 0 : dt) : this.#running(s.t);
  }

  #waiting(s, felt, dt) {
    const force = sub(felt, this.#rest);
    const level = this.#filter.add(s.t, sub(force, scale(this.#up, dot(force, this.#up))));
    const moving = length(level) > ONSET;
    this.#buffer.push({ s, moving });
    while (s.t - this.#buffer[0].s.t > BUFFER) this.#buffer.shift();

    if (this.#candidate && s.t - this.#candidate.from > CONFIRM_WITHIN) this.#candidate = null;
    if (!this.#candidate && moving) this.#candidate = { from: s.t, sum: [0, 0, 0] };
    // Als Vektor summieren: Wackeln hebt sich auf, Anfahren nicht.
    if (this.#candidate) this.#candidate.sum = add(this.#candidate.sum, scale(level, dt * G));

    let from = null;
    if (this.#candidate && length(this.#candidate.sum) >= CONFIRM_SPEED) from = this.#candidate.from;
    else if (this.#gpsStart) from = (this.#buffer.find(b => b.moving) ?? this.#buffer[0]).s.t;
    if (from === null) return null;
    this.#startedAt = from;
    const samples = this.#buffer.map(b => b.s).filter(x => x.t >= from);
    this.#buffer = [];
    this.#window = []; // Der Stand vor dem Start ist kein Ende.
    this.#quiet = this.#lastQuiet = null;
    return { type: 'start', samples };
  }

  #running(t) {
    if (this.#stopped || t - this.#startedAt < MIN_RUN || !this.#quiet || t - this.#quiet.from < STILL) return null;
    if (this.#slowSince === null || t - this.#slowSince < STILL || t - this.#speedAt > SPEED_AGE) return null;
    this.#stopped = true;
    return { type: 'stop', at: this.#endOf(this.#quiet) };
  }

  /** Ruhe heißt geringe Streuung, nicht geringe Kraft: So zählt auch ein Halt am Hang. */
  #trackQuiet(t, felt) {
    const w = this.#window;
    w.push({ t, felt });
    while (t - w[0].t > WINDOW) w.shift();
    if (t - w[0].t < WINDOW * 0.9) return;
    if (spread(w.map(x => x.felt)) <= this.#limit) {
      this.#quiet ??= { from: w[0].t, to: t };
      this.#quiet.to = t;
      if (t - this.#quiet.from >= 1) this.#lastQuiet = this.#quiet;
    } else this.#quiet = null;
  }

  /** Gleichmäßiges Rollen ist auch ruhig. Meldete GPS danach noch Fahrt, endet sie erst dort. */
  #endOf(quiet) {
    const end = this.#fastAt !== null && this.#fastAt - quiet.from > SPEED_AGE ? this.#fastAt : quiet.from;
    return Math.max(end, this.#startedAt ?? end);
  }

  /** Ende bei Stopp von Hand: Das Antippen erschüttert das Handy, deshalb zählt auch eine eben beendete Ruhephase. */
  manualEnd(t) {
    const quiet = this.#lastQuiet;
    const driving = this.#fastAt !== null && t - this.#fastAt <= SPEED_AGE && this.#slowSince === null;
    return quiet && !driving && t - quiet.to <= 2 ? this.#endOf(quiet) : t;
  }
}

const DENSITY = { petrol: 0.75, diesel: 0.84 };

/** Feld G im Fahrzeugschein enthält schon 75 kg Fahrer und 90 % Tank. Eine Angabe von Hand hat Vorrang. */
export function runWeight({ car, fuelPercent, passengers, load, weight }) {
  if (weight != null) return weight;
  if (car?.mass == null) return null;
  const fuel = fuelPercent == null || car.tank == null ? 0 : (fuelPercent - 90) / 100 * car.tank * (DENSITY[car.fuel] ?? 0);
  return Math.round(car.mass + fuel + 75 * (passengers ?? 0) + (load ?? 0));
}

/** GPS meldet Uhrzeit, der Sensor Zeit seit dem Laden der Seite. Passen beide nicht zusammen, gilt der letzte Messwert. */
export function gpsTime(timestamp, timeOrigin, lastSampleTime) {
  const t = (timestamp - timeOrigin) / 1000;
  return Math.abs(t - lastSampleTime) <= 3 ? t : lastSampleTime;
}

/** Was zu einem Zeitpunkt gleichzeitig wirkt, etwa „1,2 G Bremsen · 0,5 G links · 84 km/h“. */
export function describe([long, lat], speed) {
  const g = x => `${Math.abs(x).toFixed(1).replace('.', ',')} G`;
  const parts = [];
  if (Math.abs(long) >= 0.05) parts.push(`${g(long)} ${long > 0 ? 'Gas' : 'Bremsen'}`);
  if (Math.abs(lat) >= 0.05) parts.push(`${g(lat)} ${lat > 0 ? 'rechts' : 'links'}`);
  if (!parts.length) parts.push('keine nennenswerten Kräfte');
  if (speed != null) parts.push(`${Math.round(speed * 3.6)} km/h`);
  return parts.join(' · ');
}

export function runTimeText(seconds) {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')},${tenths % 10}`;
}

/** Tempo in m/s. iOS meldet im Stand oft keins, dann hilft der Abstand zur vorigen Position. Positionen werden nie gespeichert. */
export function positionSpeed(previous, { timestamp, coords }) {
  if (coords.accuracy > 50) return null;
  if (coords.speed != null && coords.speed >= 0) return coords.speed;
  const dt = previous ? (timestamp - previous.timestamp) / 1000 : 0;
  if (dt <= 0 || dt > 5 || previous.coords.accuracy > 50) return null;
  const rad = Math.PI / 180, meters = 6371000 * rad;
  const north = (coords.latitude - previous.coords.latitude) * meters;
  const east = (coords.longitude - previous.coords.longitude) * meters * Math.cos(coords.latitude * rad);
  return Math.hypot(north, east) / dt;
}
