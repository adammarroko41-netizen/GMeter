# 3D-Strecke, fliegendes Ziel und Korrekturen

**Anlass:** Drei echte Fahrten (Audi A3, etwa 1,9 km) zeigen: Gefälle verfälscht die Längskraft um bis zu 0,2 G, das GPS-Tempo hängt knapp 1 s hinterher, Dateien vom selben Tag heißen gleich. Und die Zeit endet erst beim Stehenbleiben, deshalb entscheidet das Ausrollen mit.

**Ziele**
- Nach der Fahrt zeigt die Auswertung die Strecke in 3D, mit dem Finger drehbar. Die Farbe zeigt das Tempo, eine Legende nennt die km/h dazu.
- Der Nutzer setzt mit dem Zeitregler ein fliegendes Ziel. Alles danach wird grau und zählt nicht für Zeit, Höchstwerte und Vergleich. Gelöscht wird nichts.
- Ein Ziel gilt für alle Fahrten mit demselben Streckennamen auf diesem Gerät, auch für importierte.

**Nicht dabei:** Speichern von Positionen, Landkarte, fliegender Start, Ziel in der geteilten Datei (jeder setzt es auf seinem Gerät), native iPhone-App.

**Ansätze**
- Form aus Querkraft, Neigung und Tempo berechnen: geht auch mit vorhandenen Fahrten, speichert keinen Standort. **Gewählt.** Fahrt 1 und 3 liegen am Ende wenige Meter auseinander.
- GPS-Position speichern: absolut genauer, aber nur für neue Fahrten und gegen die Zusage „nie die Position“.

**Wie**
- `core.axes` nimmt für Auto und Sonstiges die Beschleunigung ohne Schwerkraft. Gegen das GPS sinkt der Fehler von etwa 0,13 auf 0,10 G. Achterbahn bleibt.
- `track.alignSpeed` zieht 0,9 s ab, nur für die Auswertung. Gespeichert und geteilt wird das rohe Tempo.
- `course.js` berechnet die Strecke in 1-m-Schritten und sucht das Ziel in anderen Fahrten über die Form der Kurven und Kuppen im Umkreis. Passt nichts, zählt die Fahrt nicht für die Bestzeit und sagt das.
- Alte Fahrten werden beim Öffnen einmal neu ausgewertet.
- Der Dateiname enthält die Uhrzeit.

**Grenzen:** berechnete Form, keine Karte. Höhe relativ zum Boden beim Einmessen, doppelt überhöht gezeichnet. Das Ziel stimmt auf einige Meter, also etwa 0,1 bis 0,5 s.
