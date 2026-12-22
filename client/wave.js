/* CutLine - shared waveform drawing for the cut preview and the voice level meter. */
(function () {
    "use strict";
    // Loudest value per pixel column between two fractional indexes, lightly smoothed.
    function columns(env, i0, i1, w) {
        var out = [], n = env.length, k, a, b, j, m;
        if (!n) { return out; }
        for (k = 0; k < w; k++) {
            a = i0 + (i1 - i0) * k / w;
            b = i0 + (i1 - i0) * (k + 1) / w;
            if (b - a < 1) {
                // zoomed in past one value per pixel: interpolate instead of drawing steps
                j = Math.floor((a + b) / 2 - 0.5);
                m = (a + b) / 2 - 0.5 - j;
                out.push(at(env, j, n) * (1 - m) + at(env, j + 1, n) * m);
            } else {
                m = -200;
                for (j = Math.max(0, Math.floor(a)); j < Math.min(n, Math.ceil(b)); j++) { if (env[j] > m) { m = env[j]; } }
                out.push(m);
            }
        }
        return out.map(function (v, x) { return (at(out, x - 1, w) + 2 * v + at(out, x + 1, w)) / 4; });
    }
    function at(arr, i, n) { return arr[Math.max(0, Math.min(n - 1, i))]; }
    function percentile(env, p) {
        var s = env.slice().sort(function (a, b) { return a - b; });
        return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0;
    }
    function fit(canvas, w, h) {
        var dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
            canvas.style.width = w + "px";
            canvas.style.height = h + "px";
        }
        var c = canvas.getContext("2d");
        c.setTransform(dpr, 0, 0, dpr, 0, 0);
        c.clearRect(0, 0, w, h);
        return c;
    }
    // Mirrored around the middle; amp values are 0..1.
    function mirrored(c, amps, mid, half) {
        var x;
        c.beginPath();
        c.moveTo(0, mid);
        for (x = 0; x < amps.length; x++) { c.lineTo(x + 0.5, mid - Math.max(0.6, amps[x] * half)); }
        for (x = amps.length - 1; x >= 0; x--) { c.lineTo(x + 0.5, mid + Math.max(0.6, amps[x] * half)); }
        c.closePath();
    }
    function roundRect(c, x, y, w, h, r) {
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        c.beginPath();
        c.moveTo(x + r, y);
        c.arcTo(x + w, y, x + w, y + h, r);
        c.arcTo(x + w, y + h, x, y + h, r);
        c.arcTo(x, y + h, x, y, r);
        c.arcTo(x, y, x + w, y, r);
        c.closePath();
    }
    function cssVar(name, fb) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb;
    }
    window.CutLineWave = { columns: columns, percentile: percentile, fit: fit, mirrored: mirrored, roundRect: roundRect, cssVar: cssVar };
})();
