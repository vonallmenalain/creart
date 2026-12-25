// Dateien an eine Frage hängen (Seite "KI Assistent"): auswählen, einfügen, hineinziehen und wieder entfernen.
// Gelesen werden sie in js/ki-dateien.js.
import { ANNEHMEN, Dateifehler, leseDatei, pruefePlatz } from './ki-dateien.js';
import { toast } from './ui.js';

const MAX_DATEIEN = 10;   // pro Frage

const bildAdresse = (b) => `data:${b.source.media_type};base64,${b.source.data}`;
const neu = (tag, klasse, eigenschaften = {}) => Object.assign(document.createElement(tag), { className: klasse, ...eigenschaften });

// Dateien einer gestellten Frage. Ein Bild lässt sich antippen und vergrössern, um es mit der Karte zu vergleichen.
export function zeigeDateien(bloecke) {
    const reihe = neu('div', 'ki-dateien');
    reihe.append(...bloecke.map(b => {
        if (b.type !== 'image') return neu('span', 'ki-datei', { textContent: b.type === 'text' ? b.text : `📄 ${b.title}` });
        const knopf = neu('button', 'ki-bild', { type: 'button', title: 'Vergrössern oder verkleinern' });
        knopf.setAttribute('aria-expanded', 'false');
        knopf.append(neu('img', '', { src: bildAdresse(b), alt: 'Hochgeladenes Bild' }));
        knopf.onclick = () => knopf.setAttribute('aria-expanded', String(knopf.classList.toggle('gross')));
        return knopf;
    }));
    return reihe;
}

// felder: { liste, auswahl, knopf } der Seite. holeGespraech(): bisheriges Gespräch, für den freien Platz.
// darf(): Nimmt die Seite gerade Dateien an? beiAenderung(): Liste hat sich geändert.
export function erstelleAnhang({ liste, auswahl, knopf }, { holeGespraech, darf, beiAenderung }) {
    let dateien = [], wartend = 0;

    function zeichne() {
        liste.replaceChildren(...dateien.map(d => {
            const eintrag = neu('li', 'ki-anhang');
            const weg = neu('button', 'ki-weg', { type: 'button', textContent: '✕', title: 'Entfernen' });
            weg.setAttribute('aria-label', `${d.name} entfernen`);
            weg.onclick = () => { dateien = dateien.filter(x => x !== d); zeichne(); };
            eintrag.append(d.bloecke[0].type === 'image' ? neu('img', '', { src: bildAdresse(d.bloecke[0]), alt: '' }) : neu('span', 'ki-anhang-symbol', { textContent: '📄' }), neu('span', 'ki-anhang-name', { textContent: d.name }), weg);
            return eintrag;
        }), ...(wartend ? [neu('li', 'ki-anhang', { textContent: wartend === 1 ? 'Datei wird gelesen …' : `${wartend} Dateien werden gelesen …` })] : []));
        liste.hidden = !dateien.length && !wartend;
        beiAenderung();
    }

    // Nacheinander, damit grosse Fotos auf dem Handy nicht gleichzeitig im Speicher liegen.
    async function nimm(neue) {
        if (!neue.length || !darf()) return;
        if (dateien.length + wartend + neue.length > MAX_DATEIEN) { toast(`Höchstens ${MAX_DATEIEN} Dateien pro Frage.`, 'error', 5000); return; }
        wartend += neue.length;
        zeichne();
        for (const datei of neue) {
            try {
                const gelesen = await leseDatei(datei);
                const fehler = pruefePlatz(holeGespraech(), [...dateien, gelesen]);
                if (fehler) throw new Dateifehler(fehler);
                dateien = [...dateien, gelesen];
            } catch (e) {
                if (!(e instanceof Dateifehler)) console.error(e);
                toast(`«${datei.name}» ${e instanceof Dateifehler ? e.message : 'lässt sich nicht lesen.'}`, 'error', 7000);
            }
            wartend -= 1;
            zeichne();
        }
    }

    auswahl.accept = ANNEHMEN;
    knopf.onclick = () => auswahl.click();
    auswahl.onchange = () => { const neue = [...auswahl.files]; auswahl.value = ''; nimm(neue); };
    // Kopierte Excel-Zellen liegen als Text und als Bild in der Zwischenablage: Dann ist der Text gemeint.
    document.addEventListener('paste', (e) => {
        const neue = [...(e.clipboardData?.files || [])];
        if (!neue.length || e.clipboardData.types.includes('text/plain')) return;
        e.preventDefault();
        nimm(neue);
    });
    const mitDateien = (e) => e.dataTransfer?.types.includes('Files');
    const ziehen = (an) => document.body.classList.toggle('ki-zieht', an);
    document.addEventListener('dragover', (e) => { if (mitDateien(e)) { e.preventDefault(); ziehen(darf()); } });
    document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) ziehen(false); });
    document.addEventListener('drop', (e) => { if (mitDateien(e)) { e.preventDefault(); ziehen(false); nimm([...e.dataTransfer.files]); } });

    return {
        oeffne: () => auswahl.click(),
        liest: () => wartend > 0,
        anzahl: () => dateien.length,
        // Für die Frage herausnehmen und bei einem Fehler wieder zurücklegen.
        nimmHeraus() { const alle = dateien; dateien = []; zeichne(); return alle; },
        legeZurueck(alle) { dateien = [...alle, ...dateien]; zeichne(); }
    };
}
