// Zeichnet einen freigegebenen Bericht: in der Vorschau (teilen.html) und für die
// Empfängerin oder den Empfänger (freigabe.html). Beide sehen dadurch genau dasselbe.
import { BEREICHE } from './freigabe-daten.js';
import { escapeHtml, formatCHF, formatDatumCH, verzoegert } from './utils.js';

// data-wert: Rohwert zum Sortieren, wo der angezeigte Text anders aussieht.
const chf = (rappen) => `<td class="right chf" data-wert="${rappen}">${formatCHF(rappen)}</td>`;
const anzahl = (wert) => `<td class="right" data-wert="${wert}">${wert}</td>`;
const datum = (tag) => (tag ? `<td data-wert="${escapeHtml(tag)}">${formatDatumCH(tag)}</td>` : '<td></td>');
const zelle = (wert, klasse = '') => `<td${klasse ? ` class="${klasse}"` : ''}>${escapeHtml(wert)}</td>`;
const leer = (text) => `<p class="muted">${text}</p>`;
const summe = (liste, feld) => liste.reduce((s, e) => s + e[feld], 0);

function tabelle(koepfe, zeilen, fuss = '') {
    return `<div class="table-container"><table class="f-tabelle"><thead><tr>${koepfe.map(([name, klasse]) => `<th${klasse ? ` class="${klasse}"` : ''}><button type="button" class="f-sort">${name}</button></th>`).join('')}</tr></thead>
        <tbody>${zeilen.join('')}</tbody>${fuss ? `<tfoot><tr class="total-row">${fuss}</tr></tfoot>` : ''}</table></div>`;
}
// zeilen: [{ werte: [Zahl oder Text je Spalte], ... }] in der ursprünglichen Reihenfolge. Gleiche Werte
// behalten diese Reihenfolge (z.B. nach Datum), leere stehen immer am Schluss.
const vergleichText = new Intl.Collator('de-CH', { numeric: true, sensitivity: 'base' }).compare;
export function sortiere(zeilen, spalteNr, absteigend = false) {
    return [...zeilen].sort((x, y) => {
        const a = x.werte[spalteNr], b = y.werte[spalteNr];
        if (a === '' || b === '') return (a === '') - (b === '');
        const reihenfolge = typeof a === 'number' && typeof b === 'number' ? a - b : vergleichText(a, b);
        return absteigend ? -reihenfolge : reihenfolge;
    });
}
// Klick auf einen Spaltentitel sortiert aufsteigend, ein weiterer Klick absteigend.
function macheSortierbar(table) {
    const koepfe = [...table.tHead.rows[0].cells];
    const zeilen = [...table.tBodies[0].rows].map(tr => ({
        tr,
        werte: [...tr.cells].map((td, i) => {
            const wert = td.dataset.wert ?? td.textContent.trim();
            return koepfe[i].classList.contains('right') ? Number(wert) : wert;
        })
    }));
    const markiere = (nr, richtung) => koepfe.forEach((th, i) => { if (i === nr) th.setAttribute('aria-sort', richtung); else th.removeAttribute('aria-sort'); });
    if (sortiere(zeilen, 0).every((z, i) => z === zeilen[i])) markiere(0, 'ascending');   // ist schon so sortiert
    koepfe.forEach((th, nr) => th.querySelector('.f-sort').addEventListener('click', () => {
        const absteigend = th.getAttribute('aria-sort') === 'ascending';
        table.tBodies[0].append(...sortiere(zeilen, nr, absteigend).map(z => z.tr));
        markiere(nr, absteigend ? 'descending' : 'ascending');
    }));
}
function spalte(titel, konten, zusatz, totalText, total) {
    return `<div class="report-column"><h3>${titel}</h3>
        <table class="report-data-table"><tbody>${konten.map(k => `<tr>${zelle(k.name)}${chf(k.betrag)}</tr>`).join('')}${zusatz}</tbody></table>
        <table class="report-total-table"><tfoot><tr class="total-row"><td>${totalText}</td>${chf(total)}</tr></tfoot></table></div>`;
}
const bezahltChip = (wert) => `<td><span class="status-chip ${wert === 'Nein' ? 'nein' : 'ja'}">${wert === 'Nein' ? 'Offen' : escapeHtml(wert)}</span></td>`;

const ZEICHNEN = {
    er: ({ er }) => `<div class="report-grid">
            ${spalte('Ertrag', er.ertrag, '', 'Total Ertrag', er.totalErtrag)}
            ${spalte('Aufwand', er.aufwand, '', 'Total Aufwand', er.totalAufwand)}
        </div>
        <div class="card ergebnis-box"><h3>${er.gewinn >= 0 ? 'Gewinn' : 'Verlust'}</h3><div class="chf ergebnis-wert${er.gewinn < 0 ? ' negative' : ''}">CHF ${formatCHF(er.gewinn)}</div></div>`,

    bilanz: ({ bilanz: b }) => `<div class="report-grid">
            ${spalte('Aktiven', b.aktiven, '', 'Total Aktiven', b.totalAktiven)}
            ${spalte('Passiven & Eigenkapital', b.passiven, `
                <tr class="profit-row" style="color: var(--secondary);"><td>Eröffnungsbilanz (Saldo)</td>${chf(b.eroeffnungssaldo)}</tr>
                <tr class="profit-row"><td>${b.gewinn >= 0 ? 'Gewinn' : 'Verlust'} (ER)</td>${chf(b.gewinn)}</tr>`, 'Total Passiven', b.totalPassiven)}
        </div>${b.differenz === 0 ? '' : `<div class="bilanz-kontrolle fehler"><span>Bilanz nicht ausgeglichen – Differenz Aktiven minus Passiven</span><span class="chf">CHF ${formatCHF(b.differenz)}</span></div>`}`,

    journal: ({ journal }) => {
        if (journal.length === 0) return leer('Keine Buchungen in diesem Zeitraum.');
        const marken = journal.some(b => b.marken?.length);
        return `<div class="f-suche nicht-drucken"><input type="search" placeholder="Im Journal suchen (Text, Konto, Betrag)" aria-label="Im Journal suchen"><span class="small-note"></span></div>
            ${tabelle([['Datum'], ['Objekt'], ['Text'], ['Soll'], ['Haben'], ['Betrag (CHF)', 'right']], journal.map(b =>
                `<tr>${datum(b.datum)}${zelle(b.unterobjekt ? `${b.objekt} · ${b.unterobjekt}` : b.objekt)}
                <td class="f-text">${escapeHtml(b.text)}${marken ? (b.marken || []).map(m => ` <span class="f-marke">${escapeHtml(m)}</span>`).join('') : ''}</td>
                ${zelle(b.soll, 'f-konto')}${zelle(b.haben, 'f-konto')}${chf(b.betrag)}</tr>`))}`;
    },

    kontenplan: ({ kontenplan }) => `<div class="kontenplan-grid">${['Aktiv', 'Passiv', 'Ertrag', 'Aufwand'].map(typ =>
        `<div class="konten-kategorie"><h3>${typ}konten</h3><table>${kontenplan.filter(k => k.typ === typ).map(k => `<tr>${k.id ? `<td style="width: 60px; font-weight: bold;">${escapeHtml(k.id)}</td>` : ''}${zelle(k.name)}</tr>`).join('')}</table></div>`).join('')}</div>`,

    verkaeufe: ({ verkaeufe }) => {
        if (verkaeufe.length === 0) return leer('Keine Verkäufe in diesem Zeitraum.');
        const produkte = new Map();
        verkaeufe.forEach(v => v.produkte.forEach(p => {
            const bisher = produkte.get(p.name) || { anzahl: 0, betrag: 0 };
            produkte.set(p.name, { anzahl: bisher.anzahl + p.anzahl, betrag: bisher.betrag + p.betrag });
        }));
        const total = `<td>Total</td>`;
        return `${tabelle([['Datum'], ['Anlass'], ['Ort'], ['Anzahl', 'right'], ['Betrag (CHF)', 'right']],
            verkaeufe.map(v => `<tr>${datum(v.datum)}${zelle(v.name, 'f-text')}${zelle(v.ort)}${anzahl(v.anzahl)}${chf(v.betrag)}</tr>`),
            `${total}<td></td><td></td><td class="right">${summe(verkaeufe, 'anzahl')}</td>${chf(summe(verkaeufe, 'betrag'))}`)}
            <h3 class="f-zwischentitel">Nach Produkt</h3>
            ${tabelle([['Produkt'], ['Anzahl', 'right'], ['Betrag (CHF)', 'right']],
                [...produkte].map(([name, p]) => `<tr>${zelle(name)}${anzahl(p.anzahl)}${chf(p.betrag)}</tr>`),
                `${total}<td class="right">${summe(verkaeufe, 'anzahl')}</td>${chf(summe(verkaeufe, 'betrag'))}`)}`;
    },

    debitoren: ({ debitoren }) => {
        if (debitoren.length === 0) return leer('Keine Rechnungen in diesem Zeitraum.');
        const namen = 'name' in debitoren[0];
        const offen = debitoren.filter(d => d.bezahlt === 'Nein');
        return `<p class="f-kennzahl">Offen: <strong>CHF ${formatCHF(summe(offen, 'betrag'))}</strong> (${offen.length} von ${debitoren.length} Rechnungen)</p>
            ${tabelle([['Nummer'], ['Rechnungsdatum'], ...(namen ? [['Name'], ['Ort']] : []), ['Bezahlt'], ['Bezahlt am'], ['Mahnung'], ['Betrag (CHF)', 'right']],
                debitoren.map(d => `<tr>${zelle(d.nummer)}${datum(d.datum)}${namen ? zelle(d.name) + zelle(d.ort) : ''}${bezahltChip(d.bezahlt)}
                    ${datum(d.bezahltAm)}<td>${d.mahnstufe > 0 ? `${d.mahnstufe}. Mahnung` : ''}</td>${chf(d.betrag)}</tr>`),
                `<td colspan="${namen ? 7 : 5}">Total</td>${chf(summe(debitoren, 'betrag'))}`)}`;
    },

    ferienwohnung: ({ ferienwohnung: fw }) => {
        if (fw.length === 0) return leer('Keine Aufenthalte in diesem Zeitraum.');
        const namen = 'name' in fw[0];
        return tabelle([['Von'], ['Bis'], ['Objekt'], ...(namen ? [['Gast']] : []), ['Bezahlt'], ['Reinigung', 'right'], ['Kurtaxe', 'right'], ['Preis (CHF)', 'right'], ['Netto (CHF)', 'right']],
            fw.map(f => `<tr>${datum(f.von)}${datum(f.bis)}${zelle(f.objekt)}${namen ? zelle(f.name) : ''}${bezahltChip(f.bezahlt)}
                ${chf(f.reinigung)}${chf(f.kurtaxe)}${chf(f.preis)}${chf(f.netto)}</tr>`),
            `<td colspan="${namen ? 5 : 4}">Total</td>${chf(summe(fw, 'reinigung'))}${chf(summe(fw, 'kurtaxe'))}${chf(summe(fw, 'preis'))}${chf(summe(fw, 'netto'))}`);
    }
};

export function zeichneFreigabe(ziel, auszug) {
    const bereiche = BEREICHE.filter(b => auszug.bereiche.includes(b.id));
    const stand = new Date(auszug.stand).toLocaleString('de-CH', { dateStyle: 'long', timeStyle: 'short' });
    ziel.innerHTML = `
        <div class="f-kopf">
            <div><h1>${escapeHtml(auszug.titel)}</h1>
            <p>${formatDatumCH(auszug.von)} bis ${formatDatumCH(auszug.bis)}${auszug.objekte ? ` · ${escapeHtml(auszug.objekte.join(', '))}` : ''}</p>
            <p class="small-note">${auszug.quelle ? `Quelle: ${escapeHtml(auszug.quelle)} · ` : ''}Stand: ${stand}</p></div>
            <button type="button" class="btn btn-outline nicht-drucken f-drucken">🖨️ Drucken / PDF</button>
        </div>
        ${auszug.ausgeblendet ? `<div class="report-filter-hinweis" style="display: block;">${auszug.ausgeblendet === 1 ? 'Eine Buchung ist' : `${auszug.ausgeblendet} Buchungen sind`} in diesem Bericht nicht oder nur teilweise enthalten.</div>` : ''}
        ${bereiche.length > 1 ? `<div class="f-tabs nicht-drucken" role="tablist" aria-label="Bereiche">${bereiche.map((b, i) =>
            `<button type="button" role="tab" id="f-tab-${b.id}" aria-controls="f-${b.id}" aria-selected="${i === 0}" data-bereich="${b.id}">${b.name}</button>`).join('')}</div>` : ''}
        ${bereiche.map((b, i) => `<section class="card f-bereich${i === 0 ? ' aktiv' : ''}" id="f-${b.id}"${bereiche.length > 1 ? ` role="tabpanel" aria-labelledby="f-tab-${b.id}"` : ''}><h2>${b.name}</h2>${ZEICHNEN[b.id](auszug)}</section>`).join('')}`;

    ziel.querySelector('.f-drucken').addEventListener('click', () => window.print());
    ziel.querySelectorAll('.f-tabs button').forEach(knopf => knopf.addEventListener('click', () => {
        ziel.querySelectorAll('.f-tabs button').forEach(k => k.setAttribute('aria-selected', String(k === knopf)));
        ziel.querySelectorAll('.f-bereich').forEach(s => s.classList.toggle('aktiv', s.id === `f-${knopf.dataset.bereich}`));
    }));

    ziel.querySelectorAll('.f-tabelle').forEach(macheSortierbar);

    const suche = ziel.querySelector('.f-suche input');
    if (suche) {
        const zeilen = [...ziel.querySelectorAll('#f-journal tbody tr')].map(tr => ({ tr, text: tr.textContent.toLocaleLowerCase('de-CH').replace(/[’']/g, '') }));
        suche.addEventListener('input', verzoegert(() => {
            const worte = suche.value.toLocaleLowerCase('de-CH').replace(/[’']/g, '').split(/\s+/).filter(Boolean);
            let treffer = 0;
            zeilen.forEach(({ tr, text }) => { const passt = worte.every(w => text.includes(w)); tr.hidden = !passt; if (passt) treffer += 1; });
            suche.nextElementSibling.textContent = worte.length ? `${treffer} von ${zeilen.length} Buchungen` : '';
        }));
    }
}
