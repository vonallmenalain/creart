// Seite "KI Fragen": Gespräch mit der KI über die Daten der App.
// Ablauf einer Frage: Der Server (server/ki.mjs) gibt sie an die KI weiter. Braucht diese Daten, nennt sie ein
// Werkzeug; hier wird es ausgeführt (js/ki-werkzeuge.js) und das Ergebnis geht mit dem Gespräch zurück.
import { auth, onAuthStateChanged } from './firebase.js';
import { todayLocal } from './utils.js';
import { lade, ladeAlle, bisherGeladen } from './laden.js';
import { registriereSeite } from './pwa.js';
import { ARCHIV } from './archiv.js';
import { beschreibeAufruf, fuehreAus, sammlungenFuer, zusammenhang } from './ki-werkzeuge.js';
import { zuHtml } from './ki-anzeige.js';

const $ = (id) => document.getElementById(id);
const SPEICHER_KEY = 'creart-ki-gespraech';
const BEISPIELE = [
    'Wie hoch ist der Gewinn dieses Jahr bis jetzt?',
    'Wofür haben wir dieses Jahr am meisten ausgegeben?',
    'Welche Rechnungen sind noch offen?',
    'Vergleiche Ertrag, Aufwand und Gewinn der letzten fünf Jahre.',
    'Auf welches Konto gehört eine Rechnung für Visitenkarten?'
];

// Das Gespräch genau so, wie der Server es erwartet. Es wird nur verlängert, nie verändert: Sonst weist
// der Anbieter die Antworten der KI zurück. Bleibt bis zum Schliessen des Tabs auf dem Gerät.
let gespraech = [];
let uid = '';
let laufend = null;     // AbortController der laufenden Frage

function speichere() {
    try {
        if (gespraech.length) sessionStorage.setItem(SPEICHER_KEY, JSON.stringify({ uid, gespraech }));
        else sessionStorage.removeItem(SPEICHER_KEY);
    } catch (e) { /* voll oder privater Modus: Das Gespräch bleibt bis zum Neuladen */ }
}
function stelleWiederHer() {
    try {
        const alt = JSON.parse(sessionStorage.getItem(SPEICHER_KEY));
        if (alt?.uid === uid && Array.isArray(alt.gespraech)) gespraech = alt.gespraech;
    } catch (e) { gespraech = []; }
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
    throw new KiFehler(inhalt?.fehler || 'Der KI-Dienst antwortet nicht.', antwort.status === 413 ? 'neu' : inhalt?.art, inhalt?.aus);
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
const amEnde = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 120;
const zumEnde = () => window.scrollTo(0, document.documentElement.scrollHeight);

// Antwortfeld. Der Text kommt in Runden: Nach jeder Abfrage schreibt die KI weiter.
function antwortFeld() {
    const feld = element('ki-antwort'), text = element('ki-text'), stand = element('ki-stand');
    stand.setAttribute('role', 'status');
    feld.append(text, stand);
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
    gespraech.forEach(n => {
        if (n.role === 'user') {
            if (n.content[0].type !== 'text') return;
            feld?.fertig();
            $('verlauf').append(element('ki-frage', n.content.at(-1).text));
            feld = antwortFeld();
        } else {
            feld.runde(n.content);
            aufrufeVon(n.content).forEach(a => feld.quelle(beschreibeAufruf(a.name, a.input)));
        }
    });
    feld?.fertig();
    stelleKnoepfe();
}

function stelleKnoepfe() {
    $('vorsicht').hidden = $('unten').hidden;
    const leer = gespraech.length === 0 && !laufend;
    $('start').hidden = !leer || $('unten').hidden;
    $('neu').hidden = leer;
    $('neu').disabled = !!laufend;
    $('senden').textContent = laufend ? 'Stopp' : 'Fragen';
    $('senden').className = laufend ? 'btn btn-outline' : 'btn btn-primary';
}

function zeigeVerbrauch({ monat, tag }) {
    const dollar = (wert) => wert.toLocaleString('de-CH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const teil = (name, { dollar: wert, grenze }) => `${name} ${dollar(wert)} von ${grenze} Dollar`.replaceAll(' ', '\u00a0');
    $('verbrauch').textContent = `${teil('Heute', tag)} · ${teil('Monat', monat)}`;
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
async function schaueNach(aufrufe, heute) {
    const daten = await ladeAlle([...new Set(aufrufe.flatMap(a => sammlungenFuer(a.name)))]);
    return aufrufe.map(a => {
        const { inhalt, fehler } = fuehreAus(a.name, a.input, daten, heute);
        return { type: 'tool_result', tool_use_id: a.id, content: inhalt, ...(fehler ? { is_error: true } : {}) };
    });
}

async function beantworte(frage, feld, signal) {
    const heute = todayLocal();
    feld.denkt('Denkt nach …');
    await lade(ARCHIV).bereit.catch(() => {});   // ohne Archiv fehlt nur die Liste der alten Jahre
    const neu = [...gespraech, { role: 'user', content: [{ type: 'text', text: zusammenhang(heute, bisherGeladen(ARCHIV)) }, { type: 'text', text: frage }] }];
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
            speichere();
            return ende === 'max_tokens' ? 'Die Antwort ist gekürzt.' : '';
        }
        const namen = aufrufe.map(a => beschreibeAufruf(a.name, a.input));
        namen.forEach(feld.quelle);
        feld.denkt(`Sieht nach: ${[...new Set(namen)].join(' · ')} …`);
        neu.push({ role: 'user', content: await schaueNach(aufrufe, heute) });
        if (signal.aborted) throw new DOMException('Abgebrochen', 'AbortError');
        feld.denkt('Denkt nach …');
    }
}

async function stelleFrage(frage) {
    laufend = new AbortController();
    $('frage').value = '';
    stelleKnoepfe();
    const blase = element('ki-frage', frage);
    $('verlauf').querySelector('.ki-fehler')?.remove();
    $('verlauf').append(blase);
    const feld = antwortFeld();
    zumEnde();
    try {
        feld.fertig(await beantworte(frage, feld, laufend.signal));
    } catch (e) {
        // Nichts Halbes behalten: Die Frage steht wieder im Feld und lässt sich nochmals senden.
        feld.entferne();
        blase.remove();
        if (!$('frage').value) $('frage').value = frage;
        if (e.name !== 'AbortError') {
            if (!(e instanceof KiFehler)) console.error(e);
            if (e.grund === 'aus' && e.aus) zeigeDeaktiviert(e.aus);
            else $('verlauf').append(element('ki-antwort ki-fehler', e.message));
        }
    } finally {
        laufend = null;
        stelleKnoepfe();
        zumEnde();
    }
}

// ---------- Bedienung ----------

function start() {
    stelleWiederHer();
    registriereSeite({ inArbeit: () => !!laufend, sichern: () => null });
    lade(ARCHIV);
    $('beispiele').append(...BEISPIELE.map(text => {
        const knopf = document.createElement('button');
        Object.assign(knopf, { type: 'button', className: 'ki-beispiel', textContent: text, onclick: () => { if (!laufend) stelleFrage(text); } });
        return knopf;
    }));
    $('frageForm').addEventListener('submit', (e) => {
        e.preventDefault();
        if (laufend) { laufend.abort(); return; }
        const frage = $('frage').value.trim();
        if (frage) stelleFrage(frage);
    });
    $('frage').addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        if (!laufend) $('frageForm').requestSubmit();
    });
    $('neu').addEventListener('click', () => { gespraech = []; speichere(); zeichneGespraech(); $('frage').focus(); });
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
