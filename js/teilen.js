// Seite "Teilen": Freigaben erstellen, ansehen, anpassen und widerrufen.
// Der Bericht entsteht hier im Browser aus den Daten der Buchhaltung; der Server erhält nur den
// fertigen Auszug (js/freigabe-daten.js) und verschickt die E-Mail (server/freigabe.mjs).
import { auth, onAuthStateChanged } from './firebase.js';
import { abonniere } from './sync.js';
import { alsVorgang } from './daten.js';
import { objekte, initJahresAuswahl } from './config.js';
import { escapeHtml, formatDatumCH } from './utils.js';
import { toast, bestaetigen } from './ui.js';
import { registriereSeite } from './pwa.js';
import { BEREICHE, erstelleAuszug, beschreibeAuswahl } from './freigabe-daten.js';
import { zeichneFreigabe } from './freigabe-ansicht.js';
import { ARCHIV, istArchivJahr, archivJahre, baueArchivJahr, beschreibeQuelle, ergaenzeArchivJahre } from './archiv.js';

const $ = (id) => document.getElementById(id);
const DATEN_WARTEZEIT_MS = 20000;
const SCHALTER = ['intern', 'privat', 'nachverfolgung', 'markierungen', 'hinweis', 'namen'];

let freigaben = [];
let bearbeitet = null;      // Freigabe, die gerade angepasst wird; null = neue Freigabe
let titelVonHand = false;

const datumText = (ms) => new Date(ms).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric' });
const zeitText = (ms) => new Date(ms).toLocaleString('de-CH', { dateStyle: 'short', timeStyle: 'short' });

// ---------- Server ----------

async function ruf(aktion, daten = {}) {
    const token = await auth.currentUser.getIdToken();
    let antwort;
    try {
        antwort = await fetch('/api/freigabe', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ aktion, ...daten })
        });
    } catch (e) {
        throw new Error('Keine Verbindung. Freigaben brauchen Internet.');
    }
    const inhalt = await antwort.json().catch(() => null);
    if (!inhalt) throw new Error('Der Freigabe-Dienst antwortet nicht.');
    if (!antwort.ok) throw new Error(inhalt.fehler);
    return inhalt;
}

// Führt eine Aktion aus, sperrt solange den Knopf und meldet Fehler.
async function mitKnopf(knopf, fn) {
    if (knopf.disabled) return;
    knopf.disabled = true;
    try {
        await alsVorgang(fn());
    } catch (e) {
        console.error(e);
        toast(e.message, 'error', 7000);
    } finally {
        knopf.disabled = false;
    }
}

// ---------- Daten der Buchhaltung ----------

// Lädt eine Sammlung einmal und hält sie aktuell. Fertig, sobald der Server den Stand bestätigt hat:
// Ein Bericht aus einem veralteten Cache wäre schlimmer als ein kurzes Warten.
const sammlungen = new Map();
function hole(name) {
    if (!sammlungen.has(name)) {
        const eintrag = { dokumente: [], bereit: null };
        eintrag.bereit = new Promise((fertig, fehler) => {
            const zeitlimit = setTimeout(() => fehler(new Error('Die Daten konnten nicht vollständig geladen werden. Bitte Verbindung prüfen.')), DATEN_WARTEZEIT_MS);
            abonniere(name, (dokumente, info) => {
                eintrag.dokumente = dokumente;
                if (name === ARCHIV && !info.nurStatus) ergaenzeArchivJahre($('jahr'), archivJahre(dokumente));
                if (info.serverAktuell) { clearTimeout(zeitlimit); fertig(); }
            }, (e) => { clearTimeout(zeitlimit); console.error(e); fehler(new Error('Die Daten konnten nicht geladen werden.')); });
        });
        eintrag.bereit.catch(() => sammlungen.delete(name));   // beim nächsten Mal neu versuchen
        sammlungen.set(name, eintrag);
    }
    return sammlungen.get(name);
}
async function holeAuszug(auswahl) {
    const namen = istArchivJahr(auswahl.von.slice(0, 4)) ? [ARCHIV] : ['buchungen', 'eroeffnungsbilanz', ...BEREICHE.filter(b => b.sammlung && auswahl.bereiche.includes(b.id)).map(b => b.sammlung)];
    const geladen = namen.map(hole);
    await Promise.all(geladen.map(s => s.bereit));
    return erstelleAuszug(auswahl, Object.fromEntries(namen.map((name, i) => [name, geladen[i].dokumente])));
}

// ---------- Formular ----------

const kaestchen = (name, wert, text) => `<label><input type="checkbox" name="${name}" value="${escapeHtml(wert)}"> ${escapeHtml(text)}</label>`;
const zeichneObjekte = (liste) => { $('wahlObjekte').innerHTML = liste.map(o => kaestchen('objekt', o, o)).join(''); };

function baueFormular() {
    $('wahlBereiche').innerHTML = ['Buchhaltung', 'Verwaltung'].map(gruppe =>
        `<div class="teilen-wahl${gruppe === 'Verwaltung' ? ' nicht-archiv' : ''}"><span class="gruppenname">${gruppe}</span>${BEREICHE.filter(b => b.gruppe === gruppe).map(b => kaestchen('bereich', b.id, b.name)).join('')}</div>`).join('');
    zeichneObjekte(objekte);
    initJahresAuswahl($('jahr'));
}

const archivGewaehlt = () => istArchivJahr($('jahr').value);
const gewaehlteVersion = () => document.querySelector('#freigabeForm input[name="version"]:checked')?.value;
const archivStand = (abschluss) => baueArchivJahr(sammlungen.get(ARCHIV)?.dokumente || [], $('jahr').value, abschluss);

const gewaehlt = (name) => [...document.querySelectorAll(`#freigabeForm input[name="${name}"]:checked`)].map(i => i.value);
const setzeGewaehlt = (name, werte) => document.querySelectorAll(`#freigabeForm input[name="${name}"]`).forEach(i => { i.checked = werte.includes(i.value); });

function setzeJahr(jahr) {
    ['von', 'bis'].forEach(id => { $(id).min = `${jahr}-01-01`; $(id).max = `${jahr}-12-31`; });
    $('von').value = `${jahr}-01-01`;
    $('bis').value = `${jahr}-12-31`;
    stelleAufArchiv();
    setzeTitel();
}
function setzeTitel() {
    if (!titelVonHand) $('titel').value = `${archivGewaehlt() && gewaehlteVersion() === 'buchhaltung' ? 'Buchhaltung' : 'Abschluss'} ${$('jahr').value}`;
}

// Archivjahre aus Excel haben eigene Objekte, zwei Versionen und X-Buchungen statt Intern und Privat.
function stelleAufArchiv() {
    const archiv = archivGewaehlt();
    const war = $('freigabeForm').classList.contains('archiv');
    $('freigabeForm').classList.toggle('archiv', archiv);
    $('gruppeVersion').hidden = !archiv;
    $('wahlIntern').querySelector('span').textContent = archiv ? 'X-Buchungen' : '🔸 Intern';
    const stand = archiv && archivStand(true);
    const abgewaehlt = [...document.querySelectorAll('#freigabeForm input[name="objekt"]:not(:checked)')].map(i => i.value);
    const liste = stand ? stand.objekte : objekte;
    zeichneObjekte(liste);
    setzeGewaehlt('objekt', liste.filter(o => !abgewaehlt.includes(o)));
    if (archiv) {
        const nurBuchhaltung = !stand || stand.ersatz.length === stand.objekte.length;
        setzeGewaehlt('version', [nurBuchhaltung ? 'buchhaltung' : 'abschluss']);
        // Im Archiv gibt es keine Daten der Verwaltung.
        setzeGewaehlt('bereich', gewaehlt('bereich').filter(id => BEREICHE.find(b => b.id === id).gruppe === 'Buchhaltung'));
    }
    // Der Hinweis auf fehlende Buchungen ist im Archiv vorgewählt: Dort steht sonst nirgends, dass X fehlt.
    if (archiv !== war && !bearbeitet) { $('hinweis').checked = archiv; $('intern').checked = false; }
}

// Zeigt nur Einstellungen, die zu den gewählten Bereichen passen.
function aktualisiereFormular() {
    const bereiche = gewaehlt('bereich');
    const zahlen = bereiche.some(id => ['er', 'bilanz', 'journal'].includes(id));
    $('gruppeObjekte').hidden = !zahlen;
    const abschluss = archivGewaehlt() && gewaehlteVersion() === 'abschluss';
    $('gruppeMarkiert').hidden = !zahlen;
    $('wahlIntern').parentElement.hidden = abschluss;   // Die Schlussversion ist fertig: nichts abzuwählen.
    if (archivGewaehlt()) {
        const stand = archivStand(abschluss);
        $('versionHinweis').textContent = stand ? beschreibeQuelle(stand) : 'Wird geladen…';
    }
    $('markierungen').disabled = !bereiche.includes('journal');
    $('gruppeNamen').hidden = !BEREICHE.some(b => b.mitNamen && bereiche.includes(b.id));
}

function oeffneFormular(freigabe = null) {
    bearbeitet = freigabe;
    titelVonHand = !!freigabe;
    const a = freigabe?.auswahl;
    $('formTitel').textContent = freigabe ? 'Freigabe anpassen' : 'Neue Freigabe';
    $('email').value = freigabe?.email || '';
    $('email').disabled = !!freigabe;
    $('gruppeNachricht').hidden = !!freigabe;
    $('nachricht').value = '';
    $('tage').options[0].hidden = !freigabe;
    $('tage').options[0].textContent = freigabe ? `Unverändert (bis ${datumText(freigabe.gueltigBis)})` : '';
    $('tage').value = freigabe ? '0' : '30';
    if (freigabe) {
        const jahr = a.von.slice(0, 4);
        if (![...$('jahr').options].some(o => o.value === jahr)) ergaenzeArchivJahre($('jahr'), [jahr]);
        $('jahr').value = jahr;
    }
    setzeJahr($('jahr').value);
    if (freigabe) { $('titel').value = freigabe.titel; $('von').value = a.von; $('bis').value = a.bis; }
    setzeGewaehlt('bereich', a?.bereiche || ['er', 'bilanz', 'journal']);
    setzeGewaehlt('objekt', a?.objekte || [...document.querySelectorAll('#freigabeForm input[name="objekt"]')].map(i => i.value));
    if (a) setzeGewaehlt('version', [a.abschluss ? 'abschluss' : 'buchhaltung']);
    const standard = { intern: false, privat: true, nachverfolgung: true, markierungen: false, hinweis: archivGewaehlt(), namen: false };
    SCHALTER.forEach(k => { $(k).checked = a ? a[k] : standard[k]; });
    $('btnFreigeben').textContent = freigabe ? 'Änderungen speichern' : 'Freigeben & Mail senden';
    aktualisiereFormular();
    $('formKarte').hidden = false;
    $('btnNeu').hidden = true;
    $('formKarte').scrollIntoView({ block: 'start' });
    (freigabe ? $('titel') : $('email')).focus({ preventScroll: true });
}
function schliesseFormular() {
    bearbeitet = null;
    $('formKarte').hidden = true;
    $('btnNeu').hidden = false;
}

function leseAuswahl() {
    const auswahl = { titel: $('titel').value.trim(), von: $('von').value, bis: $('bis').value, objekte: gewaehlt('objekt'), bereiche: gewaehlt('bereich') };
    SCHALTER.forEach(k => { auswahl[k] = $(k).checked; });
    auswahl.abschluss = archivGewaehlt() && gewaehlteVersion() === 'abschluss';
    if (!auswahl.titel) throw new Error('Bitte einen Titel eingeben.');
    if (auswahl.bereiche.length === 0) throw new Error('Bitte mindestens einen Bereich auswählen.');
    if (!$('gruppeObjekte').hidden && auswahl.objekte.length === 0) throw new Error('Bitte mindestens ein Objekt auswählen.');
    if (!auswahl.von || !auswahl.bis || auswahl.von > auswahl.bis) throw new Error('Bitte den Zeitraum prüfen.');
    return auswahl;
}

async function sendeFormular() {
    const auswahl = leseAuswahl();
    const email = $('email').value.trim();
    if (!bearbeitet && (!email || !$('email').checkValidity())) { $('email').focus(); throw new Error('Bitte genau eine gültige E-Mail-Adresse eingeben.'); }
    const auszug = await holeAuszug(auswahl);
    const tage = Number($('tage').value);
    const { titel, ...wahl } = auswahl;

    if (bearbeitet) {
        merke((await ruf('aendern', { id: bearbeitet.id, titel, tage, auswahl: wahl, auszug })).freigabe);
        toast('Freigabe angepasst. Der Link bleibt gleich.', 'success');
    } else {
        const ok = await bestaetigen({
            titel: 'Bericht freigeben?',
            text: `An: ${email}\n${beschreibeAuswahl(auswahl)}\n${formatDatumCH(auswahl.von)} bis ${formatDatumCH(auswahl.bis)}\n\nDie E-Mail wird sofort verschickt. Antworten darauf gehen an ${auth.currentUser.email}.`,
            ok: 'Freigeben & senden'
        });
        if (!ok) return;
        const { freigabe } = await ruf('erstellen', { titel, email, nachricht: $('nachricht').value, tage, auswahl: wahl, auszug });
        merke(freigabe);
        meldeMail(freigabe);
    }
    schliesseFormular();
}

function meldeMail(freigabe) {
    if (freigabe.mailFehler) toast(`Freigabe gespeichert, aber die E-Mail ging nicht raus: ${freigabe.mailFehler}`, 'error', 10000);
    else toast(`E-Mail an ${freigabe.email} verschickt.`, 'success');
}

function zeigeVorschau(auszug, titel) {
    const dialog = $('vorschau');
    dialog.querySelector('.vorschau-leiste span').textContent = titel;
    zeichneFreigabe(dialog.querySelector('.vorschau-inhalt'), auszug);
    dialog.showModal();
    dialog.scrollTop = 0;
}

// ---------- Liste ----------

function merke(freigabe) {
    freigaben = [freigabe, ...freigaben.filter(f => f.id !== freigabe.id)].sort((a, b) => b.erstellt - a.erstellt);
    zeichneListe();
}

const STATUS = { aktiv: ['ja', 'Aktiv'], abgelaufen: ['neu', 'Abgelaufen'], widerrufen: ['nein', 'Widerrufen'] };
function zeichneListe() {
    $('liste').innerHTML = freigaben.length === 0
        ? '<p class="muted">Noch nichts geteilt.</p>'
        : freigaben.map(f => {
            const [chip, name] = STATUS[f.status];
            const aktiv = f.status === 'aktiv';
            const besuch = f.zugriffe ? `${f.zugriffe}× geöffnet, zuletzt ${zeitText(f.letzterZugriff)}` : 'Noch nicht geöffnet';
            const knopf = (aktion, text, klasse = '') => `<button type="button" class="btn-small ${klasse}" data-aktion="${aktion}">${text}</button>`;
            return `<article class="teilen-eintrag" data-id="${f.id}">
                <div>
                    <h3>${escapeHtml(f.titel)} <span class="status-chip ${chip}">${name}</span></h3>
                    <p>${escapeHtml(f.email)}</p>
                    <p>${escapeHtml(beschreibeAuswahl(f.auswahl))} · ${formatDatumCH(f.auswahl.von)} bis ${formatDatumCH(f.auswahl.bis)}</p>
                    <p>Stand ${zeitText(f.stand)}${aktiv ? ` · gültig bis ${datumText(f.gueltigBis)}` : ''} · ${besuch}</p>
                    ${aktiv && f.mailFehler ? `<p style="color: var(--danger);">E-Mail nicht verschickt: ${escapeHtml(f.mailFehler)}</p>` : ''}
                </div>
                <div class="aktionen">${aktiv
                    ? knopf('ansehen', 'Ansehen') + knopf('stand', 'Stand aktualisieren') + knopf('anpassen', 'Anpassen') + knopf('link', 'Link kopieren') + knopf('mail', 'Mail erneut senden') + knopf('widerrufen', 'Widerrufen', 'danger')
                    : knopf('entfernen', 'Aus Liste entfernen')}</div>
            </article>`;
        }).join('');
}

const AKTIONEN = {
    async ansehen(f) { zeigeVorschau((await ruf('ansehen', { id: f.id })).auszug, `So sieht ${f.email} den Bericht`); },
    async stand(f) {
        const auszug = await holeAuszug({ ...f.auswahl, titel: f.titel });
        merke((await ruf('aendern', { id: f.id, titel: f.titel, tage: 0, auswahl: f.auswahl, auszug })).freigabe);
        toast('Der Bericht zeigt jetzt die aktuellen Zahlen.', 'success');
    },
    async anpassen(f) {
        if (istArchivJahr(f.auswahl.von.slice(0, 4))) await hole(ARCHIV).bereit;
        oeffneFormular(f);
    },
    async link(f) {
        await navigator.clipboard.writeText(f.link).catch(() => { throw new Error(`Kopieren nicht möglich. Link: ${f.link}`); });
        toast(`Link kopiert. Er funktioniert nur für ${f.email}.`, 'success');
    },
    async mail(f) {
        if (!await bestaetigen({ titel: 'E-Mail erneut senden?', text: `Die Einladung geht nochmals an ${f.email}.`, ok: 'Senden' })) return;
        const { freigabe } = await ruf('einladen', { id: f.id });
        merke(freigabe);
        meldeMail(freigabe);
    },
    async widerrufen(f) {
        if (!await bestaetigen({ titel: 'Freigabe widerrufen?', text: `${f.email} kann «${f.titel}» danach nicht mehr öffnen. Der geteilte Bericht wird gelöscht, deine Buchhaltung bleibt unverändert.`, ok: 'Widerrufen', gefahr: true })) return;
        merke((await ruf('widerrufen', { id: f.id })).freigabe);
        toast('Freigabe widerrufen.', 'success');
    },
    async entfernen(f) {
        await ruf('entfernen', { id: f.id });
        freigaben = freigaben.filter(x => x.id !== f.id);
        zeichneListe();
    }
};

async function ladeListe() {
    try {
        const { freigaben: liste, fehlend } = await ruf('liste');
        freigaben = liste;
        $('einrichten').hidden = fehlend.length === 0;
        $('einrichtenNamen').innerHTML = fehlend.map(n => `<code>${escapeHtml(n)}</code>`).join(', ');
        zeichneListe();
    } catch (e) {
        console.error(e);
        $('liste').innerHTML = `<p class="muted">Die Freigaben konnten nicht geladen werden. ${escapeHtml(e.message)}</p>`;
    }
}

// ---------- Start ----------

function start() {
    registriereSeite({ inArbeit: () => !$('formKarte').hidden, sichern: () => null });
    baueFormular();
    $('btnNeu').onclick = () => oeffneFormular();
    $('btnAbbrechen').onclick = schliesseFormular;
    $('jahr').onchange = () => setzeJahr($('jahr').value);
    document.querySelectorAll('#freigabeForm input[name="version"]').forEach(i => { i.onchange = setzeTitel; });
    $('titel').oninput = () => { titelVonHand = $('titel').value.trim() !== ''; };
    $('freigabeForm').addEventListener('change', aktualisiereFormular);
    $('freigabeForm').addEventListener('submit', (e) => { e.preventDefault(); mitKnopf($('btnFreigeben'), sendeFormular); });
    $('btnVorschau').onclick = (e) => mitKnopf(e.currentTarget, async () => {
        const auswahl = leseAuswahl();
        zeigeVorschau(await holeAuszug(auswahl), 'Vorschau – noch nicht freigegeben');
    });
    $('vorschauZu').onclick = () => $('vorschau').close();
    $('liste').addEventListener('click', (e) => {
        const knopf = e.target.closest('button[data-aktion]');
        const freigabe = freigaben.find(f => f.id === knopf?.closest('.teilen-eintrag').dataset.id);
        if (freigabe) mitKnopf(knopf, () => AKTIONEN[knopf.dataset.aktion](freigabe));
    });
    hole('buchungen');
    hole('eroeffnungsbilanz');
    hole(ARCHIV);
    ladeListe();
}

let gestartet = false;
onAuthStateChanged(auth, (user) => {
    if (!user) window.location.href = 'index.html';
    else if (!gestartet) { gestartet = true; start(); }
});
