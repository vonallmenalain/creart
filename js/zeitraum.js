// Zeiträume für das Änderungsprotokoll: Auswahlwerte in Von/Bis-Daten umrechnen.
// Alle Daten als YYYY-MM-DD in lokaler Zeit, damit ein Tag um Mitternacht beginnt und endet.

const zwei = (n) => String(n).padStart(2, '0');
export const alsDatum = (d) => `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;

// art: 'alle' | 'heute' | 'tage-7' | 'tage-30' | 'jahr-2026' | 'monat-2026-03'
// Liefert { von, bis }; ein leerer Text heisst "ohne Grenze". Unbekannte Werte ergeben null.
export function zeitraumGrenzen(art, heute = new Date()) {
    if (art === 'alle') return { von: '', bis: '' };
    if (art === 'heute') return { von: alsDatum(heute), bis: alsDatum(heute) };
    let m = /^tage-(\d+)$/.exec(art);
    if (m) {
        const start = new Date(heute.getFullYear(), heute.getMonth(), heute.getDate() - Number(m[1]) + 1);
        return { von: alsDatum(start), bis: alsDatum(heute) };
    }
    m = /^jahr-(\d{4})$/.exec(art);
    if (m) return { von: `${m[1]}-01-01`, bis: `${m[1]}-12-31` };
    m = /^monat-(\d{4})-(\d{2})$/.exec(art);
    if (m) return { von: `${m[1]}-${m[2]}-01`, bis: alsDatum(new Date(Number(m[1]), Number(m[2]), 0)) };
    return null;
}

// Jahre und Monate vom ersten Eintrag bis heute, neueste zuerst.
export function jahreUndMonate(erster, heute = new Date()) {
    const jahre = [];
    const monate = [];
    for (let j = heute.getFullYear(); j >= erster.getFullYear(); j--) {
        jahre.push(j);
        const letzter = j === heute.getFullYear() ? heute.getMonth() : 11;
        const start = j === erster.getFullYear() ? erster.getMonth() : 0;
        for (let mt = letzter; mt >= start; mt--) monate.push({ jahr: j, monat: mt + 1 });
    }
    return { jahre, monate };
}

export const tagesBeginn = (datum) => new Date(`${datum}T00:00:00`);
export const tagesEnde = (datum) => new Date(`${datum}T23:59:59.999`);
