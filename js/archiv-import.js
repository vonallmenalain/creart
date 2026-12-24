// Seite "Excel-Archiv": alte Excel-Buchhaltungen lesen, prüfen und als Archivjahre speichern.
// Gelesen wird im Browser; gespeichert wird nur in der eigenen Datenbank.
import { auth, onAuthStateChanged } from './firebase.js';
import { abonniere } from './sync.js';
import { stapel } from './daten.js';
import { escapeHtml, formatCHF } from './utils.js';
import { toast, bestaetigen } from './ui.js';
import { registriereSeite } from './pwa.js';
import { ladeXlsx } from './xlsx.js';
import { leseBuchhaltung } from './archiv-lesen.js';
import { ARCHIV, istArchivJahr, archivJahre, packe, ueberschneidet } from './archiv.js';

const $ = (id) => document.getElementById(id);
const VERSIONEN = { buchhaltung: 'Normal', abschluss: 'Abschluss' };
const BLAETTER = /^\s*(eingabe|buchungen|er|erfolgsrechnung|bilanz)\s*$/i;

let bestand = [];        // gespeicherte Dateien
let bestandGeladen = false;
let gelesen = [];        // gelesene, noch nicht gespeicherte Dateien, mit "nehmen"
let uebersprungen = [];  // { pfad, grund }
let liest = false;

// ---------- Lesen ----------

const istExcel = (pfad) => /\.xlsx$/i.test(pfad) && !/(^|\/)(~\$|\._)/.test(pfad);   // ohne Sperr- und Mac-Begleitdateien

async function sammle(XLSX, dateien) {
    const liste = [];
    for (const datei of dateien) {
        const inhalt = new Uint8Array(await datei.arrayBuffer());
        if (!/\.zip$/i.test(datei.name)) { liste.push({ pfad: datei.webkitRelativePath || datei.name, inhalt }); continue; }
        const zip = XLSX.CFB.read(inhalt, { type: 'array' });
        zip.FileIndex.forEach((eintrag, i) => {
            const pfad = zip.FullPaths[i].replace(/^Root Entry\//, '');
            if (eintrag.type === 2 && istExcel(pfad)) liste.push({ pfad, inhalt: new Uint8Array(eintrag.content) });
        });
    }
    return liste.filter(d => istExcel(d.pfad));
}

function leseDatei(XLSX, { pfad, inhalt }) {
    const namen = XLSX.read(inhalt, { type: 'array', bookSheets: true }).SheetNames.filter(n => BLAETTER.test(n));
    const mappe = namen.length ? XLSX.read(inhalt, { type: 'array', cellHTML: false, cellText: false, sheets: namen }) : { Sheets: {} };
    const buch = leseBuchhaltung({ pfad, blaetter: mappe.Sheets, ab1904: !!mappe.Workbook?.WBProps?.date1904 });
    if (!istArchivJahr(buch.jahr)) throw new Error(`Das Jahr ${buch.jahr} wird direkt in der App geführt.`);
    return buch;
}

async function lese(dateien) {
    if (liest || dateien.length === 0) return;
    liest = true;
    const zeige = (text) => { $('fortschritt').hidden = !text; $('fortschritt').textContent = text; };
    try {
        zeige('Wird vorbereitet…');
        const XLSX = await ladeXlsx();
        const liste = await sammle(XLSX, dateien);
        if (liste.length === 0) throw new Error('Keine Excel-Dateien (.xlsx) gefunden.');
        gelesen = [];
        uebersprungen = [];
        for (const [i, datei] of liste.entries()) {
            zeige(`Lese ${i + 1} von ${liste.length}: ${datei.pfad.split('/').pop()}`);
            await new Promise(weiter => setTimeout(weiter));   // Anzeige aktualisieren
            try {
                const buch = leseDatei(XLSX, datei);
                // Doppelte und nicht aufgehende Dateien bleiben zunächst abgewählt.
                gelesen.push({ ...buch, nehmen: buch.pruefung.gewinnOk && !gelesen.some(g => g.nehmen && ueberschneidet(g, buch)) });
            } catch (e) {
                uebersprungen.push({ pfad: datei.pfad, grund: e.message });
            }
        }
        gelesen.sort((a, b) => b.jahr.localeCompare(a.jahr) || b.version.localeCompare(a.version) || a.objekte[0].localeCompare(b.objekte[0]));
        zeichnePruefung();
        $('pruefKarte').scrollIntoView({ block: 'start' });
    } catch (e) {
        console.error(e);
        toast(e.message, 'error', 7000);
    } finally {
        liest = false;
        zeige('');
        $('dateien').value = '';
    }
}

// ---------- Prüfen ----------

const doppelt = (buch) => gelesen.some(g => g !== buch && g.nehmen && ueberschneidet(g, buch));
const ersetzt = (buch) => bestand.filter(d => ueberschneidet(d, buch));

function vergleich(buch) {
    const { gewinnOk, bilanzOk, excel, hinweise, mitX } = buch.pruefung;
    const stand = !gewinnOk
        ? `<span class="archiv-warnung">Gewinn weicht ab${excel.gewinn === undefined ? '' : `: im Excel ${formatCHF(excel.gewinn)}`}</span>`
        : `<span class="archiv-ok">✓ ${bilanzOk ? 'Gewinn und Bilanz stimmen' : 'Gewinn stimmt'}</span>${bilanzOk ? '' : ', Bilanz siehe Hinweis'}`;
    const punkte = [
        ...(buch.nehmen && doppelt(buch) ? ['<span class="archiv-warnung">Für dieses Objekt ist eine zweite Datei gewählt. Bitte eine abwählen.</span>'] : []),
        ...(!buch.nehmen && doppelt(buch) ? ['Für dieses Objekt ist schon eine andere Datei gewählt.'] : []),
        ...(buch.nehmen && ersetzt(buch).length ? [`Ersetzt im Archiv: ${escapeHtml(ersetzt(buch).map(d => d.datei).join(', '))}`] : []),
        ...(buch.version === 'abschluss' && mitX ? [`${mitX} ${mitX === 1 ? 'Buchung ist' : 'Buchungen sind'} auch hier noch als X bezeichnet und ${mitX === 1 ? 'zählt' : 'zählen'} mit, wie im Excel.`] : []),
        ...hinweise.map(escapeHtml)
    ];
    return stand + (punkte.length ? `<ul>${punkte.map(p => `<li>${p}</li>`).join('')}</ul>` : '');
}

function zeichnePruefung() {
    const gewaehlt = gelesen.filter(g => g.nehmen);
    const konflikt = gewaehlt.some(doppelt);
    $('pruefKarte').hidden = false;
    $('pruefText').textContent = gelesen.length === 0
        ? 'In diesen Dateien wurde keine alte Buchhaltung gefunden.'
        : `${gelesen.length} ${gelesen.length === 1 ? 'Buchhaltung' : 'Buchhaltungen'} gefunden. Die Version kommt aus dem Ordnernamen; stammt eine Datei aus einem Ordner «Abschluss», wähle hier Abschluss.`;
    $('pruefListe').innerHTML = gelesen.map((g, i) => `<tr class="${g.nehmen ? '' : 'aus'}" data-nr="${i}">
        <td><input type="checkbox" aria-label="${escapeHtml(g.datei)} speichern"${g.nehmen ? ' checked' : ''}></td>
        <td>${escapeHtml(g.jahr)}</td>
        <td><select aria-label="Version">${Object.entries(VERSIONEN).map(([wert, name]) => `<option value="${wert}"${g.version === wert ? ' selected' : ''}>${name}</option>`).join('')}</select></td>
        <td>${escapeHtml(g.objekte.join(', '))}<span class="datei">${escapeHtml(g.pfad)}</span></td>
        <td class="right">${g.buchungen.length}${g.pruefung.mitX ? `<span class="datei">davon ${g.pruefung.mitX} X</span>` : ''}</td>
        <td class="right chf">${formatCHF(g.pruefung.gewinn)}</td>
        <td>${vergleich(g)}</td></tr>`).join('');
    $('uebersprungen').hidden = uebersprungen.length === 0;
    $('uebersprungen').querySelector('summary').textContent = `${uebersprungen.length} ${uebersprungen.length === 1 ? 'Datei' : 'Dateien'} übersprungen`;
    $('uebersprungen').querySelector('ul').innerHTML = uebersprungen.map(u => `<li>${escapeHtml(u.pfad)}: ${escapeHtml(u.grund)}</li>`).join('');
    $('btnSpeichern').disabled = gewaehlt.length === 0 || konflikt || !bestandGeladen;
    $('btnSpeichern').textContent = gewaehlt.length === 1 ? '1 Datei speichern' : `${gewaehlt.length} Dateien speichern`;
}

function verwerfe() {
    gelesen = [];
    uebersprungen = [];
    $('pruefKarte').hidden = true;
}

async function speichere() {
    const gewaehlt = gelesen.filter(g => g.nehmen);
    const dokumente = gewaehlt.map(packe);
    const neu = new Set(dokumente.map(d => d.id));
    const weg = [...new Set(gewaehlt.flatMap(ersetzt).map(d => d.id))].filter(id => !neu.has(id));
    if (weg.length || gewaehlt.some(g => ersetzt(g).length)) {
        const ok = await bestaetigen({ titel: 'Vorhandene Dateien ersetzen?', text: 'Für einige Jahre gibt es im Archiv schon Dateien. Sie werden durch die neuen ersetzt.', ok: 'Ersetzen' });
        if (!ok) return;
    }
    const knopf = $('btnSpeichern');
    knopf.disabled = true;
    knopf.textContent = 'Speichert…';
    try {
        await stapel([
            ...weg.map(id => ({ art: 'loeschen', sammlung: ARCHIV, id })),
            ...dokumente.map(({ id, daten }) => ({ art: 'setzen', sammlung: ARCHIV, id, daten }))
        ]);
        toast(`${dokumente.length} ${dokumente.length === 1 ? 'Datei' : 'Dateien'} im Archiv gespeichert.`, 'success', 6000);
        verwerfe();
    } catch (e) {
        console.error(e);
        toast(`Speichern nicht möglich: ${e.message}`, 'error', 8000);
        zeichnePruefung();
    }
}

// ---------- Bestand ----------

function zeichneBestand() {
    $('bestand').innerHTML = bestand.length === 0 ? '<p class="muted">Noch keine alten Jahre importiert.</p>' : archivJahre(bestand).map(jahr => {
        const dateien = bestand.filter(d => d.jahr === jahr).sort((a, b) => b.version.localeCompare(a.version) || a.objekte[0].localeCompare(b.objekte[0]));
        return `<section class="archiv-jahr"><h3>${escapeHtml(jahr)}</h3><div class="table-container"><table class="archiv-tabelle">
            <thead><tr><th>Version</th><th>Objekt</th><th class="right">Buchungen</th><th class="right">Gewinn (CHF)</th><th></th></tr></thead><tbody>
            ${dateien.map(d => `<tr data-id="${escapeHtml(d.id)}"><td>${VERSIONEN[d.version]}</td><td>${escapeHtml(d.objekte.join(', '))}<span class="datei">${escapeHtml(d.datei)}</span></td>
                <td class="right">${d.anzahl}</td><td class="right chf">${formatCHF(d.gewinn)}</td>
                <td class="right"><button type="button" class="btn-small danger">Entfernen</button></td></tr>`).join('')}</tbody></table></div></section>`;
    }).join('');
}

async function entferne(id) {
    const dok = bestand.find(d => d.id === id);
    const ok = await bestaetigen({
        titel: 'Aus dem Archiv entfernen?', gefahr: true, ok: 'Entfernen',
        text: `${VERSIONEN[dok.version]} ${dok.jahr}, ${dok.objekte.join(', ')}. Die Excel-Datei auf deinem Computer bleibt, du kannst sie wieder importieren.`
    });
    if (!ok) return;
    try {
        await stapel([{ art: 'loeschen', sammlung: ARCHIV, id }]);
        toast('Aus dem Archiv entfernt.', 'success');
    } catch (e) {
        console.error(e);
        toast('Entfernen nicht möglich. Bitte erneut versuchen.', 'error');
    }
}

// ---------- Start ----------

function start() {
    registriereSeite({ inArbeit: () => liest || gelesen.length > 0, sichern: () => null });
    $('dateien').onchange = () => lese([...$('dateien').files]);
    const ablage = $('ablage');
    ['dragenter', 'dragover'].forEach(t => ablage.addEventListener(t, (e) => { e.preventDefault(); ablage.classList.add('aktiv'); }));
    ['dragleave', 'drop'].forEach(t => ablage.addEventListener(t, () => ablage.classList.remove('aktiv')));
    ablage.addEventListener('drop', (e) => { e.preventDefault(); lese([...e.dataTransfer.files]); });
    $('pruefListe').addEventListener('change', (e) => {
        const buch = gelesen[e.target.closest('tr').dataset.nr];
        if (e.target.type === 'checkbox') buch.nehmen = e.target.checked;
        else buch.version = e.target.value;
        zeichnePruefung();
    });
    $('btnVerwerfen').onclick = verwerfe;
    $('btnSpeichern').onclick = speichere;
    $('bestand').addEventListener('click', (e) => { if (e.target.matches('button')) entferne(e.target.closest('tr').dataset.id); });
    abonniere(ARCHIV, (dokumente, info) => {
        bestand = dokumente;
        // Erst mit dem Stand vom Server ist klar, was ersetzt wird; ohne Verbindung zählt der Cache.
        bestandGeladen = info.serverAktuell || !navigator.onLine || dokumente.length > 0;
        if (!info.nurStatus) zeichneBestand();
        if (!$('pruefKarte').hidden) zeichnePruefung();
    }, (e) => {
        console.error(e);
        $('bestand').innerHTML = '<p class="muted">Das Archiv konnte nicht geladen werden.</p>';
    });
}

let gestartet = false;
onAuthStateChanged(auth, (user) => {
    if (!user) window.location.href = 'index.html';
    else if (!gestartet) { gestartet = true; start(); }
});
