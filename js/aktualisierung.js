// Wann die App eine neue Version von selbst laden darf. Nur die Abwägung, ohne Browser-Zugriffe,
// damit sie sich einzeln testen lässt (tests/aktualisierung.test.mjs).

// So lange ohne Berührung, Tippen oder Scrollen gilt die sichtbare App als unbenutzt.
export const RUHE_MS = 60 * 1000;

// lage: { online, sichtbar, fensterOffen, inArbeit, speichert, seitLetzterEingabeMs }
export function darfNeuLaden(lage) {
    if (!lage.online || lage.fensterOffen || lage.inArbeit || lage.speichert) return false;
    // Im Hintergrund schaut niemand zu: Beim nächsten Öffnen steht schon die neue Version da.
    if (!lage.sichtbar) return true;
    return lage.seitLetzterEingabeMs >= RUHE_MS;
}

// Liest die Kennung aus dem Text von js/version.js. Unbekanntes Format ergibt null.
export function kennungAus(text) {
    const treffer = String(text || '').match(/VERSION\s*=\s*'([^']+)'/);
    return treffer ? treffer[1] : null;
}

// "dev" steht für nicht gebaute Dateien (lokal): Dort gibt es nichts zu vergleichen.
export function istNeuer(geladen, aufServer) {
    return !!aufServer && geladen !== 'dev' && aufServer !== 'dev' && geladen !== aufServer;
}
