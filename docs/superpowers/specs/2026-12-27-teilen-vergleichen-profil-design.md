# Teilen, Vergleichen und Fahrerprofil – Entwurf (Stufe 2)

Stand 2026-12-27. Gilt nur für die Web-App (`web/`). Baut auf `2026-12-26-streckenlauf-rating-design.md` auf und ersetzt dort den Abschnitt „Teilen und Vergleichen“.
Mit **[Vorschlag]** markierte Punkte hat der Entwickler festgelegt, nicht der Auftraggeber.

## Warum

Freunde fahren dieselbe abgesperrte Strecke, jeder mit eigenem Auto und eigenem iPhone. Sie wollen sehen, wer schneller und wer sauberer fährt. Dafür müssen Fahrten von einem Handy aufs andere, ohne Server, und jeder braucht ein Profil, an dem man ihn erkennt.

**Ziele**
- Jeder legt auf seinem Handy einmal ein eigenes Fahrerprofil an.
- Eine Fahrt lässt sich als Datei verschicken und beim Freund öffnen. Das Profil reist mit.
- Bestzeit je Strecke und Fahrer.
- Zwei Fahrten übereinanderlegen.
- Zwei Fahrten als Text für Claude kopieren.

**Nicht dabei:** Sektoren (zurückgestellt), mehrere Runden am Stück, Rating (Stufe 3), Server, Konten, Karte, Speichern von Positionen, iOS-App.

**Gescheitert wäre es, wenn** eine abgebrochene Fahrt als Bestzeit gilt, eine fremde Datei eigene Fahrten verändert oder beim Teilen unbemerkt mehr mitgeht als die Fahrt.

## Rundenzeit

Eine Fahrt ist eine Runde und hat eine Zeit. Sie startet beim Losfahren von selbst und endet beim Anhalten oder durch Stopp von Hand. Das ist seit Stufe 1 vorhanden und ändert sich nicht.

## Wege

| Weg | Vorteil | Nachteil |
|---|---|---|
| **A: Profil steckt in jeder Fahrt (gewählt)** | eine Datei, nichts zu pflegen, Bestzeiten sind durch Fahrten belegt | man sieht nur Fahrten, die der Freund geschickt hat |
| B: Profil als eigene Datei | alle Bestzeiten auch ohne Fahrten | muss nach jeder Bestzeit neu verschickt werden, sonst veraltet |

## Fahrerprofil

Neuer Tab **Fahrer** zwischen Sessions und Einstellungen. Name und Autos ziehen aus den Einstellungen dorthin um. [Vorschlag]

```
Fahrer

 (Bild)  Adam                       Bearbeiten
         3 Fahrten
         Hofstrecke            1:12,4
         Hofstrecke hinten     0:48,9 nass

Meine Autos
 Golf 7 GTI              230 PS · Frontantrieb
 Auto hinzufügen

Freunde
 (Bild)  Max
         2 Fahrten
         Hofstrecke            1:13,1
```

- **Inhalt:** Name (höchstens 40 Zeichen) und Bild, beides freiwillig. Ein vorhandener Fahrername wird übernommen. Ohne Bild erscheint der Anfangsbuchstabe, ohne Name „Du“ beziehungsweise „Unbekannt“.
- **Bild:** aus der Mediathek, quadratisch zugeschnitten, auf 128 × 128 Punkte verkleinert und neu gespeichert. Dadurch fallen Aufnahmeort und andere Bilddaten weg.
- **Kennung:** Jedes Profil bekommt eine zufällige Kennung. So bleibt Max derselbe Fahrer, auch wenn er sich umbenennt, und zwei Fahrer namens Max bleiben getrennt.
- **Freunde** entstehen nur aus importierten Fahrten. Name und Bild kommen aus der zuletzt geteilten Datei. Löscht man alle Fahrten eines Freundes, verschwindet er.
- **Grenze:** Safari und die App auf dem Home-Bildschirm haben getrennte Speicher. Wer in beiden fährt oder seine Daten löscht, erscheint bei Freunden als neuer Fahrer.

## Bestzeit

- Es zählen Fahrten mit gemessener Fahrzeit und Streckennamen. Demo-Fahrten und nicht abgeschlossene Fahrten zählen nicht.
- Strecken gelten als gleich, wenn der Name bis auf Groß- und Kleinschreibung und Leerzeichen übereinstimmt.
- **Abgebrochene Fahrten:** Wer nach 12 s anhält, hätte sonst eine Bestzeit von 0:12. In den Angaben zur Fahrt gibt es deshalb den Schalter **Zählt für die Bestzeit**, anfangs an. [Vorschlag]
- Eine nasse Bestzeit trägt den Zusatz „nass“.

## Fahrt teilen

- In den Details einer eigenen Auto-Fahrt steht **Fahrt teilen**. Darunter steht, was mitgeht: Name, Bild, Auto, Angaben zur Fahrt, Datum, Kräfte und Tempo. Nie die Position.
- Das öffnet das Teilen-Menü des iPhones, etwa für WhatsApp.
- Mitgeschickt werden die vollständigen Messwerte statt einer auf 20 Hz gekürzten Fassung. [Vorschlag] Dann rechnet das andere Handy exakt dieselben Werte aus, und Stufe 3 kann darauf aufbauen. Zwei Minuten Fahrt sind etwa 1 MB oder weniger.
- CSV und JSON bleiben als Export für andere Programme erhalten.

## Fahrt importieren

- **Fahrt importieren** steht im Tab Sessions, eine oder mehrere Dateien auf einmal. Der Hinweis daneben erklärt den Weg: in WhatsApp „In Dateien sichern“, dann hier auswählen. Direkt aus WhatsApp geht es bei Web-Apps nicht.
- Importierte Fahrten zeigen den Fahrernamen in der Liste. Sie lassen sich ansehen, vergleichen und löschen, aber nicht bearbeiten oder weiterteilen.
- **Dieselbe Fahrt noch einmal:** Sie ersetzt die vorhandene importierte Fassung. So kommen Korrekturen an. Eine eigene Fahrt wird nie ersetzt, dann steht da „Das ist deine eigene Fahrt.“
- **Prüfung:** Dateien kommen von außen. Höchstens 10 MB. Geprüft werden Version, Kennungen, Aufbau, Zahlenbereiche, aufsteigende Zeiten, Textlängen und Bildformat. Größte Werte rechnet GMeter selbst aus den Messwerten, statt sie der Datei zu glauben. Unbekannte Felder werden verworfen, Texte nie als HTML eingesetzt. Bei einem Fehler wird nichts gespeichert, und es steht da, welche Datei nicht ging und warum.
- Eine Datei aus einer neueren GMeter-Version führt zu „Öffne GMeter zweimal mit Internet und versuche es noch einmal.“

## Vergleichen

In den Details steht **Vergleichen**. Zur Auswahl stehen alle Auto-Fahrten, gleiche Strecke zuerst.

```
Hofstrecke
              Adam          Max
Zeit          1:12,4        1:13,1
              0,7 s schneller
Auto          Golf 7 GTI    BMW 330i
PS je Tonne   165           158
Höchsttempo   112 km/h      118 km/h
Gas           0,42 G        0,45 G
Bremsen       0,91 G        0,84 G
Links         0,88 G        0,80 G
Rechts        0,85 G        0,83 G

[ Regler ]
320 m
Adam   0,8 G Bremsen · 84 km/h
Max    0,1 G Gas · 91 km/h

Längs, Quer und Tempo: je zwei Linien übereinander
```

- G-Werte sind die gehaltenen Werte, nicht die kurzen Spitzen.
- **Achse:** Hat jede Fahrt GPS-Tempo und unterscheiden sich die Längen um höchstens 5 %, läuft die Achse über die gefahrene Strecke, sodass Start und Ende beider Fahrten zusammenfallen. Nur so sieht man, wer später bremst. Sonst läuft sie über die Zeit, mit dem Grund dazu.
- Abweichende Strecke, Fahrbahn oder verrutschtes Handy stehen als Hinweis darüber.
- Die Linien unterscheiden sich in Farbe und Strichart, damit es auch ohne Farbsehen geht.
- Die Länge ist aus dem GPS-Tempo berechnet, die Position in den Kurven also eine Schätzung. Das steht darunter.

## Für Claude kopieren

Knopf in den Details und im Vergleich. Kopiert Angaben, Ergebnisse und eine Zeile je Sekunde mit Zeit, Längs, Quer und Tempo. Der Text bittet Claude, die Unterschiede zu erklären und keine Punkte zu vergeben. GMeter sendet nichts selbst. Klappt das Kopieren nicht, erscheint der Text zum Markieren.

## Speicherung

Keine neue Datenbankversion. Importierte Fahrten liegen neben den eigenen und sind als importiert gekennzeichnet. Das setzt nur GMeter selbst, nie die Datei. Das Profil des Freundes liegt bei seiner Fahrt. Vorhandene Aufnahmen bleiben unverändert.

## Prüfung

**Automatisch:** Fahrt teilen und importieren ergibt dieselben Werte; kaputte, zu große, manipulierte und neuere Dateien; eigene Fahrt wird nie überschrieben; Korrektur ersetzt die alte Fassung; Bestzeit mit Demo, abgebrochener Fahrt und verschieden geschriebenem Streckennamen; Strecke aus Tempo; Wahl der Achse; Text für Claude.

**Im Browser:** Profil mit und ohne Bild, alte Aufnahmen, HTML in Namen, Vergleich in Hoch- und Querformat, offline.

**Nur am iPhone:** Teilen per WhatsApp, Sichern in Dateien und Importieren.

## Dem Entwickler überlassen

Dateiaufteilung, Dateiformat im Einzelnen, Farben und Abstände im vorhandenen Stil, genaue Grenzwerte der Prüfung.
