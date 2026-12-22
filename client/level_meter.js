/* CutLine - Voice Level Meter (Cut tab)
 * Measures the In/Out range, draws its loudness envelope and lets the user drag two lines:
 *   My voice (reference) and Ignore below (everything quieter is cut).
 * Exposes window.CutLineLevels.getPayload() for the Cut run.
 */
(function () {
    "use strict";
    var shared = window.AutoRazorShared;
    var mount = document.getElementById("levelMeter");
    if (!shared || !mount) { return; }
    var fs = require("fs");
    var path = require("path");

    var STORE_KEY = "cutline_level_meter_v1";
    var W = window.CutLineWave;
    var DB_MIN = -60, DB_MAX = 0;
    var VIEW_MAX = -6, STAGE_H = 150; // the canvas shows DB_MIN..VIEW_MAX, where speech lives
    var MIN_GAP = 6; // dB: below this the two levels are not clearly different, so no cutting inside a wave

    var TXT = {
        en: {
            title: "Voice levels", auto: "Auto", manual: "Manual", measure: "Whole range", sampMain: "Sample my voice", sampIgn: "Sample what to cut",
            sampMainTip: "Select a clip (1-2 s) of YOUR voice on the timeline, then press", sampIgnTip: "Select a clip of the part you want removed (prompter/background), then press", adopted: "Done: voice {v} dB. Anything quieter than {i} dB is ignored.", minGapNote: "Lines stay at least {g} dB apart: without a clear difference the wave is kept whole.", tooClose: "That sound is almost as loud as your voice: cutting by volume alone may clip your words.", ignSet: "Ignore level set just above that sound",
            measuring: "Measuring…", myVoice: "My voice", ignore: "Ignore below", ignoreShort: "Ignore",
            hint: "Nothing measured yet. Sample your voice, or set In/Out and press Whole range.",
            kept: "Keeps ≈ {p}% of the range", gap: "{d} dB between them",
            autoNote: "Auto level: {v} dB", noRange: "Set In/Out points first.",
            fail: "Measure failed: ", cut: "cut", keep: "kept", dB: "dB",
            qAuto: "Automatic level. If the prompter stays in: select 2-5 s of your voice on the timeline, then press.",
            qOn: "Using your voice sample. Anything quieter than {i} dB is cut.", qReset: "Back to auto",
            needSel: "Select a clip of your voice on the timeline first (2-5 s).", needSelIgn: "Select the part to cut on the timeline first.",
            tooLong: "That clip is {s} s long. Razor out 2-5 s that is only your voice and select that.",
            autoTip: "Auto picks the cut level for you", manualTip: "Your Ignore-below level is used for cutting"
        },
        ar: {
            title: "مستويات الصوت", auto: "تلقائي", manual: "يدوي", measure: "المدى كله", sampMain: "عيّن صوتي", sampIgn: "عيّن اللي يتقص",
            sampMainTip: "حدد كليب (ثانية أو اتنين) من صوتك على التايم لاين، وبعدين اضغط", sampIgnTip: "حدد كليب من الجزء اللي عايز يتقص (الملقّن/الخلفية)، وبعدين اضغط", adopted: "تم: صوتك \u2066{v} dB\u2069. أي حاجة أهدى من \u2066{i} dB\u2069 هتتجاهل.", minGapNote: "الخطين بيفضلوا بعيد \u2066{g} dB\u2069 على الأقل: من غير فرق واضح الموجة بتفضل كاملة.", tooClose: "الصوت ده قريب جداً من صوتك في الارتفاع، والقص بالحجم لوحده ممكن ياكل من كلامك.", ignSet: "مستوى التجاهل اتحط فوق الصوت ده على طول",
            measuring: "جاري القياس…", myVoice: "صوتي", ignore: "تجاهل اللي تحت", ignoreShort: "تجاهل",
            hint: "لسه مفيش قياس. عيّن صوتك، أو حدد In/Out واضغط «المدى كله».",
            kept: "هيفضل ≈ {p}% من المدى", gap: "\u2066{d} dB\u2069 بينهم",
            autoNote: "المستوى التلقائي: {v} dB", noRange: "حدد نقطتي In/Out الأول.",
            fail: "فشل القياس: ", cut: "يتقص", keep: "يفضل", dB: "dB",
            qAuto: "المستوى تلقائي. لو الملقّن لسه بيفضل: حدد من 2 لـ 5 ثواني من صوتك على التايم لاين واضغط.",
            qOn: "شغال على عينة صوتك. أي حاجة أهدى من \u2066{i} dB\u2069 هتتقص.", qReset: "رجّع تلقائي",
            needSel: "حدد كليب من صوتك على التايم لاين الأول (من 2 لـ 5 ثواني).", needSelIgn: "حدد الجزء اللي يتقص على التايم لاين الأول.",
            tooLong: "الكليب ده {s} ثانية. قص منه من 2 لـ 5 ثواني صوتك بس وحددهم.",
            autoTip: "البلاجن بيختار مستوى القص لوحده", manualTip: "هيتقص على أساس مستوى «تجاهل اللي تحت»"
        }
    };
    function tx(key, vars) {
        var lang = (shared.getLang && shared.getLang() === "ar") ? "ar" : "en";
        var s = (TXT[lang][key] !== undefined) ? TXT[lang][key] : TXT.en[key];
        if (vars) { for (var k in vars) { s = s.split("{" + k + "}").join(String(vars[k])); } }
        return s;
    }

    var state = { mode: "auto", mainDb: -20, ignoreDb: -35, stats: null, env: null, busy: false };
    try {
        var saved = JSON.parse(shared.safeGetStorage(STORE_KEY) || "{}");
        if (saved && typeof saved === "object") {
            if (saved.mode === "manual") { state.mode = "manual"; }
            if ((typeof saved.mainDb === "number" && isFinite(saved.mainDb))) { state.mainDb = clampDb(saved.mainDb); }
            if ((typeof saved.ignoreDb === "number" && isFinite(saved.ignoreDb))) { state.ignoreDb = clampDb(saved.ignoreDb); }
            state.sampled = !!saved.sampled;
        }
    } catch (e) {}

    function enforceGap() { if (state.ignoreDb > state.mainDb - MIN_GAP) { state.ignoreDb = clampDb(state.mainDb - MIN_GAP); } }
    function clampDb(v) { return Math.max(DB_MIN, Math.min(DB_MAX, Math.round(Number(v) * 10) / 10)); }
    enforceGap();
    function persist() {
        shared.safeSetStorage(STORE_KEY, JSON.stringify({ mode: state.mode, mainDb: state.mainDb, ignoreDb: state.ignoreDb, sampled: !!state.sampled }));
    }

    mount.innerHTML =
        '<div class="lm-head">' +
        '  <span class="lm-title" id="lmTitle"></span>' +
        '  <div class="lm-seg" role="radiogroup">' +
        '    <button type="button" class="lm-seg-btn" id="lmModeAuto"></button>' +
        '    <button type="button" class="lm-seg-btn" id="lmModeManual"></button>' +
        '  </div>' +
        '</div>' +
        '<div class="lm-stage" id="lmStage">' +
        '  <canvas id="lmCanvas" height="150"></canvas>' +
        '  <div class="lm-empty" id="lmEmpty"></div>' +
        '</div>' +
        '<div class="lm-actions">' +
        '  <button type="button" class="btn-ghost lm-act lm-act-main" id="lmSampMain"></button>' +
        '  <button type="button" class="btn-ghost lm-act lm-act-ign" id="lmSampIgn"></button>' +
        '  <button type="button" class="btn-ghost lm-act" id="lmMeasure"></button>' +
        '</div>' +
        '<div class="lm-nums">' +
        '  <label class="lm-cell"><span class="lm-dot lm-dot-main"></span><span class="lm-label" id="lmLblMain"></span>' +
        '    <input type="number" class="num-input lm-num" id="lmMainNum" min="-60" max="0" step="0.5" dir="ltr" /></label>' +
        '  <label class="lm-cell"><span class="lm-dot lm-dot-ign"></span><span class="lm-label" id="lmLblIgn"></span>' +
        '    <input type="number" class="num-input lm-num" id="lmIgnNum" min="-60" max="0" step="0.5" dir="ltr" /></label>' +
        '</div>' +
        '<div class="lm-foot"><span id="lmKept"></span><span id="lmGap"></span></div>' +
        '<div class="lm-note" id="lmNote"></div>';

    var el = {
        title: document.getElementById("lmTitle"),
        modeAuto: document.getElementById("lmModeAuto"),
        modeManual: document.getElementById("lmModeManual"),
        stage: document.getElementById("lmStage"),
        canvas: document.getElementById("lmCanvas"),
        empty: document.getElementById("lmEmpty"),
        measure: document.getElementById("lmMeasure"),
        sampMain: document.getElementById("lmSampMain"),
        sampIgn: document.getElementById("lmSampIgn"),
        lblMain: document.getElementById("lmLblMain"),
        lblIgn: document.getElementById("lmLblIgn"),
        mainNum: document.getElementById("lmMainNum"),
        ignNum: document.getElementById("lmIgnNum"),
        kept: document.getElementById("lmKept"),
        gap: document.getElementById("lmGap"),
        note: document.getElementById("lmNote")
    };
    var ctx2d = el.canvas.getContext("2d");
    // The one-button version, always visible in the card.
    var quick = {
        box: document.getElementById("voiceQuick"), btn: document.getElementById("vqSample"),
        reset: document.getElementById("vqReset"), text: document.getElementById("vqText")
    };

    function effectiveThreshold() {
        if (state.mode === "manual") { return state.ignoreDb; }
        return state.stats ? state.stats.autoDb : null;
    }
    function dbToY(db, h) { return (1 - (Math.max(DB_MIN, Math.min(VIEW_MAX, db)) - DB_MIN) / (VIEW_MAX - DB_MIN)) * h; }
    function yToDb(y, h) { return clampDb(VIEW_MAX - (y / h) * (VIEW_MAX - DB_MIN)); }
    function draw() {
        var w = Math.max(50, Math.floor(el.stage.clientWidth || 300)), h = STAGE_H;
        var c = W.fit(el.canvas, w, h);
        var thr = effectiveThreshold();
        var accent = W.cssVar("--accent", "#388bfd");
        var yM = dbToY(state.mainDb, h), yI = dbToY(state.ignoreDb, h);
        var manual = state.mode === "manual", x;
        c.font = "600 10px " + getComputedStyle(document.body).fontFamily;
        c.textBaseline = "middle";
        c.textAlign = "left";

        c.direction = "ltr";
        if (!state.env) { return; } // the hint has the stage to itself
        if (state.env.length) {
            var cols = W.columns(state.env, 0, state.env.length, w);
            c.beginPath();
            c.moveTo(0, h);
            for (x = 0; x < w; x++) { c.lineTo(x + 0.5, Math.min(h - 1, dbToY(cols[x], h))); }
            c.lineTo(w, h);
            c.closePath();
            c.fillStyle = "rgba(255,255,255,0.15)";
            c.fill();
            // what rises above the level is what stays: colour the whole column, base included
            c.save();
            c.clip();
            c.fillStyle = accent;
            for (x = 0; x < w; x++) { if (thr === null || cols[x] >= thr) { c.fillRect(x, 0, 1.2, h); } }
            c.restore();
        }

        c.fillStyle = "rgba(255,255,255,0.32)";
        for (var g = -50; g <= -10; g += 20) { c.fillText("\u2212" + -g, 6, dbToY(g, h)); }

        if (!manual && thr !== null) { level(c, dbToY(thr, h), w, "rgba(255,255,255,0.7)", tx("auto") + " " + signed(thr)); return; }
        level(c, yM, w, "#3fb950", tx("myVoice") + " " + signed(state.mainDb));
        level(c, yI, w, "#f85149", tx("ignore") + " " + signed(state.ignoreDb));
    }
    function signed(v) { return "\u2066" + (v < 0 ? "\u2212" : "") + Math.abs(Math.round(v)) + "\u2069"; }
    function level(c, y, w, color, label) {
        y = Math.round(y) + 0.5;
        c.strokeStyle = color;
        c.lineWidth = 1.25;
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
        var tw = c.measureText(label).width + 16, ly = Math.max(11, Math.min(STAGE_H - 11, y));
        W.roundRect(c, w - tw - 8, ly - 9, tw, 18, 9);
        c.fillStyle = color;
        c.fill();
        c.fillStyle = "#0b0d11";
        c.fillText(label, w - tw, ly + 0.5);
    }

    function render() {
        el.title.textContent = tx("title");
        el.modeAuto.textContent = tx("auto");
        el.modeManual.textContent = tx("manual");
        el.modeAuto.classList.toggle("active", state.mode === "auto");
        el.modeManual.classList.toggle("active", state.mode === "manual");
        el.modeAuto.title = tx("autoTip");
        el.modeManual.title = tx("manualTip");
        el.measure.textContent = state.busy ? tx("measuring") : tx("measure");
        el.measure.disabled = state.busy;
        el.sampMain.textContent = tx("sampMain");
        el.sampIgn.textContent = tx("sampIgn");
        el.sampMain.title = tx("sampMainTip");
        el.sampIgn.title = tx("sampIgnTip");
        el.sampMain.disabled = state.busy;
        el.sampIgn.disabled = state.busy;
        el.lblMain.textContent = tx("myVoice");
        el.lblIgn.textContent = tx("ignoreShort");
        el.empty.textContent = tx("hint");
        el.empty.hidden = Boolean(state.env);
        if (document.activeElement !== el.mainNum) { el.mainNum.value = state.mainDb.toFixed(1); }
        if (document.activeElement !== el.ignNum) { el.ignNum.value = state.ignoreDb.toFixed(1); }
        el.ignNum.classList.toggle("lm-dim", state.mode === "auto");

        var thr = effectiveThreshold();
        if (state.env && state.env.length && thr !== null) {
            var keptN = 0;
            for (var i = 0; i < state.env.length; i++) { if (state.env[i] >= thr) { keptN++; } }
            el.kept.textContent = tx("kept", { p: Math.round(100 * keptN / state.env.length) });
        } else {
            el.kept.textContent = "";
        }
        el.gap.textContent = tx("gap", { d: Math.max(0, (state.mainDb - state.ignoreDb)).toFixed(1) });
        el.note.classList.remove("lm-err");
        el.note.textContent = (state.mode === "auto" && state.stats) ? tx("autoNote", { v: state.stats.autoDb }) : tx("minGapNote", { g: MIN_GAP });
        if (quick.btn) {
            var on = state.mode === "manual";
            quick.btn.textContent = state.busy ? tx("measuring") : tx("sampMain");
            quick.btn.disabled = state.busy;
            quick.reset.textContent = tx("qReset");
            quick.reset.hidden = !on;
            quick.text.textContent = on ? tx("qOn", { i: state.ignoreDb }) : tx("qAuto");
            quick.text.classList.remove("lm-err");
            quick.box.classList.toggle("vq-on", on);
        }
        draw();
    }

    function setMode(m) { state.mode = m; persist(); render(); }
    function setMain(v) {
        state.mainDb = clampDb(v);
        enforceGap();
        persist(); render();
    }
    function setIgnore(v, fromUser) {
        state.ignoreDb = clampDb(Math.min(v, state.mainDb - MIN_GAP));
        if (fromUser && state.mode !== "manual") { state.mode = "manual"; }
        persist(); render();
    }

    el.modeAuto.addEventListener("click", function () { setMode("auto"); });
    el.modeManual.addEventListener("click", function () { setMode("manual"); });
    el.mainNum.addEventListener("input", function () { var v = parseFloat(el.mainNum.value); if (isFinite(v)) { setMain(v); } });
    el.ignNum.addEventListener("input", function () { var v = parseFloat(el.ignNum.value); if (isFinite(v)) { setIgnore(v, true); } });
    el.mainNum.addEventListener("blur", render);
    el.ignNum.addEventListener("blur", render);

    // dragging the two lines on the canvas
    var dragging = null;
    function pointerY(ev) {
        var r = el.canvas.getBoundingClientRect();
        return ev.clientY - r.top;
    }
    el.canvas.addEventListener("pointerdown", function (ev) {
        var y = pointerY(ev), h = el.canvas.clientHeight || STAGE_H;
        var dm = Math.abs(y - dbToY(state.mainDb, h)), di = Math.abs(y - dbToY(state.ignoreDb, h));
        dragging = (di <= dm) ? "ign" : "main";
        try { el.canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        var db = yToDb(y, h);
        if (dragging === "main") { setMain(db); } else { setIgnore(db, true); }
    });
    el.canvas.addEventListener("pointermove", function (ev) {
        if (!dragging) {
            var yy = pointerY(ev), hh = el.canvas.clientHeight || STAGE_H;
            var near = Math.min(Math.abs(yy - dbToY(state.mainDb, hh)), Math.abs(yy - dbToY(state.ignoreDb, hh))) < 10;
            el.canvas.style.cursor = near ? "ns-resize" : "default";
            return;
        }
        var db = yToDb(pointerY(ev), el.canvas.clientHeight || STAGE_H);
        if (dragging === "main") { setMain(db); } else { setIgnore(db, true); }
    });
    function endDrag() { dragging = null; }
    el.canvas.addEventListener("pointerup", endDrag);
    el.canvas.addEventListener("pointercancel", endDrag);

    function showNote(msg, isErr) {
        el.note.textContent = msg;
        el.note.classList.toggle("lm-err", Boolean(isErr));
        if (quick.text && isErr) { quick.text.textContent = msg; quick.text.classList.add("lm-err"); }
    }

    function measureRange(kind) {
        kind = kind || "all";
        if (state.busy) { return; }
        state.busy = true; render();
        var tmpFile = null;
        var pendingWarn = "";
        var trackSel = document.getElementById("audioTrackSelect");
        var trk = trackSel && trackSel.value ? trackSel.value : "all";
        var wantSelection = (kind === "main" || kind === "ign");
        var getCtx = function () {
            return shared.evalHost("AutoRazorHost.inspectSequenceContext(" + JSON.stringify("inout") + "," + JSON.stringify(trk) + ")");
        };
        (wantSelection
            ? shared.evalHost("AutoRazorHost.inspectSelectionContext()").then(function (sel) {
                // Never fall back to In/Out here: a sample of the whole range would mix in the prompter.
                if (!sel || !sel.ok) {
                    throw new Error(sel && !sel.noSelection && sel.error ? sel.error : tx(kind === "main" ? "needSel" : "needSelIgn"));
                }
                var len = Number(sel.rangeEnd) - Number(sel.rangeStart);
                if (kind === "main" && len > 15) { throw new Error(tx("tooLong", { s: Math.round(len) })); }
                return sel;
            })
            : getCtx())
            .then(function (ctx) {
                if (!ctx || !ctx.ok) { throw new Error((ctx && ctx.error) || tx("noRange")); }
                if (!ctx.slices || !ctx.slices.length) { throw new Error(ctx.warning || tx("noRange")); }
                var dir = shared.resolveNonCTempDir(ctx.projectDir || "", ctx.slices);
                tmpFile = path.join(dir, "_cutline_measure_" + Date.now() + ".json");
                fs.writeFileSync(tmpFile, JSON.stringify({ action: "measure", slices: ctx.slices }), "utf8");
                return shared.runPythonBridge(["--request-file", tmpFile], null, null);
            })
            .then(function (res) {
                if (!res || !res.ok) { throw new Error((res && res.error) || "unknown"); }
                state.env = res.envelope;
                var warn = "";
                if (kind === "main") {
                    state.stats = res;
                    state.mainDb = clampDb(res.voiceDb);
                    // adopt the sample: ignore everything quieter than the quietest part of it
                    var low = (typeof res.speechLowDb === "number" && isFinite(res.speechLowDb)) ? res.speechLowDb : res.autoDb;
                    state.ignoreDb = clampDb(Math.min(low - 3, state.mainDb - MIN_GAP));
                    state.mode = "manual";
                    state.sampled = true;
                    warn = tx("adopted", { v: state.mainDb, i: state.ignoreDb });
                } else if (kind === "ign") {
                    // everything in this sample must fall under the ignore line: put it just above its loudest part
                    var target = clampDb(res.loudDb + 2);
                    state.ignoreDb = clampDb(Math.min(target, state.mainDb - MIN_GAP));
                    state.mode = "manual";
                    warn = (target > state.mainDb - MIN_GAP) ? tx("tooClose") : tx("ignSet");
                } else {
                    state.stats = res;
                    state.mainDb = clampDb(res.voiceDb);
                    if (state.mode === "auto" || state.ignoreDb > state.mainDb - MIN_GAP) {
                        state.ignoreDb = clampDb(Math.min(res.autoDb, state.mainDb - MIN_GAP));
                    }
                }
                pendingWarn = warn;
                persist();
                el.note.classList.remove("lm-err");
            })
            .catch(function (err) {
                showNote(err && err.message ? err.message : tx("fail") + String(err), true);
            })
            .then(function () {
                state.busy = false;
                if (tmpFile && shared.unlinkTempFilesSafe) { shared.unlinkTempFilesSafe([tmpFile]); }
                var keepErr = el.note.classList.contains("lm-err") ? el.note.textContent : null;
                render();
                if (keepErr) { showNote(keepErr, true); }
                else if (pendingWarn) { showNote(pendingWarn, pendingWarn === tx("tooClose")); }
            });
    }
    el.measure.addEventListener("click", function () { measureRange("all"); });
    el.sampMain.addEventListener("click", function () { measureRange("main"); });
    el.sampIgn.addEventListener("click", function () { measureRange("ign"); });

    if (quick.btn) {
        quick.btn.addEventListener("click", function () { measureRange("main"); });
        quick.reset.addEventListener("click", function () { setMode("auto"); });
    }

    var detEl = mount.closest ? mount.closest("details") : null;
    if (detEl) { detEl.addEventListener("toggle", function () { setTimeout(render, 0); }); }
    if (shared.onLangChange) { shared.onLangChange(function () { render(); }); }
    window.addEventListener("resize", function () { draw(); });
    window.CutLineLevels = {
        getPayload: function () {
            return {
                ignoreBelowDb: state.mode === "manual" ? state.ignoreDb : null,
                voiceDb: state.mainDb,
                voiceSampled: !!state.sampled
            };
        }
    };
    render();
})();
