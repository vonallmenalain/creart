// Karte mit den Einträgen, die die KI vorbereitet hat. Sie zeigt immer die geprüften Angaben, die gespeichert
// werden, nie den Text der KI.
import { beschreibeKnopf, beschreibeVorschlag } from './ki-vorschlaege.js';
import { escapeHtml } from './utils.js';

const CHIP = { neu: 'ja', aendern: 'offen', setzen: 'offen', loeschen: 'nein', zusammenfuehren: 'neu' };
const offen = (v) => ['offen', 'fehler'].includes(v.status);
const mehrzeilig = (wert) => escapeHtml(wert).replaceAll('\n', '<br>');

function eintragHtml(v, gesperrt) {
    const { titel, kopf, betrag, angaben, hinweise } = beschreibeVorschlag(v);
    const fertig = v.status === 'gespeichert' ? `<span class="status-chip ja">✓ ${v.aktion === 'loeschen' ? 'Gelöscht' : v.bereich === 'buchungen' && v.aktion === 'neu' ? 'Gebucht' : 'Gespeichert'}</span>`
        : v.status === 'verworfen' ? '<span class="status-chip">Verworfen</span>' : v.status === 'ersetzt' ? '<span class="status-chip">Ersetzt</span>' : '';
    return `<li class="ki-eintrag ${offen(v) ? '' : 'erledigt'}" data-nr="${v.nr}">
        <div class="ki-eintrag-zeile">
            <span class="ki-nr">${v.nr}</span><span class="status-chip ${CHIP[v.aktion]}">${escapeHtml(titel)}</span>${fertig}
            ${offen(v) ? `<button type="button" class="ki-weg" data-weg="${v.nr}" aria-label="${v.nr} weglassen" title="Weglassen"${gesperrt ? ' disabled' : ''}>✕</button>` : ''}
        </div>
        <div class="ki-eintrag-kopf"><strong>${escapeHtml(kopf)}</strong>${betrag ? `<span class="ki-betrag">CHF ${escapeHtml(betrag)}</span>` : ''}</div>
        ${offen(v) || v.status === 'gespeichert' ? `<dl>${angaben.map(a => `<div${`${a.alt || ''}${a.wert}`.length > 32 || a.wert.includes('\n') ? ' class="breit"' : ''}><dt>${escapeHtml(a.name)}</dt><dd>${a.alt === undefined ? '' : `<s>${mehrzeilig(a.alt)}</s>${a.alt.includes('\n') ? '<br>' : ' '}<span aria-label="neu">→</span> `}${mehrzeilig(a.wert)}</dd></div>`).join('')}</dl>` : ''}
        ${offen(v) ? hinweise.map(h => `<p class="ki-achtung">${escapeHtml(h)}</p>`).join('') : ''}
        ${v.status === 'fehler' ? `<p class="ki-fehler" role="alert">${escapeHtml(v.meldung)}</p>` : ''}
    </li>`;
}

// beiSpeichern(liste), beiVerwerfen(liste): Die Karte ändert selbst nichts.
export function zeichneKarte(karte, vorschlaege, { gesperrt = false, speichert = false, beiSpeichern, beiVerwerfen }) {
    const wartend = vorschlaege.filter(offen);
    karte.className = 'ki-karte';
    karte.innerHTML = `
        <h3>${wartend.length ? (wartend.length === 1 ? 'Bitte prüfen und bestätigen' : `${wartend.length} Einträge prüfen und bestätigen`) : 'Vorschläge'}</h3>
        <ul>${vorschlaege.map(v => eintragHtml(v, gesperrt)).join('')}</ul>
        ${wartend.length ? `<div class="ki-karte-fuss">
            <button type="button" class="btn ${wartend.every(v => v.aktion === 'loeschen') ? 'btn-danger' : 'btn-primary'}" data-speichern${gesperrt ? ' disabled' : ''}>${speichert ? 'Speichert …' : beschreibeKnopf(wartend)}</button>
            <button type="button" class="btn btn-ghost" data-verwerfen${gesperrt ? ' disabled' : ''}>${wartend.length === 1 ? 'Verwerfen' : 'Alle verwerfen'}</button>
        </div>` : ''}`;
    karte.querySelector('[data-speichern]')?.addEventListener('click', () => beiSpeichern(wartend));
    karte.querySelector('[data-verwerfen]')?.addEventListener('click', () => beiVerwerfen(wartend));
    karte.querySelectorAll('[data-weg]').forEach(knopf => knopf.addEventListener('click', () => beiVerwerfen(wartend.filter(v => v.nr === knopf.dataset.weg))));
}
