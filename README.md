# GMeter

iPhone-App (ab iOS 17), die G-Kräfte im Auto, vor allem auf der Rennstrecke, und in der Achterbahn misst: Beschleunigen, Bremsen, Links, Rechts und Vertikal. Mit Fahransicht im Vollbild, Aufzeichnung, Kurven und Export als CSV oder JSON. Alles bleibt auf dem Handy.

> **Sicherheit:** Das Handy muss fest sitzen, lose wird es zum Geschoss. Bediene GMeter nur im Stand oder als Beifahrer und beachte die Regeln von Strecke oder Park.

## Erster Einsatz im Auto

1. Handy fest in eine starre Halterung setzen. Schwingt sie, misst du die Halterung statt das Auto.
2. Auf ebener Fläche anhalten.
3. **Live → Montage nullen → Nullpunkt messen**, Handy etwa 3 Sekunden nicht berühren.
4. Fahrtrichtung festlegen:
   - **Geräteseite wählen:** Steht das Handy aufrecht und du schaust auf das Display, ist es die Rückseite.
   - **Durch Anfahren lernen:** besser bei schräger Montage. Im Stand antippen, dann geradeaus vorwärts anfahren, bis das Handy vibriert.
5. **Vorzeichen prüfen**, bevor du den Werten traust. Fahr langsam auf einer freien Fläche, ein Beifahrer liest ab:

| Du machst | Anzeige | Punkt im Kreis |
|---|---|---|
| stehen | alle Werte etwa 0 | Mitte |
| sanft anfahren | Beschleunigen | oben |
| bremsen | Bremsen | unten |
| Rechtskurve | Rechts | rechts |
| Linkskurve | Links | links |

Stimmt eine Richtung nicht, nulle neu und prüf noch einmal. Bleibt sie falsch, verwende die Werte nicht. Im Modus Achterbahn zeigt Vertikal im Stand 1 G.

**Erst stoppen, dann das Handy abnehmen.** Jede Drehung in der Halterung sieht für GMeter wie G-Kraft aus. Kippt das Handy im Modus Auto oder Sonstiges länger als eine Sekunde um mehr als 30°, markiert GMeter die Session. Bleibt es so, zählen die Werte danach nicht für die größten Werte. Kleineres Verrutschen erkennt die App nicht.

**Neu nullen** musst du nach jedem Verrutschen, Umsetzen oder Ummontieren.

## Während der Fahrt

- **Start** öffnet die Fahransicht: das Gesamt-G groß, darunter der Kreis. Sie bleibt dunkel und dreht sich bis zum Stopp nicht mit.
- **Quer montiert?** Schalte vor dem Start die Ausrichtungssperre im Kontrollzentrum aus. Setzt du das Handy um, nulle neu.
- **Stopp** eine Sekunde halten. Danach zeigt GMeter deine besten gehaltenen Werte.
- **Zurücksetzen** gibt es während der Aufnahme nur in der Pause. Es leert nur die Anzeige, die Session behält alle Werte.
- **„Handy verrutscht? Im Stand prüfen“** erscheint, wenn das Handy im Modus Auto oder Sonstiges länger als eine Sekunde um mehr als 30° gekippt ist. Erst anhalten, dann nachsehen.

## Werte verstehen

- **Gesamt:** Gas oder Bremse und Kurve im selben Augenblick zusammen, ohne Vertikal. 0,8 G Bremsen und 0,9 G rechts ergeben 1,2 G.
- **Spitze:** kurzer Höchstwert der Rohdaten, einzelne Ausreißer entfernt. Curbs, Schlaglöcher und Vibration zählen mit.
- **Gehalten:** höchstes Mittel über 0,5 Sekunden. Das ist der passendere Wert für Kurven und Bremsen.
- **Rechts** heißt Rechtskurve, auch wenn es dich dabei nach links drückt.
- **Neigung verfälscht:** GMeter zieht den Stand als festen Nullpunkt ab. 3° Wanken machen etwa 0,05 G aus, 10 % Gefälle etwa 0,1 G. Dafür driftet der Wert in langen Kurven nicht weg.
- **Vergleichswerte von iOS:** Im Export stehen unter `*_ios_g` dieselben Achsen mit der laufenden Schwerkraftschätzung von iOS.

GMeter ist kein geeichtes Messgerät.

## Export

In der Session oben rechts auf **Teilen**. Die CSV trennt mit Komma und nutzt den Punkt als Dezimalzeichen. In einem deutschen Excel öffnest du sie über **Daten → Aus Text/CSV** und stellst beides ein.

## Einschränkungen durch iOS

- **Kein Messen im Hintergrund.** Bei gesperrtem Display oder in einer anderen App hält iOS GMeter an. Bei der Rückkehr läuft die Aufnahme weiter, die Lücke ist in den Kurven sichtbar und zählt nicht zur Dauer. Der Schalter **Display bei Aufnahme anlassen** verhindert nur das automatische Sperren.
- **App-Abbruch:** Messwerte werden etwa jede halbe Sekunde gesichert. Beim nächsten Start stellt GMeter die Aufnahme wieder her.
- **Hitze:** In der Sonne hinter der Scheibe kann das iPhone das Display dimmen oder abschalten.

## Web-App

`web/` enthält GMeter als Web-App: gleiche Abläufe, aber ohne Sideloading, Apple-ID und 7-Tage-Limit.

1. <https://adammarroko41-netizen.github.io/GMeter/> auf dem iPhone in Safari öffnen, **Teilen → Zum Home-Bildschirm**, und GMeter von dort starten.
2. **Sensor einschalten** antippen und den Zugriff erlauben. Das ist nach jedem Öffnen nötig.
3. **Handy einmessen**, sobald es fest in der Halterung sitzt. In der iPhone-App heißt das „Montage nullen“.

Unterschiede zur App: Der Browser gibt die Abtastrate vor, meist 60 Hz. Die Ausrichtung lässt sich nicht sperren, deshalb vorher im Kontrollzentrum die Ausrichtungssperre einschalten. Statt Vibration kommt ein Ton. Der Punkt im Kreis zeigt, wohin es dich drückt: Gas unten, Bremsen oben, Rechtskurve links, Linkskurve rechts. In der iPhone-App ist es umgekehrt. Gefälle rechnet die Web-App heraus, die iPhone-App zeigt es als Gas oder Bremsen an. Wer die Web-App oder Websitedaten löscht, löscht auch die Aufnahmen.

### Automatische Fahrt

Nur auf abgesperrter Strecke. Im Modus **Auto** den Schalter **Automatisch starten und stoppen** einschalten (am Anfang ist er an), Auto und Strecke eintragen. Autos und Fahrername stehen im Tab **Fahrer**.

1. Im Stand bei laufendem Motor **Bereit machen** antippen, den Standort erlauben und das Handy nicht berühren, bis „Bereit“ erscheint.
2. Losfahren startet die Zeit.
3. Nach 3 s Stillstand wird gespeichert, auch nach einem Dreher. Der Stillstand zählt nicht zur Fahrzeit.
4. Unter **Angaben bearbeiten** Tankstand, Mitfahrer, Zuladung und Fahrbahn ergänzen. Unter **Auswertung ansehen** zeigt der Regler, was zu jedem Zeitpunkt wirkte.

Die Fahrzeit ist auf wenige Zehntelsekunden genau. Ohne GPS startet die Fahrt von selbst, stoppen musst du von Hand. Gespeichert wird nur das Tempo, nie die Position. Weil das GPS etwa 0,9 s nachhinkt, zieht die Auswertung das Tempo um diese Zeit vor.

### 3D-Strecke und fliegendes Ziel

Die Auswertung einer automatischen Fahrt mit GPS-Tempo zeigt die Strecke in 3D, seitlich wischen dreht sie. Die Farbe zeigt das Tempo, darunter steht die Legende. Die Form ist aus Kräften, Neigung und Tempo berechnet und keine genaue Karte.

1. Unter **Angaben bearbeiten** die Strecke eintragen, bei allen Fahrten gleich.
2. Den Zeitregler an die Stelle schieben, an der die Zeit enden soll, am besten vor dem Ausrollen.
3. **Ziel hier setzen** antippen. Alles danach wird grau und zählt nicht für Zeit, Höchstwerte und Vergleich. Gelöscht wird nichts.

Das Ziel gilt für alle Fahrten auf dieser Strecke, auch für importierte, aber nur auf diesem Gerät. GMeter findet die Stelle auf einige Meter genau, das macht je nach Tempo etwa 0,1 bis 0,5 s aus. Fahrten, in denen es das Ziel nicht findet, zählen nicht für die Bestzeit.

### Fahrer, Teilen und Vergleichen

- **Profil:** Im Tab **Fahrer** Name und Bild festlegen (beides freiwillig), dort stehen auch deine Autos und deine Bestzeiten.
- **Teilen:** In den Details einer eigenen Auto-Fahrt **Fahrt teilen**, etwa per WhatsApp. Der Empfänger wählt dort **In Dateien sichern** und öffnet die Datei dann in GMeter unter **Sessions → Fahrt importieren**.
- **Was in der Datei steht:** Name, Bild, Auto, Angaben zur Fahrt, Datum, Montage, alle Messwerte, das Tempo und zufällige Kennungen für Fahrt und Profil. **Nie die Position.**
- **Importierte Fahrten** kann man ansehen, vergleichen und löschen, aber nicht bearbeiten oder weiterteilen. Ihre Fahrer erscheinen im Tab Fahrer unter **Freunde**.
- **Bestzeit:** je Fahrer und Strecke, für automatische Fahrten mit Streckennamen. Demo-Fahrten zählen nicht. Hast du eine Fahrt abgebrochen, schalte unter **Angaben bearbeiten** den Schalter **Zählt für die Bestzeit** aus.
- **Vergleichen:** In den Details eine zweite Auto-Fahrt wählen. Mit durchgehendem GPS-Tempo und etwa gleicher Länge läuft der Vergleich über die Strecke, sonst über die Zeit.
- **Für Claude kopieren:** legt Angaben und Werte als Text in die Zwischenablage, zum Einfügen in Claude. GMeter selbst sendet nichts.
- **Getrennte Speicher:** Safari und die App auf dem Home-Bildschirm haben jeweils eigene Fahrten und ein eigenes Profil. Nimm eins von beiden, sonst erscheinst du bei Freunden als zwei Fahrer.

### Vor der ersten Fahrt

Im Stand prüfen: einmessen, dann das Handy leicht nach rechts, links, vorn und hinten bewegen und mit der Anzeige vergleichen. Zu Beginn jeder Bewegung geht der Punkt in die Gegenrichtung.

## Mit Xcode installieren

Gebaut mit Xcode 27, das Projekt braucht mindestens Xcode 16.

1. `Config/Local.xcconfig` anlegen. Die Datei wird nicht eingecheckt:

   ```
   PRODUCT_BUNDLE_IDENTIFIER = com.deinname.gmeter
   DEVELOPMENT_TEAM = ABCDE12345
   ```

   Die Bundle-ID muss weltweit einmalig sein. Statt der Team-ID kannst du in Xcode unter **Target GMeter → Signing & Capabilities** dein **Personal Team** wählen. Xcode schreibt sie dann ins Projekt, also vor einem Commit wieder entfernen.
2. `GMeter.xcodeproj` öffnen. Deinen Apple-Account in den Xcode-Einstellungen unter **Accounts** hinzufügen.
3. iPhone per Kabel verbinden, als Ziel wählen und **Run** drücken.
4. Beim ersten Mal auf dem iPhone den **Entwicklermodus** einschalten (Einstellungen → Datenschutz & Sicherheit, Neustart) und dem Entwickler unter **Allgemein → VPN & Geräteverwaltung** vertrauen.

## IPA erzeugen

**Unsigniert per Skript**, empfohlen für Sideloading:

```bash
./scripts/build-ipa.sh
```

Das Ergebnis liegt in `build/GMeter-unsigned.ipa`. Dieselbe Datei erzeugt GitHub Actions bei jedem Push auf `main` (**Actions → letzter Lauf → Artifacts**). Der Download ist eine ZIP-Datei, die IPA liegt darin.

**Signiert mit Xcode:**

1. Als Ziel **Any iOS Device (arm64)** wählen, dann **Product → Archive**.
2. Im Organizer **Distribute App** wählen und einer für dein Team angebotenen Methode folgen, etwa **Debugging**.
3. Bietet Xcode deinem kostenlosen Team keinen Export an: Archiv mit Rechtsklick **Im Finder zeigen**, dann **Paketinhalt zeigen**. `Products/Applications/GMeter.app` in einen neuen Ordner `Payload` kopieren, den Ordner komprimieren und die ZIP-Datei in `GMeter.ipa` umbenennen.

Eine unsignierte IPA lässt sich nicht direkt installieren. Die folgenden Programme signieren sie mit deinem Apple-Account.

## Sideloading

**Sideloadly** (Mac oder Windows)
1. [Sideloadly](https://sideloadly.io) installieren, iPhone per Kabel verbinden.
2. IPA hineinziehen, Apple-Account eingeben und **Start** drücken.

**AltStore Classic** (Mac oder Windows)
1. [AltServer installieren](https://faq.altstore.io/altstore-classic/how-to-install-altstore-macos) und starten. Im Finder für das iPhone die Anzeige über WLAN einschalten.
2. Über das AltServer-Symbol **Install AltStore** und dein iPhone wählen.
3. IPA aufs iPhone übertragen, etwa per AirDrop. In AltStore **My Apps → +** antippen und sie auswählen.
4. Zum Erneuern muss AltServer auf dem Rechner im selben WLAN laufen.

**SideStore** (Computer nur zur Einrichtung)
1. **LocalDevVPN** aus dem App Store installieren und verbinden.
2. Am Computer mit **iloader** SideStore aufs iPhone installieren, siehe [Anleitung](https://docs.sidestore.io/docs/installation/install).
3. In SideStore unter **My Apps** die IPA hinzufügen. Zum Installieren und Erneuern braucht es WLAN und das verbundene VPN.

Entwicklermodus und Vertrauen wie oben beschrieben einschalten.

### Grenzen des kostenlosen Apple-Accounts

- **7 Tage:** Danach startet die App nicht mehr, bis du sie neu signierst. Installiere sie **darüber, mit derselben Bundle-ID und demselben Account**, dann bleiben die Sessions erhalten. **Löschen der App löscht alle Sessions**, exportiere wichtige vorher.
- **Drei Apps** gleichzeitig pro Gerät. AltStore oder SideStore zählt mit.
- **Zehn App-IDs** innerhalb von 7 Tagen.

Mit bezahltem Entwickler-Account hält die Signatur bis zu einem Jahr. GMeter braucht ihn nicht. Quellen: [Apple](https://developer.apple.com/support/compare-memberships), [Sideloadly](https://sideloadly.io/faq), [SideStore](https://docs.sidestore.io/docs/faq).

## Entwicklung

```bash
swift test --package-path Packages/GMeterCore
node --test web/*.test.mjs
python3 -m http.server 8123 --directory web   # http://localhost:8123/?demo spielt eine erfundene Fahrt
```

- `Packages/GMeterCore`: Rechnung, Kalibrierung, Filter, Speicherung und Export, ohne CoreMotion.
- `GMeter`: App mit CoreMotion und SwiftUI.
- `web`: Web-App ohne Abhängigkeiten. `core.js` ist die Rechnung aus `GMeterCore`, Änderungen immer in beiden nachziehen. `track.js` erkennt Start und Stopp der automatischen Fahrt, die gibt es nur hier. `share.js` enthält das Dateiformat zum Teilen mit Prüfung, die Bestzeiten, die Streckenachse und den Text für Claude.
- Im Simulator gibt es keinen Bewegungssensor. Dort läuft eine erfundene Fahrt, überall mit **DEMO** markiert. In der iPhone-Version ist sie nicht enthalten.
- Web-App veröffentlichen (nach dem Commit): `git subtree push --prefix web origin gh-pages`. GitHub Pages liefert den Branch `gh-pages` aus.
- [Entwurf](docs/superpowers/specs/2026-12-25-gmeter-design.md) und [Umsetzungsplan](docs/superpowers/plans/2026-12-25-gmeter.md)
