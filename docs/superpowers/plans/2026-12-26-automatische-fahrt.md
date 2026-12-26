# Automatische Fahrt (Stufe 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Im Auto-Modus startet und stoppt die Messung von selbst, und jede Fahrt trägt Strecke, Autodaten, Tempo und eine lesbare Timeline.

**Architecture:** Die Erkennung und alle Rechenregeln liegen ohne Browser-APIs in `web/track.js` und sind mit Node testbar. `web/app.js` verbindet sie mit Sensor, GPS, IndexedDB und Oberfläche. Vorhandene Sessions und der manuelle Ablauf bleiben, wie sie sind.

**Tech Stack:** JavaScript-Module ohne Abhängigkeiten, IndexedDB, Geolocation, `node --test`

**Spec:** `docs/superpowers/specs/2026-12-26-streckenlauf-rating-design.md`, nur Stufe 1. Teilen, Vergleich und Rating folgen in eigenen Plänen.

## Global Constraints

- Nur `web/` und Doku ändern, nicht die iOS-App. Keine Abhängigkeiten, kein Build-Schritt.
- Texte auf Deutsch, Zahlen mit Komma. Zeiten von Fahrten mit einer Nachkommastelle.
- Nie Positionen speichern, nur Tempo in m/s mit Zeit.
- Start: Puffer 5 s, 2-Hz-Filter, 0,04 G, 1,5 m/s binnen 2 s.
- Stopp: frühestens 5 s nach Start, 3 s lang Tempo unter 1 m/s, GPS höchstens 3 s alt, Streuung je 0,5 s höchstens max(0,02 G; 3 × Ruhewert).
- Lageabweichung beim Bereitmachen höchstens 10°.
- Texte von Nutzern nie ungeprüft in `innerHTML`.
- Commits enden mit `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.
- Nicht pushen und nicht veröffentlichen ohne Zustimmung des Auftraggebers.

## Review Focus

1. Sehr sanftes Anrollen unter 0,08 G: Die Fahrt startet trotzdem, spätestens durch GPS (Task 1).
2. GPS fällt während der Fahrt aus: kein Fehlstopp, Stopp halten geht weiter (Task 1).
3. App wandert beim Warten oder Fahren in den Hintergrund: Warten bricht ab, eine laufende Fahrt vermerkt die Lücke, kein Fehlstart durch alte Messwerte (Task 1 und 4).
4. Streckenname wie `<img onerror=…>`: erscheint als Text (Task 5).
5. Vorhandene Sessions ohne `run`: Liste, Details und Export funktionieren weiter (Task 3 und 5).

## Dateien

| Datei | Aufgabe |
|---|---|
| `web/track.js` (neu) | Start und Stopp erkennen, Gewicht, GPS-Zeit, Klartext der Timeline |
| `web/track.test.mjs` (neu) | Tests dazu |
| `web/app.js` | Speicher, GPS, Ablauf, Formulare |
| `web/index.html`, `web/app.css` | Schalter, Bereit-Dialog, Formulare, Zeitregler |
| `web/sw.js` | `track.js` in `FILES` |
| `README.md` | Bedienung und Grenzen |

---

### Task 1: Start und Stopp erkennen

**Files:** Create `web/track.js`, `web/track.test.mjs`

**Interfaces:**
- Consumes aus `core.js`: `feltForce`, `LowPassFilter`, `dot`, `sub`, `scale`, `add`, `length`, `normalize`, `GAP`, `G`. Messwerte `{ t, u, g }`, `t` ist Sensorzeit in s.
- Produces:
  - `restNoise(samples): number`, Streuung der spürbaren Kraft in G
  - `class RunDetector { constructor({ restForce, noise }) }`
  - `add(sample): null | { type: 'start', samples: Sample[] } | { type: 'stop', at: number }`; `samples[0]` ist der Beginn der Bewegung, der auslösende Messwert ist enthalten, `at` ist Sensorzeit
  - `addSpeed(t, metersPerSecond): void`
  - `manualEnd(t): number`

- [ ] **Step 1: Tests schreiben.** Hilfsfunktion `drive(parts, hz = 60)` erzeugt aufrechte Messwerte aus `[Dauer, längs, quer, Rauschen]` mit festem Zufallsstartwert, `run(detector, samples, speedAt)` speist dazu 1-Hz-Tempo ein und sammelt die Ereignisse.

| Test | Erwartung |
|---|---|
| 3 s Stand, dann 0,4 G | ein `start`, `samples[0].t` 3,0 ± 0,2 |
| 3 s Stand, dann 0,1 G | ein `start`, `samples[0].t` 3,0 ± 0,3 |
| 0,06 G, Tempo steigt über 2 m/s | ein `start` |
| Türenschlagen: ±0,3 G bei 8 Hz für 0,5 s | kein Ereignis |
| Losfahren, 20 s Fahrt, Bremsen, Stand ab t = 30, Tempo 0 | `stop` mit `at` 30,0 ± 0,3 |
| gleichmäßige Fahrt ohne Rauschen, Tempo 20 m/s, 30 s | kein `stop` |
| Stand am Hang (konstant 0,1 G längs), Tempo 0 | `stop` |
| Stand, letztes Tempo 0 ist älter als 3 s | kein `stop` |
| Stand 2 s nach dem Start | kein `stop` vor 5 s Laufzeit |
| Lücke von 10 s in den Messwerten beim Warten, danach Stand | kein `start` |
| Ruhe ab t = 30, Erschütterung ab 33 durch den Finger, `manualEnd(34)` | 30,0 ± 0,3 |
| `manualEnd(20)` mitten in der Fahrt mit Rauschen | 20 |

- [ ] **Step 2:** `node --test web/track.test.mjs`, erwartet: FAIL, `track.js` fehlt.
- [ ] **Step 3: Umsetzen.** Festlegungen, die Signatur und Tests offen lassen:
  - Waagerechte Kraft = `feltForce − restForce` ohne Anteil entlang `normalize(restForce)`, gefiltert mit `LowPassFilter(2)`.
  - Kandidat summiert den **Vektor** `Kraft × dt × G`, damit sich Wackeln aufhebt. Nach 2 s ohne 1,5 m/s verwerfen.
  - GPS ab 2 m/s im Wartezustand startet ebenfalls. Beginn ist der erste Messwert über 0,04 G im Puffer, sonst der älteste.
  - Ruhe: aufeinanderfolgende 0,5-s-Fenster unter der Schwelle, Beginn ist der Anfang des ersten.
  - Lag das letzte Tempo ab 1 m/s mehr als 3 s nach dem Ruhebeginn, gilt dieser Zeitpunkt als Ende. Sonst würde gleichmäßiges Rollen als Stand zählen.
  - `manualEnd`: Beginn der letzten Ruhephase, die mindestens 1 s dauerte und höchstens 2 s vor `t` endete, sonst `t`.
  - Abstand der Messwerte über `GAP`: Puffer, Kandidat und Ruhephase zurücksetzen.
- [ ] **Step 4:** `node --test web/*.test.mjs`, erwartet: alle PASS, auch die 9 vorhandenen.
- [ ] **Step 5:** Commit `feat: detect start and stop of a run`

### Task 2: Gewicht, GPS-Zeit und Klartext

**Files:** Modify `web/track.js`, `web/track.test.mjs`

**Interfaces – Produces:**
- `Car = { id, model, engine, ps, drive: 'front'|'rear'|'all', tires: 'summer'|'winter', fuel: 'petrol'|'diesel'|'electric', tank, mass }`, fehlende Zahlen `null`
- `Run = { auto: boolean, end: number|null, driver, track, car: Car|null, fuelPercent, passengers, load, surface: 'dry'|'wet', weight: number|null }`, `weight` ist die Angabe von Hand
- `runWeight(run): number|null`
- `gpsTime(timestamp, timeOrigin, lastSampleTime): number`
- `describe(axes, metersPerSecond|null): string`
- `runTimeText(seconds): string`

- [ ] **Step 1: Tests schreiben**

```js
const car = { mass: 1500, tank: 50, fuel: 'petrol' };
const run = { car, fuelPercent: 50, passengers: 2, load: 20, weight: null };
assert.equal(runWeight(run), 1655);                                   // −15 + 150 + 20
assert.equal(runWeight({ ...run, car: { ...car, fuel: 'electric' } }), 1670);
assert.equal(runWeight({ ...run, weight: 1700 }), 1700);
assert.equal(runWeight({ ...run, car: null }), null);
assert.equal(describe([-1.2, -0.5, 0], 23.3), '1,2 G Bremsen · 0,5 G links · 84 km/h');
assert.equal(describe([0.4, 0.02, 0], null), '0,4 G Gas');
assert.equal(describe([0, 0, 0], null), 'keine nennenswerten Kräfte');
assert.equal(gpsTime(101500, 100000, 1.2), 1.5);
assert.equal(gpsTime(101500, 100000, 60), 60);                        // Uhren laufen über 3 s auseinander
assert.equal(runTimeText(83.27), '1:23,3');
assert.equal(runTimeText(59.97), '1:00,0');
```

- [ ] **Step 2:** Tests laufen lassen, erwartet: FAIL, Funktionen fehlen.
- [ ] **Step 3: Umsetzen.** Dichte 0,75 (Benzin) und 0,84 kg/l (Diesel), 75 kg je Mitfahrer, Bezug 90 % Tank. Fehlt der Tankstand oder die Tankgröße, entfällt der Tankanteil. Kräfte unter 0,05 G entfallen.
- [ ] **Step 4:** Tests laufen lassen, erwartet: PASS.
- [ ] **Step 5:** Commit `feat: add run weight and timeline text`

### Task 3: Speicher und Autos

**Files:** Modify `web/app.js` (Speicher, Einstellungen), `web/index.html`, `web/app.css`

**Interfaces – Produces in `app.js`:**
- Store `cars` mit `keyPath: 'id'`; `listCars()`, `saveCar(car)`, `deleteCar(id)`, alle liefern Promises
- `loadSession(meta): Promise<{ samples, speed: [t, metersPerSecond][] }>` ersetzt `loadSamples`
- Datenblock `{ session, data: Float64Array, speed?: Float64Array }`, `speed` als Paare
- `esc(text): string` für alle Nutzertexte in `innerHTML`

- [ ] **Step 1:** IndexedDB auf Version 2. `onupgradeneeded` legt nur fehlende Stores an. `onversionchange` schließt die Verbindung, `onblocked` meldet „Schließ GMeter in den anderen Tabs.“
- [ ] **Step 2:** `loadSession` verwirft alles nach `meta.run?.end`, wenn dieser Wert gesetzt ist. `finalize`, Details und Export darauf umstellen.
- [ ] **Step 3:** Einstellungen: Fahrername (`localStorage` `driver`), Liste der Autos, Dialog zum Anlegen, Ändern und Löschen mit Rückfrage. Nur das Modell ist Pflicht. Grenzen: PS 1–3000, Tank 0–200 l, Gewicht 200–5000 kg. Hinweis am Gewicht: „Fahrzeugschein, Feld G. Fahrer mit 75 kg und 90 % Tank sind schon enthalten.“
- [ ] **Step 4: Im Browser prüfen.** Mit der Version von `feat/web-app` unter `?demo` eine Session aufnehmen, dann die neue laden. Erwartet: alte Session samt Kurven und CSV lesbar, Auto bleibt nach Neuladen, `<b>x</b>` als Modell erscheint als Text, keine Konsolenfehler.
- [ ] **Step 5:** Commit `feat: store cars and speed`

### Task 4: Automatischer Ablauf

**Files:** Modify `web/app.js`, `web/index.html`, `web/app.css`, `web/sw.js`

**Interfaces:**
- Consumes: `RunDetector`, `restNoise`, `gpsTime`, `Run` aus Task 1 und 2, Speicher aus Task 3
- Produces: neuer Zustand `state === 'armed'`, `meta.run` nach dem Schema `Run`, `beginRecording(run, samples)` für den manuellen und den automatischen Start

- [ ] **Step 1:** Schalter **Automatisch starten und stoppen**, nur im Modus Auto sichtbar, gespeichert als `auto`. Beim ersten Einschalten je Öffnen: „Nur auf abgesperrter Strecke. Nicht im öffentlichen Straßenverkehr.“ Bei aktivem Schalter: Auswahl für Auto und Feld für Strecke, vorbelegt mit den letzten Werten. Der Startknopf heißt **Bereit machen**.
- [ ] **Step 2: Bereit machen.** Reihenfolge: Hinweis „Handy sicher fixiert?“, Standortfreigabe über `watchPosition` mit `enableHighAccuracy: true`, 2 s Nullpunkt messen (Hinweis: „Motor laufen lassen, Handy nicht berühren“). Mehr als 10° Abweichung zur gespeicherten Lage öffnet das normale Nullen. Sonst `makeCalibration(rest, calibration.forward)` speichern, Ton, `armed`.
- [ ] **Step 3: Warten.** Vollbild „Bereit. Losfahren startet die Zeit.“ mit Auto, Strecke, GPS-Stand und **Abbrechen**. Ohne GPS: „Kein GPS: Die Fahrt startet von selbst, stoppen musst du von Hand.“ Wechsel in den Hintergrund bricht mit Hinweis ab. Das Display bleibt an.
- [ ] **Step 4: Start.** `beginRecording` legt `recording` ohne Warten an und speist die gepufferten Messwerte ein. Das Speichern von `meta` ist der erste Eintrag in `recording.writes`, damit beim Anlegen kein Messwert verloren geht. Die Tab-Sperre wird schon beim Bereitmachen geholt.
- [ ] **Step 5: Fahrt und Stopp.** Kein Pause-Knopf in automatischen Fahrten. Tempo läuft in `addSpeed` und in die Datenblöcke, `coords.speed` `null` oder negativ wird ignoriert. `stop` oder Stopp halten setzt `run.end = recording.last − (letzte Sensorzeit − at)`, dann Ton und normales Speichern. `watchPosition` endet nach jeder Fahrt und jedem Abbruch.
- [ ] **Step 6: Demo.** Szene `run`: 3 s Stand, vorhandene Runde bis Sekunde 16, Bremsen bis Tempo 0, Stand. Tempo aus der Summe der Längskraft, nie unter 0.
- [ ] **Step 7:** `track.js` in `FILES` von `sw.js`.
- [ ] **Step 8: Im Browser prüfen** mit `?demo`: ohne weiteres Antippen startet und speichert die Fahrt. Erwartet: erster Messwert höchstens 0,3 s neben dem Demo-Start, `run.end` höchstens 0,5 s neben dem Demo-Stillstand. Außerdem: Standort abgelehnt, Abbrechen, Tab beim Warten verstecken, Seite während der Fahrt neu laden (wird wiederhergestellt), manueller Start unverändert.
- [ ] **Step 9:** Commit `feat: start and stop runs automatically`

### Task 5: Angaben und Timeline

**Files:** Modify `web/app.js`, `web/index.html`, `web/app.css`

**Interfaces:** Consumes `runWeight`, `describe`, `runTimeText`, `loadSession`, `esc`

- [ ] **Step 1: Formular „Angaben“**, geöffnet aus Ergebnis und Details: Strecke mit Vorschlägen aus alten Fahrten, Auto, Tankstand 0–100 %, Mitfahrer 0–8, Zuladung 0–1000 kg, Fahrbahn trocken oder nass, Gewicht berechnet und überschreibbar. Speichern kopiert das Auto in `meta.run.car`. Auch für manuelle Fahrten im Modus Auto, dort mit `auto: false` und `end: null`.
- [ ] **Step 2: Anzeige.** Ergebnis: Fahrzeit groß neben Gesamt-G, darunter Strecke und Auto. Liste: Strecke statt „Auto“, wenn vorhanden, dazu Fahrzeit und Modell. Details: alle Angaben, Gewicht, Höchsttempo falls gemessen.
- [ ] **Step 3: Timeline.** Regler `#scrub` über die ganze Fahrt setzt `detail.selected`, darunter `Zeit · describe(…)` mit dem nächsten Tempo, höchstens 2 s entfernt. Antippen der Kurven bewegt auch den Regler. Bei 60 s und 10 s folgt der Ausschnitt dem Regler. `aria-valuetext` enthält denselben Text.
- [ ] **Step 4: Prüfen** im Browser und in Safari im Simulator: Demo-Fahrt mit Strecke `<img src=x onerror=alert(1)>` zeigt den Text ohne Dialog. Regler in der Demo-Bremsung zeigt „Bremsen“, in der Linkskurve „links“. Alte Session ohne `run` öffnet fehlerfrei. Hochkant, quer, hell und dunkel ansehen.
- [ ] **Step 5:** Commit `feat: add run details and timeline`

### Task 6: README und Gesamtprüfung

**Files:** Modify `README.md`

- [ ] **Step 1:** Abschnitt „Automatische Fahrt“: Ablauf, GPS-Freigabe, 3-s-Regel, Genauigkeit von wenigen Zehntelsekunden, Tempo wird gespeichert, Position nie, nur auf abgesperrter Strecke. Testbefehl auf `node --test web/*.test.mjs` ändern.
- [ ] **Step 2:** `node --test web/*.test.mjs` und `node --check web/app.js`, erwartet: alles PASS. Demo-Fahrt offline wiederholen.
- [ ] **Step 3:** Commit `docs: describe automatic runs`
- [ ] **Step 4:** Auftraggeber fragen, ob gepusht und veröffentlicht werden soll. Checkliste für das Auto übergeben: sanft und hart anfahren, 3 s halten, Zeit gegen eine Stoppuhr prüfen, Leerlaufvibration, abgelehnter Standort.
