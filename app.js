import * as core from './core.js';
import * as track from './track.js';
import * as sharing from './share.js';
import { buildCourse, describeFinish, distanceAt, findFinish } from './course.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const MODES = { car: 'Auto', coaster: 'Achterbahn', other: 'Sonstiges' };
const DIRECTIONS = [['Beschleunigen', 'accelerating', '--green', '↓'], ['Bremsen', 'braking', '--red', '↑'],
  ['Links', 'left', '--orange', '←'], ['Rechts', 'right', '--blue', '→']];
/** `?demo` spielt erfundene Werte ab, zum Ausprobieren ohne Sensor. Immer sichtbar als DEMO markiert. */
const DEMO = new URLSearchParams(location.search).has('demo');
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
/** Nutzertexte für `innerHTML` entschärfen. */
const esc = text => String(text ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const KEY = DEMO ? 'demo-calibration' : 'calibration'; // Erfundene Montage nie für echte Fahrten verwenden.

// MARK: Texte

const format = (digits, sign = 'auto') => new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: sign });
const plain = format(2), signed = format(2, 'exceptZero'), oneDigit = format(1);
const gText = (g, withSign = false) => (withSign ? signed : plain).format(Math.round(g * 100) / 100 + 0);
const durationText = s => {
  s = Math.floor(s);
  const pad = n => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
};
const dateText = iso => new Date(iso).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

const STALLED = 'Der Sensor liefert gerade keine Werte. Öffne GMeter neu, falls das bleibt.';
let messageText = '';
function message(text) {
  messageText = text ?? '';
  for (const box of $$('.message')) {
    box.replaceChildren();
    if (!messageText) continue;
    const close = document.createElement('button');
    close.textContent = '✕';
    close.ariaLabel = 'Hinweis schließen';
    close.onclick = () => message('');
    box.append(messageText, close);
  }
}

// MARK: Speicher (IndexedDB): `meta` je Session, `chunks` mit je etwa 0,5 s Messwerten und Tempo, `cars`

const done = request => new Promise((ok, fail) => { request.onsuccess = () => ok(request.result); request.onerror = () => fail(request.error); });
const database = new Promise((ok, fail) => {
  const open = indexedDB.open('gmeter', 2);
  open.onupgradeneeded = e => {
    if (e.oldVersion < 1) {
      open.result.createObjectStore('meta', { keyPath: 'id' });
      open.result.createObjectStore('chunks', { autoIncrement: true }).createIndex('session', 'session');
    }
    if (e.oldVersion < 2) open.result.createObjectStore('cars', { keyPath: 'id' });
  };
  open.onblocked = () => message('Schließ GMeter in den anderen Tabs.');
  open.onsuccess = () => {
    open.result.onversionchange = () => open.result.close(); // Eine neuere Version in einem anderen Tab nicht blockieren.
    ok(open.result);
  };
  open.onerror = () => fail(open.error);
});
database.catch(() => {}); // Der erste Zugriff meldet den Fehler.
async function transaction(mode, work) {
  const tx = (await database).transaction(['meta', 'chunks', 'cars'], mode);
  const finished = new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = tx.onerror = () => fail(tx.error ?? new Error('Speichern abgebrochen')); });
  // Wirft `work` nach dem ersten Schreiben, darf nichts davon stehen bleiben.
  const worked = (async () => work(tx.objectStore('meta'), tx.objectStore('chunks'), tx.objectStore('cars')))()
    .catch(error => { try { tx.abort(); } catch { /* schon abgebrochen */ } throw error; });
  const [result] = await Promise.all([worked, finished]);
  return result;
}
const saveMeta = meta => transaction('readwrite', m => done(m.put(meta)));
/** Messwerte und Tempo einer Session. Bei automatischen Fahrten ohne den Stillstand nach dem Ende. */
async function loadSession(meta) {
  const chunks = await transaction('readonly', (_, c) => done(c.index('session').getAll(meta.id)));
  const end = meta.run?.end ?? Infinity;
  const samples = chunks.flatMap(({ data }) =>
    Array.from({ length: data.length / 7 }, (_, i) => ({ t: data[7 * i], u: [...data.subarray(7 * i + 1, 7 * i + 4)], g: [...data.subarray(7 * i + 4, 7 * i + 7)] })));
  const speed = chunks.flatMap(({ speed: s = [] }) => Array.from({ length: s.length / 2 }, (_, i) => [s[2 * i], s[2 * i + 1]]));
  return { samples: samples.filter(s => s.t <= end), speed: speed.filter(([t]) => t <= end).sort((a, b) => a[0] - b[0]) };
}
const listCars = async () => (await transaction('readonly', (_, __, cars) => done(cars.getAll()))).sort((a, b) => a.model.localeCompare(b.model, 'de'));
const saveCar = car => transaction('readwrite', (_, __, cars) => done(cars.put(car)));
const deleteCar = id => transaction('readwrite', (_, __, cars) => done(cars.delete(id)));
const deleteSession = id => transaction('readwrite', async (m, c) => {
  m.delete(id);
  for (const key of await done(c.index('session').getAllKeys(id))) c.delete(key);
});
/** Ersetzt eine ältere importierte Fassung, nie eine eigene Fahrt. Prüfen und Schreiben in einer Transaktion. */
const importRun = ({ meta, data }) => transaction('readwrite', async (m, c) => {
  const result = sharing.checkReplace(await done(m.get(meta.id)), meta);
  for (const key of await done(c.index('session').getAllKeys(meta.id))) c.delete(key);
  m.put(meta);
  c.add({ session: meta.id, data: Float64Array.from(data.samples.flatMap(s => [s.t, ...s.u, ...s.g])),
    ...(data.speed.length && { speed: Float64Array.from(data.speed.flat()) }) });
  return result;
});
const finalize = (meta, status) => evaluate({ ...meta, status });

// MARK: Auswertung und fliegendes Ziel

const CALC = 2; // Erhöhen, wenn sich die Rechnung ändert: Gespeicherte Fahrten werden dann beim Öffnen neu ausgewertet.
const trackOf = meta => sharing.trackKey(meta.run?.track);
let finishes = stored('finishes', {}); // Ziel je Strecke aus `describeFinish`, erfundene Fahrten getrennt
const finishKey = meta => (meta.origin === 'demo' ? 'demo:' : '') + trackOf(meta);
const finishOf = meta => (meta.run?.end != null && trackOf(meta) ? finishes[finishKey(meta)] : undefined);
/** Tempo zu dem Zeitpunkt, an dem es galt. Das Tempo der Demo kommt ohne Verzug. */
const realSpeed = (meta, speed) => (meta.origin === 'demo' ? speed : track.alignSpeed(speed));

/** Rechnet Ziel und Zusammenfassung neu und speichert beides. */
async function evaluate(meta) {
  const { samples, speed } = await loadSession(meta), finish = finishOf(meta);
  const next = { ...meta, calc: CALC };
  if (meta.run) {
    next.run = { ...meta.run };
    delete next.run.finish;
    if (finish) next.run.finish = findFinish(buildCourse(samples, meta.calibration, realSpeed(meta, speed)), finish);
  }
  const end = next.run?.finish ?? Infinity;
  next.summary = core.analyze(samples.filter(s => s.t <= end), meta.calibration, meta.mode);
  await saveMeta(next);
  return next;
}

// MARK: Zustand

let state = 'busy'; // idle, armed, recording, paused, busy
let sensor = 'off'; // off, on, missing
let mode = stored('mode', 'car');
let calibration = stored(KEY, null);
let keepAwake = stored('keepAwake', true);
let sessions = [], finished = null, safetyConfirmed = false;
let profile = stored('profile', null); // { id, name, photo }
if (!profile) {
  // Ohne HTTPS fehlt `randomUUID`. Die App muss trotzdem laden, um genau das zu melden.
  profile = { id: crypto.randomUUID?.(), name: String(stored('driver', '')).trim().slice(0, 40), photo: null };
  try { store('profile', profile); } catch (error) { message(`Profil nicht gespeichert: ${error.message}`); }
}

let current = [0, 0, 0], filter, analyzer, capture = null;
let recording = null; // { meta, clock, monitor, detector, buffer, speed, lastFlush, elapsed, last, sensorLast, interrupted, writes, error, release }
let armed = null; // { detector, release, error }: wartet auf das Losfahren
let auto = stored('auto', true), autoConfirmed = false, lastSensorTime = 0;
const isAuto = () => auto && mode === 'car';
let interruptedAt = null, lastSampleAt = 0, rate = 0, rateWindow = { start: 0, count: 0 };

function resetDisplay() {
  filter = new core.LowPassFilter();
  analyzer = new core.SessionAnalyzer();
  current = [0, 0, 0];
}
resetDisplay();

function process(s) {
  lastSampleAt = performance.now();
  lastSensorTime = s.t;
  rateWindow.count += 1;
  const span = s.t - rateWindow.start;
  if (span >= 1 || span < 0) {
    rate = span > 0 && span < 2 ? rateWindow.count / span : 0;
    rateWindow = { start: s.t, count: 0 };
  }
  advanceCapture(s);
  if (!calibration) return;
  const v = core.axes(calibration, s, mode);
  current = filter.add(s.t, v);
  if (!recording?.interrupted) analyzer.add(s.t, v);
  if (armed?.detector) {
    const event = armed.detector.add(s);
    if (event) startRun(event.samples);
    return;
  }
  if (!recording) return;
  // Auch in der Pause, denn dort rückt man das Handy zurecht.
  recording.monitor?.add(s);
  if (recording.interrupted) return;
  append(s);
  if (recording.detector?.add(s)) { recording.autoStopped = true; beep(true); stopRecording(); }
}

// MARK: Sensor

async function enableSensor() {
  if (sensor === 'on') return true;
  if (DEMO) { startDemo(); sensor = 'on'; render(); return true; }
  if (!('DeviceMotionEvent' in window) || !isSecureContext) return sensorMissing();
  try {
    // Beide Anfragen noch im selben Antippen stellen, sonst lehnt iOS die zweite ab.
    const answers = await Promise.all([DeviceMotionEvent, window.DeviceOrientationEvent].map(E => E?.requestPermission?.() ?? 'granted'));
    if (answers[0] !== 'granted') {
      message('Zugriff abgelehnt. Schließ GMeter ganz, öffne es neu und erlaube „Bewegung & Ausrichtung“.');
      return false;
    }
  } catch (error) { message(`Sensor nicht verfügbar: ${error.message}`); return false; }

  let sign = 0, orientation = null, resolve;
  const first = new Promise(ok => { resolve = ok; });
  const since = performance.now();
  addEventListener('deviceorientation', e => { orientation = e; });
  addEventListener('devicemotion', e => {
    const a = e.acceleration, total = e.accelerationIncludingGravity;
    if (a?.x == null || total?.x == null || document.hidden) return;
    const u = [a.x / core.G, a.y / core.G, a.z / core.G];
    const g = [total.x / core.G - u[0], total.y / core.G - u[1], total.z / core.G - u[2]];
    if (!sign) {
      // Das Vorzeichen einmal festlegen, danach nie mehr ändern. Ohne klare Antwort nach 1 s gilt: nur iOS kennt requestPermission.
      if (orientation?.beta != null) sign = core.motionSign(g, orientation.beta, orientation.gamma);
      if (!sign && performance.now() - since > 1000) sign = DeviceMotionEvent.requestPermission ? 1 : -1;
      if (!sign) return;
    }
    resolve(true);
    process({ t: e.timeStamp / 1000, u: core.scale(u, sign), g: core.scale(g, sign) });
  });
  const works = await Promise.race([first, new Promise(ok => setTimeout(ok, 3000, false))]);
  if (!works) return sensorMissing();
  sensor = 'on';
  navigator.storage?.persist?.();
  render();
  return true;
}
function sensorMissing() {
  sensor = 'missing';
  $('#needSensor h2').textContent = 'Kein Bewegungssensor';
  $('#needSensor p').textContent = 'Dieses Gerät liefert keine Bewegungsdaten. Öffne GMeter auf dem iPhone in Safari über HTTPS.';
  render();
  return false;
}

let demoScene = 'drive', demoStart = 0;
function showDemo(scene) { demoScene = scene; demoStart = performance.now(); }
function startDemo() {
  showDemo('drive');
  lastSampleAt = performance.now();
  // Für die automatische Fahrt: 3 s Stand, eine Runde, danach Bremsen bis zum Stillstand.
  const run = [[3, 0, 0, 0], [7, .5, 0, 0], [8, -.7, 0, .05], [11, 0, 1.1, .1], [13, .4, 0, 0], [16, 0, -1, .1], [Infinity, -.8, 0, 0]];
  let speed = 0, reportedAt = 0;
  const lap = [[2, 0, 0, 0], [5, .5, 0, 0], [6.5, -1, 0, .05], [10, 0, 1.2, .15], [12, .45, 0, -.1], [13, -.7, 0, 0], [16, 0, -1.1, .1], [18, .3, 0, 0]];
  let smooth = [0, 0, 0], last = performance.now();
  setInterval(() => {
    if (document.hidden) return;
    const now = performance.now(), dt = (now - last) / 1000, t = (now - demoStart) / 1000;
    last = now;
    const target = demoScene === 'run' ? run.find(p => t < p[0]).slice(1) : demoScene === 'drive' ? lap.find(p => t % 18 < p[0]).slice(1) : demoScene === 'launch' ? [.3, 0, 0] : [0, 0, 0];
    smooth = smooth.map((x, i) => x + (target[i] - x) * (1 - Math.exp(-6 * dt)));
    if (t < 3) speed = 0;
    const parked = demoScene === 'run' && (t < 3 || (t > 16 && speed <= 0));
    if (demoScene === 'run') {
      if (parked) smooth = [0, 0, 0]; else speed = Math.max(0, speed + smooth[0] * core.G * dt);
      if (now - reportedAt >= 1000) { reportedAt = now; addSpeed(now / 1000, speed); }
    }
    const still = demoScene === 'standstill' || parked, noise = still ? .003 : .03;
    const [f, r, u] = (still ? [0, 0, 0] : smooth).map(x => x + (Math.random() * 2 - 1) * noise);
    process({ t: now / 1000, u: [-r, -u, f], g: [0, -1, 0] });
  }, 1000 / 60);
}

// MARK: Display anlassen, Ton

let wakeLock = null;
async function updateWakeLock() {
  const wanted = keepAwake && !document.hidden && (state === 'recording' || state === 'armed' || capture !== null);
  if (wanted && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
  else if (!wanted) { wakeLock?.release(); wakeLock = null; }
}
let audio = null;
/** Nur nach einem Antippen erlaubt der Browser später Töne. */
function unlockAudio() {
  audio ??= window.AudioContext ? new AudioContext() : null;
  audio?.resume();
}
function beep(ok) {
  if (!audio) return;
  const tone = audio.createOscillator();
  tone.frequency.value = ok ? 880 : 220;
  tone.connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + .25);
}

// MARK: Aufnahme

/** Verhindert, dass ein zweiter Tab diese Aufnahme als „abgebrochen“ rettet. */
async function lockRecording() {
  if (!navigator.locks) return () => {};
  return new Promise((ok, fail) => navigator.locks.request('gmeter', { ifAvailable: true }, lock => {
    if (!lock) return fail(new Error('GMeter nimmt schon in einem anderen Tab auf.'));
    return new Promise(release => ok(release));
  }).catch(fail));
}

/** Angaben zur Fahrt nach dem Schema `Run` aus dem Plan. `end` ist die Fahrzeit einer automatischen Fahrt. */
const newRun = (automatic, trackName = '', car = null) => ({ auto: automatic, end: null, driver: profile.name, track: trackName, car,
  fuelPercent: null, passengers: 0, load: 0, surface: 'dry', weight: null });

async function startRecording() {
  if (state !== 'idle' || !calibration || sensor !== 'on') return;
  state = 'busy';
  render();
  try {
    beginRecording(mode === 'car' ? newRun(false) : null, [], await lockRecording());
    if (document.hidden) interrupt();
  } catch (error) {
    state = 'idle';
    message(`Aufnahme nicht möglich: ${error.message}`);
  }
  render();
}

/** Beginnt ohne Warten, damit beim automatischen Start kein Messwert verloren geht. */
function beginRecording(run, samples, release, detector = null) {
  const meta = { formatVersion: 1, id: crypto.randomUUID(), date: new Date().toISOString(), mode, origin: DEMO ? 'demo' : 'sensor',
    sampleRate: Math.round(rate), calibration, status: 'recording', summary: new core.SessionAnalyzer().summary, ...(run && { run }) };
  resetDisplay();
  recording = { meta, clock: new core.RecordingClock(), monitor: mode === 'coaster' ? null : new core.MountMonitor(core.normalize(calibration.restForce)),
    detector, buffer: [], speed: detector && gps === 'on' ? [0, 0] : [], lastFlush: 0, elapsed: 0, last: null, sensorLast: 0, interrupted: false, writes: Promise.resolve(), error: null, release };
  write(() => saveMeta(meta));
  finished = null;
  message('');
  state = 'recording';
  for (const s of samples) {
    const v = core.axes(calibration, s, mode);
    current = filter.add(s.t, v);
    analyzer.add(s.t, v);
    recording.monitor?.add(s);
    append(s);
  }
}

function append(s) {
  const t = recording.clock.next(s.t);
  if (t === null) return;
  if (recording.last !== null && t - recording.last <= core.GAP) recording.elapsed += t - recording.last;
  recording.last = t;
  recording.sensorLast = s.t;
  recording.buffer.push(t, ...s.u, ...s.g);
  if (t - recording.lastFlush >= .5) flush();
}
function flush() {
  const r = recording;
  if (!r?.buffer.length || r.error) return;
  const chunk = { session: r.meta.id, data: Float64Array.from(r.buffer), ...(r.speed.length && { speed: Float64Array.from(r.speed) }) };
  r.buffer = [];
  r.speed = [];
  r.lastFlush = r.last;
  write(() => transaction('readwrite', (_, c) => done(c.add(chunk))));
}
/** Schreibt der Reihe nach. Nach dem ersten Fehler wird nichts mehr geschrieben, sonst fehlte mittendrin etwas. */
function write(work) {
  const r = recording;
  r.writes = r.writes.then(() => (r.error ? null : work())).catch(error => {
    if (r.error) return;
    r.error = error;
    stopRecording(`Aufnahme beendet: ${error.message} Bis dahin gesicherte Daten bleiben erhalten.`);
  });
}

function interrupt() {
  recording.interrupted = true;
  recording.clock.markGap(0);
  flush();
  interruptedAt ??= Date.now();
}
function endInterruption() {
  const seconds = Math.max(0, (Date.now() - interruptedAt) / 1000);
  recording.clock.markGap(seconds);
  recording.interrupted = false;
  interruptedAt = null;
  return seconds;
}
function togglePause() {
  if (state === 'recording') { interrupt(); state = 'paused'; } else if (state === 'paused') { endInterruption(); state = 'recording'; }
  render();
}

async function stopRecording(reason) {
  if (state !== 'recording' && state !== 'paused') return;
  state = 'busy';
  interruptedAt = null;
  const r = recording;
  if (r.detector) {
    // Die Fahrt endet mit dem Stillstand, nicht erst mit seiner Erkennung.
    const cut = r.sensorLast - r.detector.manualEnd(r.sensorLast);
    r.meta.run.end = Math.max(0, r.last - cut);
    if (!r.autoStopped && cut > 1) message(`Das Ende wurde um ${oneDigit.format(cut)} s zurückgesetzt, weil das Auto da schon stand.`);
    stopSpeed();
  }
  r.interrupted = true;
  flush();
  render();
  // Nicht auf `r.writes` warten, wenn der Aufruf selbst daraus kommt; dann ist ohnehin alles erledigt.
  if (!r.error) await r.writes;
  try {
    finished = await finalize(r.meta, 'complete');
    message(reason ?? (r.error ? `Gespeichert, aber die letzten Messwerte fehlen: ${r.error.message}` : messageText));
  } catch (error) {
    finished = null;
    message([reason, `Speichern unvollständig: ${error.message} Gib Speicher frei und öffne GMeter neu.`].filter(Boolean).join(' '));
  }
  recording = null;
  r.release();
  if (DEMO) showDemo('drive');
  state = 'idle';
  await reloadSessions();
  if (finished) showResult(finished);
  render();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    disarm('Warten abgebrochen, weil GMeter nicht im Vordergrund war.');
    endCapture(new Error('Messung abgebrochen.'));
    if (state === 'recording') interrupt();
  } else {
    if (state === 'recording' && recording.interrupted) {
      message(`Die Messung war ${Math.round(endInterruption())} s unterbrochen, weil GMeter nicht im Vordergrund war.`);
    }
    lastSampleAt = performance.now();
  }
  updateWakeLock();
});
addEventListener('pagehide', flush);

// MARK: Automatische Fahrt

let watch = null, gps = 'waiting', lastPosition = null, onPosition = null; // gps: waiting, on, weak, off
function watchSpeed() {
  gps = 'waiting';
  lastPosition = null;
  if (DEMO) { gps = new URLSearchParams(location.search).has('nogps') ? 'off' : 'on'; return Promise.resolve(); }
  if (!navigator.geolocation) { gps = 'off'; return Promise.resolve(); }
  // Auf die Antwort zur Freigabe warten, sonst erschüttert das Antippen die Messung im Stand.
  return new Promise(resolve => {
    onPosition = resolve;
    setTimeout(resolve, 15000);
    watch = navigator.geolocation.watchPosition(position => {
      const v = track.positionSpeed(lastPosition, position);
      lastPosition = position;
      // „Bereit“ erst, wenn wirklich ein Tempo ankommt, sonst wartet man vergeblich auf den Stopp.
      if (v !== null) gps = 'on'; else if (position.coords.accuracy > 50) gps = 'weak';
      if (v !== null) addSpeed(track.gpsTime(position.timestamp, performance.timeOrigin, lastSensorTime), v);
      onPosition();
      renderReady();
    }, error => {
      if (error.code === error.PERMISSION_DENIED) gps = 'off';
      if (gps === 'off') onPosition();
      renderReady();
    }, { enableHighAccuracy: true, maximumAge: 0 });
  });
}
function stopSpeed() {
  if (watch !== null) navigator.geolocation.clearWatch(watch);
  watch = lastPosition = null;
}
function addSpeed(t, v) {
  if (gps === 'off') return;
  armed?.detector?.addSpeed(t, v);
  if (!recording?.detector) return;
  recording.detector.addSpeed(t, v);
  if (!recording.interrupted && recording.last !== null) recording.speed.push(Math.max(0, recording.last - (recording.sensorLast - t)), v);
}

async function arm() {
  if (state !== 'idle' || !calibration || sensor !== 'on') return;
  const own = armed = { detector: null, release: () => {}, error: '' };
  state = 'armed';
  rememberRun();
  render();
  try {
    const release = await lockRecording();
    if (armed !== own) return release();
    own.release = release;
    await watchSpeed();
    if (armed === own) await measureStandstill(own);
  } catch (error) { if (armed === own) disarm(`Automatik nicht möglich: ${error.message}`); }
}
async function measureStandstill(own) {
  own.error = '';
  if (DEMO) showDemo('standstill');
  try {
    const { rest, noise } = await new Promise((resolve, reject) => { capture = { progress: 0, samples: [], resolve, reject, raw: true }; renderReady(); });
    if (armed !== own) return;
    if (core.dot(core.normalize(rest), core.normalize(calibration.restForce)) < Math.cos(Math.PI / 18)) {
      disarm('');
      restForce = rest;
      step('direction', 'Das Handy sitzt anders als beim letzten Einmessen. Leg die Fahrtrichtung neu fest und tippe danach wieder auf „Bereit machen“.');
      $('#calibration').showModal();
      return;
    }
    calibration = core.makeCalibration(rest, calibration.forward);
    store(KEY, calibration);
    resetDisplay();
    own.detector = new track.RunDetector({ restForce: rest, noise });
    if (DEMO) showDemo('run');
    beep(true);
  } catch (error) {
    if (armed !== own) return;
    own.error = error.message;
    beep(false);
  }
  renderReady();
}
function startRun(samples) {
  const { detector, release } = armed, last = stored('lastRun', {});
  armed = null;
  const car = cars.find(c => c.id === last.car);
  beginRecording(newRun(true, last.track, car && { ...car }), samples, release, detector);
  render();
}
function disarm(text) {
  if (!armed) return;
  armed.release();
  armed = null;
  stopSpeed();
  if (DEMO) showDemo('drive');
  endCapture(new Error('Messung abgebrochen.'));
  state = 'idle';
  message(text);
  render();
}
function renderReady() {
  $('#ready').hidden = state !== 'armed';
  if (!armed) return;
  const waiting = !!armed.detector, measuring = !!capture;
  $('#ready h2').textContent = waiting ? 'Bereit' : armed.error ? 'Noch einmal messen' : 'Stehen bleiben';
  $('#readyText').textContent = waiting ? 'Losfahren startet die Zeit.' : armed.error
    || (measuring ? 'Motor laufen lassen, Handy nicht berühren.' : 'Standort freigeben. GMeter braucht das Tempo, um das Anhalten zu erkennen.');
  $('#ready progress').hidden = !measuring;
  $('#readyGps').textContent = gps === 'on' ? 'GPS bereit' : gps === 'waiting' ? 'GPS wird gesucht. Ohne GPS musst du von Hand stoppen.'
    : gps === 'weak' ? 'GPS zu ungenau: Stoppen musst du von Hand. Prüf „Genauer Standort“ in den iPhone-Einstellungen.'
    : 'Kein GPS: Die Fahrt startet von selbst, stoppen musst du von Hand.';
  const last = stored('lastRun', {});
  $('#readyRun').textContent = [last.track, cars.find(c => c.id === last.car)?.model].filter(Boolean).join(' · ');
  $('#readyRetry').hidden = !armed.error;
}
$('#readyCancel').onclick = () => disarm('');
$('#readyRetry').onclick = () => measureStandstill(armed);
$('#auto').onchange = e => {
  if (e.target.checked && !autoConfirmed && !confirm('Nur auf abgesperrter Strecke. Nicht im öffentlichen Straßenverkehr.')) e.target.checked = false;
  autoConfirmed ||= e.target.checked;
  auto = e.target.checked;
  store('auto', auto);
  render();
};
const rememberRun = () => store('lastRun', { car: $('#runCar').value, track: $('#runTrack').value.trim() });
$('#runCar').onchange = $('#runTrack').onchange = rememberRun;

// MARK: Handy einmessen

let restForce = null;
function step(name, error = '') {
  for (const box of $$('#calibration [data-step]')) box.hidden = box.dataset.step !== name;
  $('#calibration .error').textContent = error;
  $('#closeCalibration').textContent = name === 'done' ? 'Fertig' : 'Abbrechen';
}
function advanceCapture(s) {
  if (!capture) return;
  try {
    let result = null;
    if (capture.learner) {
      result = capture.learner.add(s);
      capture.progress = capture.learner.progress;
    } else {
      // 0,7 s warten, damit das Antippen nicht mitgemessen wird.
      capture.start ??= s.t + .7;
      if (s.t < capture.start) return;
      capture.samples.push(s);
      capture.progress = (s.t - capture.samples[0].t) / core.REST_DURATION;
      if (capture.progress >= 1) {
        const rest = core.measureRest(capture.samples);
        result = capture.raw ? { rest, noise: track.restNoise(capture.samples) } : rest;
      }
    }
    if (result) endCapture(null, result);
  } catch (error) { endCapture(error); }
}
function endCapture(error, result) {
  if (!capture) return;
  const { resolve, reject } = capture;
  capture = null;
  updateWakeLock();
  if (error) reject(error); else resolve(result);
}
async function runCapture(running, fallback, scene, options, then) {
  unlockAudio();
  step(running);
  if (DEMO) showDemo(scene);
  try {
    const result = await new Promise((resolve, reject) => { capture = { progress: 0, samples: [], resolve, reject, ...options }; updateWakeLock(); });
    then(result);
    beep(true);
  } catch (error) { step(fallback, error.message); beep(false); }
  if (DEMO) showDemo('drive');
}
function saveCalibration(hint) {
  calibration = core.makeCalibration(restForce, hint);
  store(KEY, calibration);
  resetDisplay();
  step('done');
  render();
}
async function openCalibration() {
  if (state !== 'idle' || !await enableSensor()) return;
  step('intro');
  $('#calibration').showModal();
}
$('#measure').onclick = () => runCapture('measuring', 'intro', 'standstill', {}, r => { restForce = r; step('direction'); });
$('#learn').onclick = () => runCapture('learning', 'direction', 'launch', { learner: new core.ForwardLearner(restForce) }, saveCalibration);
$('#saveSide').onclick = () => { try { saveCalibration(core.SIDES[$('#side').value]); } catch (error) { step('direction', error.message); } };
$('#closeCalibration').onclick = () => $('#calibration').close();
$('#calibration').onclose = () => endCapture(new Error('Messung abgebrochen.'));

// MARK: Anzeige

/** Löst `light-dark()` auf, das Canvas nicht versteht. */
function color(name, element) {
  element.style.color = `var(${name})`;
  return getComputedStyle(element).color;
}
function prepare(canvas) {
  const box = canvas.getBoundingClientRect(), k = devicePixelRatio || 1;
  const w = Math.round(box.width * k), h = Math.round(box.height * k);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const x = canvas.getContext('2d');
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, box.width, box.height);
  x.font = '12px system-ui';
  return [x, box.width, box.height];
}

/** Zeigt, wohin es dich drückt: Gas unten, Bremsen oben, Rechtskurve links. */
function drawCircle(canvas, v, peak) {
  const [x, w, h] = prepare(canvas);
  if (w < 60 || h < 60) return;
  const largest = Math.max(peak.accelerating, peak.braking, peak.left, peak.right);
  const max = [1.5, 2, 3, 5].find(g => g >= largest) ?? 8;
  const radius = Math.min(w, h) / 2 - 18, cx = w / 2, cy = h / 2;
  const at = (lat, long) => { const [dx, dy] = core.circleOffset([long, lat]); return [cx + dx / max * radius, cy + dy / max * radius]; };
  const text = color('--text', canvas), dim = color('--dim', canvas);
  const ring = g => { x.beginPath(); x.arc(cx, cy, g / max * radius, 0, 7); x.stroke(); };
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.strokeStyle = x.fillStyle = dim;
  x.lineWidth = 1;
  x.globalAlpha = .4;
  for (let g = max <= 2 ? .5 : 1, d = g; g < max; g += d) ring(g);
  x.beginPath(); x.moveTo(...at(-max, 0)); x.lineTo(...at(max, 0)); x.moveTo(...at(0, -max)); x.lineTo(...at(0, max)); x.stroke();
  x.globalAlpha = 1;
  for (let g = max <= 2 ? .5 : 1, d = g; g < max; g += d) x.fillText(g.toLocaleString('de-DE'), ...at(-g * .707, -g * .707));
  x.lineWidth = 2;
  ring(max);
  x.fillText('Bremse', cx, cy - radius - 9); x.fillText('Gas', cx, cy + radius + 10);
  x.lineWidth = 5;
  x.lineCap = 'round';
  for (const [key, lat, long, name] of [['accelerating', 0, 1, '--green'], ['braking', 0, -1, '--red'], ['left', -1, 0, '--orange'], ['right', 1, 0, '--blue']]) {
    if (peak[key] <= .005) continue;
    const g = Math.min(peak[key], max), [px, py] = at(lat * g, long * g);
    x.strokeStyle = color(name, canvas);
    x.beginPath(); x.moveTo(px - 12 * long, py - 12 * lat); x.lineTo(px + 12 * long, py + 12 * lat); x.stroke();
  }
  const size = core.combined(v), limit = size > max ? max / size : 1;
  x.fillStyle = text;
  x.beginPath(); x.arc(...at(v[1] * limit, v[0] * limit), 11, 0, 7); x.fill();
}

$('#rows').innerHTML = '<div class="row head"><span>in G</span><span></span><b>Jetzt</b><i>Max.</i></div>'
  + [...DIRECTIONS, ['Vertikal', 'vertical', '--purple']].map(([name, key, c]) =>
    `<div class="row" data-key="${key}" style="--c:var(${c})"><span>${name}</span><div class="meter"><u></u><s></s></div><b></b><i></i></div>`).join('');
const rows = $$('#rows [data-key]').map(row => ({ key: row.dataset.key, bar: row.querySelector('u'), mark: row.querySelector('s'), now: row.querySelector('b'), peak: row.querySelector('i') }));
const liveCircle = $('#live .circle'), driveCircle = $('#drive .circle');

function frame() {
  requestAnimationFrame(frame);
  if (sensor !== 'on' || document.hidden) return;
  // Eingefrorene Zahlen sähen aus wie echte.
  const stalled = performance.now() - lastSampleAt > 1500;
  if (stalled && !messageText) message(STALLED); else if (!stalled && messageText === STALLED) message('');
  if (capture) for (const bar of $$('#calibration progress, #ready progress')) bar.value = Math.min(1, capture.progress);
  const peak = analyzer.peak;
  if (!$('#drive').hidden) {
    $('#total').textContent = gText(core.combined(current));
    $('#totalPeak').textContent = `G gesamt · max. ${gText(peak.combined ?? 0)}`;
    $('#elapsed').textContent = `${state === 'paused' ? '❚❚ Pause ' : '● '}${durationText(recording?.elapsed ?? 0)}`;
    $('#moved').classList.toggle('on', recording?.monitor?.movement?.returned === false);
    drawCircle(driveCircle, current, peak);
  } else if (!$('#values').hidden && !$('#live').hidden && $('#detail').hidden && $('#result').hidden) {
    drawCircle(liveCircle, current, peak);
    const now = { accelerating: Math.max(0, current[0]), braking: Math.max(0, -current[0]), left: Math.max(0, -current[1]), right: Math.max(0, current[1]), vertical: current[2] };
    const vertical = Math.abs(peak.verticalMax) >= Math.abs(peak.verticalMin) ? peak.verticalMax : peak.verticalMin;
    for (const row of rows) {
      const sign = row.key === 'vertical', p = sign ? vertical : peak[row.key], v = now[row.key];
      const full = Math.max(1.5, Math.abs(p), Math.abs(v));
      row.bar.style.transform = `scaleX(${Math.abs(v) / full})`;
      row.mark.style.left = `calc(${Math.abs(p) / full} * (100% - 2px))`;
      row.now.textContent = gText(v, sign);
      row.peak.textContent = gText(p, sign);
    }
  }
  if (!$('#settings').hidden) $('#rate').textContent = `${Math.round(rate)} Hz`;
}

function render() {
  const idle = state === 'idle', driving = state === 'recording' || state === 'paused' || (state === 'busy' && recording !== null);
  $('#needSensor').hidden = sensor === 'on';
  $('#enable').hidden = sensor === 'missing';
  $('#needCalibration').hidden = sensor !== 'on' || !!calibration;
  $('#values').hidden = sensor !== 'on' || !calibration;
  $('#start').disabled = !idle || sensor !== 'on' || !calibration;
  $('#reset').disabled = sensor !== 'on' || !calibration;
  for (const input of $$('[name=mode]')) { input.checked = input.value === mode; input.disabled = !idle; }
  $('#drive').hidden = !driving;
  $('#drive').classList.toggle('paused', state === 'paused');
  $('#driveMode').textContent = MODES[mode];
  $('#pause').hidden = !!recording?.detector; // Mit Pause wären Fahrzeiten nicht vergleichbar.
  $('#autoBox').hidden = mode !== 'car' || $('#values').hidden;
  $('#auto').checked = auto;
  $('#auto').disabled = !idle;
  $('#autoFields').hidden = !auto;
  $('#start').textContent = isAuto() ? 'Bereit machen' : 'Start';
  renderReady();
  $('#pause').textContent = state === 'paused' ? 'Weiter' : 'Pause';
  $('#pause').disabled = $('#stop').disabled = state === 'busy';
  $('#stop span').textContent = state === 'busy' ? 'Speichern …' : 'Stopp halten';
  $('#calibrated').textContent = calibration ? dateText(calibration.date) : 'noch nie';
  $('#rate').textContent = sensor === 'on' ? `${Math.round(rate)} Hz` : '–';
  $('#awake').checked = keepAwake;
  updateWakeLock();
}

// MARK: Sessions, Ergebnis, Details

const badge = meta => meta.origin === 'demo' ? '<span class="demo">DEMO</span>' : '';
const titleOf = meta => meta.run?.track || MODES[meta.mode];
const timeOf = meta => (meta.run?.end != null ? track.runTimeText(sharing.endOf(meta.run)) : durationText(meta.summary.duration));
async function reloadSessions() {
  try {
    sessions = (await transaction('readonly', m => done(m.getAll()))).sort((a, b) => b.date.localeCompare(a.date));
  } catch (error) { message(`Sessions nicht lesbar: ${error.message}`); }
  const names = [...new Set(sessions.map(s => s.run?.track).filter(Boolean))];
  $('#tracks').replaceChildren(...names.map(name => new Option(name, name)));
  // Alles, was Nutzer eintippen, läuft durch `esc`.
  $('#list').innerHTML = sessions.map(s => `<li><button data-id="${s.id}">
    <div class="top"><b>${esc(titleOf(s))}</b>${badge(s)}<span>${timeOf(s)}</span></div><small>${[s.imported && esc(driverName(s)), dateText(s.date), esc(s.run?.car?.model)].filter(Boolean).join(' · ')}</small>
    <div class="peaks">${DIRECTIONS.map(([name, key, c, arrow]) => `<span aria-label="${name}"><span style="color:var(${c})">${arrow}</span> ${gText(s.summary.peak[key])}</span>`).join('')}</div>
    ${s.status === 'recovered' ? '<small>Wiederhergestellt</small>' : s.status === 'recording' ? '<small>Nicht abgeschlossen</small>' : ''}
    ${s.run?.finish === null ? '<small>⚠︎ Ziel nicht gefunden, zählt nicht für die Bestzeit</small>' : ''}
    ${s.summary.mountMoved ? '<small>⚠︎ Handy bewegt</small>' : ''}</button></li>`).join('')
    || '<li class="empty"><h2>Noch keine Sessions</h2><p>Starte im Tab „Live“ eine Aufnahme.</p></li>';
  renderDrivers();
}

function showResult(meta) {
  const held = meta.summary.held, moved = meta.summary.mountMoved;
  $('#resultBody').innerHTML = `<p class="dim">${[titleOf(meta), meta.run?.car?.model].filter(Boolean).map(esc).join(' · ')}${meta.run?.end != null ? '' : ` · ${timeOf(meta)}`} ${badge(meta)}</p>
    ${moved ? `<p class="warning">⚠︎ ${moved.returned ? 'Das Handy war zeitweise gekippt. Die Werte können falsch sein.' : 'Handy verrutscht oder abgenommen. Spätere Werte zählen nicht mit.'}</p>` : ''}
    <div class="figures">${meta.run?.end != null ? `<div><div class="big">${timeOf(meta)}</div><p class="dim">${meta.run.finish ? 'Zeit bis zum Ziel' : 'Fahrzeit'}</p></div>` : ''}
    <div><div class="big">${gText(held.combined ?? 0)}</div><p class="dim">G gesamt über 0,5 s</p></div></div>
    <div class="card">${DIRECTIONS.map(([name, key, c]) => `<div class="line"><span class="name" style="--c:var(${c})">${name}</span><b>${gText(held[key])} G</b></div>`).join('')}</div>`;
  $('#editResult').hidden = meta.mode !== 'car';
  $('#result').hidden = false;
}

let detail = null; // { meta, samples, curve, ranges, total, window, position, selected }
/** Zusammenfassung und Angaben. Höchsttempo erst, wenn die Messwerte geladen sind. */
function showDetail() {
  const { meta, speed } = detail;
  const { peak, held, mountMoved: moved, duration } = meta.summary;
  const cell = (g, sign) => g == null ? '<td>–</td>' : `<td><b>${gText(g, sign)} G</b><small>${oneDigit.format(Math.round(g * core.G * 10) / 10 + 0)} m/s²</small></td>`;
  $('#detailTitle').textContent = titleOf(meta);
  // Importierte Fahrten lassen sich ansehen und löschen, aber nicht bearbeiten oder weitergeben.
  $('#editDetail').hidden = meta.mode !== 'car' || !!meta.imported;
  $('#shareBox').hidden = meta.mode !== 'car' || !!meta.imported || meta.status === 'recording';
  $('#compareRun').hidden = meta.mode !== 'car' || meta.status === 'recording';
  $('#copyRun').hidden = $('#compareRun').hidden;
  $('#rawBox').hidden = !!meta.imported;
  $('#detailBody').innerHTML = `<p>${dateText(meta.date)} · ${meta.run?.end != null ? timeOf(meta) : durationText(duration)} ${badge(meta)}</p>
    ${meta.run?.finish ? `<p class="dim">Zeit bis zum Ziel. Gemessen bis ${track.runTimeText(meta.run.end)}.</p>` : ''}
    ${meta.run?.finish === null ? '<p class="warning">⚠︎ Das Ziel dieser Strecke wurde in dieser Fahrt nicht gefunden. Sie zählt nicht für die Bestzeit.</p>' : ''}
    ${runInfo(meta, speed?.filter(([t]) => t <= (sharing.endOf(meta.run) ?? Infinity)))}
    ${moved ? `<p class="warning">⚠︎ ${moved.returned ? `Das Handy war ab etwa ${durationText(moved.time)} stark gekippt. Hat es sich in der Halterung bewegt, stimmen die Werte dort nicht.`
      : `Handy ab etwa ${durationText(moved.time)} verrutscht oder abgenommen. Spätere Werte zählen nicht für die größten Werte.`}</p>` : ''}
    ${meta.status === 'recovered' ? '<p class="dim">Nach einem Abbruch wiederhergestellt</p>' : ''}
    <h3>Größte Werte</h3><table><tr><th></th><th>Spitze</th><th>Über 0,5 s</th></tr>
    ${[['Gesamt', 'combined', '--text'], ...DIRECTIONS, ['Vertikal max.', 'verticalMax', '--purple'], ['Vertikal min.', 'verticalMin', '--purple']].map(([name, key, c]) =>
      `<tr><td><span class="name" style="--c:var(${c})">${name}</span></td>${cell(peak[key], key.startsWith('vertical'))}${cell(held[key], key.startsWith('vertical'))}</tr>`).join('')}</table>
    <p class="hint">Gesamt: Gas oder Bremse und Kurve zusammen. Spitze: kurzer Höchstwert, auch durch Curbs und Vibration. Über 0,5 s: höchster Durchschnitt über eine halbe Sekunde, aussagekräftiger für Kurven und Bremsen.${meta.mode === 'coaster' ? ' Vertikal enthält die Schwerkraft, im Stand 1 G.' : ''}</p>`;
}

function runInfo(meta, speed = []) {
  const { run } = meta;
  if (!run) return '';
  const lines = [['Fahrer', driverName(meta)], ...sharing.runDetails(run, speed)];
  return `<h3>Angaben</h3><div class="card">${lines.map(([name, value]) => `<div class="line"><span>${name}</span><span>${esc(value)}</span></div>`).join('')}</div>`;
}

async function openDetail(meta) {
  detail = { meta };
  showDetail();
  $('#charts').hidden = true;
  for (const b of $$('[data-export], #shareRun, #copyRun')) b.disabled = true;
  $('#detail').hidden = false;
  $('#detail').scrollTop = 0;
  const own = detail;
  try {
    const { samples, speed: rawSpeed } = await loadSession(meta);
    if (detail !== own) return;
    const speed = realSpeed(meta, rawSpeed);
    const curve = core.makeCurve(samples, meta.calibration, meta.mode);
    const ranges = [0, 1, 2].map(i => curve.reduce(([lo, hi], p) => [Math.min(lo, p.v[i]), Math.max(hi, p.v[i])], [-.5, .5]).map(x => x * 1.05));
    Object.assign(detail, { samples, rawSpeed, speed, course: meta.mode === 'car' ? buildCourse(samples, meta.calibration, speed) : null, curve, ranges, total: Math.max(curve.at(-1)?.t ?? 0, .1), window: null, position: 0, selected: null });
    for (const b of $$('[data-export], #shareRun, #copyRun')) b.disabled = !samples.length;
    $('[name=window][value=""]').checked = true;
    $('#charts').hidden = curve.length < 2;
    $('#scrub').max = detail.total;
    if (speed.length) showDetail();
    showCourse();
    drawCharts();
  } catch (error) { message(`Messwerte nicht lesbar: ${error.message}`); }
}

const visible = () => Math.min(detail.window ?? detail.total, detail.total);
/** Index des ersten Punkts ab `t`. */
function indexAt(curve, t) {
  let low = 0, high = curve.length;
  while (low < high) { const mid = (low + high) >> 1; if (curve[mid].t < t) low = mid + 1; else high = mid; }
  return low;
}
const LEFT = 36;
function drawCharts() {
  if (!detail?.curve || $('#charts').hidden) return;
  const { curve, total, position: from, selected } = detail, span = visible();
  const slider = $('#position');
  slider.hidden = span >= total;
  slider.max = total - span;
  slider.value = from;
  const nearest = t => {
    const i = indexAt(curve, t), a = curve[i - 1], b = curve[i];
    return !a ? b : !b ? a : t - a.t < b.t - t ? a : b;
  };
  const marked = selected === null ? null : nearest(selected), shown = marked ?? nearest(0);
  const speed = detail.speed.reduce((best, s) => (Math.abs(s[0] - shown.t) < Math.abs((best?.[0] ?? Infinity) - shown.t) ? s : best), null);
  const text = `${track.runTimeText(shown.t)} · ${track.describe(shown.v, speed && Math.abs(speed[0] - shown.t) <= 2 ? speed[1] : null)}`;
  $('#moment').textContent = text;
  $('#scrub').value = shown.t;
  $('#scrub').setAttribute('aria-valuetext', text);
  drawCourse(shown.t);
  for (const canvas of $$('#charts .chart canvas')) {
    const i = +canvas.dataset.axis, [lo, hi] = detail.ranges[i], [x, w, h] = prepare(canvas);
    const px = t => LEFT + (t - from) / span * (w - LEFT), py = g => (hi - g) / (hi - lo) * (h - 18);
    const dim = color('--dim', canvas), line = color(canvas.dataset.color, canvas);
    x.fillStyle = x.strokeStyle = dim;
    x.textBaseline = 'middle';
    const gStep = [.5, 1, 2, 5].find(s => (hi - lo) / s <= 5) ?? 10;
    for (let g = Math.ceil(lo / gStep) * gStep; g <= hi; g += gStep) {
      x.globalAlpha = Math.abs(g) < 1e-9 ? .8 : .25;
      x.fillRect(LEFT, py(g), w - LEFT, 1);
      x.globalAlpha = 1;
      x.fillText(oneDigit.format(g + 0), 0, Math.max(7, py(g)));
    }
    const tStep = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find(s => s >= span / 5) ?? span / 5;
    x.textAlign = 'center';
    for (let t = Math.ceil(from / tStep) * tStep; t <= from + span; t += tStep) x.fillText(durationText(t), Math.min(w - 14, Math.max(LEFT + 10, px(t))), h - 6);
    x.textAlign = 'left';
    // Je Pixelspalte Minimum und Maximum, damit kurze Spitzen beim Ausdünnen nicht verschwinden.
    x.save();
    x.beginPath(); x.rect(LEFT, 0, w - LEFT, h - 18); x.clip();
    x.strokeStyle = line;
    x.lineWidth = 1.5;
    x.lineJoin = 'round';
    x.beginPath();
    let segment = -1;
    const end = Math.min(curve.length, indexAt(curve, from + span) + 1);
    for (let k = Math.max(0, indexAt(curve, from) - 1); k < end;) {
      const column = Math.floor(px(curve[k].t)), start = k;
      let low = k, high = k;
      while (k < end && curve[k].segment === curve[start].segment && Math.floor(px(curve[k].t)) === column) {
        if (curve[k].v[i] < curve[low].v[i]) low = k;
        if (curve[k].v[i] > curve[high].v[i]) high = k;
        k += 1;
      }
      for (const p of [Math.min(low, high), Math.max(low, high)]) {
        if (curve[p].segment !== segment) { segment = curve[p].segment; x.moveTo(px(curve[p].t), py(curve[p].v[i])); }
        else x.lineTo(px(curve[p].t), py(curve[p].v[i]));
      }
    }
    x.stroke();
    const { finish } = detail.meta.run ?? {};
    if (finish && finish < from + span) {
      // Was nach dem Ziel kommt, zählt nicht.
      x.globalAlpha = .75;
      x.fillStyle = getComputedStyle($('#detail')).backgroundColor;
      x.fillRect(px(finish), 0, w, h);
      x.globalAlpha = 1;
      x.fillStyle = dim; x.fillRect(px(finish), 0, 2, h);
    }
    if (marked) {
      x.fillStyle = dim; x.fillRect(px(marked.t), 0, 1, h);
      x.fillStyle = line; x.beginPath(); x.arc(px(marked.t), py(marked.v[i]), 4, 0, 7); x.fill();
    }
    x.restore();
    canvas.parentElement.querySelector('span').textContent = marked
      ? `${gText(marked.v[i], true)} G bei ${Math.floor(marked.t / 60)}:${(Math.floor(marked.t % 60 * 10) / 10).toFixed(1).padStart(4, '0').replace('.', ',')}` : '';
  }
}

// MARK: Strecke in 3D

const HIGHER = 2, TILT = .55, STRIDE = 8; // Höhe doppelt, Blick schräg von oben, ein Teilstück je 8 m
let view = null; // { yaw, center, radius, low, top }
const speedColor = (v, top) => `hsl(${Math.round(120 * Math.min(1, v * 3.6 / top))} 85% 45%)`;

function refreshDetail(meta) {
  if (detail?.meta.id !== meta.id) return;
  detail.meta = meta;
  showDetail();
  if (!detail.curve) return;
  showCourse();
  drawCharts();
}

function showCourse() {
  const { meta, course } = detail;
  $('#course').hidden = $('#finishBox').hidden = !course;
  if (!course) return;
  if (view?.id !== meta.id) {
    const range = key => { const all = course.map(p => p[key]); return [Math.min(...all), Math.max(...all)]; };
    const [x, y, z] = ['x', 'y', 'z'].map(range), center = [(x[0] + x[1]) / 2, (y[0] + y[1]) / 2], end = course.at(-1);
    // Die Fahrt läuft zuerst von links unten nach rechts oben.
    view = { id: meta.id, center, low: z[0], rise: z[1] - z[0], yaw: Math.atan2(end.x, end.y) - .6,
      radius: Math.max(...course.map(p => Math.hypot(p.x - center[0], p.y - center[1]))), top: Math.max(40, Math.ceil(Math.max(...course.map(p => p.v)) * 3.6 / 40) * 40) };
  }
  $('#legendBar').style.background = `linear-gradient(to right, ${[0, 1, 2, 3, 4].map(i => speedColor(i * view.top / 14.4, view.top)).join()})`;
  $('#legendNumbers').innerHTML = [0, 1, 2, 3, 4].map(i => `<span>${i * view.top / 4}</span>`).join('');
  const { finish } = meta.run, any = !!finishOf(meta);
  $('#legendAfter').hidden = !finish;
  $('#clearFinish').hidden = !any;
  $('#setFinish').hidden = meta.run.end == null;
  $('#finishText').textContent = finish ? `Ziel bei ${track.runTimeText(finish)}. Es gilt für alle Fahrten auf „${meta.run.track}“ auf diesem Gerät.`
    : any ? 'Das Ziel dieser Strecke wurde hier nicht gefunden. Du kannst es neu setzen.'
      : 'Schieb den Regler an die Stelle, an der die Zeit enden soll, am besten vor dem Ausrollen. Alles danach zählt dann nicht mehr.';
}

function drawCourse(t) {
  const { course, meta } = detail;
  if (!course) return;
  const canvas = $('#course canvas'), [x, w, h] = prepare(canvas), { yaw, center, radius, low, rise, top } = view;
  const depth = Math.sin(TILT), up = Math.cos(TILT) * HIGHER;
  const zoom = Math.min((w / 2 - 28) / radius, (h - 56) / (2 * radius * depth + rise * up));
  const middle = h / 2 + rise * up * zoom / 2;
  /** Bildpunkt auf der Strecke und senkrecht darunter am Boden. */
  const project = p => {
    const a = p.x - center[0], b = p.y - center[1];
    const px = w / 2 + (a * Math.cos(yaw) - b * Math.sin(yaw)) * zoom, ground = middle - (a * Math.sin(yaw) + b * Math.cos(yaw)) * depth * zoom;
    return [px, ground - (p.z - low) * up * zoom, ground];
  };
  const text = color('--text', canvas), dim = color('--dim', canvas);
  const end = meta.run.finish ?? Infinity;
  const points = course.filter((_, i) => i % STRIDE === 0 || i === course.length - 1).map(p => ({ p, at: project(p) }));
  x.fillStyle = dim;
  x.globalAlpha = .22;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].at, b = points[i].at;
    x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.lineTo(b[0], b[2]); x.lineTo(a[0], a[2]); x.fill();
  }
  x.lineCap = 'round';
  x.lineWidth = 6;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].at, b = points[i].at, after = points[i].p.t > end;
    x.globalAlpha = after ? .5 : 1;
    x.strokeStyle = after ? dim : speedColor(points[i].p.v, top);
    x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke();
  }
  x.globalAlpha = 1;
  x.font = '600 13px system-ui';
  x.textBaseline = 'middle';
  const mark = (p, label, size) => {
    const [px, py] = project(p), right = px < w - 60;
    x.fillStyle = text;
    x.beginPath(); x.arc(px, py, size, 0, 7); x.fill();
    x.textAlign = right ? 'left' : 'right';
    x.fillText(label, px + (right ? 12 : -12), py - 10);
  };
  const place = time => course[Math.round(distanceAt(course, time))];
  mark(course[0], 'Start', 5);
  if (meta.run.finish) mark(place(meta.run.finish), 'Ziel', 6);
  const [px, py] = project(place(t));
  x.fillStyle = '#fff'; x.strokeStyle = '#000'; x.lineWidth = 3;
  x.beginPath(); x.arc(px, py, 8, 0, 7); x.stroke(); x.fill();
}

/** Setzt oder entfernt das Ziel und wertet alle Fahrten dieser Strecke neu aus. */
async function changeFinish(place) {
  const { meta } = detail, key = finishKey(meta), before = finishes;
  for (const id of ['#setFinish', '#clearFinish']) $(id).disabled = true;
  try {
    const next = { ...finishes, [key]: place };
    if (!place) delete next[key];
    store('finishes', next);
    finishes = next;
    let found = 0, missing = 0;
    for (const m of sessions.filter(s => s.mode === 'car' && s.status !== 'recording' && s.run?.end != null && finishKey(s) === key)) {
      const done = await evaluate(m);
      if (done.run.finish) found += 1; else missing += 1;
      if (finished?.id === done.id) { finished = done; if (!$('#result').hidden) showResult(done); }
      refreshDetail(done);
    }
    message(!place ? 'Ziel entfernt. Die Zeiten gelten wieder bis zum Stillstand.'
      : `Ziel gesetzt, gefunden in ${found} ${found === 1 ? 'Fahrt' : 'Fahrten'}.${missing ? ` In ${missing} nicht, ${missing === 1 ? 'sie zählt' : 'sie zählen'} nicht für die Bestzeit.` : ''}`);
  } catch (error) {
    if (finishes === before) message(`Ziel nicht gespeichert: ${error.message}`);
    else message(`Ziel gespeichert, aber nicht alle Fahrten neu ausgewertet: ${error.message}`);
  }
  for (const id of ['#setFinish', '#clearFinish']) $(id).disabled = false;
  await reloadSessions();
}
$('#setFinish').onclick = () => {
  const { meta, course, selected } = detail;
  if (!trackOf(meta)) return message(meta.imported ? 'Diese Fahrt hat keinen Streckennamen. Der Fahrer muss ihn eintragen und sie neu teilen.' : 'Trag zuerst unter „Angaben bearbeiten“ die Strecke ein. Das Ziel gilt für alle Fahrten dort.');
  if (selected === null || distanceAt(course, selected) < 50) return message('Schieb den Regler zuerst an die Stelle, an der die Zeit enden soll.');
  changeFinish(describeFinish(course, selected));
};
$('#clearFinish').onclick = () => changeFinish(null);

const courseCanvas = $('#course canvas');
const turnCourse = by => { view.yaw += by; drawCharts(); };
let turning = null;
courseCanvas.onpointerdown = e => { turning = e.clientX; courseCanvas.setPointerCapture(e.pointerId); };
courseCanvas.onpointermove = e => { if (turning === null) return; turnCourse((turning - e.clientX) * .01); turning = e.clientX; };
courseCanvas.onpointerup = courseCanvas.onpointercancel = () => { turning = null; };
courseCanvas.onkeydown = e => { const by = { ArrowLeft: .15, ArrowRight: -.15 }[e.key]; if (by) { e.preventDefault(); turnCourse(by); } };

/** Tag und Uhrzeit für Dateinamen, in Ortszeit. */
function stampOf(iso) {
  const d = new Date(iso), pad = n => String(n).padStart(2, '0');
  return [`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, `${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`];
}
function share(kind) {
  const { meta, samples } = detail;
  const name = `GMeter_${stampOf(meta.date).join('_')}_${MODES[meta.mode].toLowerCase()}${meta.origin === 'demo' ? '_DEMO' : ''}.${kind}`;
  return sendFile(core.exportSession(meta, samples, kind), name, kind === 'csv' ? 'text/csv' : 'application/json');
}
/** Ohne Warten vor `navigator.share`, sonst öffnet iOS das Teilen-Menü nicht. */
function shareRun() {
  const { meta, samples, rawSpeed } = detail;
  let text;
  try { text = sharing.encodeRun(meta, { samples, speed: rawSpeed }, profile); } catch (error) { return message(error.message); }
  const part = value => String(value ?? '').normalize('NFC').replace(/[^\p{L}\p{Nd}]+/gu, '-').replace(/^-|-$/g, '');
  const name = ['GMeter', part(profile.name), part(meta.run?.track), ...stampOf(meta.date), meta.origin === 'demo' && 'DEMO'].filter(Boolean).join('_');
  return sendFile(text, `${name}.json`, 'application/json');
}
async function sendFile(content, name, type) {
  const file = new File([content], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (error) { if (error.name === 'AbortError') return; }
  }
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

/** Ohne Warten vor `writeText`, sonst verweigert iOS die Zwischenablage. */
function copyForClaude(runs) {
  const text = sharing.claudeText(runs);
  const select = () => {
    message('');
    const area = $('#textDialog textarea');
    area.value = text;
    $('#textDialog').showModal();
    area.focus();
    area.setSelectionRange(0, text.length);
    area.scrollTop = 0;
  };
  if (!navigator.clipboard) return select();
  navigator.clipboard.writeText(text).then(() => message('Kopiert. Füge den Text in Claude ein.'), select);
}
function copyRun() {
  copyForClaude([{ name: driverName(detail.meta), ...untilEnd(detail) }]);
}

// MARK: Vergleichen

const SAMPLES = 600, SPEED_HOLD = 5;
let comparison = null; // { runs: [{ meta, curve, speed, end }, …], aligned, names, points, position }

function pickRun() {
  const { meta } = detail, same = m => trackOf(m) === trackOf(meta);
  // `sessions` ist schon nach Datum sortiert, das bleibt innerhalb der Gruppen erhalten.
  const others = sessions.filter(m => m.mode === 'car' && m.status !== 'recording' && m.id !== meta.id).sort((a, b) => same(b) - same(a));
  $('#pickList').innerHTML = others.map(m => `<button data-id="${esc(m.id)}"><b>${esc(driverName(m))}</b> ${badge(m)}
    <small>${esc(m.run?.track || 'Ohne Streckennamen')} · ${timeOf(m)} · ${dateText(m.date)}</small></button>`).join('')
    || '<p>Noch keine zweite Auto-Fahrt vorhanden.</p>';
  $('#pickDialog').showModal();
}

/** Nur der Teil, der zählt: bis zum Ziel, sonst bis zum Stillstand. */
function untilEnd({ meta, curve, speed }) {
  const end = sharing.endOf(meta.run) ?? curve.at(-1)?.t ?? 0;
  return { meta, end, curve: curve.filter(p => p.t <= end), speed: speed.filter(([t]) => t <= end) };
}
async function loadRun(meta) {
  const { samples, speed } = await loadSession(meta);
  return untilEnd({ meta, curve: core.makeCurve(samples, meta.calibration, meta.mode), speed: realSpeed(meta, speed) });
}

/** Kräfte und Tempo einer Fahrt zur Zeit `t`, wo nichts gemessen wurde `null`. */
function sampleRun({ curve, speed }, t) {
  const k = indexAt(curve, t), a = curve[k - 1], b = curve[k];
  const near = !a || (b && b.t - t < t - a.t) ? b : a;
  const point = near && Math.abs(near.t - t) <= core.GAP ? near : null;
  const j = speed.findIndex(([at]) => at >= t), [t1, v1] = speed[j] ?? [], [t0, v0] = speed[j - 1] ?? [];
  const v = t1 === t ? v1 : t1 - t0 <= SPEED_HOLD ? v0 + (v1 - v0) * (t - t0) / (t1 - t0) : null;
  return { v: point?.v ?? null, segment: point?.segment, speed: v };
}

async function openComparison(first, second) {
  const own = comparison = {};
  $('#compareTitle').textContent = titleOf(first);
  $('#compareLoading').hidden = false;
  $('#compareBody').hidden = true;
  $('#compare').hidden = false;
  $('#compare').scrollTop = 0;
  $('#closeCompare').focus();
  try {
    const runs = await Promise.all([first, second].map(loadRun));
    if (comparison !== own) return;
    const aligned = sharing.alignRuns(...runs);
    // Einmal abtasten, Regler und Drehen zeichnen nur neu. Außerhalb der Fahrt (`null`) ist sie schon im Ziel.
    const points = runs.map((run, index) => Array.from({ length: SAMPLES }, (_, i) => {
      const t = aligned.timeAt(index, aligned.total * (i / (SAMPLES - 1)));
      return t === null ? null : sampleRun(run, t);
    }));
    const drivers = runs.map(r => driverName(r.meta));
    const names = drivers.map((name, i) => ({ name, date: drivers[0] === drivers[1] ? dateText(runs[i].meta.date) : '' }));
    Object.assign(own, { runs, aligned, names, points, position: 0 });
    showComparison();
  } catch (error) {
    if (comparison !== own) return;
    $('#compareLoading').hidden = true;
    message(`Messwerte nicht lesbar: ${error.message}`);
  }
}

const stroke = i => `<i class="stroke${i ? ' second' : ''}" aria-hidden="true"></i>`;
function showComparison() {
  const { runs, aligned, names } = comparison, metas = runs.map(r => r.meta);
  const hints = [];
  if (metas.some(m => m.run?.finish) && metas.some(m => !m.run?.finish)) hints.push('Nur eine der Fahrten endet am fliegenden Ziel. Die Zeiten sind nicht vergleichbar.');
  if (trackOf(metas[0]) !== trackOf(metas[1])) hints.push(`Verschiedene Strecken: ${metas.map(m => m.run?.track || 'ohne Streckennamen').join(' und ')}.`);
  if (metas.every(m => m.run) && metas[0].run.surface !== metas[1].run.surface) hints.push('Verschiedene Fahrbahn: einmal trocken, einmal nass.');
  metas.forEach((m, i) => {
    if (m.summary.mountMoved) hints.push(`Bei ${[names[i].name, names[i].date].filter(Boolean).join(', ')} war das Handy gekippt oder verrutscht. Die Werte können falsch sein.`);
  });
  const row = (label, value) => `<tr><th scope="row">${label}</th>${runs.map(r => `<td>${esc(value(r) ?? '–')}</td>`).join('')}</tr>`;
  // Aus den angezeigten Zehnteln, sonst passt der Unterschied nicht zu den Zeiten darüber.
  const [a, b] = metas.map(m => (m.run?.end == null ? null : Math.round(sharing.endOf(m.run) * 10)));
  const gap = a === null || b === null ? null : a - b;
  const difference = !gap ? `<td colspan="2">${gap === 0 ? 'gleich schnell' : '–'}</td>`
    : [gap < 0, gap > 0].map(faster => `<td>${faster ? `${oneDigit.format(Math.abs(gap) / 10)} s schneller` : ''}</td>`).join('');
  $('#compareTable').innerHTML = `${[...hints.map(h => `<p class="warning">⚠︎ ${esc(h)}</p>`), aligned.reason && `<p class="hint">${aligned.reason}</p>`].filter(Boolean).join('')}
    <table class="versus"><thead><tr><td></td>${names.map((n, i) => `<th scope="col">${stroke(i)}${esc(n.name)} ${badge(metas[i])}<small>${n.date}</small></th>`).join('')}</tr></thead><tbody>
    ${row('Zeit', r => timeOf(r.meta))}<tr><td></td>${difference}</tr>
    ${row('Auto', r => r.meta.run?.car?.model)}${row('PS je Tonne', r => sharing.powerPerTonne(r.meta.run))}
    ${row('Höchsttempo', r => (r.speed.length ? `${Math.round(Math.max(...r.speed.map(s => s[1])) * 3.6)} km/h` : null))}
    ${[['Gas', 'accelerating'], ['Bremsen', 'braking'], ['Links', 'left'], ['Rechts', 'right']].map(([label, key]) =>
      row(label, r => (r.meta.summary.held?.[key] == null ? null : `${gText(r.meta.summary.held[key])} G`))).join('')}</tbody></table>`;
  $('#compareValues').innerHTML = names.map((n, i) => `<p>${stroke(i)}<b>${esc(n.name)}</b> ${esc(n.date)}<span></span></p>`).join('');
  const slider = $('#compareScrub');
  slider.max = SAMPLES - 1;
  slider.value = 0;
  slider.setAttribute('aria-label', aligned.axis === 'distance' ? 'Stelle auf der Strecke' : 'Zeitpunkt der Fahrten');
  $('#estimated').hidden = aligned.axis !== 'distance';
  $('#compare canvas[data-key=speed]').parentElement.hidden = !runs.some(r => r.speed.length);
  $('#compareLoading').hidden = true;
  $('#compareBody').hidden = false;
  drawComparison();
}

function drawComparison() {
  if (!comparison?.points) return;
  const { aligned, names, points, position } = comparison, distance = aligned.axis === 'distance';
  const total = aligned.total || 1, at = i => aligned.total * (i / (SAMPLES - 1));
  const place = distance ? `${Math.round(at(position))} m` : track.runTimeText(at(position));
  const texts = points.map(p => {
    const s = p[position], kmh = s?.speed == null ? null : `${Math.round(s.speed * 3.6)} km/h`;
    return !s ? 'schon im Ziel' : s.v ? track.describe(s.v, s.speed) : kmh ?? '–';
  });
  $('#place').textContent = place;
  $$('#compareValues span').forEach((span, i) => { span.textContent = texts[i]; });
  $('#compareScrub').setAttribute('aria-valuetext', [place, ...texts.map((t, i) => `${names[i].name}: ${t}`)].join(', '));

  for (const canvas of $$('#compare canvas')) {
    if (canvas.parentElement.hidden) continue;
    const key = canvas.dataset.key, isSpeed = key === 'speed';
    const value = isSpeed ? s => (s?.speed == null ? null : s.speed * 3.6) : s => s?.v?.[key] ?? null;
    // Beide Fahrten teilen sich eine Skala.
    const [lo, hi] = points.flat().reduce(([low, high], s) => {
      const v = value(s);
      return v === null ? [low, high] : [Math.min(low, v), Math.max(high, v)];
    }, isSpeed ? [0, 10] : [-.5, .5]).map(x => x * 1.05);
    const [x, w, h] = prepare(canvas);
    const px = i => LEFT + at(i) / total * (w - LEFT), py = v => (hi - v) / (hi - lo) * (h - 18);
    const dim = color('--dim', canvas);
    x.fillStyle = x.strokeStyle = dim;
    x.textBaseline = 'middle';
    const step = [.5, 1, 2, 5, 10, 20, 50, 100, 200].find(s => (hi - lo) / s <= 5) ?? 500;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
      x.globalAlpha = Math.abs(v) < 1e-9 ? .8 : .25;
      x.fillRect(LEFT, py(v), w - LEFT, 1);
      x.globalAlpha = 1;
      x.fillText(isSpeed ? String(v) : oneDigit.format(v + 0), 0, Math.max(7, py(v)));
    }
    const ticks = distance ? [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000] : [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    const tick = ticks.find(s => s >= total / 5) ?? total / 5;
    x.textAlign = 'center';
    for (let t = 0; t <= total; t += tick) x.fillText(distance ? `${t} m` : durationText(t), Math.min(w - 20, Math.max(LEFT + 10, LEFT + t / total * (w - LEFT))), h - 6);
    x.textAlign = 'left';
    const lines = [color('--blue', canvas), color('--orange', canvas)];
    x.lineWidth = 2;
    x.lineJoin = 'round';
    points.forEach((p, run) => {
      x.strokeStyle = lines[run];
      x.setLineDash(run ? [6, 4] : []);
      x.beginPath();
      let last = null;
      p.forEach((s, i) => {
        const v = value(s);
        // Lücken in der Messung unterbrechen die Linie.
        if (v !== null && last !== null && (isSpeed || s.segment === last.segment)) x.lineTo(px(i), py(v));
        else if (v !== null) x.moveTo(px(i), py(v));
        last = v === null ? null : s;
      });
      x.stroke();
    });
    x.setLineDash([]);
    x.fillStyle = dim;
    x.fillRect(px(position), 0, 1, h - 18);
    points.forEach((p, run) => {
      const v = value(p[position]);
      if (v === null) return;
      x.fillStyle = lines[run]; x.beginPath(); x.arc(px(position), py(v), 4, 0, 7); x.fill();
    });
  }
}

$('#compareRun').onclick = pickRun;
$('#pickList').onclick = e => {
  const id = e.target.closest('[data-id]')?.dataset.id;
  if (!id) return;
  $('#pickDialog').close();
  openComparison(detail.meta, sessions.find(s => s.id === id));
};
$('#closeCompare').onclick = () => { $('#compare').hidden = true; comparison = null; message(''); $('#compareRun').focus(); };
$('#compareScrub').oninput = e => { comparison.position = +e.target.value; drawComparison(); };
addEventListener('resize', drawComparison);

// MARK: Autos

const { DRIVES } = sharing;
const numberOf = input => (input.value === '' ? null : +input.value);
let cars = [], editedCar = null;

async function reloadCars() {
  try { cars = await listCars(); } catch (error) { message(`Autos nicht lesbar: ${error.message}`); }
  $('#cars').innerHTML = cars.map(c => `<button class="line" data-car="${esc(c.id)}"><span>${esc(c.model)}</span>
    <span>${esc([c.ps && `${c.ps} PS`, DRIVES[c.drive]].filter(Boolean).join(' · '))}</span></button>`).join('');
  $('#runCar').innerHTML = `<option value="">Kein Auto</option>${cars.map(c => `<option value="${esc(c.id)}">${esc(c.model)}</option>`).join('')}`;
  const last = stored('lastRun', {});
  // Ein einziges Auto ist ohne bewusste Wahl immer gemeint.
  $('#runCar').value = cars.some(c => c.id === last.car) ? last.car : last.car === undefined && cars.length === 1 ? cars[0].id : '';
  $('#runTrack').value = last.track ?? '';
}
function openCar(car) {
  editedCar = car;
  const f = $('#carForm').elements;
  for (const key of ['model', 'engine', 'ps', 'tank', 'mass']) f[key].value = car?.[key] ?? '';
  f.drive.value = car?.drive ?? 'front';
  f.tires.value = car?.tires ?? 'summer';
  f.fuel.value = car?.fuel ?? 'petrol';
  $('#deleteCar').hidden = !car;
  $('#carDialog').showModal();
}
$('#carForm').onsubmit = async e => {
  if (e.submitter?.value !== 'ok') return;
  const f = $('#carForm').elements;
  const car = { id: editedCar?.id ?? crypto.randomUUID(), model: f.model.value.trim(), engine: f.engine.value.trim(), ps: numberOf(f.ps),
    drive: f.drive.value, tires: f.tires.value, fuel: f.fuel.value, tank: numberOf(f.tank), mass: numberOf(f.mass) };
  try {
    await saveCar(car);
    if (!editedCar && !$('#runCar').value) store('lastRun', { ...stored('lastRun', {}), car: car.id });
  } catch (error) { message(`Auto nicht gespeichert: ${error.message}`); }
  reloadCars();
};
$('#cars').onclick = e => { const id = e.target.closest('[data-car]')?.dataset.car; if (id) openCar(cars.find(c => c.id === id)); };
$('#addCar').onclick = () => openCar(null);
$('#deleteCar').onclick = async () => {
  if (!confirm('Auto löschen? Gespeicherte Fahrten behalten ihre Angaben.')) return;
  try { await deleteCar(editedCar.id); } catch (error) { message(`Löschen fehlgeschlagen: ${error.message}`); }
  $('#carDialog').close();
  reloadCars();
};
// MARK: Angaben zur Fahrt

let editedMeta = null;
/** Formularwerte als `Run`. Kopiert das Auto, damit spätere Änderungen alte Fahrten nicht verändern. */
function runFromForm() {
  const f = $('#runForm').elements, old = editedMeta.run ?? newRun(false);
  const car = cars.find(c => c.id === f.car.value) ?? (f.car.value && old.car ? old.car : null);
  return { ...old, track: f.track.value.trim(), car: car && { ...car }, fuelPercent: numberOf(f.fuelPercent), passengers: numberOf(f.passengers) ?? 0,
    load: numberOf(f.load) ?? 0, surface: f.surface.value, weight: numberOf(f.weight), counts: f.counts.checked };
}
function openRun(meta) {
  editedMeta = meta;
  const run = meta.run ?? newRun(false), f = $('#runForm').elements;
  const options = run.car && !cars.some(c => c.id === run.car.id) ? [...cars, run.car] : cars;
  f.car.replaceChildren(new Option('Kein Auto', ''), ...options.map(c => new Option(c.model, c.id)));
  f.car.value = run.car?.id ?? '';
  for (const key of ['track', 'fuelPercent', 'passengers', 'load', 'surface', 'weight']) f[key].value = run[key] ?? '';
  f.counts.checked = run.counts !== false;
  showWeight();
  $('#runDialog').showModal();
}
function showWeight() {
  const weight = track.runWeight({ ...runFromForm(), weight: null });
  const { car, fuelPercent } = runFromForm();
  $('#tankHint').hidden = !car || car.fuel === 'electric' || car.tank != null || fuelPercent === null;
  $('#runForm').elements.weight.placeholder = weight === null ? 'unbekannt' : `${weight} (berechnet)`;
}
$('#runForm').oninput = showWeight;
$('#runForm').onsubmit = async e => {
  if (e.submitter?.value !== 'ok') return;
  let meta = { ...editedMeta, run: runFromForm() };
  try { meta = await evaluate(meta); } // Ein anderer Streckenname kann ein anderes Ziel bedeuten.
  catch (error) { return message(`Angaben nicht gespeichert: ${error.message}`); }
  if (finished?.id === meta.id) {
    // Nachgetragenes gilt auch für die nächste Fahrt.
    const last = stored('lastRun', {});
    store('lastRun', { car: meta.run.car?.id ?? last.car, track: meta.run.track || last.track });
    reloadCars();
    finished = meta;
    if (!$('#result').hidden) showResult(meta);
  }
  refreshDetail(meta);
  reloadSessions();
};
$('#editResult').onclick = () => openRun(finished);
$('#editDetail').onclick = () => openRun(detail.meta);

// MARK: Fahrer

/** `own`: Eintrag des eigenen Profils, sonst ein Freund. */
const displayName = driver => driver.name.trim() || (driver.own ? 'Du' : 'Unbekannt');
/** Eine eigene Fahrt zeigt immer den heutigen Profilnamen, nicht den alten in `run.driver`. */
const driverName = meta => displayName(meta.imported && meta.driver.id !== profile.id ? meta.driver : { ...profile, own: true });
/** Das Bild ist Schmuck neben dem Namen, deshalb ohne eigene Beschriftung. */
const avatar = driver => (driver.photo ? `<img class="avatar" src="${esc(driver.photo)}" alt="">`
  : `<span class="avatar" aria-hidden="true">${esc([...displayName(driver)][0].toLocaleUpperCase('de'))}</span>`);

function renderDrivers() {
  const [own, ...friends] = sharing.listDrivers(sessions, profile);
  const head = d => `<div class="who">${avatar(d)}<div><b>${esc(displayName(d))}</b><small>${d.runs} ${d.runs === 1 ? 'Fahrt' : 'Fahrten'}</small></div></div>`;
  const best = d => d.best.map(b => `<div class="line"><span>${esc(b.track)}</span><span class="time">${track.runTimeText(b.seconds)}${b.wet ? ' nass' : ''}</span></div>`).join('');
  $('#me').innerHTML = head(own);
  $('#myBest').innerHTML = best(own);
  $('#friends').innerHTML = friends.map(d => `<div class="card driver"><div class="line">${head(d)}</div>${best(d)}</div>`).join('')
    || '<p class="hint">Importiere im Tab Sessions eine Fahrt, dann erscheint der Fahrer hier.</p>';
}

/** Mittig quadratisch auf 128 × 128 und neu gespeichert, dadurch ohne Aufnahmeort und andere Bilddaten. */
async function squarePhoto(file) {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const side = Math.min(image.width, image.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: 128, height: 128 });
  const x = canvas.getContext('2d');
  x.fillStyle = '#fff'; // JPEG kennt keine Transparenz.
  x.fillRect(0, 0, 128, 128);
  x.imageSmoothingQuality = 'high';
  x.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128);
  image.close();
  // Das Dateiformat nimmt höchstens 40000 Zeichen an.
  for (let quality = .8; quality > .05; quality -= .1) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length <= 40000) return url;
  }
  throw new Error('Bild zu groß');
}

let draftPhoto = null, photoRequest = 0; // Erst „Speichern“ übernimmt das Bild.
function showPhoto(error = '') {
  const preview = $('#photoPreview');
  preview.innerHTML = avatar({ name: $('#profileForm').elements.driverName.value.trim(), photo: draftPhoto, own: true });
  preview.role = 'img';
  preview.ariaLabel = draftPhoto ? 'Profilbild' : 'Kein Profilbild';
  $('#removePhoto').hidden = !draftPhoto;
  $('#profileForm .error').textContent = error;
}
$('#editProfile').onclick = () => {
  photoRequest += 1;
  draftPhoto = profile.photo;
  $('#profileForm').elements.driverName.value = profile.name;
  $('#saveProfile').disabled = false;
  showPhoto();
  $('#profileDialog').showModal();
};
$('#pickPhoto').onclick = () => $('#photoFile').click();
$('#removePhoto').onclick = () => { draftPhoto = null; showPhoto(); $('#pickPhoto').focus(); };
$('#profileForm').elements.driverName.oninput = () => showPhoto();
$('#photoFile').onchange = async e => {
  const file = e.target.files[0], request = ++photoRequest;
  e.target.value = ''; // Dasselbe Bild soll sich noch einmal wählen lassen.
  if (!file) return;
  $('#saveProfile').disabled = true; // Sonst ginge das Bild beim schnellen Speichern verloren.
  let photo = draftPhoto, error = '';
  try { photo = await squarePhoto(file); } catch { error = 'Das Bild lässt sich nicht öffnen.'; }
  if (request !== photoRequest) return;
  draftPhoto = photo;
  $('#saveProfile').disabled = false;
  showPhoto(error);
};
$('#profileForm').onsubmit = e => {
  if (e.submitter?.value !== 'ok') return;
  const next = { ...profile, name: e.target.elements.driverName.value.trim(), photo: draftPhoto };
  try { store('profile', next); } catch (error) { return message(`Profil nicht gespeichert: ${error.message}`); }
  profile = next;
  renderDrivers();
};

// MARK: Import

$('#pickRun').onclick = () => $('#runFile').click();
$('#runFile').onchange = async e => {
  const files = [...e.target.files];
  e.target.value = ''; // Dieselbe Datei soll sich noch einmal wählen lassen.
  if (!files.length) return;
  $('#pickRun').disabled = true;
  message('');
  const count = { new: 0, replaced: 0 }, failed = [];
  for (const file of files) {
    try {
      if (file.size > sharing.MAX_BYTES) throw new sharing.ShareError('Die Datei ist größer als 10 MB.');
      const imported = sharing.decodeRun(await file.text());
      count[await importRun(imported)] += 1;
      await evaluate(imported.meta);
    } catch (error) {
      failed.push(`${file.name}: ${error instanceof sharing.ShareError ? '' : 'Import fehlgeschlagen: '}${error.message}`);
    }
  }
  await reloadSessions();
  const counted = (n, verb) => n > 0 && `${n} ${n === 1 ? 'Fahrt' : 'Fahrten'} ${verb}.`;
  message([counted(count.new, 'importiert'), counted(count.replaced, 'ersetzt'), ...failed].filter(Boolean).join(' '));
  $('#pickRun').disabled = false;
};

// MARK: Bedienung

for (const tab of $$('nav button')) tab.onclick = () => {
  for (const other of $$('nav button')) { if (other === tab) other.setAttribute('aria-current', 'page'); else other.removeAttribute('aria-current'); $(`#${other.dataset.tab}`).hidden = other !== tab; }
  scrollTo(0, 0);
};
$('#enable').onclick = enableSensor;
for (const b of $$('.calibrate')) b.onclick = openCalibration;
$('#mode').onchange = e => { mode = e.target.value; store('mode', mode); resetDisplay(); render(); };
$('#awake').onchange = e => { keepAwake = e.target.checked; store('keepAwake', keepAwake); updateWakeLock(); };
$('#reset').onclick = $('#driveReset').onclick = () => { analyzer = new core.SessionAnalyzer(); };
function begin() {
  if (!isAuto()) return startRecording();
  const missing = [!$('#runCar').value && 'kein Auto', !$('#runTrack').value.trim() && 'keine Strecke'].filter(Boolean);
  if (missing.length && !confirm(`Du hast ${missing.join(' und ')} eingetragen. Für Bestzeit und Vergleich fehlt das. Trotzdem starten?`)) return;
  arm();
}
$('#start').onclick = () => { unlockAudio(); if (safetyConfirmed && (!isAuto() || autoConfirmed)) begin(); else { $('#safetyAuto').hidden = !isAuto(); $('#safety').returnValue = ''; $('#safety').showModal(); } };
$('#safety').onclose = () => { if ($('#safety').returnValue === 'ok') { safetyConfirmed = true; autoConfirmed ||= isAuto(); begin(); } };
$('#pause').onclick = togglePause;

// Stopp erst nach 1 s Halten. Tastatur und Bedienungshilfen lösen einen Klick ohne Zeiger aus und stoppen direkt.
const stop = $('#stop');
let hold = null;
const release = () => { clearTimeout(hold?.timer); hold = null; stop.classList.remove('holding'); };
stop.onpointerdown = e => {
  release();
  stop.setPointerCapture(e.pointerId);
  stop.classList.add('holding');
  hold = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { release(); stopRecording(); }, 1000) };
};
stop.onpointermove = e => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 60) release(); };
stop.onpointerup = stop.onpointercancel = release;
stop.onclick = e => { if (e.detail === 0) stopRecording(); };
$('#drive').oncontextmenu = e => e.preventDefault();

$('#closeResult').onclick = () => { $('#result').hidden = true; message(''); };
$('#showCurves').onclick = () => openDetail(finished);
$('#list').onclick = e => { const id = e.target.closest('[data-id]')?.dataset.id; if (id) openDetail(sessions.find(s => s.id === id)); };
$('#closeDetail').onclick = () => { $('#detail').hidden = true; detail = null; message(''); };
$('#delete').onclick = async () => {
  if (!confirm('Session löschen? Die Aufnahme lässt sich danach nicht wiederherstellen.')) return;
  message('');
  try { await deleteSession(detail.meta.id); } catch (error) { message(`Löschen fehlgeschlagen: ${error.message}`); }
  $('#detail').hidden = $('#result').hidden = true;
  detail = null;
  reloadSessions();
};
for (const b of $$('[data-export]')) b.onclick = () => share(b.dataset.export);
$('#shareRun').onclick = shareRun;
$('#copyRun').onclick = copyRun;
$('#copyCompare').onclick = () => copyForClaude(comparison.runs.map((r, i) => ({ ...r, name: comparison.names[i].name })));
for (const input of $$('[name=window]')) input.onchange = () => {
  detail.window = input.value ? +input.value : null;
  // Um den angetippten Zeitpunkt herum vergrößern.
  const from = detail.selected === null ? detail.position : detail.selected - visible() / 2;
  detail.position = Math.max(0, Math.min(from, detail.total - visible()));
  drawCharts();
};
$('#scrub').oninput = e => {
  detail.selected = +e.target.value;
  if (visible() < detail.total) detail.position = Math.max(0, Math.min(detail.selected - visible() / 2, detail.total - visible()));
  drawCharts();
};
$('#position').oninput = e => { detail.position = +e.target.value; drawCharts(); };
for (const canvas of $$('#charts .chart canvas')) canvas.onclick = e => {
  detail.selected = detail.position + (e.offsetX - LEFT) / (canvas.clientWidth - LEFT) * visible();
  drawCharts();
};
addEventListener('resize', drawCharts);

// MARK: Start

for (const b of $$('.demo, .demo-note')) if (DEMO) b.hidden = false;
render();
requestAnimationFrame(frame);
(async () => {
  const recover = async lock => {
    if (!lock) return; // Ein anderer Tab nimmt gerade auf.
    const open = (await transaction('readonly', m => done(m.getAll()))).filter(m => m.status === 'recording');
    for (const meta of open) await finalize(meta, 'recovered');
    if (open.length) message(open.length === 1 ? 'Eine unterbrochene Aufnahme wurde wiederhergestellt.' : `${open.length} unterbrochene Aufnahmen wurden wiederhergestellt.`);
  };
  try {
    await (navigator.locks ? navigator.locks.request('gmeter', { ifAvailable: true }, recover) : recover(true));
  } catch (error) { message(`Unterbrochene Aufnahme nicht abgeschlossen: ${error.message} Lösche GMeter nicht.`); }
  await reloadSessions();
  try {
    const old = sessions.filter(m => m.status !== 'recording' && m.calc !== CALC);
    for (const meta of old) await evaluate(meta);
    if (old.length) await reloadSessions();
  } catch (error) { message(`Ältere Fahrten nicht neu ausgewertet: ${error.message}`); }
  await reloadCars();
  state = 'idle';
  render();
})();
if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(r => r.active.postMessage('refresh')).catch(() => {});
}
