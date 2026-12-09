/**
 * Usage counter for mcaddon.net (no cookies, nothing about the mod or the visitor is sent: only the event name).
 *   visit     the page was opened (u=1 the first time today in this browser)
 *   read      a mod was opened          convert   an add-on was built
 *   download  a converted file was saved (.mcaddon, resource or behavior pack): the public "mods converted" total
 *   error     reading or building failed
 * On mcaddon.net/mod-converter/ the page is served by the mcaddon Worker, which sets window.MCA_API = "" (same site).
 * On GitHub Pages the events go to https://mcaddon.net. Anywhere else (local development) nothing is sent.
 */
(function () {
    'use strict';
    const TOOL = 'mod-converter';
    const API = typeof window.MCA_API === 'string' ? window.MCA_API
        : /\.github\.io$/.test(location.hostname) ? 'https://mcaddon.net' : null;
    const base = API === null ? null : `${API}/api/tools/${TOOL}`;

    function send(e, extra) {
        if (!base) return;
        try {
            const body = JSON.stringify(Object.assign({ e }, extra || {}));
            // text/plain needs no preflight; sendBeacon also survives the page being closed right after a download
            if (navigator.sendBeacon && navigator.sendBeacon(`${base}/event`, body)) return;
            fetch(`${base}/event`, { method: 'POST', body, keepalive: true, credentials: 'omit' }).catch(() => {});
        } catch (_) { /* counting must never break the tool */ }
    }

    // "1,234 mods converted" on the landing page
    let total = null;
    function show() {
        const el = document.getElementById('convCount');
        if (!el || total === null) return;
        el.querySelector('b').textContent = total.toLocaleString('en-US');
        el.querySelector('.lbl').textContent = total === 1 ? 'mod converted' : 'mods converted';
        el.hidden = false;
    }
    function loadTotal() {
        // local development (nothing is counted): no number to show
        if (!base) { const el = document.getElementById('convCount'); if (el) el.hidden = true; return; }
        fetch(base, { credentials: 'omit' }).then(r => r.ok ? r.json() : null)
            .then(d => { if (d && typeof d.total === 'number') { total = d.total; show(); } else throw 0; })
            .catch(() => { const el = document.getElementById('convCount'); if (el && total === null) el.hidden = true; });
    }

    const today = String(Math.floor(Date.now() / 86400000));
    let first = false;
    try { first = localStorage.getItem('mc-conv-day') !== today; localStorage.setItem('mc-conv-day', today); } catch (_) { /* private mode */ }
    send('visit', first ? { u: 1 } : null);

    window.MCTrack = {
        send,
        downloaded() { send('download'); if (total !== null) { total++; show(); } }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadTotal); else loadTotal();
})();
