// Diktieren in ein Textfeld mit der Spracherkennung des Browsers (Chrome, Edge, Safari; nicht in Firefox).
// Die Umwandlung in Text macht der Hersteller des Browsers, zur App kommt nur der Text.
// Die Browser verhalten sich verschieden: Android beendet nach jedem Satz und wiederholt teils schon
// gelieferten Text, Safari auf dem iPhone bleibt manchmal ohne Meldung stehen.

const Erkennung = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const kannDiktieren = !!Erkennung;

const STILLE_MS = 12000;   // so lange ohne Lebenszeichen, dann ist Schluss
const TASTATUR = 'Tipp: Auch die Tastatur des Handys hat eine Mikrofon-Taste zum Diktieren.';
const MELDUNG = {
    'not-allowed': `Das Mikrofon ist für die App nicht freigegeben. Du kannst es in den Einstellungen des Browsers erlauben. ${TASTATUR}`,
    'service-not-allowed': `Die Spracherkennung ist auf diesem Gerät nicht verfügbar. ${TASTATUR}`,
    'audio-capture': 'Es wurde kein Mikrofon gefunden.',
    network: 'Die Spracherkennung braucht eine Internetverbindung.'
};
const NICHTS = `Es kam kein Text an. ${TASTATUR}`;

// Setzt die Stücke zusammen. Enthält ein Stück den ganzen bisherigen Text nochmals, ersetzt es ihn.
export function fuegeZusammen(stuecke) {
    const vergleich = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return stuecke.map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean).reduce((text, s) => {
        const bisher = vergleich(text), neu = vergleich(s);
        return !text || neu === bisher || neu.startsWith(`${bisher} `) ? s : `${text} ${s}`;
    }, '');
}

// beiText(text): alles, was seit dem Start gesprochen wurde. beiEnde(meldung): Schluss, meldung '' = normal.
// Liefert { beende() }: hört auf, danach kommt kein Text mehr an.
export function diktiere({ beiText, beiEnde }, { Klasse = Erkennung, satzweise = /android/i.test(navigator.userAgent), stilleMs = STILLE_MS } = {}) {
    let fertigerText = '', jetzt = '', sprache = 'de-CH', erkennung = null, wache = 0, vorbei = false;

    const schluss = (meldung) => {
        if (vorbei) return;
        vorbei = true;
        clearTimeout(wache);
        try { erkennung?.abort(); } catch (e) { /* schon beendet */ }
        beiEnde(meldung);
    };
    const lebt = () => { clearTimeout(wache); wache = setTimeout(() => schluss(fertigerText || jetzt ? '' : NICHTS), stilleMs); };

    function starte() {
        let fehler = '';
        jetzt = '';
        erkennung = new Klasse();
        Object.assign(erkennung, { lang: sprache, interimResults: true, continuous: !satzweise, maxAlternatives: 1 });
        const diese = erkennung;
        const wenn = (fn) => (e) => { if (!vorbei && erkennung === diese) fn(e); };
        erkennung.onstart = erkennung.onspeechstart = wenn(lebt);
        erkennung.onresult = wenn((e) => {
            lebt();
            jetzt = fuegeZusammen([...e.results].map(r => r[0].transcript));
            beiText([fertigerText, jetzt].filter(Boolean).join(' '));
        });
        erkennung.onerror = wenn((e) => { fehler = e.error; });
        erkennung.onend = wenn(() => {
            if (fehler === 'language-not-supported' && sprache === 'de-CH') { sprache = 'de-DE'; starte(); return; }
            if (fehler && fehler !== 'no-speech') { schluss(MELDUNG[fehler] || 'Die Spracherkennung ist fehlgeschlagen. Bitte nochmals versuchen.'); return; }
            const etwas = !!jetzt;
            fertigerText = [fertigerText, jetzt].filter(Boolean).join(' ');
            // Satzweise: weiter zuhören, bis eine Pause ohne Text kommt.
            if (satzweise && etwas) { starte(); return; }
            schluss(fertigerText ? '' : NICHTS);
        });
        lebt();
        try { erkennung.start(); } catch (e) { console.error(e); schluss(fertigerText ? '' : MELDUNG['service-not-allowed']); }
    }
    starte();
    return { beende: () => schluss('') };
}
