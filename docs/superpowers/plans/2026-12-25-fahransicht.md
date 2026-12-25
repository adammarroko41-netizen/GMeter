# Fahransicht, Gesamt-G und Ergebnis – Umsetzungsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Während der Fahrt eine mit einem Blick lesbare Vollbildansicht, nach dem Stopp sofort das Ergebnis.

**Architecture:** Gesamt-G und die Erkennung eines verrutschten Handys kommen in das getestete Paket `GMeterCore`, die Erkennung wird aus der bestehenden Nachauswertung herausgelöst und live mitbenutzt. In der App zeigt ein einziger `fullScreenCover` erst die Fahransicht, dann das Ergebnis. Das Modell entscheidet, was gezeigt wird.

**Tech Stack:** Swift, SwiftUI, simd, XCTest. Keine Fremdbibliotheken.

**Spec:** `docs/superpowers/specs/2026-12-25-fahransicht-design.md`

## Global Constraints

- iOS 17.0 als Mindestversion, nur iPhone, Oberfläche auf Deutsch. Neu: Hochformat und beide Querformate.
- Keine Entitlements, die einen bezahlten Account verlangen.
- `GMeterCore` importiert weder CoreMotion noch SwiftUI.
- Gesamt-G = √(längs² + quer²) desselben Augenblicks, ohne Vertikal.
- Vorhandene Sessions ohne Gesamt-G müssen lesbar bleiben, `formatVersion` bleibt 1.
- Stopp: 1 s halten. Warnung: über 30° für 1 s, weg nach 1 s unter 10°, nie im Modus Achterbahn.
- Texte wörtlich: „Stopp halten“, „Zurücksetzen“, „Handy verrutscht? Im Stand prüfen“, „Session gespeichert“, „Kurven ansehen“, „Fertig“, „G gesamt“, „G gesamt, gehalten“.
- Direkt auf `main`. Commit-Nachrichten enden mit `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. Update über eine App mit alten Sessions: Keine darf verschwinden (Task 1, `testMetaWithoutCombinedStaysReadable`).
2. Bremsspitze und Kurvenspitze zu verschiedenen Zeiten dürfen kein erfundenes Gesamt-G ergeben (Task 1, `testCombinedUsesTheSameMoment`).
3. Handy vor dem Stopp abgenommen: Das Kippen darf nicht als Gesamt-Rekord erscheinen (Task 1, erweiterter `testRemovingPhoneBeforeStopDoesNotCreatePeaks`).
4. Handy rutscht und wird zurückgesteckt: Warnung kommt und geht wieder (Task 2, `testMonitorWarnsLiveAndRecovers`).
5. Sofort gestoppte oder nicht speicherbare Aufnahme: Ergebnis zeigt 0,00, bei Fehler schließt sich die Ansicht mit Meldung, nie ein leerer Vollbildschirm (Task 1, `testEmptySummaryIsZero`; Task 6, von Hand).

## Dateien

```
Packages/GMeterCore/Sources/GMeterCore/
  Motion.swift         + AxisValues.combined
  Analysis.swift       + DirectionValues.combined, Berechnung
  SessionStore.swift   mountMovement(...) wird zu struct MountMonitor
GMeter/
  MeasurementPipeline.swift  Snapshot.mountMoved, finishRecording liefert die Session
  MeasurementModel.swift     Zustand der Vollbildansicht, Ergebnis
  Orientation.swift    neu   AppDelegate und Sperre der Ausrichtung
  DriveView.swift      neu   Fahransicht und HoldButton
  ResultView.swift     neu   Ergebnis
  LiveView.swift             nur noch Einrichten und Start, Cover
  SessionDetailView.swift    Zeile „Gesamt“
```

---

### Task 1: Gesamt-G

**Files:**
- Modify: `Packages/GMeterCore/Sources/GMeterCore/Motion.swift`, `Packages/GMeterCore/Sources/GMeterCore/Analysis.swift`
- Test: `Packages/GMeterCore/Tests/GMeterCoreTests/AnalysisTests.swift`, `Packages/GMeterCore/Tests/GMeterCoreTests/SessionStoreTests.swift`

**Interfaces:**
- Produces: `AxisValues.combined: Double` (berechnet), `DirectionValues.combined: Double?` (gespeichert, `nil` bei alten Sessions und ohne Messwerte)

- [ ] **Step 1: Failing tests schreiben**

`AnalysisTests`:

```swift
func testCombinedAddsBrakingAndTurning() throws {
    XCTAssertEqual(AxisValues(longitudinal: -0.8, lateral: 0.6, vertical: 3).combined, 1, accuracy: 1e-9)
    let s = summary((0..<100).map { TimedAxes(time: Double($0) / 100, axes: AxisValues(longitudinal: -0.8, lateral: 0.6, vertical: 3)) })
    XCTAssertEqual(try XCTUnwrap(s.peak.combined), 1, accuracy: 1e-9)
    XCTAssertEqual(try XCTUnwrap(s.held.combined), 1, accuracy: 1e-9)
}

func testCombinedUsesTheSameMoment() throws {
    // Erst bremsen, dann Kurve: nie beides zugleich.
    let s = summary((0..<200).map { TimedAxes(time: Double($0) / 100, axes: $0 < 100 ? AxisValues(longitudinal: -1) : AxisValues(lateral: 1)) })
    XCTAssertEqual(try XCTUnwrap(s.peak.combined), 1, accuracy: 1e-9)
    XCTAssertEqual(try XCTUnwrap(s.held.combined), 1, accuracy: 1e-9)
}

func testCombinedIgnoresSingleOutlier() throws {
    XCTAssertEqual(try XCTUnwrap(summary(lateral(rest(50) + [5] + rest(50))).peak.combined), 0)
}

func testMetaWithoutCombinedStaysReadable() throws {
    let old = #"{"accelerating":0.5,"braking":1,"left":0,"right":0.8,"verticalMax":0.1,"verticalMin":-0.1}"#
    let d = try JSONDecoder().decode(DirectionValues.self, from: Data(old.utf8))
    XCTAssertEqual(d.braking, 1)
    XCTAssertNil(d.combined)
}
```

In `SessionStoreTests.testRemovingPhoneBeforeStopDoesNotCreatePeaks` ergänzen:

```swift
XCTAssertEqual(try XCTUnwrap(s.peak.combined), 0.8, accuracy: 1e-9)
```

- [ ] **Step 2: Fehlschlag ansehen**

Run: `swift test --package-path Packages/GMeterCore`
Expected: Kompilierfehler „has no member 'combined'“

- [ ] **Step 3: Umsetzen**

`combined` in `AxisValues` als berechnete Eigenschaft, damit die gespeicherte Form gleich bleibt. In `DirectionValues` als `public var combined: Double?`. In `SessionAnalyzer.Extremes.add` je übergebenem Vektor den Betrag aus `x` und `y` bilden und das Maximum behalten. `values` gibt es aus. Damit gelten Ausreißerschutz und 0,5-s-Mittel automatisch.

- [ ] **Step 4: Tests bestehen**

Run: `swift test --package-path Packages/GMeterCore`
Expected: 56 Tests, 0 Fehler

- [ ] **Step 5: Commit**

`git commit -am "feat: measure combined G from braking and cornering"`

---

### Task 2: Verrutschen live erkennen

**Files:**
- Modify: `Packages/GMeterCore/Sources/GMeterCore/SessionStore.swift:38-60`
- Test: `Packages/GMeterCore/Tests/GMeterCoreTests/SessionStoreTests.swift`

**Interfaces:**
- Produces: `public struct MountMonitor: Sendable { public init(up: Vec3); public private(set) var movement: MountMovement?; public mutating func add(_ s: MotionSample) }`. `s.time` ist die Zeit ab Aufnahmestart. Gewarnt wird bei `movement?.returned == false`.

- [ ] **Step 1: Failing test schreiben**

```swift
func testMonitorWarnsLiveAndRecovers() throws {
    var monitor = MountMonitor(up: try Mount.upright.calibration().up)
    tilted(0, seconds: 0...5).forEach { monitor.add($0) }
    XCTAssertNil(monitor.movement)
    tilted(45, seconds: 5...5.9).forEach { monitor.add($0) }
    XCTAssertNil(monitor.movement)
    tilted(45, seconds: 5.9...6.2).forEach { monitor.add($0) }
    XCTAssertEqual(monitor.movement?.returned, false)
    tilted(0, seconds: 6.2...7.5).forEach { monitor.add($0) }
    XCTAssertEqual(monitor.movement?.returned, true)
}
```

- [ ] **Step 2: Fehlschlag ansehen**

Run: `swift test --package-path Packages/GMeterCore --filter SessionStoreTests`
Expected: Kompilierfehler „cannot find 'MountMonitor'“

- [ ] **Step 3: Umsetzen**

Schleifenkörper und Zustand von `mountMovement` unverändert in `MountMonitor.add` verschieben. `analyze` benutzt den Monitor, die alte Funktion entfällt. So gibt es genau eine Regel.

- [ ] **Step 4: Tests bestehen**

Run: `swift test --package-path Packages/GMeterCore`
Expected: 57 Tests, 0 Fehler. Die vier bisherigen Tests zum Verrutschen bleiben unverändert grün.

- [ ] **Step 5: Commit**

`git commit -am "refactor: share mount movement detection with live view"`

---

### Task 3: Fahransicht

**Files:**
- Create: `GMeter/DriveView.swift`, `GMeter/Orientation.swift`
- Modify: `GMeter/MeasurementPipeline.swift`, `GMeter/MeasurementModel.swift`, `GMeter/LiveView.swift`, `GMeter/GMeterApp.swift`, `GMeter.xcodeproj/project.pbxproj` (beide `INFOPLIST_KEY_UISupportedInterfaceOrientations`)

**Interfaces:**
- Consumes: `AxisValues.combined`, `DirectionValues.combined`, `MountMonitor`
- Produces:
  - `MeasurementPipeline.Snapshot.mountMoved: Bool`
  - `MeasurementModel.isMountMoved: Bool`, `MeasurementModel.isDriving: Bool` (steuert den Cover, nur lesbar), `MeasurementModel.closeDrive()`
  - `struct DriveView: View`
  - `struct HoldButton: View { init(_ title: String, seconds: Double = 1, action: @escaping () -> Void) }`
  - `final class AppDelegate: NSObject, UIApplicationDelegate` mit `@MainActor static func lockOrientation()` und `static func unlockOrientation()`

- [ ] **Step 1: Pipeline.** `startRecording` legt einen `MountMonitor(up: calibration.up)` an, im Modus `.coaster` keinen. `process` füttert ihn mit dem von `recorder.append` zurückgegebenen Messwert, also mit der Zeit ab Aufnahmestart. `snapshot.mountMoved = monitor?.movement?.returned == false`. Beim Start und nach dem Beenden wieder `false`.

- [ ] **Step 2: Modell.** `startRecording()` setzt bei Erfolg `isDriving = true` und sperrt die Ausrichtung. `stopRecording` hebt die Sperre auf und setzt vorerst nach dem Speichern `isDriving = false`, bei Erfolg wie bei Fehler. `closeDrive()` setzt `isDriving = false`.

- [ ] **Step 3: Ausrichtung.** Info.plist-Schlüssel: `"UIInterfaceOrientationPortrait UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight"`. Der `AppDelegate` (über `@UIApplicationDelegateAdaptor`) gibt in `application(_:supportedInterfaceOrientationsFor:)` ohne Sperre `.allButUpsideDown` zurück, mit Sperre nur die Ausrichtung, die `UIWindowScene.effectiveGeometry.interfaceOrientation` beim Sperren hatte. Nach jeder Änderung `setNeedsUpdateOfSupportedInterfaceOrientations()` auf dem Root-Controller und allen darüber gezeigten Controllern aufrufen.

- [ ] **Step 4: `HoldButton`.** Rote Kapsel, mindestens 60 pt hoch. `onLongPressGesture(minimumDuration: seconds, maximumDistance: 60)` mit `onPressingChanged`, das eine hellere Füllung in `seconds` linear von links nach rechts laufen lässt und beim Loslassen zurücksetzt. `sensoryFeedback(.success)` beim Auslösen. Für VoiceOver `.isButton` und `accessibilityAction`, die direkt auslöst.

- [ ] **Step 5: `DriveView`.** Schwarzer Hintergrund, `environment(\.colorScheme, .dark)`, `statusBarHidden()`, Schrift höchstens `.xxLarge`. Bei `verticalSizeClass == .compact` Kreis links und der Rest rechts, sonst untereinander wie im freigegebenen Bild A:
  - Zeile: rote Aufnahmeanzeige mit `durationText(model.elapsed)`, in der Pause orange, rechts der Modus, dazu `DemoBadge` im Simulator
  - `gText(model.current.combined)` als größte Zahl, `monospacedDigit`, 96 pt mit `minimumScaleFactor(0.5)`
  - „G gesamt · max. “ + `gText(model.livePeaks.combined ?? 0)`
  - `GForceCircle`
  - bei `model.isMountMoved` die Warnzeile in Orange. Ihr Platz ist immer reserviert, damit nichts springt.
  - `MessageBanner()`
  - Pause oder Weiter, in der Pause zusätzlich „Zurücksetzen“ (`model.resetPeaks()`), `HoldButton("Stopp halten")`. Während `busy` eine `ProgressView` statt der Knöpfe.

- [ ] **Step 6: `LiveView`.** Pause, Weiter, Stopp und die Aufnahmeanzeige im Kopf entfallen, denn eine Aufnahme läuft nur noch in der Fahransicht. „Peaks“ heißt „Zurücksetzen“. `fullScreenCover(isPresented:)` an `model.isDriving` mit leerem Setter. Bei `verticalSizeClass == .compact` Kreis und Werte nebeneinander.

- [ ] **Step 7: Bauen**

Run: `xcodebuild -project GMeter.xcodeproj -scheme GMeter -destination 'generic/platform=iOS Simulator' -derivedDataPath build/dd -quiet build`
Expected: Ende ohne Fehler und ohne neue Warnungen

- [ ] **Step 8: Im Simulator ansehen.** Start → Fahransicht erscheint. Kurz auf Stopp tippen → Aufnahme läuft weiter. 1 s halten → Ansicht schließt, Session steht in der Liste. Pause → „Zurücksetzen“ sichtbar, Peaks gehen auf 0.

- [ ] **Step 9: Commit**

`git add -A GMeter GMeter.xcodeproj && git commit -m "feat: add full-screen drive view with hold-to-stop"`

---

### Task 4: Ergebnis nach dem Stopp

**Files:**
- Create: `GMeter/ResultView.swift`
- Modify: `GMeter/MeasurementPipeline.swift` (`finishRecording`), `GMeter/MeasurementModel.swift`, `GMeter/LiveView.swift`

**Interfaces:**
- Consumes: `isDriving`, `closeDrive()` aus Task 3
- Produces: `MeasurementPipeline.finishRecording() async throws -> (meta: SessionMeta?, lost: Error?)`, `MeasurementModel.finished: SessionMeta?` (nur lesbar), `struct ResultView: View { var meta: SessionMeta }`

- [ ] **Step 1: Modell.** Gelingt das Speichern, setzt das Modell `finished = meta`, und `isDriving` bleibt `true`. Die Meldung „Session gespeichert.“ entfällt, `reason` und verlorene Messwerte bleiben als `message`. Misslingt es, wird `isDriving = false`. `closeDrive()` und `startRecording()` setzen `finished = nil`.

- [ ] **Step 2: Cover.** Inhalt: `ResultView(meta:)`, wenn `model.finished` gesetzt ist, sonst `DriveView()`. Ein Cover für beides, damit nichts zwischendurch aufblitzt.

- [ ] **Step 3: `ResultView`.** Eigener `NavigationStack`, Darstellung nach Systemeinstellung. „Session gespeichert“, darunter Modus und Dauer, `DemoBadge` bei `.demo`, `MessageBanner()`. `gText(meta.summary.held.combined ?? 0)` groß mit „G gesamt, gehalten“, dann vier Zeilen mit den gehaltenen Werten in den bekannten Farben. Bei `mountMoved` die Zeile „Handy bewegt“ wie in der Liste. `NavigationLink("Kurven ansehen")` zu `SessionDetailView(meta: meta)`, „Fertig“ ruft `model.closeDrive()`. Alles in einer `ScrollView`, damit es auch quer passt.

- [ ] **Step 4: Bauen und ansehen**

Run: wie Task 3, Step 7. Expected: keine Fehler.
Simulator: Stopp → Ergebnis. „Kurven ansehen“ → Details, zurück, „Fertig“ → Live-Tab.

- [ ] **Step 5: Commit**

`git add -A GMeter && git commit -m "feat: show best values right after stopping"`

---

### Task 5: Gesamt-G in den Details

**Files:**
- Modify: `GMeter/SessionDetailView.swift`

**Interfaces:**
- Consumes: `DirectionValues.combined`, `analyze(_:calibration:mode:)`

- [ ] **Step 1: Umsetzen.** Erste Zeile im Raster: „Gesamt“ mit Spitze und Gehalten, Farbe `.primary`. Fehlt `meta.summary.held.combined`, nach dem Laden der Messwerte im Hintergrund `analyze(samples, calibration: meta.calibration, mode: meta.mode)` rechnen und bis dahin „–“ zeigen. Die Datei der Session wird dafür nicht geändert. Fußnote ergänzen: „Gesamt: Gas oder Bremse und Kurve zusammen.“

- [ ] **Step 2: Bauen und ansehen.** Run: wie Task 3, Step 7. Im Simulator eine Session öffnen, die mit der bisherigen Version aufgenommen wurde: Sie steht in der Liste und zeigt nach dem Laden ein Gesamt-G.

- [ ] **Step 3: Commit**

`git commit -am "feat: show combined G in session details"`

---

### Task 6: Gesamtprüfung und Auslieferung

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Im Simulator prüfen, mit Screenshots.** Nur ein Simulator zugleich, der Mac hat 8 GB.
  - Fahransicht hochkant und quer, Ergebnis, Live quer, kleinstes verfügbares iPhone, große Schrift
  - Ausrichtung bleibt während der Aufnahme stehen, wenn der Simulator gedreht wird, und folgt danach wieder
  - App während der Aufnahme in den Hintergrund und zurück: Meldung in der Fahransicht sichtbar
  - Sofort nach dem Start stoppen: Ergebnis mit 0,00 oder kleinen Werten, kein Absturz
  - Speicherfehler: Session-Ordner während der Aufnahme löschen, dann stoppen. Die Ansicht schließt sich, die Meldung steht im Live-Tab.
  - Warnzeile: die Demo-Schwerkraft vorübergehend kippen, ansehen, Änderung zurücknehmen und mit `git diff` belegen
- [ ] **Step 2: README.** Beschreiben: Fahransicht, Stopp halten, Gesamt-G, Warnzeile. Hinweis: Fürs Querformat muss die Ausrichtungssperre im Kontrollzentrum aus sein, und nach dem Umsetzen des Handys neu nullen.
- [ ] **Step 3: Alles noch einmal.** Run: `swift test --package-path Packages/GMeterCore` (Expected: 57 Tests, 0 Fehler) und `scripts/build-ipa.sh` (Expected: „Fertig: build/GMeter-unsigned.ipa“).
- [ ] **Step 4: Commit und Push** auf `main`, danach prüfen, dass die CI grün ist.
