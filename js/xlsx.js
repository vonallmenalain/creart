// Lädt die Excel-Bibliothek (SheetJS) erst, wenn sie gebraucht wird: Sie ist gross.
let laden = null;

export function ladeXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    laden ||= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
        script.onload = () => resolve(window.XLSX);
        script.onerror = () => { laden = null; reject(new Error('Excel-Bibliothek konnte nicht geladen werden.')); };
        document.head.appendChild(script);
    });
    return laden;
}
