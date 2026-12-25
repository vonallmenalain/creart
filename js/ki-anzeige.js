// Stellt Antworten der KI dar: ein kleiner Teil von Markdown als sicheres HTML.
// Zuerst wird alles entschärft, danach kommen nur die Formatierungen unten dazu. Links und Bilder
// gibt es nicht, von ihnen bleibt der Text. Reine Funktion (tests/ki-anzeige.test.mjs).
import { escapeHtml } from './utils.js';

const fliesstext = (roh) => escapeHtml(roh)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(«])\*([^*\s](?:[^*]*[^*\s])?)\*(?=$|[\s).,;:!?»])/g, '$1<em>$2</em>');

const istTabelle = (zeile) => /^\s*\|.*\|\s*$/.test(zeile ?? '');
const istTrenner = (zeile) => istTabelle(zeile) && /^[\s|:-]+$/.test(zeile) && zeile.includes('-');
const zellen = (zeile) => zeile.trim().slice(1, -1).split('|').map(z => z.trim());
// Beträge und Anzahlen stehen rechts, Jahre und Daten nicht.
const istZahl = (text) => /^(CHF\s*)?[-–+−]?\s*(CHF\s*)?\d[\d'’]*([.,]\d+)?\s*(%|CHF)?$/.test(text) && !/^(19|20)\d\d$/.test(text);
const istDatum = (text) => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(text);
const PUNKT = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/;

function tabelle(zeilen) {
    const kopf = zellen(zeilen[0]), koerper = zeilen.slice(2).map(zellen);
    const rechts = kopf.map((_, i) => koerper.length > 0 && koerper.every(z => !z[i] || istZahl(z[i].replaceAll('**', ''))) && koerper.some(z => z[i]));
    const klasse = (text, i) => (rechts[i] ? ' class="right"' : istDatum(text) ? ' class="datum"' : '');
    const reihe = (z, art) => `<tr>${kopf.map((_, i) => `<${art}${klasse(z[i] ?? '', i)}>${fliesstext(z[i] ?? '')}</${art}>`).join('')}</tr>`;
    return `<div class="table-container"><table><thead>${reihe(kopf, 'th')}</thead><tbody>${koerper.map(z => reihe(z, 'td')).join('')}</tbody></table></div>`;
}

export function zuHtml(markdown) {
    const zeilen = String(markdown ?? '').replace(/\r/g, '').split('\n');
    const teile = [];
    let absatz = [];
    const schliesse = () => { if (absatz.length) teile.push(`<p>${absatz.map(fliesstext).join('<br>')}</p>`); absatz = []; };

    for (let i = 0; i < zeilen.length; i++) {
        const zeile = zeilen[i];
        if (istTabelle(zeile) && istTrenner(zeilen[i + 1])) {
            schliesse();
            const start = i;
            while (istTabelle(zeilen[i + 1])) i++;
            teile.push(tabelle(zeilen.slice(start, i + 1)));
        } else if (PUNKT.test(zeile)) {
            schliesse();
            // Eingerückte Punkte und Fortsetzungszeilen gehören zum Punkt davor.
            const art = zeile.match(PUNKT)[2] ? 'ol' : 'ul';
            const punkte = [];
            for (; i < zeilen.length && zeilen[i].trim(); i++) {
                const punkt = zeilen[i].match(PUNKT);
                if (punkt && (!punkt[1] || punkte.length === 0)) punkte.push({ text: punkt[3], unter: [] });
                else if (punkt) punkte.at(-1).unter.push(punkt[3]);
                else if (/^\s/.test(zeilen[i])) punkte.at(-1).text += ` ${zeilen[i].trim()}`;
                else break;
            }
            i--;
            const beginn = art === 'ol' ? Number(zeile.match(PUNKT)[2]) : 1;
            teile.push(`<${art}${beginn > 1 ? ` start="${beginn}"` : ''}>${punkte.map(p => `<li>${fliesstext(p.text)}${p.unter.length ? `<ul>${p.unter.map(u => `<li>${fliesstext(u)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${art}>`);
        } else if (/^#{1,6}\s+/.test(zeile)) {
            schliesse();
            teile.push(`<h3>${fliesstext(zeile.replace(/^#+\s+/, ''))}</h3>`);
        } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(zeile) || !zeile.trim()) {
            schliesse();
        } else {
            absatz.push(zeile.trim());
        }
    }
    schliesse();
    return teile.join('');
}
