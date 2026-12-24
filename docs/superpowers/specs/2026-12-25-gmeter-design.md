# GMeter – Entwurf

Stand: 25.12.2026. Mit **[Vorschlag]** markierte Punkte sind Festlegungen des Entwicklers, nicht ausdrücklich vom Auftraggeber entschieden.

## Zweck

Der Fahrer will wissen, wie viel G auf sein Auto wirken, vor allem auf der Rennstrecke. Die Auswertung passiert im Stand, nicht während der Fahrt. Achterbahn und Sonstiges sind weitere Modi.

**Ziele**
- Glaubwürdige Werte für Beschleunigen, Bremsen, Links, Rechts und Vertikal, auch in langen Kurven.
- Keine verlorene Fahrt, auch nicht bei einem App-Abbruch.
- Installation ohne bezahlten Apple-Account.

**Nicht in dieser Version:** GPS, Rundenzeiten, Streckenkarte, Cloud, Hintergrund-Aufzeichnung, iPad-Layout, andere Sprachen als Deutsch.

**Gescheitert wäre die App, wenn** sie plausible, aber falsche Werte zeigt, etwa vertauschte Seiten, Demo-Daten, die wie echte aussehen, oder einen Schlagloch-Ausschlag als Kurven-G.

## Rahmenbedingungen

- Swift, SwiftUI, Swift Charts, ab iOS 17, nur iPhone. Keine Fremdbibliotheken.
- Repo GMeter, direkt auf `main`, keine Verbindung zu anderen Projekten.
- Keine Entitlements, die einen bezahlten Account verlangen.
- Lokal ist nur der Simulator für iOS 27 vorhanden. iOS 17 ist Kompilierziel, aber hier nicht ausführbar.

## Ansätze für die Schwerkraft

| Weg | Stärke | Schwäche |
|---|---|---|
| A: `userAcceleration` direkt | Einfach, gleicht Neigung aus | Schwerkraftschätzung kann in langen Kurven wegdriften |
| **B: Nullpunkt vom Stand abziehen (gewählt)** | Driftet nicht durch anhaltende Querkraft | Neigung verfälscht: 3° etwa 0,05 G, 10 % Gefälle etwa 0,1 G |
| C: B plus GPS | Kann beide Fehler verringern | Aufwendig, Standortfreigabe, ohne Fahrdaten kaum abstimmbar |

Der Auftraggeber hat B gewählt, weil die Rennstrecke im Vordergrund steht. Die Werte nach Weg A werden mitexportiert, damit sich beide vergleichen lassen.

## Messlogik

Alle Vektoren stehen in Gerätekoordinaten und in G.

- `total = gravity + userAcceleration`. CoreMotion liefert im Stand einen Vektor zur Erde hin, also `total = Schwerkraft − Bewegungsbeschleunigung`.
- Spürbare Kraft: `f = −total`. Im Stand 1 G nach oben, im freien Fall 0.
- **Auto, Sonstiges:** `wert = f − f0`, im Stand 0 G auf allen Achsen.
- **Achterbahn:** `wert = f`, im Stand 1 G vertikal.
- Weg A zum Vergleich: `−userAcceleration` auf denselben Achsen.
- Umrechnung: 1 G = 9,80665 m/s².

### Montage nullen

1. Handy fest montieren, Auto steht auf ebener Fläche. 2 Sekunden mitteln ergibt `f0`.
2. Bei zu viel Bewegung (Startwert: Standardabweichung über 0,03 G) wird abgelehnt und erneut gemessen.
3. `oben = f0 / |f0|`.
4. Vorwärts bestimmen, eine von zwei Möglichkeiten:
   - **Geräteseite wählen:** Rückseite, Display, Oberkante, Unterkante, linke oder rechte Kante. Vorbelegt ist die Rückseite, passend zur aufrechten Halterung.
   - **Durch Anfahren lernen:** kurz geradeaus vorwärts beschleunigen. Gewertet werden waagerechte Werte über 0,1 G, zusammen mindestens 1 Sekunde. Streut die Richtung zu stark, wird abgelehnt. Vor dem Anfahren starten, der Abschluss kommt automatisch mit Vibration.
5. Die Vorwärtsrichtung wird auf die Ebene senkrecht zu `oben` projiziert. Zeigt die gewählte Seite fast nach oben oder unten, wird sie abgelehnt.
6. `rechts = vorwärts × oben`.

Die Kalibrierung bleibt gespeichert und wird in jede Session kopiert. Ohne Kalibrierung ist keine Aufnahme möglich. Nach jedem Verrutschen oder Ummontieren muss neu genullt werden.

### Vorzeichen

| Situation | Anzeige |
|---|---|
| Gas geben | Beschleunigen, +X |
| Bremsen | Bremsen, −X |
| Rechtskurve | Rechts, positiv |
| Linkskurve | Links, negativ |
| Kompression, Senke | Vertikal, positiv |

Im Kreis wandert der Punkt entsprechend: Gas nach oben, Bremsen nach unten, Rechtskurve nach rechts.

### Filter und Peaks

- Gespeichert werden immer Rohwerte. Ein Tiefpass (Startwert 5 Hz, zeitbasiert) wirkt nur auf Anzeige und Kurven.
- **Spitzenwert:** Maximum der Rohdaten nach einem Median über 3 Messwerte. Ein einzelner Ausreißer zählt damit nicht.
- **Gehaltener Wert [Vorschlag]:** höchstes Mittel über 0,5 Sekunden. Er zeigt das echte Kurven-G, während der Spitzenwert auch Curbs und Vibrationen enthält.
- Vertikal wird zusätzlich das Minimum gespeichert, für Airtime.
- Lücken über 0,5 Sekunden (Pause, App im Hintergrund) trennen Abschnitte. Filter, Median und Mittelwert laufen nicht darüber hinweg, die Dauer zählt sie nicht mit.

## Aufnahme und Speicherung

Ein Ordner je Session unter `Documents/Sessions/<UUID>/`:

- `meta.json`: Formatversion, Datum, Dauer, Modus, Quelle (Sensor oder Demo), Abtastrate, Kalibrierung, Zusammenfassung, Status.
- `samples.bin` während der Aufnahme: feste Datensätze mit Zeit, `userAcceleration` und `gravity`. Neue Daten werden mindestens jede Sekunde angehängt.
- Nach dem Stopp wird daraus eine komprimierte Datei. Das Original wird erst gelöscht, wenn die komprimierte Datei wieder lesbar war.

Beim App-Start werden unvollständige Sessions gerettet: Ein angeschnittener letzter Datensatz wird verworfen, die Zusammenfassung neu berechnet und die Session als „wiederhergestellt“ markiert. Bei einem Abbruch geht höchstens etwa eine Sekunde verloren.

Schreibfehler, etwa bei vollem Speicher, beenden die Aufnahme sichtbar. Bereits gesicherte Daten bleiben erhalten.

[Vorschlag] Dateien statt SwiftData: Hochfrequente Messdaten lassen sich so einfach anhängen und nach einem Abbruch retten.

## Bedienung

Drei Tabs: **Live**, **Sessions**, **Einstellungen**.

```
┌──────────────────────────────┐
│ Auto ▾              ● 12:41  │
│          Gas                 │
│        ╭──┬──╮               │
│       │   ▲   │              │
│  L    ├─◂─●─▸─┤    R         │
│       │   ▼   │              │
│        ╰──┴──╯               │
│         Bremse               │
│  Beschl. 0,42   Bremsen 1,08 │
│  Links   1,12   Rechts  1,21 │
│  Vertikal +0,08              │
│  [Pause] [Stopp]  [Peaks ↺]  │
│  ⚠ Handy sicher fixieren     │
└──────────────────────────────┘
```

- **Live:** aktuelle Werte als Zahl und Balken, Kreis mit Peak-Markern, Start, Pause, Stopp. Die Skala beginnt bei 1,5 G und wächst bei Bedarf.
- **Peaks zurücksetzen** betrifft nur die Live-Marker. Die gespeicherten Maxima gelten immer für die ganze Aufnahme. [Vorschlag]
- **Sicherheitshinweis:** dauerhaft als Zeile, zusätzlich zu bestätigen vor der ersten Aufnahme nach jedem App-Start. Bedienung nur im Stand oder durch Beifahrer.
- **Nur Hochformat [Vorschlag]:** Hohe Querkräfte könnten sonst die automatische Bildschirmdrehung auslösen. Quer montieren geht, die Anzeige dreht dann nicht mit.
- **Sessions:** Liste, Löschen mit Rückfrage, Detailansicht mit Spitzen- und gehaltenen Werten und drei Kurven (Längs, Quer, Vertikal). Ausschnitt wählbar (alles, 60 s, 10 s), scrollbar, Werte per Antippen. Beim Ausdünnen bleiben Minimum und Maximum je Abschnitt erhalten.
- **Einstellungen:** 50 oder 100 Hz (Standard 100), Display anlassen (Standard an), Montage nullen. Die tatsächlich erreichte Rate wird angezeigt.
- **App im Hintergrund:** Die Messung stoppt technisch bedingt und läuft bei Rückkehr weiter. Ein Hinweis meldet die Lücke.
- **Kein Sensor verfügbar:** klare Meldung, keine Ersatzwerte.
- **Simulator:** Demo-Fahrt mit dauerhaft sichtbarem „DEMO“. Die Kennzeichnung steht auch in Session und Export. Auf echten Geräten gibt es keine Demo-Quelle.

## Export

Über das Share Sheet:

- **CSV:** Zeit, Längs/Quer/Vertikal roh und gefiltert, dieselben Achsen nach Weg A, Rohvektoren. Komma als Trenner, Punkt als Dezimalzeichen.
- **JSON:** Metadaten, Kalibrierung, Zusammenfassung und dieselben Messwerte.

## Projektstruktur

```
GMeter.xcodeproj
Config/            Bundle ID; private Team-ID in nicht eingecheckter Datei
GMeter/            App: CoreMotion, Ansichten
Packages/GMeterCore/   Messlogik, Speicherung, Export, Tests; ohne CoreMotion
scripts/build-ipa.sh   unsignierte IPA, lokal und in der CI
.github/workflows/     Tests und IPA als Artefakt
README.md
```

[Vorschlag] Fertiges `.xcodeproj` statt XcodeGen: öffnet sich direkt, ohne Zusatzwerkzeug.

Die README beschreibt Signieren in Xcode, IPA-Export, Sideloadly, AltStore und SideStore, das 7-Tage-Limit, die Hintergrund-Einschränkung sowie Kalibrierung und ersten Test im Auto. Die Sideloading-Schritte werden vor dem Schreiben gegen die aktuellen Anleitungen geprüft.

## Prüfung

**Unit-Tests:** Vorzeichen aller Richtungen in mehreren Montagelagen, Stand und freier Fall in beiden Rechenarten, Ablehnung schlechter Kalibrierungen, Lernen durch Anfahren, Ausreißer gegen echte Peaks, gehaltener Wert, Lücken, Min/Max beim Ausdünnen, Speichern und Laden, Rettung nach Abbruch, Exportformat.

**Im Simulator:** alle Ansichten per Screenshot mit Demo-Daten, eine Aufnahme mit Pause und Stopp, Rettung nach hartem Beenden, Export.

**Nur am echten iPhone:** Vorzeichenkonvention des Sensors, erreichte Abtastrate, Genauigkeit, Vibrationen der Halterung, Lernen durch Anfahren, Vibration als Rückmeldung, Verhalten bei Anruf und Sperre, Wärme, Akku, Signieren und Sideloading. Die Unit-Tests sichern nur unsere Rechnung unter der angenommenen Konvention ab, nicht die Konvention selbst.

## Dem Entwickler überlassen

Dateiaufteilung, Nebenläufigkeit, Aktualisierungsrate der Anzeige, Farben (Hell- und Dunkelmodus, VoiceOver-Beschriftungen) und Feinabstimmung der als Startwert genannten Zahlen.
