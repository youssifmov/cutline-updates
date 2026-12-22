/* CutLine - Cut preview (Cut tab)
 * Shows the result before anything is applied: kept parts as clips, removed parts as gaps.
 * Click a gap to keep it (or cut it again), click a clip to move the playhead, then Apply or Cancel.
 */
(function () {
    "use strict";
    var shared = window.AutoRazorShared;
    var W = window.CutLineWave;
    var card = document.getElementById("cutPreviewCard");
    var toggle = document.getElementById("previewToggle");
    if (!shared || !W || !card || !toggle) { return; }

    var STORE = "cutline_preview_on";
    var MAIN_H = 148, MAP_H = 30, MIN_VIEW = 1.5, START_VIEW = 16;
    toggle.checked = shared.safeGetStorage(STORE) !== "0";
    toggle.addEventListener("change", function () { shared.safeSetStorage(STORE, toggle.checked ? "1" : "0"); });

    var TXT = {
        en: {
            title: "Cut preview", apply: "Apply {n} cuts", cancel: "Cancel", reset: "Undo changes",
            hint: "Click a gap to keep it. Click a clip to move the playhead.",
            sCuts: "Cuts", sGone: "Removed", sLeft: "Left",
            cutOf: "Cut {i} of {n}", keep: "Keep this part", cut: "Cut it", prev: "Previous cut", next: "Next cut",
            zin: "Zoom in", zout: "Zoom out", none: "No cuts selected.", waiting: "Review the cuts, then press Apply."
        },
        ar: {
            title: "معاينة القص", apply: "نفّذ {n} قص", cancel: "إلغاء", reset: "رجّع تعديلاتي",
            hint: "اضغط على الجزء الفاضي عشان تسيبه. اضغط على كليب عشان المؤشر يروح له.",
            sCuts: "عدد القص", sGone: "هيتشال", sLeft: "هيفضل",
            cutOf: "قص {i} من {n}", keep: "سيب الجزء ده", cut: "قصّه", prev: "القص اللي قبله", next: "القص اللي بعده",
            zin: "قرّب", zout: "بعّد", none: "مفيش قص متحدد.", waiting: "راجع القص، وبعدين اضغط نفّذ."
        }
    };
    function tx(k, v) {
        var s = TXT[shared.getLang && shared.getLang() === "ar" ? "ar" : "en"][k];
        for (var x in v || {}) { s = s.split("{" + x + "}").join(String(v[x])); }
        return s;
    }
    function clock(t, dec) {
        t = Math.max(0, t);
        var p = Math.pow(10, dec || 0), r = Math.round(t * p) / p, m = Math.floor(r / 60), s = r - m * 60;
        return m + ":" + (s < 10 ? "0" : "") + s.toFixed(dec || 0);
    }

    var S = null; // active session

    function q(sel) { return card.querySelector(sel); }
    function seek(t) { shared.evalHost("AutoRazorHost.seekToSeconds(" + JSON.stringify(Math.max(0, t)) + ")").catch(function () {}); }

    function amps(v0, v1, w) {
        var n = S.env.length, span = S.re - S.rs;
        if (!n) { return []; }
        return W.columns(S.env, (v0 - S.rs) / span * n, (v1 - S.rs) / span * n, w).map(function (db) {
            return Math.pow(Math.max(0, Math.min(1, (db - S.lo) / (S.hi - S.lo))), 1.5);
        });
    }

    // Everything that stays, as [start, end] blocks
    function clips() {
        var out = [], cur = S.rs;
        S.segs.forEach(function (s) {
            if (!s.on) { return; }
            if (s.start - cur > 0.005) { out.push([cur, s.start]); }
            cur = Math.max(cur, s.end);
        });
        if (S.re - cur > 0.005) { out.push([cur, S.re]); }
        return out;
    }

    function paint(c, w, h, v0, v1, isMap) {
        var accent = (getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#388bfd");
        var px = function (t) { return (t - v0) / (v1 - v0) * w; };
        var a = amps(v0, v1, w), mid = h / 2, half = h / 2 - (isMap ? 3 : 14);
        // removed sound stays visible, only quiet
        W.mirrored(c, a, mid, half);
        c.fillStyle = "rgba(255,255,255,0.17)";
        c.fill();
        clips().forEach(function (b) {
            var x0 = px(b[0]), x1 = px(b[1]);
            if (x1 < 0 || x0 > w) { return; }
            var gap = isMap ? 0 : 0.75;
            c.save();
            W.roundRect(c, x0 + gap, 0, Math.max(1, x1 - x0 - gap * 2), h, isMap ? 1.5 : 6);
            c.clip();
            c.globalAlpha = isMap ? 0.22 : 0.16;
            c.fillStyle = accent;
            c.fillRect(0, 0, w, h);
            c.globalAlpha = 1;
            W.mirrored(c, a, mid, half);
            c.fillStyle = accent;
            c.fill();
            c.restore();
        });
    }

    function draw() {
        if (!S) { return; }
        var w = Math.max(50, Math.floor(S.stage.clientWidth)), h = MAIN_H;
        var c = W.fit(S.canvas, w, h);
        var px = function (t) { return (t - S.v0) / (S.v1 - S.v0) * w; };
        paint(c, w, h, S.v0, S.v1, false);
        if (!S.ripple) {
            S.segs.forEach(function (s) {
                if (!s.on) { return; }
                var a = px(s.start), b = px(s.end);
                c.fillStyle = "rgba(255,122,102,0.2)";
                c.fillRect(a, 0, b - a, h);
                c.fillStyle = "#ffffff";
                c.fillRect(a - 0.5, 0, 1, h);
                c.fillRect(b - 0.5, 0, 1, h);
            });
        }
        c.font = "600 10px " + getComputedStyle(document.body).fontFamily;
        c.textAlign = "center";
        c.textBaseline = "middle";
        S.segs.forEach(function (s, i) {
            var x0 = px(s.start), x1 = px(s.end), bw = x1 - x0;
            if (x1 < 0 || x0 > w) { return; }
            var isSel = i === S.sel, isHot = i === S.hover;
            if (!s.on) {
                W.roundRect(c, x0 + 1.5, 1, Math.max(2, bw - 3), h - 2, 5);
                c.strokeStyle = "#3fb950";
                c.setLineDash([4, 3]);
                c.lineWidth = 1;
                c.stroke();
                c.setLineDash([]);
            } else if (isHot || isSel) {
                W.roundRect(c, x0 + 1.5, 0, Math.max(2, bw - 3), h, 5);
                c.fillStyle = isHot ? "rgba(255,255,255,0.11)" : "rgba(255,255,255,0.06)";
                c.fill();
            }
            if (isSel) {
                W.roundRect(c, x0 + 1.5, 0.75, Math.max(2, bw - 3), h - 1.5, 5);
                c.strokeStyle = "rgba(255,255,255,0.8)";
                c.lineWidth = 1.25;
                c.stroke();
            }
            if (bw > 34 && s.on) {
                c.fillStyle = "rgba(255,255,255,0.6)";
                c.fillText("−" + (s.end - s.start).toFixed(1) + "s", (Math.max(0, x0) + Math.min(w, x1)) / 2, h - 9);
            }
        });
        q(".cp-t0").textContent = clock(S.v0, 1);
        q(".cp-t1").textContent = clock(S.v1, 1);

        // overview of the whole range, with the visible window
        var full = S.v1 - S.v0 >= S.re - S.rs - 0.01;
        S.map.parentNode.hidden = full;
        if (!full) {
            c = W.fit(S.map, w, MAP_H);
            paint(c, w, MAP_H, S.rs, S.re, true);
            var m0 = (S.v0 - S.rs) / (S.re - S.rs) * w, m1 = (S.v1 - S.rs) / (S.re - S.rs) * w;
            c.fillStyle = "rgba(8,9,12,0.62)";
            c.fillRect(0, 0, m0, MAP_H);
            c.fillRect(m1, 0, w - m1, MAP_H);
            W.roundRect(c, m0 + 0.75, 0.75, Math.max(5, m1 - m0 - 1.5), MAP_H - 1.5, 4);
            c.strokeStyle = "rgba(255,255,255,0.85)";
            c.lineWidth = 1.5;
            c.stroke();
        }
    }

    // The timeline as it will look after Apply
    function paintResult() {
        var box = q(".cp-result");
        if (!box) {
            var label = document.createElement("div");
            label.className = "cp-result-label";
            label.textContent = shared.getLang() === "ar" ? "شكل التايم لاين بعد التنفيذ" : "Timeline after Apply";
            box = document.createElement("div");
            box.className = "cp-result";
            box.dir = "ltr";
            var anchor = q(".cp-nav");
            anchor.parentNode.insertBefore(label, anchor);
            anchor.parentNode.insertBefore(box, anchor);
        }
        box.innerHTML = "";
        var add = function (a, b, gap) {
            if (b - a <= 0.005) { return; }
            var i = document.createElement("i");
            if (gap) { i.className = "gap"; }
            i.style.flexGrow = String((b - a) / (S.re - S.rs));
            box.appendChild(i);
        };
        var cur = S.rs;
        S.segs.forEach(function (s) {
            if (!s.on) { return; }
            add(cur, s.start, false);
            if (!S.ripple) { add(s.start, s.end, true); }
            cur = s.end;
        });
        add(cur, S.re, false);
    }

    function refresh() {
        var n = 0, gone = 0, changed = false;
        S.segs.forEach(function (s) { if (s.on) { n++; gone += s.end - s.start; } else { changed = true; } });
        q(".cp-n").textContent = n;
        q(".cp-gone").textContent = clock(gone);
        q(".cp-left").textContent = clock(S.ripple ? S.re - S.rs - gone : S.re - S.rs);
        paintResult();
        q(".cp-apply").textContent = tx("apply", { n: n });
        q(".cp-reset").hidden = !changed;
        var s = S.segs[S.sel];
        if (!s) { draw(); return; }
        q(".cp-which").textContent = tx("cutOf", { i: S.sel + 1, n: S.segs.length });
        q(".cp-when").textContent = clock(s.start, 1) + " – " + clock(s.end, 1);
        q(".cp-flip").textContent = tx(s.on ? "keep" : "cut");
        q(".cp-prev").disabled = S.sel === 0;
        q(".cp-next").disabled = S.sel === S.segs.length - 1;
        draw();
    }

    function setView(v0, len) {
        var span = S.re - S.rs;
        len = Math.max(Math.min(MIN_VIEW, span), Math.min(span, len));
        S.v0 = Math.max(S.rs, Math.min(S.re - len, v0));
        S.v1 = S.v0 + len;
    }
    function zoom(f, anchor) {
        var len = S.v1 - S.v0, t = anchor === undefined ? (S.v0 + S.v1) / 2 : anchor;
        setView(t - (t - S.v0) * f, len * f);
        draw();
    }
    function select(i) {
        S.sel = Math.max(0, Math.min(S.segs.length - 1, i));
        var s = S.segs[S.sel], len = S.v1 - S.v0;
        if (s.start < S.v0 || s.end > S.v1) { setView((s.start + s.end) / 2 - len / 2, len); }
        refresh();
        seek(Math.max(S.rs, s.start - 0.4));
    }
    function flip(i) { S.segs[i].on = !S.segs[i].on; S.sel = i; refresh(); }

    function close(result) {
        var r = S && S.resolve;
        S = null;
        card.hidden = true;
        card.innerHTML = "";
        if (r) { r(result); }
    }

    function wireStage() {
        var down = null;
        var tAt = function (ev) {
            var r = S.canvas.getBoundingClientRect();
            return S.v0 + (ev.clientX - r.left) / r.width * (S.v1 - S.v0);
        };
        var hit = function (t) {
            var tol = 3 / S.stage.clientWidth * (S.v1 - S.v0);
            for (var i = 0; i < S.segs.length; i++) { if (t >= S.segs[i].start - tol && t <= S.segs[i].end + tol) { return i; } }
            return -1;
        };
        S.canvas.addEventListener("pointerdown", function (ev) {
            down = { x: ev.clientX, v0: S.v0, moved: false };
            try { S.canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        });
        S.canvas.addEventListener("pointermove", function (ev) {
            if (down) {
                var dx = ev.clientX - down.x;
                if (Math.abs(dx) > 4) { down.moved = true; }
                if (down.moved) { setView(down.v0 - dx / S.stage.clientWidth * (S.v1 - S.v0), S.v1 - S.v0); draw(); }
                return;
            }
            var h = hit(tAt(ev));
            S.canvas.style.cursor = h >= 0 ? "pointer" : "default";
            if (h !== S.hover) { S.hover = h; draw(); }
        });
        S.canvas.addEventListener("pointerup", function (ev) {
            var d = down;
            down = null;
            if (!d || d.moved) { return; }
            var t = tAt(ev), h = hit(t);
            if (h >= 0) { flip(h); } else { seek(t); }
        });
        S.canvas.addEventListener("pointercancel", function () { down = null; });
        S.canvas.addEventListener("pointerleave", function () { if (S && S.hover !== -1) { S.hover = -1; draw(); } });
        S.stage.addEventListener("wheel", function (ev) {
            // Pinch / Alt zooms, sideways scrolls; plain vertical scroll stays with the panel.
            if (ev.ctrlKey || ev.altKey) {
                ev.preventDefault();
                zoom(Math.exp(ev.deltaY * 0.01), tAt(ev));
            } else if (Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
                ev.preventDefault();
                setView(S.v0 + ev.deltaX / S.stage.clientWidth * (S.v1 - S.v0), S.v1 - S.v0);
                draw();
            }
        }, { passive: false });

        var mapDrag = false;
        var mapTo = function (ev) {
            var r = S.map.getBoundingClientRect(), len = S.v1 - S.v0;
            setView(S.rs + (ev.clientX - r.left) / r.width * (S.re - S.rs) - len / 2, len);
            draw();
        };
        S.map.addEventListener("pointerdown", function (ev) {
            mapDrag = true;
            try { S.map.setPointerCapture(ev.pointerId); } catch (e) {}
            mapTo(ev);
        });
        S.map.addEventListener("pointermove", function (ev) { if (mapDrag) { mapTo(ev); } });
        S.map.addEventListener("pointerup", function () { mapDrag = false; });
        S.map.addEventListener("pointercancel", function () { mapDrag = false; });
    }

    function show(opts) {
        return new Promise(function (resolve) {
            if (S) { close(null); }
            var env = opts.envelope || [];
            S = {
                env: env, rs: Number(opts.rangeStart), re: Number(opts.rangeEnd), resolve: resolve, hover: -1, sel: 0,
                ripple: opts.cutMode === "ripple",
                segs: (opts.segments || []).map(function (s) { return { start: Number(s.start), end: Number(s.end), on: true }; })
            };
            if (!(S.re > S.rs)) { S.re = S.rs + 1; }
            S.lo = W.percentile(env, 0.1) + 1;
            S.hi = Math.max(S.lo + 12, W.percentile(env, 0.995) + 1);

            card.innerHTML =
                '<div class="cp-head"><span class="card-title">' + tx("title") + '</span>' +
                '<span class="cp-zoom"><button type="button" class="cp-ic cp-zout" title="' + tx("zout") + '" aria-label="' + tx("zout") + '">−</button>' +
                '<button type="button" class="cp-ic cp-zin" title="' + tx("zin") + '" aria-label="' + tx("zin") + '">+</button></span></div>' +
                '<div class="cp-stats"><div><b class="cp-n"></b><span>' + tx("sCuts") + '</span></div>' +
                '<div><b class="cp-gone"></b><span>' + tx("sGone") + '</span></div>' +
                '<div><b class="cp-left"></b><span>' + tx("sLeft") + '</span></div></div>' +
                '<div class="cp-stage" dir="ltr"><canvas></canvas></div>' +
                '<div class="cp-ruler" dir="ltr"><span class="cp-t0"></span><span class="cp-t1"></span></div>' +
                '<div class="cp-map" dir="ltr"><canvas></canvas></div>' +
                '<div class="cp-nav"><button type="button" class="cp-ic cp-prev" title="' + tx("prev") + '" aria-label="' + tx("prev") + '"></button>' +
                '<div class="cp-cur"><b class="cp-which"></b><span class="cp-when" dir="ltr"></span></div>' +
                '<button type="button" class="cp-ic cp-next" title="' + tx("next") + '" aria-label="' + tx("next") + '"></button>' +
                '<button type="button" class="btn-ghost cp-flip"></button></div>' +
                '<p class="cp-hint">' + tx("hint") + '</p>' +
                '<div class="cp-actions"><button type="button" class="btn-primary cp-apply"></button>' +
                '<button type="button" class="btn-ghost cp-cancel">' + tx("cancel") + '</button></div>' +
                '<button type="button" class="cp-reset" hidden>' + tx("reset") + '</button>';
            card.hidden = false;
            S.stage = q(".cp-stage");
            S.canvas = q(".cp-stage canvas");
            S.map = q(".cp-map canvas");
            setView(S.rs, S.re - S.rs); // start on the whole range, like the timeline
            if (!S.ripple) {
                var spans = card.querySelectorAll(".cp-stats span");
                spans[0].textContent = shared.getLang() === "ar" ? "فراغات" : "Silences";
                spans[1].textContent = shared.getLang() === "ar" ? "طول الفراغات" : "Silent time";
                spans[2].textContent = shared.getLang() === "ar" ? "الطول (مش بيتغير)" : "Length (unchanged)";
                q(".cp-hint").textContent = shared.getLang() === "ar"
                    ? "كت بس: مفيش حاجة هتتمسح دلوقتي. الأحمر فراغات هتتفصل، وتقدر تشيلها بعد الكت."
                    : "Cut only: nothing is removed yet. Red parts are silences that get split off; remove them after the cut.";
            }

            q(".cp-zin").addEventListener("click", function () { zoom(0.6); });
            q(".cp-zout").addEventListener("click", function () { zoom(1 / 0.6); });
            q(".cp-prev").addEventListener("click", function () { select(S.sel - 1); });
            q(".cp-next").addEventListener("click", function () { select(S.sel + 1); });
            q(".cp-flip").addEventListener("click", function () { flip(S.sel); });
            q(".cp-reset").addEventListener("click", function () { S.segs.forEach(function (s) { s.on = true; }); refresh(); });
            q(".cp-cancel").addEventListener("click", function () { close(null); });
            q(".cp-apply").addEventListener("click", function () {
                close(S.segs.filter(function (s) { return s.on; }).map(function (s, i) {
                    return { index: i + 1, start: s.start, end: s.end, duration: Math.round((s.end - s.start) * 10000) / 10000 };
                }));
            });
            wireStage();
            refresh();
            try { card.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {}
        });
    }

    window.addEventListener("resize", function () { if (S) { draw(); } });
    window.CutLinePreview = {
        isEnabled: function () { return Boolean(toggle.checked); },
        show: show,
        cancel: function () { if (S) { close(null); } },
        waitingText: function () { return tx("waiting"); },
        noneText: function () { return tx("none"); }
    };
})();
