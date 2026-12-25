// Seite "KI Assistent": Gespräch mit der KI über die Daten der App.
// Ablauf einer Frage: Der Server (server/ki.mjs) gibt sie an die KI weiter. Braucht diese Daten, nennt sie ein
// Werkzeug; hier wird es ausgeführt (js/ki-werkzeuge.js) und das Ergebnis geht mit dem Gespräch zurück.
// Bereitet die KI Einträge vor (js/ki-vorschlaege.js), erscheinen sie als Karte unter der Antwort. Gespeichert
// wird erst mit dem Klick auf der Karte (js/ki-buchen.js).
// Bilder und Dokumente (js/ki-anhang.js) stehen im Gespräch vor der Frage, zu der sie gehören.
import { auth, onAuthStateChanged } from './firebase.js';
import { todayLocal } from './utils.js';
import { neueId } from './daten.js';
import { bestaetigen, toast } from './ui.js';
import { lade, ladeAlle, bisherGeladen } from './laden.js';
import { registriereSeite } from './pwa.js';
import { ARCHIV } from './archiv.js';
import { beschreibeAufruf, fuehreAus, sammlungenFuer, zusammenhang } from './ki-werkzeuge.js';
import { bereiteVor, beschreibeStand, beschreibeVorbereitung, istVorschlag, vorschlagSammlungen } from './ki-vorschlaege.js';
import { speichereVorschlaege } from './ki-buchen.js';
import { zeichneKarte } from './ki-karte.js';
import { zuHtml } from './ki-anzeige.js';
import { erstelleAnhang, zeigeDateien } from './ki-anhang.js';
import { beschreibeDateien, ohneDateien, pruefePlatz } from './ki-dateien.js';
import { diktiere, kannDiktieren } from './sprache.js';

const $ = (id) => document.getElementById(id);
const SPEICHER_KEY = 'creart-ki-gespraech';
const BEISPIELE = [
    'Wie hoch ist der Gewinn dieses Jahr bis jetzt?',
    'Wofür haben wir dieses Jahr am meisten ausgegeben?',
    'Welche Rechnungen sind noch offen?',
    'Vergleiche Ertrag, Aufwand und Gewinn der letzten fünf Jahre.',
    'Ich möchte eine Buchung erfassen.',
    'Ich möchte eine Rechnung als bezahlt eintragen.'
];
// Beispiel, das zuerst nach den Dateien fragt.
const BEISPIEL_ZAHLUNGEN = 'Gleiche diese Bankzahlungen mit den offenen Rechnungen ab.';
const OHNE_WORTE = (anzahl) => `Schau dir ${anzahl === 1 ? 'die Datei' : 'die Dateien'} an und bereite vor, was einzutragen ist.`;

// Das Gespräch genau so, wie der Server es erwartet. Es wird nur verlängert, nie verändert: Sonst weist
// der Anbieter die Antworten der KI zurück. Bleibt bis zum Schliessen des Tabs auf dem Gerät.
let gespraech = [];
let vorschlaege = [];   // von der KI vorbereitete Einträge des Gesprächs, frage = Stelle der Frage darin
let uid = '';
let laufend = null;     // AbortController der laufenden Frage
let speichert = false;  // Vorschläge werden gerade gespeichert
let diktat = null;
let anhang = null;      // Dateien für die nächste Frage

function speichere() {
    if (!gespraech.length) { try { sessionStorage.removeItem(SPEICHER_KEY); } catch (e) { /* privater Modus */ } return; }
    // Der Speicher des Tabs ist klein: Haben die Dateien keinen Platz, bleibt das Gespräch ohne sie erhalten.
    for (const inhalt of [() => gespraech, () => ohneDateien(gespraech)]) {
        try { sessionStorage.setItem(SPEICHER_KEY, JSON.stringify({ uid, gespraech: inhalt(), vorschlaege })); return; } catch (e) { /* voll oder privater Modus */ }
    }
}
function stelleWiederHer() {
    try {
        const alt = JSON.parse(sessionStorage.getItem(SPEICHER_KEY));
        if (alt?.uid === uid && Array.isArray(alt.gespraech)) { gespraech = alt.gespraech; vorschlaege = alt.vorschlaege || []; }
    } catch (e) { gespraech = []; vorschlaege = []; }
}

// ---------- Server ----------

class KiFehler extends Error {
    constructor(text, grund = '', aus = null) { super(text); this.grund = grund; this.aus = aus; }
}

async function sende(daten, signal) {
    const token = await auth.currentUser.getIdToken();
    let antwort;
    try {
        antwort = await fetch('/api/ki', {
            method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(daten)
        });
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw new KiFehler('Keine Verbindung. Die KI braucht Internet.', 'offline');
    }
    if (antwort.ok) return antwort;
    const inhalt = await antwort.json().catch(() => null);
    throw new KiFehler(inhalt?.fehler || 'Der KI-Dienst antwortet nicht.', inhalt?.art || (antwort.status === 413 ? 'neu' : ''), inhalt?.aus);
}

// Ein Aufruf der KI. beiText erhält jedes neue Stück der Antwort. Liefert { inhalt, ende, verbrauch }.
async function frageServer(nachrichten, signal, beiText) {
    const antwort = await sende({ aktion: 'fragen', nachrichten }, signal);
    const leser = antwort.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    for (;;) {
        const { done, value } = await leser.read().catch((e) => { if (signal.aborted) throw e; return { done: true }; });
        if (done) throw new KiFehler('Die Verbindung wurde unterbrochen. Bitte nochmals versuchen.', 'spaeter');
        const zeilen = (rest + value).split('\n');
        rest = zeilen.pop();
        for (const zeile of zeilen.filter(Boolean)) {
            const teil = JSON.parse(zeile);
            if (teil.verbrauch) zeigeVerbrauch(teil.verbrauch);
            if (teil.art === 'text') beiText(teil.text);
            if (teil.art === 'fehler') throw new KiFehler(teil.fehler, teil.grund, teil.aus);
            if (teil.art === 'fertig') return teil;
        }
    }
}

// ---------- Anzeige ----------

const element = (klasse, text = '') => { const el = document.createElement('div'); el.className = klasse; el.textContent = text; return el; };
const textVon = (inhalt) => inhalt.filter(b => b.type === 'text').map(b => b.text).join('\n\n');
const aufrufeVon = (inhalt) => inhalt.filter(b => b.type === 'tool_use');
const istOffen = (v) => ['offen', 'fehler'].includes(v.status);
const amEnde = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
const zumEnde = () => window.scrollTo(0, document.documentElement.scrollHeight);

function frageBlase(text, dateien) {
    const blase = element('ki-frage');
    if (dateien.length) blase.append(zeigeDateien(dateien));
    blase.append(element('ki-frage-text', text));
    return blase;
}

// Antwortfeld. Der Text kommt in Runden: Nach jeder Abfrage schreibt die KI weiter.
// frage: Stelle der Frage im Gespräch, daran hängen die Vorschläge.
function antwortFeld(frage) {
    const feld = element('ki-antwort'), text = element('ki-text'), karte = element('ki-karte'), stand = element('ki-stand');
    stand.setAttribute('role', 'status');
    karte.dataset.frage = frage;
    karte.hidden = true;
    feld.append(text, karte, stand);
    $('verlauf').append(feld);
    const runden = [''], quellen = [];
    let geplant = false;
    const zeichne = () => {
        geplant = false;
        const folgen = amEnde();
        text.innerHTML = zuHtml(runden.filter(Boolean).join('\n\n'));
        if (folgen) zumEnde();
    };
    return {
        schreibe(stueck) {
            runden[runden.length - 1] += stueck;
            if (!geplant) { geplant = true; requestAnimationFrame(zeichne); }
        },
        // Eine Runde ist zu Ende: Es gilt der vollständige Text des Servers.
        runde(inhalt) { runden[runden.length - 1] = textVon(inhalt); runden.push(''); zeichne(); },
        denkt(was) { stand.className = 'ki-stand denkt'; stand.textContent = was; },
        quelle(name) { if (!quellen.includes(name)) quellen.push(name); },
        fertig(zusatz = '') {
            stand.className = 'ki-stand';
            stand.textContent = [zusatz, quellen.length ? `Nachgesehen in: ${quellen.join(' · ')}` : ''].filter(Boolean).join(' ');
            stand.hidden = !stand.textContent;
        },
        entferne() { feld.remove(); }
    };
}

function zeichneGespraech() {
    $('verlauf').replaceChildren();
    let feld = null;
    gespraech.forEach((n, i) => {
        if (n.role === 'user') {
            if (n.content[0].type !== 'text') return;
            feld?.fertig();
            $('verlauf').append(frageBlase(n.content.at(-1).text, n.content.slice(1, -1)));
            feld = antwortFeld(i);
        } else {
            feld.runde(n.content);
            aufrufeVon(n.content).filter(a => !istVorschlag(a.name)).forEach(a => feld.quelle(beschreibeAufruf(a.name, a.input)));
        }
    });
    feld?.fertig();
    zeichneKarten();
    stelleKnoepfe();
}

// Zeigt zu jeder Antwort ihre Vorschläge. Ersetzte bleiben weg, die neue Fassung steht weiter unten.
function zeichneKarten() {
    document.querySelectorAll('.ki-karte').forEach(karte => {
        const liste = vorschlaege.filter(v => v.frage === Number(karte.dataset.frage) && v.status !== 'ersetzt');
        karte.hidden = liste.length === 0;
        zeichneKarte(karte, liste, { gesperrt: !!laufend || speichert, speichert, beiSpeichern: speichereEintraege, beiVerwerfen: (weg) => setzeStatus(weg.map(v => ({ nr: v.nr, status: 'verworfen' }))) });
    });
}
function setzeStatus(neue) {
    vorschlaege = vorschlaege.map(v => ({ ...v, ...neue.find(n => n.nr === v.nr) }));
    speichere();
    zeichneKarten();
}

// Der Klick auf der Karte: Erst jetzt wird etwas gespeichert.
async function speichereEintraege(liste) {
    if (laufend || speichert) return;
    speichert = true;
    zeichneKarten();
    stelleKnoepfe();
    let ergebnis = [];
    try {
        ergebnis = await speichereVorschlaege(liste);
        const gut = ergebnis.filter(e => e.status === 'gespeichert').length;
        if (gut === liste.length) toast(gut === 1 ? 'Eintrag gespeichert.' : `${gut} Einträge gespeichert.`, 'success');
        else toast(`${gut} von ${liste.length} gespeichert. Bitte die Hinweise auf der Karte lesen.`, 'error', 6000);
    } catch (e) {
        console.error(e);
        toast(`Nicht gespeichert. ${e.message}`, 'error', 6000);
    } finally {
        speichert = false;
        setzeStatus(ergebnis);
        stelleKnoepfe();
    }
}

function stelleKnoepfe() {
    $('vorsicht').hidden = $('unten').hidden;
    const leer = gespraech.length === 0 && !laufend;
    $('start').hidden = !leer || $('unten').hidden;
    $('neu').hidden = leer;
    $('neu').disabled = !!laufend || speichert;
    $('senden').disabled = speichert || !!anhang?.liest();
    $('senden').textContent = laufend ? 'Stopp' : 'Senden';
    $('senden').className = laufend ? 'btn btn-outline' : 'btn btn-primary';
}

function zeigeVerbrauch({ prozent }) {
    $('verbrauch').textContent = `Diesen Monat ${prozent > 0 && prozent < 1 ? 'unter 1' : Math.floor(prozent)} % verbraucht`.replace(' %', '\u00a0%');
}

// Hinweis statt Eingabefeld: Die KI ist deaktiviert oder gerade nicht erreichbar.
function zeigeHinweis(titel, text, meldung = '') {
    $('hinweisTitel').textContent = titel;
    $('hinweisText').textContent = text;
    $('hinweisMeldung').textContent = meldung ? `Meldung des Anbieters: ${meldung}` : '';
    $('hinweisMeldung').hidden = !meldung;
    $('hinweis').hidden = false;
    $('unten').hidden = true;
    stelleKnoepfe();
    if (gespraech.length) zumEnde();
}
const zeigeDeaktiviert = (aus) => zeigeHinweis('Die KI ist in der App deaktiviert', `${aus.text} Alle anderen Bereiche der App funktionieren wie gewohnt.`, aus.meldung);

async function ladeStatus(nochmals = false) {
    $('nochmals').disabled = true;
    try {
        const { aus, verbrauch } = await (await sende({ aktion: 'status', nochmals })).json();
        if (aus) { zeigeDeaktiviert(aus); return; }
        $('hinweis').hidden = true;
        $('unten').hidden = false;
        zeigeVerbrauch(verbrauch);
        stelleKnoepfe();
        if (matchMedia('(pointer: fine)').matches) $('frage').focus();
    } catch (e) {
        if (!(e instanceof KiFehler)) console.error(e);
        zeigeHinweis('Die KI ist nicht erreichbar', e instanceof KiFehler ? e.message : 'Bitte in einem Moment nochmals versuchen.');
    } finally {
        $('nochmals').disabled = false;
    }
}

// ---------- Fragen ----------

// Führt die gewünschten Abfragen aus. Alle Ergebnisse gehören in eine einzige Nachricht.
// Vorschläge gelten erst, wenn die Antwort ganz angekommen ist; bis dahin stehen sie nur in entwurf.
async function schaueNach(aufrufe, heute, entwurf) {
    const daten = await ladeAlle([...new Set(aufrufe.flatMap(a => (istVorschlag(a.name) ? vorschlagSammlungen(a.name) : sammlungenFuer(a.name))))]);
    return aufrufe.map(a => {
        const ergebnis = istVorschlag(a.name)
            ? bereiteVor(a.name, a.input, { daten, heute, neueId, vorschlaege: entwurf.vorschlaege, frage: gespraech.length })
            : fuehreAus(a.name, a.input, daten, heute);
        if (ergebnis.vorschlaege) entwurf.vorschlaege = ergebnis.vorschlaege;
        return { type: 'tool_result', tool_use_id: a.id, content: ergebnis.inhalt, ...(ergebnis.fehler ? { is_error: true } : {}) };
    });
}

async function beantworte(frage, dateien, feld, signal) {
    const heute = todayLocal();
    feld.denkt('Denkt nach …');
    await lade(ARCHIV).bereit.catch(() => {});   // ohne Archiv fehlt nur die Liste der alten Jahre
    const angaben = zusammenhang(heute, bisherGeladen(ARCHIV)) + beschreibeStand(vorschlaege) + beschreibeDateien(dateien);
    const neu = [...gespraech, { role: 'user', content: [{ type: 'text', text: angaben }, ...dateien.flatMap(d => d.bloecke), { type: 'text', text: frage }] }];
    const entwurf = { vorschlaege };
    for (;;) {
        const { inhalt, ende } = await frageServer(neu, signal, (stueck) => feld.schreibe(stueck));
        const aufrufe = aufrufeVon(inhalt);
        if (ende === 'refusal') throw new KiFehler('Diese Frage beantwortet die KI nicht.');
        if (ende === 'model_context_window_exceeded') throw new KiFehler('Das Gespräch ist zu lang geworden. Bitte ein neues beginnen.', 'neu');
        // Angefangene Abfragen werden nie ausgeführt: Ihre Angaben könnten abgeschnitten sein.
        if ((ende === 'tool_use') !== (aufrufe.length > 0) || (!aufrufe.length && !textVon(inhalt).trim())) {
            throw new KiFehler('Die Antwort ist unvollständig angekommen. Bitte nochmals versuchen.', 'spaeter');
        }
        feld.runde(inhalt);
        neu.push({ role: 'assistant', content: inhalt });
        if (!aufrufe.length) {
            gespraech = neu;
            vorschlaege = entwurf.vorschlaege;
            speichere();
            return ende === 'max_tokens' ? 'Die Antwort ist gekürzt.' : '';
        }
        const abfragen = [...new Set(aufrufe.filter(a => !istVorschlag(a.name)).map(a => beschreibeAufruf(a.name, a.input)))];
        const bereitet = [...new Set(aufrufe.filter(a => istVorschlag(a.name)).map(a => beschreibeVorbereitung(a.name)))];
        abfragen.forEach(feld.quelle);
        feld.denkt([abfragen.length ? `Sieht nach: ${abfragen.join(' · ')}` : '', bereitet.length ? `Bereitet vor: ${bereitet.join(' · ')}` : ''].filter(Boolean).join(' · ') + ' …');
        neu.push({ role: 'user', content: await schaueNach(aufrufe, heute, entwurf) });
        if (signal.aborted) throw new DOMException('Abgebrochen', 'AbortError');
        feld.denkt('Denkt nach …');
    }
}

async function stelleFrage(text) {
    beendeDiktat();
    const dateien = anhang.nimmHeraus();
    const frage = text || OHNE_WORTE(dateien.length);
    const keinPlatz = dateien.length && pruefePlatz(gespraech, dateien);
    if (keinPlatz) { anhang.legeZurueck(dateien); toast(`Die Datei ${keinPlatz}`, 'error', 7000); return; }
    laufend = new AbortController();
    $('frage').value = '';
    stelleKnoepfe();
    zeichneKarten();
    const blase = frageBlase(frage, dateien.flatMap(d => d.bloecke));
    $('verlauf').querySelector('.ki-fehler')?.remove();
    $('verlauf').append(blase);
    const feld = antwortFeld(gespraech.length);
    zumEnde();
    try {
        feld.fertig(await beantworte(frage, dateien, feld, laufend.signal));
    } catch (e) {
        // Nichts Halbes behalten: Die Frage steht wieder im Feld und lässt sich mit ihren Dateien nochmals senden.
        feld.entferne();
        blase.remove();
        if (!$('frage').value) $('frage').value = text;
        anhang.legeZurueck(dateien);
        if (e.name !== 'AbortError') {
            if (!(e instanceof KiFehler)) console.error(e);
            if (e.grund === 'aus' && e.aus) zeigeDeaktiviert(e.aus);
            else $('verlauf').append(element('ki-antwort ki-fehler', e.message));
        }
    } finally {
        laufend = null;
        zeichneKarten();
        stelleKnoepfe();
        zumEnde();
    }
}

// ---------- Diktieren ----------

function beendeDiktat() { diktat?.beende(); }

function starteDiktat() {
    const feld = $('frage'), vorher = feld.value.trim();
    $('diktatStand').textContent = 'Hört zu … Zum Beenden nochmals auf das Mikrofon tippen.';
    $('diktatStand').hidden = false;
    $('mikrofon').classList.add('aktiv');
    $('mikrofon').setAttribute('aria-pressed', 'true');
    diktat = diktiere({
        beiText: (text) => {
            feld.value = [vorher, text].filter(Boolean).join(' ').slice(0, feld.maxLength);
            feld.scrollTop = feld.scrollHeight;
        },
        beiEnde: (meldung) => {
            diktat = null;
            $('mikrofon').classList.remove('aktiv');
            $('mikrofon').setAttribute('aria-pressed', 'false');
            $('diktatStand').textContent = meldung;
            $('diktatStand').hidden = !meldung;
        }
    });
}

// ---------- Bedienung ----------

function start() {
    stelleWiederHer();
    anhang = erstelleAnhang({ liste: $('anhaenge'), auswahl: $('dateien'), knopf: $('anhaengen') }, {
        holeGespraech: () => gespraech,
        darf: () => !$('unten').hidden,
        beiAenderung: () => { $('anhangHinweis').hidden = $('anhaenge').hidden; stelleKnoepfe(); }
    });
    registriereSeite({ inArbeit: () => !!laufend || speichert || !!diktat || anhang.liest() || anhang.anzahl() > 0, sichern: () => null });
    lade(ARCHIV);
    const beispiel = (text, onclick) => Object.assign(document.createElement('button'), { type: 'button', className: 'ki-beispiel', textContent: text, onclick });
    $('beispiele').append(
        beispiel('📎 Bankzahlungen mit den offenen Rechnungen abgleichen', () => { $('frage').value ||= BEISPIEL_ZAHLUNGEN; anhang.oeffne(); }),
        ...BEISPIELE.map(text => beispiel(text, () => { if (!laufend && !speichert && !anhang.liest()) stelleFrage(text); }))
    );
    $('frageForm').addEventListener('submit', (e) => {
        e.preventDefault();
        if (laufend) { laufend.abort(); return; }
        if (speichert || anhang.liest()) return;
        const text = $('frage').value.trim();
        if (text || anhang.anzahl()) stelleFrage(text);
    });
    $('frage').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        if (!laufend) $('frageForm').requestSubmit();
    });
    // Wer tippt, will den erkannten Text verbessern: Das Diktat darf ihn nicht mehr überschreiben.
    $('frage').addEventListener('input', beendeDiktat);
    $('mikrofon').hidden = !kannDiktieren;
    $('mikrofon').addEventListener('click', () => (diktat ? beendeDiktat() : starteDiktat()));
    document.addEventListener('visibilitychange', () => { if (document.hidden) beendeDiktat(); });
    $('neu').addEventListener('click', async () => {
        const offene = vorschlaege.filter(istOffen).length;
        if (offene && !await bestaetigen({
            titel: 'Neues Gespräch beginnen?', text: `${offene === 1 ? 'Ein Vorschlag ist' : `${offene} Vorschläge sind`} noch nicht gespeichert und ${offene === 1 ? 'geht' : 'gehen'} verloren.`, ok: 'Neues Gespräch', gefahr: true
        })) return;
        gespraech = [];
        vorschlaege = [];
        speichere();
        zeichneGespraech();
        $('frage').focus();
    });
    $('nochmals').addEventListener('click', () => ladeStatus(true));
    window.addEventListener('online', () => { if ($('unten').hidden) ladeStatus(); });
    zeichneGespraech();
    ladeStatus().then(() => { if (gespraech.length) zumEnde(); });
}

onAuthStateChanged(auth, (user) => {
    if (!user) {
        try { sessionStorage.removeItem(SPEICHER_KEY); } catch (e) { /* privater Modus */ }
        window.location.href = 'index.html';
    } else if (!uid) {
        uid = user.uid;
        start();
    }
});
