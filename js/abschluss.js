// Berechnung von Erfolgsrechnung und Bilanz. Reine Funktionen ohne Bildschirm-Zugriffe:
// Die Buchhaltung (eingabe.html) und geteilte Berichte (js/freigabe-daten.js) nutzen denselben
// Code, damit beide immer dieselben Zahlen zeigen. Beträge in Rappen.
import { kontenplan } from './config.js';

export const kontoMap = new Map(kontenplan.map(k => [k.id, k]));
const mapVon = (konten) => (konten === kontenplan ? kontoMap : new Map(konten.map(k => [k.id, k])));

// Buchungen eines Jahres. Teilbeträge "Intern" und "Privat" werden zu eigenen Zeilen. Eine Markierung
// ohne Teilbetrag gilt für die ganze Buchung und bleibt deshalb auf jeder Zeile stehen.
export function teileBuchungen(buchungen, jahr) {
    const zeilen = [];
    buchungen.forEach(b => {
        if (!b.datum_eingabe || !b.datum_eingabe.startsWith(jahr)) return;
        const intern = (b.intern_only && b.anteil_intern > 0 && b.anteil_intern <= b.betrag) ? b.anteil_intern : 0;
        const privat = (b.privat && b.anteil_privat > 0 && b.anteil_privat <= (b.betrag - intern)) ? b.anteil_privat : 0;
        const normal = b.betrag - intern - privat;
        const geteilt = (intern > 0 && intern < b.betrag) || (privat > 0 && privat < b.betrag) || (intern > 0 && privat > 0);
        if (!geteilt) { zeilen.push({ ...b }); return; }
        const ganzIntern = !!b.intern_only && intern === 0;
        const ganzPrivat = !!b.privat && privat === 0;
        if (normal > 0) zeilen.push({ ...b, betrag: normal, intern_only: ganzIntern, privat: ganzPrivat, is_split_part: true });
        if (intern > 0) zeilen.push({ ...b, betrag: intern, intern_only: true, privat: ganzPrivat, is_split_part: true });
        if (privat > 0) zeilen.push({ ...b, betrag: privat, intern_only: ganzIntern, privat: true, is_split_part: true });
    });
    return zeilen;
}

// Blendet markierte Buchungen aus. ertrag/aufwand = false entfernt markierte Buchungen (Intern,
// Privat, Nachverfolgung), die ein Ertrags- bzw. Aufwandskonto berühren; unmarkierte bleiben.
// konten: anderer Kontenplan für Archivjahre (js/archiv.js).
export function filtereMarkierte(zeilen, { intern = true, privat = true, nachverfolgung = true, ertrag = true, aufwand = true } = {}, konten = kontenplan) {
    const kontoMap = mapVon(konten);
    return zeilen.filter(b => {
        if (!intern && b.intern_only) return false;
        if (!privat && b.privat) return false;
        if (!nachverfolgung && b.nachverfolgung) return false;
        if (!b.intern_only && !b.privat && !b.nachverfolgung) return true;
        const typen = [kontoMap.get(b.soll)?.typ, kontoMap.get(b.haben)?.typ];
        if (!ertrag && typen.includes('Ertrag')) return false;
        if (!aufwand && typen.includes('Aufwand')) return false;
        return true;
    });
}

// zeilen:      bereits gefilterte Buchungen
// ebObjekte:   Objekte, deren Startsalden zählen
// startsaldo:  (kontoId, objekt) => Rappen aus der Eröffnungsbilanz
// konten:      anderer Kontenplan für Archivjahre (js/archiv.js)
export function berechneAbschluss(zeilen, ebObjekte, startsaldo, konten = kontenplan) {
    const kontoMap = mapVon(konten);
    const salden = {};
    let ebAktiv = 0, ebPassiv = 0;
    konten.forEach(k => {
        salden[k.id] = 0;
        ebObjekte.forEach(objekt => {
            const betrag = startsaldo(k.id, objekt);
            salden[k.id] += betrag;
            if (k.typ === 'Aktiv') ebAktiv += betrag;
            if (k.typ === 'Passiv') ebPassiv += betrag;
        });
    });

    // Buchungen mit unbekanntem Konto oder ungültigem Betrag würden die Abschlüsse
    // still verfälschen. Sie werden nicht verrechnet, aber gesammelt.
    const probleme = [];
    const imSoll = (typ) => typ === 'Aktiv' || typ === 'Aufwand';
    zeilen.forEach(b => {
        const soll = kontoMap.get(b.soll), haben = kontoMap.get(b.haben);
        if (!soll || !haben || !Number.isFinite(b.betrag)) { probleme.push(b); return; }
        salden[b.soll] += imSoll(soll.typ) ? b.betrag : -b.betrag;
        salden[b.haben] += imSoll(haben.typ) ? -b.betrag : b.betrag;
    });

    const gruppen = { Aufwand: [], Ertrag: [], Aktiv: [], Passiv: [] };
    const total = { Aufwand: 0, Ertrag: 0, Aktiv: 0, Passiv: 0 };
    konten.forEach(k => {
        if (salden[k.id] === 0) return;
        gruppen[k.typ].push({ konto: k.id, name: k.name, betrag: salden[k.id] });
        total[k.typ] += salden[k.id];
    });
    const gewinn = total.Ertrag - total.Aufwand;
    const eroeffnungssaldo = ebAktiv - ebPassiv;
    const totalPassiven = total.Passiv + gewinn + eroeffnungssaldo;
    return {
        aufwand: gruppen.Aufwand, ertrag: gruppen.Ertrag, aktiven: gruppen.Aktiv, passiven: gruppen.Passiv,
        totalAufwand: total.Aufwand, totalErtrag: total.Ertrag, gewinn, eroeffnungssaldo,
        totalAktiven: total.Aktiv, totalPassiven, differenz: total.Aktiv - totalPassiven,
        probleme
    };
}
