// Automatische Fahrt: Start und Stopp erkennen. Ohne Browser-APIs, damit `node --test` sie prüfen kann.
// Alle Zeiten sind Sensorzeit in Sekunden, Tempo in m/s, Kräfte in G.
import { G, GAP, LowPassFilter, add, dot, feltForce, length, normalize, scale, sub } from './core.js';

// Startwerte aus dem Entwurf, im Auto noch zu bestätigen.
const BUFFER = 5, ONSET = 0.04, CONFIRM_SPEED = 1.5, CONFIRM_WITHIN = 2, GPS_START = 2;
const MIN_RUN = 5, STILL = 3, STILL_SPEED = 1, SPEED_AGE = 3, WINDOW = 0.5, MIN_NOISE = 0.02;
const PAUSE = 0.2, SAME_FORCE = 0.015, HISTORY = 10, MAX_BLIND_CUT = 5, EXACT_GPS = 20;

const spread = forces => {
  const mean = scale(forces.reduce(add, [0, 0, 0]), 1 / forces.length);
  return Math.sqrt(forces.reduce((sum, f) => sum + length(sub(f, mean)) ** 2, 0) / forces.length);
};

/** Streuung der spürbaren Kraft im Stand, samt Leerlaufvibration. */
export const restNoise = samples => spread(samples.map(feltForce));

export class RunDetector {
  #rest; #up; #limit; #tolerance; #filter = new LowPassFilter(2); #last = null;
  #buffer = []; #phase = null; #gpsStart = false; // phase: zusammenhängende Bewegung { from, to, gains }
  #startedAt = null; #stopped = false;
  #window = []; #quiet = null; #lastQuiet = null; // Ruhephasen { to, windows: [{ from, mean }] }
  #speedAt = null; #speed = 0; #fastAt = null; #slowSince = null;

  constructor({ restForce, noise }) {
    this.#rest = restForce;
    this.#up = normalize(restForce);
    this.#limit = Math.max(MIN_NOISE, 3 * noise);
    this.#tolerance = Math.max(SAME_FORCE, noise);
  }

  addSpeed(t, v) {
    // Ein einzelner Ausreißer im Stand soll weder starten noch den Stopp verhindern.
    const fresh = this.#speedAt !== null && t - this.#speedAt <= SPEED_AGE;
    if (v >= GPS_START || (v >= STILL_SPEED && (!fresh || this.#speed >= STILL_SPEED))) {
      this.#fastAt = t;
      this.#slowSince = null;
    } else this.#slowSince ??= t;
    if (v >= GPS_START && fresh && this.#speed >= GPS_START && this.#buffer.some(b => b.moving)) this.#gpsStart = true;
    this.#speedAt = t;
    this.#speed = v;
  }

  add(s) {
    const dt = this.#last === null ? 0 : s.t - this.#last;
    if (dt < 0 || (dt === 0 && this.#last !== null)) return null;
    this.#last = s.t;
    if (dt > GAP) {
      this.#buffer = [];
      this.#phase = null;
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

    // Die Zeit beginnt mit der zusammenhängenden Bewegung, auch wenn das Auto erst nur rollt.
    if (this.#phase && s.t - this.#phase.to > PAUSE) this.#phase = null;
    if (moving) (this.#phase ??= { from: s.t, to: s.t, gains: [] }).to = s.t;
    let from = null;
    if (this.#phase) {
      // Bestätigt wird über die letzten 2 s. Als Vektor summieren: Wackeln hebt sich auf, Anfahren nicht.
      const { gains } = this.#phase;
      gains.push({ t: s.t, v: scale(level, dt * G) });
      while (s.t - gains[0].t > CONFIRM_WITHIN) gains.shift();
      if (length(gains.reduce((sum, g) => add(sum, g.v), [0, 0, 0])) >= CONFIRM_SPEED) from = this.#phase.from;
    }
    if (from === null && this.#gpsStart) from = this.#phase?.from ?? this.#buffer.find(b => b.moving)?.s.t ?? null;
    if (from === null) return null;
    const samples = this.#buffer.map(b => b.s).filter(x => x.t >= from);
    this.#startedAt = samples[0].t; // Der Puffer reicht höchstens 5 s zurück.
    this.#buffer = [];
    this.#window = []; // Der Stand vor dem Start ist kein Ende.
    this.#quiet = this.#lastQuiet = null;
    return { type: 'start', samples };
  }

  #running(t) {
    if (this.#stopped || t - this.#startedAt < MIN_RUN || !this.#quiet) return null;
    if (this.#slowSince === null || t - this.#slowSince < STILL || t - this.#speedAt > SPEED_AGE) return null;
    if (t - this.#stillSince(this.#quiet) < STILL) return null;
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
      this.#quiet ??= { to: t, windows: [] };
      const { windows } = this.#quiet;
      windows.push({ from: w[0].t, mean: scale(w.reduce((sum, x) => add(sum, x.felt), [0, 0, 0]), 1 / w.length) });
      while (t - windows[0].from > HISTORY) windows.shift();
      this.#quiet.to = t;
      if (t - windows[0].from >= 1) this.#lastQuiet = this.#quiet;
    } else this.#quiet = null;
  }

  /** Weiches Bremsen ist auch ruhig. Stillstand heißt: Seitdem wirkt dieselbe Kraft wie am Ende der Ruhephase. */
  #stillSince({ windows }) {
    const last = windows.at(-1).mean;
    let i = windows.length - 1;
    while (i > 0 && length(sub(windows[i - 1].mean, last)) <= this.#tolerance) i -= 1;
    return windows[i].from;
  }

  /** Gleichmäßiges Rollen fühlt sich an wie Stehen. Meldete GPS danach noch Fahrt, endet sie erst dort. */
  #endOf(quiet) {
    const still = this.#stillSince(quiet);
    const end = this.#fastAt !== null && this.#fastAt - still > SPEED_AGE ? this.#fastAt : still;
    return Math.max(end, this.#startedAt ?? end);
  }

  /** Ende bei Stopp von Hand: Das Antippen erschüttert das Handy, deshalb zählt auch eine eben beendete Ruhephase. */
  manualEnd(t) {
    const quiet = this.#lastQuiet;
    const current = this.#speedAt !== null && t - this.#speedAt <= SPEED_AGE;
    if (!quiet || t - quiet.to > 2 || (current && this.#slowSince === null)) return t;
    // Ohne aktuelles GPS könnte die Ruhe auch gleichmäßige Fahrt sein, deshalb nur wenig abschneiden.
    return current ? this.#endOf(quiet) : Math.max(this.#endOf(quiet), t - MAX_BLIND_CUT);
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

// Gemessen an drei Fahrten mit einem iPhone. ponytail: feste Zahl, je Gerät schätzen, falls andere iPhones abweichen.
export const GPS_LAG = 0.9;
/** Das GPS-Tempo kommt verspätet an. Für die Auswertung zu dem Zeitpunkt, an dem es wirklich galt; gespeichert bleibt es roh. */
export function alignSpeed(speed, lag = GPS_LAG) {
  const shifted = speed.map(([t, v]) => [t - lag, v]), first = shifted.findIndex(([t]) => t >= 0);
  if (first === 0 || !shifted.length) return shifted;
  if (first < 0) return [[0, shifted.at(-1)[1]]];
  const [[t0, v0], [t1, v1]] = [shifted[first - 1], shifted[first]];
  return [...(t1 > 0 ? [[0, v0 + (v1 - v0) * -t0 / (t1 - t0)]] : []), ...shifted.slice(first)];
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
  if (coords.speed != null && coords.speed >= 0) return coords.accuracy <= 50 ? coords.speed : null;
  const dt = previous ? (timestamp - previous.timestamp) / 1000 : 0;
  if (dt <= 0 || dt > 5 || Math.max(coords.accuracy, previous.coords.accuracy) > EXACT_GPS) return null;
  const rad = Math.PI / 180, meters = 6371000 * rad;
  const north = (coords.latitude - previous.coords.latitude) * meters;
  const east = (coords.longitude - previous.coords.longitude) * meters * Math.cos(coords.latitude * rad);
  return Math.hypot(north, east) / dt;
}
