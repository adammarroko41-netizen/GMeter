# Streckenlauf und Fahrer-Rating – Entwurf

Stand 2026-12-26. Gilt nur für die Web-App (`web/`). Baut auf `2026-12-25-gmeter-design.md` auf.
Mit **[Vorschlag]** markierte Punkte hat der Entwickler festgelegt, nicht der Auftraggeber.

## Warum

Der Auftraggeber und seine Freunde fahren immer dieselbe abgesperrte Strecke auf dem Privatgrundstück eines Freundes, vom Stand bis zum Stand. Jeder fährt nur sein eigenes Auto. Sie wollen sehen, wer schneller ist, wer sauberer fährt und wer das Auto besser im Griff hat, ohne dass das stärkere Auto automatisch gewinnt.

**Ziele**
- Zeit und G-Kräfte laufen ohne Antippen vom Losfahren bis zum Stillstand.
- Zu jeder Fahrt stehen Strecke und Autodaten.
- Eine Timeline zeigt je Zeitpunkt, was gleichzeitig wirkte: „0:25 · 1,2 G Bremsen · 0,5 G links“.
- Ein Punktwert von 0 bis 100, der für alle nach denselben Regeln entsteht.
- Fahrten lassen sich zwischen Handys vergleichen, ohne Server.

**Nicht dabei:** Server, Räume, Chat, Konten, Karte, Rundenzeiten, Sektoren, Umsetzung in der iOS-App.

**Gescheitert wäre es, wenn** Schleichen gewinnt, das stärkere Auto allein durch PS gewinnt, oder der Punktwert genauer wirkt, als er ist.

## Wege

| Weg | Vorteil | Nachteil |
|---|---|---|
| A: Claude vergibt die Punkte | wenig zu bauen | Punkte schwanken zwischen zwei Anfragen |
| **B: GMeter rechnet, Claude erklärt (gewählt)** | gleiche Regeln für alle, nachvollziehbar | Formel muss mit echten Fahrten abgestimmt werden |
| C: Zeit auf PS und Gewicht umrechnen | ein einfacher Wert | ungenau, sagt nichts über sauberes Fahren |

Räume mit Code hat der Auftraggeber zurückgestellt, weil sie einen Server brauchen.

## Ablauf

1. Modus **Auto**, Schalter **Automatisch starten und stoppen**. Auto und Strecke sind mit den letzten Angaben vorbelegt.
2. **Bereit machen** im Stand bei laufendem Motor, damit dessen Vibration zum Ruhewert gehört: misst 2 s den Nullpunkt neu. Die gespeicherte Fahrtrichtung gilt weiter, wenn das Handy höchstens 10° anders sitzt. Sonst folgt das normale Nullen.
3. Anzeige „Bereit. Losfahren startet die Zeit.“ Abbrechen ist jederzeit möglich.
4. Beim Losfahren erscheint die Fahransicht. Stopp halten funktioniert weiter als Rückfall.
5. Nach 3 s Stillstand wird gespeichert. Die Zeit endet beim Stillstand, nicht 3 s später.
6. Im Ergebnis: Strecke, Auto, Tankstand, Mitfahrer, Zuladung und Fahrbahn prüfen oder ergänzen. Die Fahrt ist da schon gesichert. Alles lässt sich später ändern.

Jeder Halt von 3 s beendet die Fahrt, auch nach einem Dreher.

## Start und Stopp erkennen [Vorschlag, Startwerte]

**Start:** Die letzten 5 s werden gepuffert. Ein Kandidat beginnt, wenn die waagerechte Kraft (2-Hz-Filter) über 0,04 G steigt. Bestätigt ist er, wenn ihre aufsummierte Wirkung binnen 2 s einer Geschwindigkeit von 1,5 m/s entspricht. Sonst wird er verworfen, etwa bei Türenschlagen oder Motorstart. Zeit 0 ist der Beginn des Kandidaten, der Puffer liefert die Messwerte dazu.

**Stopp:** frühestens 5 s nach dem Start. Beides muss 3 s lang gelten:
- GPS-Tempo unter 1 m/s, letzte GPS-Meldung höchstens 3 s alt
- ruhiger Sensor: Streuung je 0,5 s höchstens das Dreifache des Ruhewerts aus Schritt 2, mindestens aber 0,02 G

Geprüft wird die Streuung statt der Höhe, damit auch ein Halt am Hang zählt. Das Ende ist der Beginn der ruhigen Phase.

**Ohne GPS** (abgelehnt, kein Tempo, zu ungenau) gibt es keinen automatischen Stopp. Das steht schon vor dem Losfahren da. Gestoppt wird dann von Hand, das Ende wird ebenso auf den Beginn der ruhigen Phase zurückgesetzt.

**Nachgeschärft nach der Prüfung:** Die Zeit beginnt mit der zusammenhängenden Bewegung, auch wenn das Auto erst nur rollt. Stillstand zählt erst, wenn dieselbe Kraft wirkt wie am Ende, sonst gälte weiches Ausrollen schon als Stand. Einzelne GPS-Ausreißer werden ignoriert. Ohne aktuelles GPS setzt ein Stopp von Hand das Ende höchstens 5 s zurück.

Erwartete Genauigkeit: wenige Zehntelsekunden. Zeiten erscheinen mit einer Nachkommastelle.

**GPS-Daten:** Gespeichert wird nur das Tempo mit Zeitstempel, nie die Position. Daraus folgt die gefahrene Länge.

## Angaben

**Fahrername:** einmal in den Einstellungen.

**Auto** (mehrere möglich, einmal anlegen): Modell, Motor, PS, Antrieb (Front, Heck, Allrad), Reifen (Sommer, Winter), Kraftstoff (Benzin, Diesel, Elektro), Tankgröße, Gewicht laut Fahrzeugschein Feld G.

**Je Fahrt:** Strecke, Tankstand in %, Mitfahrer, Zuladung in kg, Fahrbahn trocken oder nass [Vorschlag, weil Nässe jeden Vergleich verfälscht].

**Gewicht** = Feld G + (Tankstand − 90 %) × Tankgröße × Dichte + 75 kg je Mitfahrer + Zuladung. Dichte: Benzin 0,75, Diesel 0,84 kg/l, Elektro ohne Tankanteil. Feld G enthält bereits 75 kg für den Fahrer und 90 % Tank. Das berechnete Gewicht lässt sich überschreiben.

Die Autodaten werden in die Fahrt kopiert. Spätere Änderungen am Auto ändern alte Fahrten nicht. Für die Zeitmessung ist nichts Pflicht. Fehlen PS, Gewicht, Antrieb oder Reifen, gibt es kein Rating, sondern den Hinweis, was fehlt.

## Timeline

Ein Regler unter den Kurven, dazu eine Zeile im Klartext: Zeit, Gas oder Bremse, links oder rechts, Tempo falls vorhanden. Werte unter 0,05 G entfallen. Sie nutzt die vorhandenen geglätteten Kurven.

## Rating

Berechnet auf 20 Werten je Sekunde, waagerechte Kräfte mit 2-Hz-Filter. Alle Zahlen sind **[Vorschlag, Startwerte]** und werden mit echten Fahrten abgestimmt.

**Was das Auto kann**
- Grip μ: Sommer 1,0, Winter 0,8, bei Nässe × 0,7
- Bremsen: μ. Kurve: 0,95 μ
- Beschleunigen: das Kleinere aus Traktion (Front 0,5 μ, Heck 0,6 μ, Allrad 1,0 μ) und Leistung (0,85 × Leistung in W ÷ (Gewicht × Tempo × 9,81)). Tempo aus GPS, unter 5 m/s zählt nur die Traktion.

**Ausnutzung (60 %):** je Zeitpunkt √((längs ÷ Grenze)² + (quer ÷ Grenze)²), höchstens 1, dann der Mittelwert der Fahrt. Phasen mit Gas ohne nennenswerte Kurve (quer unter 0,1 G) zählen nur halb: Vollgas geradeaus ist mit wenig PS leicht und würde schwache Autos bevorzugen. 0,2 ergibt 0 Punkte, 0,8 ergibt 100.

**Sauberkeit (30 %):** mittlere Änderung der waagerechten Kraft in G/s, geteilt durch die mittlere genutzte Kraft. Durch das Teilen bringt langsames Fahren keinen Vorteil. Die Endpunkte der Skala legen erst echte Fahrten fest.

**Konstanz (10 %):** Streuung der Zeiten der letzten fünf Fahrten mit gleichem Auto und gleicher Strecke, ab drei Fahrten. 0,5 % Streuung ergibt 100 Punkte, 5 % ergibt 0. Vorher heißt das Rating „vorläufig“ und verteilt die Gewichte auf die anderen beiden.

**Anzeige:** Gesamtwert als ganze Zahl, die drei Teile, daneben immer die Zeit. Hinweis: „Schätzung. Unter 5 Punkten Unterschied ist es Gleichstand.“

**Kein Rating** ohne GPS-Tempo, bei verrutschtem Handy, Lücken in der Messung, Demo-Fahrten, unter 10 s Dauer oder im Modus ohne automatischen Start. Nutzt eine Fahrt über mehr als 10 % der Zeit mehr als die Grenze, steht dabei, dass die Autodaten vermutlich nicht stimmen.

Die Formel hat eine Versionsnummer. Verglichen wird immer mit der neuesten Formel aus den Messwerten, nie mit gespeicherten Punkten.

## Teilen und Vergleichen

Ersetzt durch `2026-12-27-teilen-vergleichen-profil-design.md`. Der Text hier ist der alte Stand.

- **Fahrt teilen:** eine `.json`-Datei über das Teilen-Menü, etwa per WhatsApp. Inhalt: Fahrername, Angaben, Zeit, Achswerte mit 20 Hz, Tempo. Keine Position.
- **Fahrt öffnen:** iPhone-Web-Apps können Dateien nicht direkt aus WhatsApp übernehmen. Der Weg ist: in WhatsApp „In Dateien sichern“, dann in GMeter „Fahrt importieren“.
- Importierte Fahrten sind mit dem Fahrernamen markiert und nicht bearbeitbar. Doppelte werden erkannt.
- Dateien kommen von außen: Größe höchstens 10 MB, Aufbau und Zahlen prüfen, Texte nie als HTML einsetzen. Das betrifft auch die vorhandenen Stellen mit `innerHTML`.
- **Vergleich:** zwei Fahrten nebeneinander mit Zeit, Rating, PS pro Tonne und G-Werten, darunter beide Kurven übereinander. Bei Tempo in beiden Fahrten und höchstens 5 % Längenunterschied läuft die Achse über die gefahrene Strecke, nur so sieht man, wer später bremst. Sonst über die Zeit, mit Hinweis.
- **Für Claude kopieren:** Text mit Angaben, Ergebnissen, Rating samt Formelversion und einer Zeile je Sekunde. Claude soll die Unterschiede erklären und keine eigenen Punkte vergeben. GMeter sendet selbst nichts.
- **Bild teilen:** ein Screenshot der Ergebnisansicht genügt, keine eigene Funktion.

## Speicherung

IndexedDB Version 2 mit neuem Bereich für Autos. Vorhandene Sessions bleiben unverändert lesbar, neue Felder sind optional. Rettung nach Abbruch gilt auch für automatische Fahrten.

## Sicherheit

Beim Einschalten der Automatik: „Nur auf abgesperrter Strecke. Nicht im öffentlichen Straßenverkehr.“ Während der Fahrt ist nichts zu bedienen. Das Rating erscheint erst nach dem Stillstand.

## Reihenfolge

0. **Richtungstest auf dem iPhone.** Offen, alles Weitere hängt daran.
1. **Automatische Fahrt:** Start, Stopp, Tempo, Autos, Angaben, Timeline.
2. **Teilen, Importieren, Vergleichen, Für Claude kopieren.**
3. **Rating.** Zuletzt, weil die Skala echte Fahrten braucht: mindestens zwei Autos mit je drei Fahrten.

Jede Stufe ist für sich nutzbar.

## Prüfung

**Automatisch:** Start bei sanftem und hartem Anfahren, kein Start bei Türenschlagen, Halt am Hang, gleichmäßige Fahrt ohne Fehlstopp, alte GPS-Werte, rückdatierte Zeiten, Gewicht, Rating mit gleicher Fahrt und verschiedenen Autos, Schleichfahrt mit niedrigem Wert, kein klarer Vorteil allein durch wenig oder viel PS, Import defekter Dateien.

**Nur im Auto:** Schwellen für Start und Stopp, GPS-Verzögerung, Vibration im Leerlauf, Rating-Skala.

## Dem Entwickler überlassen

Dateiaufteilung, Gestaltung im vorhandenen Stil, Dateiformat im Einzelnen, Feinabstimmung der Startwerte.
