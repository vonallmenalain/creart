// Regeln für Einträge der App. Reine Funktionen (tests/eintraege.test.mjs), genutzt von den Formularen
// (eingabe.html, verwaltung.html) und den Vorschlägen der KI (js/ki-vorschlaege.js): Was das Formular
// ablehnt, lehnt auch der Vorschlag ab. Beträge in Rappen. pruefe…() liefert den ersten Fehler oder ''.

export const BEZAHLT_STATUS = ['Nein', 'Ja', 'Ja Twint', 'Ja Retour'];
export const DEBITOR_ONLINE = ['A', 'O', 'B', 'WV', 'Mail', 'Telefon'];

const norm = (wert) => String(wert || '').toLocaleLowerCase('de-CH').trim();

export function pruefeBuchung(b) {
    if (!b.datum_eingabe || !String(b.text || '').trim()) return 'Bitte Datum, Text und Betrag ausfüllen.';
    if (b.soll === b.haben) return 'Soll- und Haben-Konto dürfen nicht identisch sein.';
    if (!Number.isFinite(b.betrag) || b.betrag === 0) return 'Der Betrag muss eine Zahl ungleich 0 sein.';
    const intern = b.anteil_intern, privat = b.anteil_privat;
    if (!Number.isFinite(intern) || !Number.isFinite(privat) || intern < 0 || privat < 0) return 'Die Anteile Intern/Privat müssen positive Beträge sein.';
    // Nur ein Anteil bei zwei Markierungen wäre mehrdeutig: Gilt die andere für alles oder für den Rest?
    if (b.intern_only && b.privat && (intern > 0) !== (privat > 0)) {
        return 'Intern und Privat sind beide angekreuzt: Bitte bei beiden den Anteil eingeben, oder beide Felder leer lassen (ganze Buchung).';
    }
    if ((intern > 0 || privat > 0) && b.betrag < 0) return 'Teilbeträge Intern/Privat sind nur bei positiven Beträgen möglich.';
    if (intern + privat > b.betrag && (intern > 0 || privat > 0)) return 'Anteil Intern und Anteil Privat zusammen dürfen nicht grösser als der Betrag sein.';
    return '';
}

export function pruefeVerkauf(v) {
    if (!v.datum || !v.event_name) return 'Datum und Bezeichnung sind Pflichtfelder.';
    if (v.produkte.length === 0) return 'Bitte trage mindestens bei einem Produkt einen Wert ein.';
    return '';
}

export function pruefeDebitor(d) {
    if (!Number.isFinite(d.betrag_rappen) || d.betrag_rappen < 0) return 'Bitte einen gültigen Betrag eingeben (z.B. 45.50 oder 45,50).';
    if (!d.nummer && !d.rechnungsdatum && !d.nachname && !d.vorname && d.betrag_rappen <= 0) {
        return 'Bitte mindestens ein Kernfeld erfassen (z.B. Nummer, Datum, Name oder Betrag).';
    }
    return '';
}

export function pruefeAufenthalt(f) {
    if (!f.datum_von || !f.datum_bis || !f.name) return 'Bitte fülle mindestens Datum von, Datum bis und den Namen aus.';
    if (f.datum_bis < f.datum_von) return '"Datum bis" darf nicht vor "Datum von" liegen.';
    return '';
}

// ---------- Kunden und Debitoren ----------

export const kundenName = (kunde) => [kunde?.vorname, kunde?.nachname].filter(Boolean).join(' ').trim() || 'Ohne Namen';

// Bestehender Kunde zu den Angaben einer Rechnung: ganze Adresse gleich, sonst Name und Ort gleich.
export function findeKunde(kunden, d) {
    const gleich = (...felder) => (k) => felder.every(f => norm(k[f]) === norm(d[f]));
    return kunden.find(gleich('vorname', 'nachname', 'strasse', 'plz', 'ort')) || kunden.find(gleich('vorname', 'nachname', 'ort')) || null;
}

export const istBezahlt = (d) => (d.bezahlt_status || 'Nein') !== 'Nein';

// Mahnstufe 0–3. Ältere Einträge haben nur den Text ("1. Mahnung gesendet"):
// daraus wird die Stufe abgeleitet, bis der Debitor neu gespeichert wird.
export function mahnstufeVon(d) {
    if (Number.isInteger(d.mahnstufe)) return d.mahnstufe;
    const text = String(d.mahnung || '');
    const treffer = text.match(/([123])\.\s*mahnung/i);
    if (treffer) return Number(treffer[1]);
    return /mahnung/i.test(text) ? 1 : 0;
}

export const mitNummer = (debitoren, nummer, ausserId = null) => debitoren.find(d => d.id !== ausserId && norm(d.nummer) === norm(nummer)) || null;

// Nächste freie Rechnungsnummer im Format JJJJ-NNN.
export function naechsteRechnungsnummer(debitoren, jahr) {
    const muster = new RegExp(`^${jahr}-(\\d+)$`);
    const hoechste = debitoren.reduce((max, d) => {
        const treffer = String(d.nummer || '').trim().match(muster);
        return treffer ? Math.max(max, parseInt(treffer[1], 10)) : max;
    }, 0);
    return `${jahr}-${String(hoechste + 1).padStart(3, '0')}`;
}
