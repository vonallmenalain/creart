// Installierbare App: Service Worker registrieren, Offline-Anzeige und neue Versionen von selbst laden.
import { VERSION } from './version.js';
import { darfNeuLaden, kennungAus, istNeuer } from './aktualisierung.js';

function banner() {
    let el = document.getElementById('netzBanner');
    if (!el) {
        el = document.createElement('div');
        el.id = 'netzBanner';
        el.className = 'netz-banner';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
    }
    return el;
}

// --- Offline-Anzeige ---------------------------------------------------------
let ausstehend = 0;
let laufendeVorgaenge = 0;
let vonHandLaden = false;   // nur falls das automatische Laden nicht gewirkt hat

function zeigeStatus() {
    const el = banner();
    if (vonHandLaden) {
        el.className = 'netz-banner update';
        el.innerHTML = 'Neue Version verfügbar <button type="button" class="netz-banner-knopf">Neu laden</button>';
        el.querySelector('button').onclick = () => location.reload();
        el.hidden = false;
    } else if (!navigator.onLine) {
        el.className = 'netz-banner offline';
        el.textContent = ausstehend > 0
            ? `Offline – ${ausstehend} Änderung${ausstehend === 1 ? '' : 'en'} warten auf Übertragung`
            : 'Offline – Änderungen werden gespeichert und später übertragen';
        el.hidden = false;
    } else if (ausstehend > 0) {
        el.className = 'netz-banner offline';
        el.textContent = `${ausstehend} Änderung${ausstehend === 1 ? '' : 'en'} werden übertragen…`;
        el.hidden = false;
    } else {
        el.hidden = true;
    }
}

window.addEventListener('online', () => { zeigeStatus(); pruefeNeueVersion(); });
window.addEventListener('offline', zeigeStatus);
document.addEventListener('creart:ausstehend', (e) => { ausstehend = e.detail; zeigeStatus(); });
document.addEventListener('creart:speichert', (e) => { laufendeVorgaenge = Math.max(0, laufendeVorgaenge + e.detail); });

// --- Neue Version von selbst laden ---------------------------------------------
// Nach einer Veröffentlichung ändert sich die Kennung in js/version.js. Die offene App fragt
// regelmässig nach und lädt sich neu, sobald sie im Hintergrund ist oder eine Minute niemand
// etwas tut – nie bei offenem Fenster, angefangener Eingabe oder laufendem Speichern.
// Jahr, Tab, Filter und Scrollposition bleiben dabei erhalten (registriereSeite).
const PRUEF_ABSTAND_MS = 60 * 1000;          // frühestens nach dieser Zeit erneut fragen
const PRUEF_INTERVALL_MS = 10 * 60 * 1000;   // solange die App offen bleibt
const RUHE_PRUEFEN_MS = 2000;
const ZUSTAND_GUELTIG_MS = 60 * 1000;
const ZUSTAND_KEY = 'creart-ansicht';
const VERSUCH_KEY = 'creart-update-versuch';

let neueVersion = null;
let letztePruefung = 0;
let letzteEingabe = Date.now();
let ruheTakt = null;
let laedtNeu = false;
let seite = { inArbeit: () => false, sichern: () => null };

const sitzung = {
    lesen(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch (e) { return null; } },
    schreiben(key, wert) { try { sessionStorage.setItem(key, JSON.stringify(wert)); } catch (e) { /* privater Modus */ } },
    loeschen(key) { try { sessionStorage.removeItem(key); } catch (e) { /* privater Modus */ } }
};

['pointerdown', 'keydown', 'wheel', 'touchmove', 'scroll'].forEach(art => {
    window.addEventListener(art, () => { letzteEingabe = Date.now(); }, { capture: true, passive: true });
});

// Von Hand getippter Text, der noch im Feld steht. Nach dem Speichern setzen die Formulare ihre
// Felder auf den Ausgangswert zurück; Suchfelder zählen nicht, sie gehören zur Ansicht.
const getippt = new Set();
document.addEventListener('input', (e) => {
    const el = e.target;
    const textfeld = el instanceof HTMLTextAreaElement
        || (el instanceof HTMLInputElement && ['text', 'number', 'email', 'tel', 'password'].includes(el.type));
    if (textfeld) getippt.add(el);
}, true);

function eingabeAngefangen() {
    for (const el of getippt) {
        if (el.isConnected && el.value.trim() !== '' && el.value !== el.defaultValue) return true;
        getippt.delete(el);
    }
    return false;
}

function fensterOffen() {
    if (document.querySelector('dialog[open]')) return true;
    return [...document.querySelectorAll('.modal, .modal-overlay')].some(el => getComputedStyle(el).display !== 'none');
}

function lageJetzt() {
    const sichtbar = !document.hidden;
    return {
        online: navigator.onLine,
        sichtbar,
        fensterOffen: fensterOffen(),
        inArbeit: eingabeAngefangen() || !!seite.inArbeit(sichtbar),
        speichert: laufendeVorgaenge > 0 || ausstehend > 0,
        seitLetzterEingabeMs: Date.now() - letzteEingabe
    };
}

function ladeWennRuhig() {
    if (!neueVersion || laedtNeu || !darfNeuLaden(lageJetzt())) return;
    laedtNeu = true;
    clearInterval(ruheTakt);
    sitzung.schreiben(VERSUCH_KEY, neueVersion);
    sitzung.schreiben(ZUSTAND_KEY, { pfad: location.pathname, zeit: Date.now(), scroll: window.scrollY, daten: seite.sichern() });
    location.reload();
}

async function pruefeNeueVersion() {
    if (neueVersion || !navigator.onLine || VERSION === 'dev') return;
    if (Date.now() - letztePruefung < PRUEF_ABSTAND_MS) return;
    letztePruefung = Date.now();
    try {
        const antwort = await fetch('js/version.js?pruefen', { cache: 'no-store' });
        if (!antwort.ok) return;
        const aktuell = kennungAus(await antwort.text());
        if (!istNeuer(VERSION, aktuell)) return;
        // Schon einmal für diese Version neu geladen und trotzdem noch die alte: nicht endlos wiederholen.
        if (sitzung.lesen(VERSUCH_KEY) === aktuell) { vonHandLaden = true; zeigeStatus(); return; }
        neueVersion = aktuell;
        ruheTakt = setInterval(ladeWennRuhig, RUHE_PRUEFEN_MS);
        ladeWennRuhig();
    } catch (e) { /* offline oder Server nicht erreichbar: später erneut */ }
}

window.addEventListener('load', () => {
    zeigeStatus();
    if (sitzung.lesen(VERSUCH_KEY) === VERSION) sitzung.loeschen(VERSUCH_KEY);
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('sw.js').catch(err => console.warn('Service Worker nicht registriert:', err));
    }
    pruefeNeueVersion();
    setInterval(pruefeNeueVersion, PRUEF_INTERVALL_MS);
});
document.addEventListener('visibilitychange', () => { pruefeNeueVersion(); ladeWennRuhig(); });

// --- Schnittstelle für die Seiten ------------------------------------------------

// inArbeit(sichtbar): true, solange ein Neuladen stören oder Eingaben verlieren würde.
// sichern(): Ansicht (Jahr, Tab, Filter …) als einfaches Objekt.
// Rückgabe: die vor dem automatischen Neuladen gesicherte Ansicht oder null.
export function registriereSeite({ inArbeit, sichern }) {
    seite = { inArbeit, sichern };
    const zustand = sitzung.lesen(ZUSTAND_KEY);
    sitzung.loeschen(ZUSTAND_KEY);
    if (!zustand || zustand.pfad !== location.pathname || Date.now() - zustand.zeit > ZUSTAND_GUELTIG_MS) return null;
    if (zustand.scroll > 0) scrolleSobaldMoeglich(zustand.scroll);
    return zustand.daten;
}

// Die Listen erscheinen erst nach dem Laden der Daten; vorher ist die Seite zu kurz zum Scrollen.
function scrolleSobaldMoeglich(y) {
    const start = Date.now();
    const versuch = () => {
        if (letzteEingabe > start) return;
        const reicht = document.documentElement.scrollHeight - window.innerHeight >= y;
        if (reicht || Date.now() - start > 5000) window.scrollTo(0, y);
        else setTimeout(versuch, 60);
    };
    setTimeout(versuch, 0);
}

// Filterfelder (Auswahl, Datum, Kästchen, Suche) eines Bereichs lesen und wieder setzen.
function feldSchluessel(el) {
    return el.id || (el.type === 'checkbox' ? `${el.className}|${el.value}` : '');
}
export function felderLesen(...bereiche) {
    const werte = {};
    alleFelder(bereiche).forEach(el => {
        const key = feldSchluessel(el);
        if (key) werte[key] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return werte;
}
export function felderSetzen(werte, ...bereiche) {
    alleFelder(bereiche).forEach(el => {
        const wert = werte?.[feldSchluessel(el)];
        if (wert === undefined) return;
        if (el.type === 'checkbox') el.checked = !!wert;
        else if (el.tagName !== 'SELECT' || [...el.options].some(o => o.value === wert)) el.value = wert;
    });
}
function alleFelder(bereiche) {
    return bereiche.map(id => document.getElementById(id)).filter(Boolean)
        .flatMap(el => (el.matches('select, input') ? [el] : [...el.querySelectorAll('select, input')]));
}
