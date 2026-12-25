// Gemeinsames der Netlify Functions: Fehler mit Status, sichere Änderungen im Speicher, Anmeldung und Antworten.

export class Fehler extends Error {
    constructor(status, text, art = '') { super(text); this.status = status; this.art = art; }
}

// Ändert einen Eintrag nur, wenn ihn inzwischen niemand sonst geändert hat, sonst nochmals von vorn.
// So zählt jeder Codeversuch und jede KI-Frage, auch wenn viele gleichzeitig eintreffen.
// fn: (bisher | null) => { neu, ergebnis }
export const erstelleAendere = (speicher) => async function aendere(schluessel, fn) {
    for (let versuch = 0; versuch < 8; versuch++) {
        const bisher = await speicher.getWithMetadata(schluessel, { type: 'json' });
        // Ohne ETag würde das SDK ohne Bedingung schreiben und gleichzeitige Änderungen überschreiben.
        if (bisher && !bisher.etag) throw new Error(`Speicher liefert keinen ETag für ${schluessel}`);
        const { neu, ergebnis } = fn(bisher?.data ?? null);
        const { modified } = await speicher.setJSON(schluessel, neu, bisher ? { onlyIfMatch: bisher.etag } : { onlyIfNew: true });
        if (modified) return ergebnis;
    }
    throw new Fehler(409, 'Bitte in einem Moment erneut versuchen.');
};

export const jsonAntwort = (inhalt, code = 200) => new Response(JSON.stringify(inhalt), {
    status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
});

// Wer ruft an? Wirft 401, wenn das Firebase-Login fehlt, abgelaufen ist oder nicht berechtigt.
export async function verlangeKonto(req, pruefeBesitzer) {
    const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '')?.[1];
    let konto = null;
    try { konto = token ? await pruefeBesitzer(token) : null; } catch (e) { console.warn('Anmeldung abgelehnt:', e.message); }
    if (!konto) throw new Fehler(401, 'Bitte neu anmelden.', 'anmelden');
    return konto;
}

export async function leseAnfrage(req, maxBytes, zuGross) {
    if (req.method !== 'POST') throw new Fehler(405, 'Nur POST.');
    const text = await req.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Fehler(413, zuGross);
    try { return JSON.parse(text); } catch (e) { throw new Fehler(400, 'Ungültige Anfrage.'); }
}

export function fehlerAntwort(e) {
    if (e instanceof Fehler) return jsonAntwort({ fehler: e.message, art: e.art }, e.status);
    console.error(e);
    return jsonAntwort({ fehler: 'Das hat nicht geklappt. Bitte später erneut versuchen.' }, 500);
}
