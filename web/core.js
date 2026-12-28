// Messlogik, 1:1 aus Packages/GMeterCore übernommen. Ohne Browser-APIs, damit `node --test` sie prüfen kann.
// Vektoren [x, y, z] in Gerätekoordinaten (x rechts, y oben, z aus dem Display heraus), Einheit G.
// Achsen immer als [längs, quer, vertikal]: Gas, Rechtskurve und Kompression sind positiv.
// Messwert: { t, u, g } mit Zeit in s, userAcceleration und gravity in der Vorzeichenkonvention von CoreMotion.

export const G = 9.80665;
export const GAP = 0.5;
export const REST_DURATION = 2;

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const sub = (a, b) => add(a, scale(b, -1));
export const length = a => Math.sqrt(dot(a, a));
export const normalize = a => scale(a, 1 / length(a));
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const combined = v => Math.hypot(v[0], v[1]);
/** Lage im G-Kreis (x rechts, y unten): wohin es dich drückt, also entgegen der Beschleunigung. */
export const circleOffset = ([long, lat]) => [-lat, long];
const isFinite3 = v => v.every(Number.isFinite);

/** Spürbare Kraft: im Stand 1 G nach oben, im freien Fall 0. */
export const feltForce = s => scale(add(s.g, s.u), -1);

/**
 * Safari auf iOS liefert Beschleunigungen mit umgekehrtem Vorzeichen gegenüber dem Webstandard (und Android).
 * `beta`/`gamma` sind überall gleich definiert und verraten deshalb, welche Konvention gilt.
 * Ergebnis: 1 = wie CoreMotion, -1 = Webstandard, 0 = nicht eindeutig.
 */
export function motionSign(rawGravity, beta, gamma) {
  const b = beta * Math.PI / 180, c = gamma * Math.PI / 180;
  const up = [-Math.cos(b) * Math.sin(c), Math.sin(b), Math.cos(b) * Math.cos(c)];
  const agreement = dot(normalize(rawGravity), up);
  return agreement < -0.8 ? 1 : agreement > 0.8 ? -1 : 0;
}

// MARK: Kalibrierung

export const SIDES = {
  back: [0, 0, -1], display: [0, 0, 1], top: [0, 1, 0], bottom: [0, -1, 0], left: [-1, 0, 0], right: [1, 0, 0],
};

const ERRORS = {
  tooFewSamples: 'Zu wenige Messwerte. Versuch es noch einmal.',
  notStill: 'Zu viel Bewegung. Stell das Auto ab und versuch es noch einmal.',
  sideTooVertical: 'Diese Seite zeigt nach oben oder unten. Wähl die Seite, die nach vorn zeigt.',
  directionUnclear: 'Richtung nicht eindeutig. Fahr geradeaus an und versuch es noch einmal.',
};
export class CalibrationError extends Error {
  constructor(code) { super(ERRORS[code]); this.code = code; }
}

export function makeCalibration(restForce, forwardHint, date = new Date().toISOString()) {
  const up = normalize(restForce), hint = normalize(forwardHint);
  const level = sub(hint, scale(up, dot(hint, up)));
  if (!(length(level) >= 0.5)) throw new CalibrationError('sideTooVertical');
  return { restForce, forward: normalize(level), date };
}

const project = (c, v) => {
  const up = normalize(c.restForce);
  return [dot(v, c.forward), dot(v, cross(c.forward, up)), dot(v, up)];
};
export const compensatedAxes = (c, s) => project(c, scale(s.u, -1));
/** Auto und Sonstiges ohne Schwerkraft, sonst sähe Gefälle aus wie Bremsen. Achterbahn zeigt die spürbare Kraft samt Schwerkraft. */
export const axes = (c, s, mode) => (mode === 'coaster' ? project(c, feltForce(s)) : compensatedAxes(c, s));

/** Mittelt die spürbare Kraft im Stand und lehnt Bewegung ab. */
export function measureRest(samples) {
  const n = samples.length;
  if (n < 20 || samples[n - 1].t - samples[0].t < REST_DURATION - 0.05) throw new CalibrationError('tooFewSamples');
  const mean = scale(samples.reduce((sum, s) => add(sum, feltForce(s)), [0, 0, 0]), 1 / n);
  const deviation = Math.sqrt(samples.reduce((sum, s) => sum + length(sub(feltForce(s), mean)) ** 2, 0) / n);
  if (!(deviation <= 0.03 && Math.abs(length(mean) - 1) <= 0.1)) throw new CalibrationError('notStill');
  return mean;
}

/** Lernt die Fahrtrichtung aus kurzem, geradem Anfahren vorwärts. */
export class ForwardLearner {
  #rest; #up; #last = null; #smoothed = [0, 0, 0]; #sum = [0, 0, 0]; #magnitudes = 0; #duration = 0;
  constructor(restForce) { this.#rest = restForce; this.#up = normalize(restForce); }
  get progress() { return Math.min(this.#duration, 1); }
  /** Liefert die Richtung, sobald 1 s mit mehr als 0,1 G zusammengekommen ist. */
  add(s) {
    const last = this.#last;
    this.#last = s.t;
    if (last === null || s.t <= last || s.t - last >= 0.5) return null;
    const dt = s.t - last;
    const force = sub(feltForce(s), this.#rest);
    const level = sub(force, scale(this.#up, dot(force, this.#up)));
    // Vibrationen glätten (2 Hz), sonst überdecken sie das sanfte Anfahren.
    this.#smoothed = add(this.#smoothed, scale(sub(level, this.#smoothed), 1 - Math.exp(-2 * Math.PI * 2 * dt)));
    const magnitude = length(this.#smoothed);
    if (magnitude <= 0.1) return null;
    this.#sum = add(this.#sum, scale(this.#smoothed, dt));
    this.#magnitudes += magnitude * dt;
    this.#duration += dt;
    if (this.#duration < 1) return null;
    if (!(length(this.#sum) / this.#magnitudes >= 0.98)) throw new CalibrationError('directionUnclear');
    return normalize(this.#sum);
  }
}

// MARK: Auswertung

/** Tiefpass erster Ordnung, nur für Anzeige und Kurven. */
export class LowPassFilter {
  #cutoff; #last = null;
  constructor(cutoffHz = 5) { this.#cutoff = cutoffHz; }
  add(t, v) {
    if (!Number.isFinite(t) || !isFinite3(v)) return this.#last?.v ?? [0, 0, 0];
    if (this.#last) {
      const dt = t - this.#last.t;
      if (dt <= 0) return this.#last.v;
      if (dt <= GAP) v = add(this.#last.v, scale(sub(v, this.#last.v), 1 - Math.exp(-2 * Math.PI * this.#cutoff * dt)));
    }
    this.#last = { t, v };
    return v;
  }
}

class Extremes {
  #low = null; #high = null; #combined = null;
  add(v) {
    this.#combined = Math.max(this.#combined ?? 0, combined(v));
    this.#low = this.#low ? this.#low.map((x, i) => Math.min(x, v[i])) : v;
    this.#high = this.#high ? this.#high.map((x, i) => Math.max(x, v[i])) : v;
  }
  get values() {
    const low = this.#low ?? [0, 0, 0], high = this.#high ?? [0, 0, 0];
    return {
      accelerating: Math.max(0, high[0]), braking: Math.max(0, -low[0]),
      right: Math.max(0, high[1]), left: Math.max(0, -low[1]),
      verticalMax: high[2], verticalMin: low[2], combined: this.#combined,
    };
  }
}

/** Berechnet die Zusammenfassung fortlaufend aus Rohwerten. */
export class SessionAnalyzer {
  static #HELD = 0.5;
  #duration = 0; #count = 0; #peak = new Extremes(); #held = new Extremes();
  #segmentStart = 0; #last = null; #window = []; #sum = [0, 0, 0];

  add(t, v) {
    if (!Number.isFinite(t) || !isFinite3(v)) return;
    let dt = 0;
    if (this.#last !== null) {
      dt = t - this.#last;
      if (dt <= 0) return;
    }
    if (this.#last === null || dt > GAP) {
      this.#window = [];
      this.#sum = [0, 0, 0];
      this.#segmentStart = t;
      dt = 0;
    }
    this.#last = t;
    this.#duration += dt;
    this.#count += 1;
    const w = this.#window;
    w.push({ t, v });
    this.#sum = add(this.#sum, v);
    while (t - w[0].t >= SessionAnalyzer.#HELD - 1e-6) this.#sum = sub(this.#sum, w.shift().v);
    if (t - this.#segmentStart + dt >= SessionAnalyzer.#HELD - 1e-6) this.#held.add(scale(this.#sum, 1 / w.length));
    // Median über 3 Messwerte: Ein einzelner Ausreißer zählt nicht als Spitze.
    if (w.length >= 3) {
      const a = w.at(-3).v, b = w.at(-2).v;
      this.#peak.add(v.map((x, i) => Math.max(Math.min(a[i], b[i]), Math.min(Math.max(a[i], b[i]), x))));
    }
  }

  get peak() { return this.#peak.values; }
  get summary() {
    return { duration: this.#duration, sampleCount: this.#count, peak: this.#peak.values, held: this.#held.values, mountMoved: null };
  }
}

/** Erkennt ein abgenommenes oder verrutschtes Handy: über 1 s mehr als 30° gegen die genullte Lage gekippt. */
export class MountMonitor {
  #up; #lastStable = 0; #stableSince = null; #tiltedSince = null;
  movement = null;
  constructor(up) { this.#up = up; }
  /** `s.t` ist die Zeit ab Aufnahmestart. */
  add(s) {
    const cosine = -dot(normalize(s.g), this.#up);
    this.#stableSince = cosine >= Math.cos(Math.PI / 18) ? this.#stableSince ?? s.t : null;
    this.#tiltedSince = cosine < Math.cos(Math.PI / 6) ? this.#tiltedSince ?? s.t : null;
    if (this.#stableSince !== null && s.t - this.#stableSince >= 1) {
      this.#lastStable = s.t;
      if (this.movement) this.movement = { ...this.movement, returned: true };
    }
    if (this.#tiltedSince !== null && s.t - this.#tiltedSince >= 1 && this.movement?.returned !== false) {
      // 1 s Vorlauf, denn schon das Greifen erschüttert das Handy.
      this.movement = { time: Math.max(0, this.#lastStable - 1), returned: false };
    }
  }
}

export function analyze(samples, calibration, mode) {
  const run = list => {
    const analyzer = new SessionAnalyzer();
    for (const s of list) analyzer.add(s.t, axes(calibration, s, mode));
    return analyzer.summary;
  };
  const result = run(samples);
  if (mode === 'coaster') return result; // In der Achterbahn gehört jede Lage zur Fahrt.
  const monitor = new MountMonitor(normalize(calibration.restForce));
  for (const s of samples) monitor.add(s);
  const moved = monitor.movement;
  if (!moved) return result;
  result.mountMoved = moved;
  if (!moved.returned) {
    const valid = run(samples.filter(s => s.t < moved.time));
    result.peak = valid.peak;
    result.held = valid.held;
  }
  return result;
}

/** Rechnet Sensorzeit in Zeit ab Aufnahmestart um. Lücken kommen von außen, weil die Sensoruhr im Ruhezustand stehen kann. */
export class RecordingClock {
  #last = null; #gap = null;
  /** `null`, wenn der Messwert nicht nach dem vorigen liegt. */
  next(sensorTime) {
    const t = this.#last === null ? 0
      : this.#last.recorded + (this.#gap === null ? sensorTime - this.#last.sensor : Math.max(1, this.#gap));
    if (!Number.isFinite(t) || (this.#last && t <= this.#last.recorded)) return null;
    this.#gap = null;
    this.#last = { sensor: sensorTime, recorded: t };
    return t;
  }
  markGap(seconds) { if (this.#last) this.#gap = (this.#gap ?? 0) + seconds; }
}

/** Gefilterte Kurven [{ t, v, segment }]; `segment` zählt Abschnitte zwischen Lücken. */
export function makeCurve(samples, calibration, mode) {
  const filter = new LowPassFilter();
  let segment = 0, last = null;
  return samples.map(s => {
    if (last !== null && s.t - last > GAP) segment += 1;
    last = s.t;
    return { t: s.t, v: filter.add(s.t, axes(calibration, s, mode)), segment };
  });
}

// MARK: Export, gleiche Spalten wie die iOS-App

const COLUMNS = [
  'time_s', 'long_g', 'lat_g', 'vert_g', 'long_filtered_g', 'lat_filtered_g', 'vert_filtered_g',
  'long_ios_g', 'lat_ios_g', 'vert_ios_g', 'user_x_g', 'user_y_g', 'user_z_g', 'gravity_x_g', 'gravity_y_g', 'gravity_z_g',
];

export function exportSession(meta, samples, format) {
  const filter = new LowPassFilter();
  const rows = samples.map(s => {
    const raw = axes(meta.calibration, s, meta.mode);
    return [s.t, ...raw, ...filter.add(s.t, raw), ...compensatedAxes(meta.calibration, s), ...s.u, ...s.g]
      .map(x => (Math.round(x * 1e6) / 1e6 + 0).toFixed(6));
  });
  if (format === 'csv') {
    return [['time_s', 'origin', ...COLUMNS.slice(1)].join(','),
      ...rows.map(r => [r[0], meta.origin, ...r.slice(1)].join(','))].join('\n') + '\n';
  }
  return `{"meta":${JSON.stringify(meta)},"samples":[\n${
    rows.map(r => `{${r.map((x, i) => `"${COLUMNS[i]}":${x}`).join(',')}}`).join(',\n')}\n]}\n`;
}
