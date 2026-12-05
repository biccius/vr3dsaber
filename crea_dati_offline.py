#!/usr/bin/env python3
"""
crea_dati_offline.py - rigenera js/web/dati_offline.js.

Aperte con doppio click (file://), le pagine non possono leggere i file
accanto a loro: Chrome blocca fetch() su file://, e i configuratori
restavano vuoti con "Failed to fetch". Uno <script src> invece si carica
anche da file, quindi i file di testo che servono vengono copiati qui dentro
come stringhe. WebStore.leggiFile() prova prima la fetch vera e usa questa
copia solo se fallisce: servita via http(s) la pagina legge sempre i file
veri, e questa copia non conta.

VA RILANCIATO dopo ogni modifica a index.html, config.txt o al file della
prova termica di riferimento, se no da file:// si vedono i dati vecchi:

    python crea_dati_offline.py
"""
import datetime
import json
from pathlib import Path

QUI = Path(__file__).resolve().parent
FILE = [
    "index.html",
    "config.txt",
    "riferimenti/prova_termica_2026-09-26.json",
]
USCITA = QUI / "js" / "web" / "dati_offline.js"


def main() -> None:
    dati = {}
    for nome in FILE:
        # utf-8-sig: un config.txt passato per il Blocco note ha il BOM.
        dati[nome] = (QUI / nome).read_text(encoding="utf-8-sig")
    quando = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    # ensure_ascii + sostituzione di "</": il testo resta innocuo anche se
    # lo script finisse incollato dentro una pagina.
    corpo = json.dumps(dati, ensure_ascii=True, indent=0).replace("</", "<\\/")
    USCITA.write_text(
        "/* GENERATO da crea_dati_offline.py il " + quando + " - non modificare a mano.\n"
        "   Copia dei file di testo per le pagine aperte da file:// (vedi\n"
        "   WebStore.leggiFile in store.js). */\n"
        "window.VR3DSABER_FILE = " + corpo + ";\n"
        "window.VR3DSABER_FILE_DATA = " + json.dumps(quando) + ";\n",
        encoding="utf-8", newline="\n")
    print(f"scritto {USCITA.relative_to(QUI)}: {', '.join(FILE)} ({USCITA.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
