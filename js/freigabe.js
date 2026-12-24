// Geteilter Bericht für die Empfängerin oder den Empfänger (freigabe.html#<id>).
// Ohne Konto und ohne Firebase: Die E-Mail-Adresse wird mit einem Code bestätigt.
import { escapeHtml } from './utils.js';
import { zeichneFreigabe } from './freigabe-ansicht.js';

const inhalt = document.getElementById('inhalt');
const id = location.hash.slice(1);
const SITZUNG_KEY = `creart-freigabe-${id}`;

// Die Sitzung gilt nur für diesen Tab und höchstens 12 Stunden.
let sitzungImSpeicher = null;   // falls der Browser nichts speichern darf (privater Modus)
const sitzung = {
    lesen() { try { return sessionStorage.getItem(SITZUNG_KEY) || sitzungImSpeicher; } catch (e) { return sitzungImSpeicher; } },
    schreiben(wert) { sitzungImSpeicher = wert; try { sessionStorage.setItem(SITZUNG_KEY, wert); } catch (e) { /* bleibt im Speicher */ } },
    loeschen() { sitzungImSpeicher = null; try { sessionStorage.removeItem(SITZUNG_KEY); } catch (e) { /* nichts gespeichert */ } }
};

async function ruf(aktion, daten = {}) {
    let antwort, ergebnis;
    try {
        antwort = await fetch('/api/freigabe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ aktion, id, ...daten }) });
        ergebnis = await antwort.json();
    } catch (e) {
        throw Object.assign(new Error('Keine Verbindung. Bitte versuchen Sie es erneut.'), { art: 'netz' });
    }
    if (!antwort.ok) throw Object.assign(new Error(ergebnis.fehler), { art: ergebnis.art });
    return ergebnis;
}

function zeigeKarte(html) {
    inhalt.innerHTML = `<div class="card zugang">${html}</div>`;
}
function zeigeFehlt(text) {
    zeigeKarte(`<h1>Bericht nicht verfügbar</h1><p>${escapeHtml(text)}</p><p class="muted">Bitte wenden Sie sich an die Person, die Ihnen den Link geschickt hat.</p>`);
}
function zeigeProblem(e) {
    if (e.art === 'weg') return zeigeFehlt(e.message);
    zeigeKarte(`<h1>Das hat nicht geklappt</h1><p>${escapeHtml(e.message)}</p><button type="button" class="btn btn-primary">Erneut versuchen</button>`);
    inhalt.querySelector('button').onclick = start;
}

// Schritt 1: Code anfordern
function zeigeStart(email, meldung = '') {
    zeigeKarte(`<h1>Geteilter Bericht</h1>
        <p>Zum Schutz der Daten senden wir einen sechsstelligen Code an <strong>${escapeHtml(email)}</strong>.</p>
        <p class="zugang-fehler" role="alert">${escapeHtml(meldung)}</p>
        <button type="button" class="btn btn-primary">Code senden</button>`);
    const knopf = inhalt.querySelector('button');
    knopf.onclick = async () => {
        knopf.disabled = true;
        try {
            await ruf('code');
            zeigeCode(email);
        } catch (e) {
            // Der letzte Code ist noch unterwegs: gleich zur Eingabe.
            if (e.art === 'unterwegs') zeigeCode(email, e.message);
            else if (e.art === 'weg') zeigeFehlt(e.message);
            else zeigeStart(email, e.message);
        }
    };
}

// Schritt 2: Code eingeben
function zeigeCode(email, meldung = '') {
    zeigeKarte(`<h1>Code eingeben</h1>
        <p>Der Code ist unterwegs an <strong>${escapeHtml(email)}</strong>. Er gilt 15 Minuten. Nichts angekommen? Sehen Sie auch im Spam-Ordner nach.</p>
        <form><input class="zugang-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" aria-label="Sechsstelliger Code" required>
        <p class="zugang-fehler" role="alert">${escapeHtml(meldung)}</p>
        <button type="submit" class="btn btn-primary">Bericht ansehen</button>
        <button type="button" class="btn btn-outline">Neuen Code senden</button></form>`);
    const form = inhalt.querySelector('form');
    const feld = form.querySelector('input');
    const [pruefen, neu] = form.querySelectorAll('button');
    const fehler = form.querySelector('.zugang-fehler');
    feld.focus();
    neu.onclick = () => zeigeStart(email);
    form.onsubmit = async (ev) => {
        ev.preventDefault();
        if (pruefen.disabled) return;
        if (feld.value.replace(/\D/g, '').length !== 6) { fehler.textContent = 'Der Code hat sechs Ziffern.'; return; }
        pruefen.disabled = true;
        fehler.textContent = '';
        try {
            sitzung.schreiben((await ruf('anmelden', { code: feld.value })).sitzung);
            await zeigeBericht();
        } catch (e) {
            if (e.art === 'weg') return zeigeFehlt(e.message);
            fehler.textContent = e.message;
            feld.select();
        } finally {
            pruefen.disabled = false;
        }
    };
    // Sechs Ziffern getippt oder eingefügt: gleich prüfen.
    feld.oninput = () => { if (feld.value.replace(/\D/g, '').length === 6) form.requestSubmit(); };
}

// Schritt 3: Bericht
async function zeigeBericht() {
    const { auszug } = await ruf('bericht', { sitzung: sitzung.lesen() });
    document.title = `${auszug.titel} - CreArt Buchhaltung`;
    zeichneFreigabe(inhalt, auszug);
    window.scrollTo(0, 0);
}

async function start() {
    if (!id) return zeigeFehlt('Der Link ist unvollständig.');
    try {
        if (sitzung.lesen()) {
            try { return await zeigeBericht(); } catch (e) { if (e.art !== 'anmelden') throw e; sitzung.loeschen(); }
        }
        zeigeStart((await ruf('info')).email);
    } catch (e) {
        zeigeProblem(e);
    }
}
window.addEventListener('hashchange', () => location.reload());
start();
