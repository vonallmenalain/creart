// Lädt Sammlungen einmal und hält sie aktuell. Fertig, sobald der Server den Stand bestätigt hat:
// Eine Auskunft aus einem veralteten Cache wäre schlimmer als ein kurzes Warten.
import { abonniere } from './sync.js';

const WARTEZEIT_MS = 20000;
const sammlungen = new Map();

// beiDaten(dokumente, info): zusätzlich bei jeder Änderung, wie in sync.js
export function lade(name, beiDaten = () => {}) {
    if (!sammlungen.has(name)) {
        const eintrag = { dokumente: [], bereit: null };
        eintrag.bereit = new Promise((fertig, fehler) => {
            const zeitlimit = setTimeout(() => fehler(new Error('Die Daten konnten nicht vollständig geladen werden. Bitte Verbindung prüfen.')), WARTEZEIT_MS);
            abonniere(name, (dokumente, info) => {
                eintrag.dokumente = dokumente;
                beiDaten(dokumente, info);
                if (info.serverAktuell) { clearTimeout(zeitlimit); fertig(); }
            }, (e) => { clearTimeout(zeitlimit); console.error(e); fehler(new Error('Die Daten konnten nicht geladen werden.')); });
        });
        eintrag.bereit.catch(() => sammlungen.delete(name));   // beim nächsten Mal neu versuchen
        sammlungen.set(name, eintrag);
    }
    return sammlungen.get(name);
}

// Wartet auf mehrere Sammlungen und liefert { name: dokumente }.
export async function ladeAlle(namen) {
    const geladen = namen.map(name => lade(name));
    await Promise.all(geladen.map(s => s.bereit));
    return Object.fromEntries(namen.map((name, i) => [name, geladen[i].dokumente]));
}

export const bisherGeladen = (name) => sammlungen.get(name)?.dokumente || [];
