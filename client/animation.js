/**
 * CutLine Animation & Custom Graphs (standalone) — supports After Effects & Premiere Pro,
 * collapsible controls, live motion preview, manual IN/OUT toggles, and saved bezier curves.
 */
(function () {
    "use strict";

    var shared = window.AutoRazorShared;
    if (!shared) { return; }

    var fs = require("fs");
    var path = require("path");

    function $(id) { return document.getElementById(id); }
    var hostBadge = $("animHostBadge");
    var liveStage = $("animLiveStage");
    var previewTarget = $("animPreviewTarget");
    var replayBtn = $("animReplayBtn");
    var presetGrid = $("animPresetGrid");
    var dirRow = $("animDirRow");
    var byRow = $("animByRow");
    var pproNote = $("animPproModeNote");
    var enableInCheck = $("animEnableIn");
    var inDurInput = $("animDuration");
    var enableOutCheck = $("animEnableOut");
    var outDurInput = $("animOutDuration");
    var staggerRow = $("animStaggerRow");
    var stagInput = $("animStagger");
    var stagVal = $("animStaggerVal");
    var graphSvg = $("animGraphSvg");
    var line1 = $("graphLine1");
    var line2 = $("graphLine2");
    var curvePath = $("graphCurvePath");
    var speedArea = $("graphSpeedArea");
    var refLine = $("graphRefLine");
    var knob1 = $("graphP1");
    var knob2 = $("graphP2");
    var easeReadout = $("animEaseReadout");
    var outInfRange = $("aeOutInfRange");
    var inInfRange = $("aeInInfRange");
    var startOpInput = $("animStartOpacity");
    var travelPxInput = $("animTravelPx");
    var startScaleInput = $("animStartScale");
    var blurAmtInput = $("animBlurAmt");
    var wordDelayInput = $("animWordDelay");
    var graphNameInput = $("animGraphNameInput");
    var saveGraphBtn = $("animSaveGraphBtn");
    var savedGraphsEl = $("animSavedGraphsList");
    var applySelBtn = $("animApplySelBtn");
    var applyAllBtn = $("animApplyAllBtn");
    var statusEl = $("animStatus");
    if (!applySelBtn) { return; }

    var K = {
        by: "autorazor_anim_by",
        preset: "autorazor_anim_preset",
        dir: "autorazor_anim_dir",
        enIn: "autorazor_anim_en_in",
        enOut: "autorazor_anim_en_out",
        inDur: "autorazor_anim_dur",
        outDur: "autorazor_anim_out_dur",
        stag: "autorazor_anim_stag",
        bezier: "autorazor_anim_bezier"
    };

    var currentPreset = shared.safeGetStorage(K.preset) || "pop";
    var bezier = [0.22, 1.0, 0.36, 1.0];
    var savedGraphsCache = null;
    var busy = false;
    var previewTimer = null;
    var typeInterval = null;
    var lastStatus = { key: "animReady", vars: null, kind: "", raw: "" };

    function tr(key, vars) { return shared.t(key, vars); }

    function setStatus(key, vars, kind, raw) {
        lastStatus = { key: key, vars: vars, kind: kind || "", raw: raw || "" };
        renderStatus();
    }

    function renderStatus() {
        if (!statusEl) { return; }
        statusEl.textContent = lastStatus.raw ? lastStatus.raw : tr(lastStatus.key, lastStatus.vars);
        statusEl.className = "status-box" + (lastStatus.kind ? " status-" + lastStatus.kind : "");
    }

    function getRadioVal(name, fallback) {
        var radios = document.getElementsByName(name);
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) { return radios[i].value; }
        }
        return fallback;
    }

    function setRadioVal(name, val) {
        var radios = document.getElementsByName(name);
        for (var i = 0; i < radios.length; i++) {
            radios[i].checked = (radios[i].value === val);
        }
    }

    // ---- AE-Style Value & Speed SVG Graph Mapping (viewBox 156x124: x 22..144, y 106..18) ----
    function bxToSvg(x) { return 22 + x * 122; }
    function byToSvg(y) { return 106 - y * 88; }
    function svgToBx(px) { return Math.max(0.04, Math.min(0.96, Math.round(((px - 22) / 122) * 100) / 100)); }
    function svgToBy(py) { return Math.max(-0.20, Math.min(1.45, Math.round(((106 - py) / 88) * 100) / 100)); }

    // Speed graph: value 0 sits at SPD_ZERO; each unit of speed is SPD_K pixels
    var SPD_ZERO = 92, SPD_K = 13;
    function spdToSvg(v) { return Math.max(8, Math.min(118, SPD_ZERO - v * SPD_K)); }
    function placeHandle(knob, line, anchorX, hx, hy) {
        if (knob) { knob.style.display = ""; knob.setAttribute("cx", hx.toFixed(1)); knob.setAttribute("cy", hy.toFixed(1)); }
        if (line) {
            line.style.display = "";
            line.setAttribute("x1", String(anchorX)); line.setAttribute("y1", hy.toFixed(1));
            line.setAttribute("x2", hx.toFixed(1)); line.setAttribute("y2", hy.toFixed(1));
        }
    }

    function renderBezierGraph() {
        if (!graphSvg) { return; }
        var mode = getRadioVal("animGraphMode", "value");
        var x1 = bxToSvg(bezier[0]);
        var y1 = Math.max(6, Math.min(118, byToSvg(bezier[1])));
        var x2 = bxToSvg(bezier[2]);
        var y2 = Math.max(6, Math.min(118, byToSvg(bezier[3])));

        var outInf = Math.max(10, Math.min(95, Math.round(bezier[0] * 100)));
        var inInf = Math.max(10, Math.min(95, Math.round((1 - bezier[2]) * 100)));
        if (outInfRange && document.activeElement !== outInfRange) { outInfRange.value = String(outInf); }
        if (inInfRange && document.activeElement !== inInfRange) { inInfRange.value = String(inInf); }
        if (easeReadout) { easeReadout.textContent = "Out " + outInf + "% · In " + inInf + "%"; }

        var unit = document.getElementById("aeSpeedUnit");
        if (graphSvg) { graphSvg.classList.toggle("speed-mode", mode === "speed"); }
        if (unit) { unit.textContent = ""; }
        var topLbl = document.getElementById("aeAxisTopLbl");
        var midLbl = document.getElementById("aeAxisMidLbl");
        if (topLbl) { topLbl.textContent = mode === "speed" ? "" : "100"; }
        if (midLbl) { midLbl.textContent = mode === "speed" ? "" : "50"; }
        if (mode === "speed") {
            if (refLine) { refLine.style.display = ""; refLine.setAttribute("y1", String(SPD_ZERO)); refLine.setAttribute("y2", String(SPD_ZERO)); }
            var d = "", peak = 0, dur = parseFloat(inDurInput ? inDurInput.value : "1") || 1;
            for (var s = 0; s <= 100; s++) {
                var t = Math.max(0.001, Math.min(0.999, s / 100)), mt = 1 - t;
                var x = 3 * mt * mt * t * bezier[0] + 3 * mt * t * t * bezier[2] + t * t * t;
                var dx = 3 * mt * mt * bezier[0] + 6 * mt * t * (bezier[2] - bezier[0]) + 3 * t * t * (1 - bezier[2]);
                var dy = 3 * mt * mt * bezier[1] + 6 * mt * t * (bezier[3] - bezier[1]) + 3 * t * t * (1 - bezier[3]);
                var v = dy / Math.max(0.001, dx);
                peak = Math.max(peak, Math.abs(v));
                d += (s ? " L " : "M ") + (22 + x * 122).toFixed(1) + " " + spdToSvg(v).toFixed(1);
            }
            if (curvePath) { curvePath.setAttribute("d", d); }
            if (speedArea) { speedArea.setAttribute("d", ""); }
            var s1 = spdToSvg(bezier[1] / Math.max(0.04, bezier[0]));
            var s2 = spdToSvg((1 - bezier[3]) / Math.max(0.04, 1 - bezier[2]));
            placeHandle(knob1, line1, 22, x1, s1);
            placeHandle(knob2, line2, 144, x2, s2);
            if (unit) { unit.textContent = Math.round(peak * 100 / dur) + " %/sec"; }
            return;
        }
        if (refLine) { refLine.style.display = ""; }

        if (knob1) { knob1.style.display = ""; knob1.setAttribute("cx", x1.toFixed(1)); knob1.setAttribute("cy", y1.toFixed(1)); }
        if (knob2) { knob2.style.display = ""; knob2.setAttribute("cx", x2.toFixed(1)); knob2.setAttribute("cy", y2.toFixed(1)); }
        if (line1) { line1.style.display = ""; line1.setAttribute("x1", "22"); line1.setAttribute("y1", "106"); line1.setAttribute("x2", x1.toFixed(1)); line1.setAttribute("y2", y1.toFixed(1)); }
        if (line2) { line2.style.display = ""; line2.setAttribute("x1", "144"); line2.setAttribute("y1", "18"); line2.setAttribute("x2", x2.toFixed(1)); line2.setAttribute("y2", y2.toFixed(1)); }
        if (refLine) { refLine.setAttribute("y1", "106"); refLine.setAttribute("y2", "18"); }
        if (speedArea) { speedArea.setAttribute("d", ""); }
        if (curvePath) {
            curvePath.setAttribute(
                "d",
                "M 22 106 C " + x1.toFixed(1) + " " + y1.toFixed(1) + ", " + x2.toFixed(1) + " " + y2.toFixed(1) + ", 144 18"
            );
        }
    }

    function wireKnobDrag(knobEl, isFirst) {
        if (!knobEl || !graphSvg) { return; }
        var dragging = false;
        function updateFromEvent(ev) {
            var rect = graphSvg.getBoundingClientRect();
            var scaleX = 156 / Math.max(1, rect.width);
            var scaleY = 124 / Math.max(1, rect.height);
            var px = (ev.clientX - rect.left) * scaleX;
            var py = (ev.clientY - rect.top) * scaleY;
            if (getRadioVal("animGraphMode", "value") === "speed") {
                var hx = svgToBx(px), v = (SPD_ZERO - Math.max(8, Math.min(118, py))) / SPD_K;
                var clampY = function (y) { return Math.round(Math.max(-0.20, Math.min(1.45, y)) * 100) / 100; };
                if (isFirst) { bezier[0] = hx; bezier[1] = clampY(v * hx); }
                else { bezier[2] = hx; bezier[3] = clampY(1 - v * (1 - hx)); }
            } else if (isFirst) {
                bezier[0] = svgToBx(px);
                bezier[1] = svgToBy(py);
            } else {
                bezier[2] = svgToBx(px);
                bezier[3] = svgToBy(py);
            }
            shared.safeSetStorage(K.bezier, bezier.join(","));
            renderBezierGraph();
        }
        knobEl.addEventListener("mousedown", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            dragging = true;
        });
        window.addEventListener("mousemove", function (ev) {
            if (!dragging) { return; }
            updateFromEvent(ev);
        });
        window.addEventListener("mouseup", function () {
            if (!dragging) { return; }
            dragging = false;
            playLivePreview();
        });
    }

    // ---- Saved Custom Graphs (saved_graphs.json in CutLine data dir) ----
    function savedGraphsPath() {
        var dir = shared.getDataDir();
        return dir ? path.join(dir, "saved_graphs.json") : "";
    }

    function loadSavedGraphs() {
        if (savedGraphsCache) { return savedGraphsCache; }
        savedGraphsCache = [];
        var fp = savedGraphsPath();
        try {
            if (fp && fs.existsSync(fp)) {
                var parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (Array.isArray(parsed)) { savedGraphsCache = parsed; }
            }
        } catch (eSg) {}
        return savedGraphsCache;
    }

    function persistSavedGraphs() {
        var fp = savedGraphsPath();
        if (!fp || !savedGraphsCache) { return; }
        try { fs.writeFileSync(fp, JSON.stringify(savedGraphsCache, null, 2), "utf8"); } catch (eWg) {}
    }

    function renderSavedGraphs() {
        if (!savedGraphsEl) { return; }
        var list = loadSavedGraphs();
        savedGraphsEl.innerHTML = "";
        if (!list.length) {
            var note = document.createElement("span");
            note.className = "ai-note";
            note.textContent = tr("animSavedGraphsEmpty");
            savedGraphsEl.appendChild(note);
            return;
        }
        for (var i = 0; i < list.length; i++) {
            (function (idx) {
                var item = list[idx];
                var chip = document.createElement("span");
                chip.className = "saved-graph-chip";
                var lbl = document.createElement("span");
                lbl.textContent = item.name;
                lbl.addEventListener("click", function () {
                    if (Array.isArray(item.bezier) && item.bezier.length === 4) {
                        bezier = [Number(item.bezier[0]), Number(item.bezier[1]), Number(item.bezier[2]), Number(item.bezier[3])];
                        shared.safeSetStorage(K.bezier, bezier.join(","));
                        renderBezierGraph();
                        playLivePreview();
                    }
                });
                var del = document.createElement("button");
                del.type = "button";
                del.className = "saved-graph-del";
                del.textContent = "×";
                del.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    list.splice(idx, 1);
                    persistSavedGraphs();
                    renderSavedGraphs();
                });
                chip.appendChild(lbl);
                chip.appendChild(del);
                savedGraphsEl.appendChild(chip);
            })(i);
        }
    }

    function saveCustomGraph() {
        var name = (graphNameInput && graphNameInput.value || "").trim();
        if (!name) {
            name = "Curve " + (loadSavedGraphs().length + 1);
        }
        var list = loadSavedGraphs();
        for (var i = list.length - 1; i >= 0; i--) {
            if (list[i].name.toLowerCase() === name.toLowerCase()) { list.splice(i, 1); }
        }
        list.unshift({ name: name.substring(0, 24), bezier: bezier.slice() });
        if (list.length > 16) { list.length = 16; }
        persistSavedGraphs();
        if (graphNameInput) { graphNameInput.value = ""; }
        renderSavedGraphs();
    }

    // ---- Live Visual Motion Preview (same timing model the AE expressions use) ----
    var PRESET_DEFAULTS = {
        pop: { bezier: [0.34, 1.45, 0.64, 1], dur: 1.0, by: "line" },
        blur: { bezier: [0.22, 1, 0.36, 1], dur: 1.0, by: "line" },
        slide: { bezier: [0.25, 0.1, 0.25, 1], dur: 1.4, by: "word" },
        type: { bezier: [0.25, 0.25, 0.75, 0.75], dur: 1.0, by: "char" }
    };
    var EASE_OUT = [0, 0, 0.58, 1], EASE_SOFT = [0.33, 0, 0.67, 1], EASE_IN = [0.42, 0, 1, 1];

    function bez(p, c) {
        if (p <= 0) { return 0; }
        if (p >= 1) { return 1; }
        var lo = 0, hi = 1, t = p;
        for (var i = 0; i < 22; i++) {
            t = (lo + hi) / 2;
            if (3 * (1 - t) * (1 - t) * t * c[0] + 3 * (1 - t) * t * t * c[2] + t * t * t < p) { lo = t; } else { hi = t; }
        }
        return 3 * (1 - t) * (1 - t) * t * c[1] + 3 * (1 - t) * t * t * c[3] + t * t * t;
    }

    function buildUnits(el, text, by) {
        el.textContent = "";
        var parts = by === "char" ? text.split("") : (by === "word" ? text.split(" ") : [text]);
        return parts.map(function (part) {
            var sp = document.createElement("span");
            sp.className = "anim-preview-word";
            sp.textContent = part;
            sp.style.whiteSpace = "pre";
            el.appendChild(sp);
            return sp;
        });
    }

    // Draws one unit at "elapsed" seconds of an intro lasting "total" seconds
    function paintUnit(sp, o, index, count, elapsed) {
        var k = Math.max(0.1, o.stagger / 100);
        var each = count > 1 ? o.total / (1 + (count - 1) * k) : o.total;
        var p = Math.max(0, Math.min(1, (elapsed - index * each * k) / each));
        var tf = "none", op = 1, blur = 0;
        if (o.preset === "type") {
            op = elapsed >= (index + 1) * o.total / count ? 1 : 0;
        } else if (o.preset === "pop") {
            tf = "scale(" + (1 - 0.85 * (1 - bez(p, o.bezier))) + ")";
            op = bez(p / 0.75, EASE_OUT);
        } else if (o.preset === "blur") {
            tf = "scale(" + (1 + 0.08 * (1 - bez(p, o.bezier))) + ")";
            op = bez(p / 0.75, EASE_OUT);
            blur = 10 * (1 - bez(p, EASE_OUT));
        } else {
            var r = (1 - bez(p, o.bezier)) * o.size;
            var xy = o.dir === "down" ? [0, -r] : (o.dir === "left" ? [r, 0] : (o.dir === "right" ? [-r, 0] : [0, r]));
            tf = "translate(" + xy[0] + "px," + xy[1] + "px)";
            op = bez(p, EASE_SOFT);
        }
        sp.style.transform = tf;
        sp.style.opacity = String(Math.max(0, Math.min(1, op)));
        sp.style.filter = blur > 0.05 ? "blur(" + blur + "px)" : "none";
    }

    var previewFrame = null;
    function playLivePreview() {
        if (!previewTarget) { return; }
        window.cancelAnimationFrame(previewFrame);
        var text = "CutLine ✦ Motion";
        var by = shared.isAfterEffects ? getRadioVal("animBy", "word") : "line";
        previewTarget.style.cssText = "";
        previewTarget.dir = "ltr";
        previewTarget.style.gap = by === "word" ? "5px" : "0";
        var units = buildUnits(previewTarget, text, by);
        var enIn = !enableInCheck || enableInCheck.checked;
        var enOut = Boolean(enableOutCheck && enableOutCheck.checked);
        var o = {
            preset: currentPreset, bezier: bezier, dir: getRadioVal("animDir", "up"), size: 10,
            stagger: num(stagInput ? stagInput.value : "40", 40),
            total: Math.max(0.12, parseFloat(inDurInput ? inDurInput.value : "1") || 1)
        };
        var outDur = Math.max(0.12, parseFloat(outDurInput ? outDurInput.value : "0.35") || 0.35);
        var start = null;
        function frame(now) {
            if (start === null) { start = now; }
            var t = (now - start) / 1000;
            var inT = enIn ? o.total : 0;
            units.forEach(function (sp, i) { paintUnit(sp, o, i, units.length, enIn ? t : o.total * 2); });
            var q = enOut ? (t - inT - 0.6) / outDur : 0;
            if (q > 0) {
                var e = 1 - bez(Math.min(1, q), EASE_IN);
                units.forEach(function (sp, i) {
                    var copy = { preset: o.preset, bezier: [0.25, 0.25, 0.75, 0.75], dir: o.dir, size: o.size, stagger: o.stagger, total: o.total };
                    paintUnit(sp, copy, i, units.length, o.total * e);
                });
            }
            if (t < inT + (enOut ? 0.6 + outDur : 0) + 0.05) { previewFrame = window.requestAnimationFrame(frame); }
            else if (enOut) { units.forEach(function (sp) { sp.style.opacity = "1"; sp.style.transform = "none"; sp.style.filter = "none"; }); }
        }
        frame(window.performance.now());
    }

    function num(v, d) { var n = parseFloat(v); return isFinite(n) ? n : d; }

    // Looping mini preview beside every preset in the closed list
    function startMiniPreviews() {
        var minis = document.getElementsByClassName("anim-mini");
        if (!minis.length) { return; }
        var items = Array.prototype.map.call(minis, function (el) {
            var preset = el.getAttribute("data-mini");
            var d = PRESET_DEFAULTS[preset];
            return { el: el, preset: preset, d: d, units: buildUnits(el, preset === "type" ? "Motion" : "Cut Line", d.by) };
        });
        var list = document.getElementById("animPresetList"), timer = null;
        function tick() {
            if (document.hidden || list.offsetParent === null) { return; }
            var t = (Date.now() % 2400) / 1000;
            items.forEach(function (it) {
                var o = { preset: it.preset, bezier: it.d.bezier, dir: "up", size: 7, stagger: 40, total: it.d.dur };
                it.units.forEach(function (sp, i) { paintUnit(sp, o, i, it.units.length, t); });
            });
        }
        if (!list) { return; }
        // the timer exists only while the preset list is open
        function sync() {
            if (list.open && timer === null) { timer = window.setInterval(tick, 33); }
            else if (!list.open && timer !== null) { window.clearInterval(timer); timer = null; }
        }
        list.addEventListener("toggle", sync);
        sync();
    }

    function applyPresetDefaults(preset) {
        var d = PRESET_DEFAULTS[preset];
        if (!d) { return; }
        bezier = d.bezier.slice();
        shared.safeSetStorage(K.bezier, bezier.join(","));
        if (inDurInput) { inDurInput.value = String(d.dur); shared.safeSetStorage(K.inDur, inDurInput.value); }
        setRadioVal("animBy", d.by);
        shared.safeSetStorage(K.by, d.by);
        renderBezierGraph();
    }

    function updatePresetLabel() {
        var cur = $("animPresetCurrent");
        var btn = presetGrid ? presetGrid.querySelector('[data-preset="' + currentPreset + '"] [data-i18n]') : null;
        if (cur && btn) { cur.textContent = btn.textContent; }
        var dist = $("animTravelRow"), blr = $("animBlurRow");
        if (dist) { dist.style.display = currentPreset === "slide" ? "" : "none"; }
        if (blr) { blr.style.display = currentPreset === "blur" ? "" : "none"; }
    }

    function syncControlVisibility() {
        var isAe = Boolean(shared.isAfterEffects);
        if (hostBadge) { hostBadge.textContent = shared.hostAppId || "PPRO"; }
        if (byRow) { byRow.hidden = !isAe; }
        if (byRow) { byRow.style.display = isAe ? "" : "none"; }
        var typeBtn = presetGrid ? presetGrid.querySelector('[data-preset="type"]') : null;
        if (pproNote) { pproNote.hidden = isAe; }
        if (dirRow) { dirRow.hidden = (currentPreset !== "slide"); dirRow.style.display = dirRow.hidden ? "none" : ""; }
        if (outDurInput && enableOutCheck) { outDurInput.disabled = !enableOutCheck.checked; }
        if (inDurInput && enableInCheck) { inDurInput.disabled = !enableInCheck.checked; }
        updatePresetLabel();
        var byVal = getRadioVal("animBy", "word");
        if (staggerRow) {
            staggerRow.hidden = !isAe || byVal === "line" || currentPreset === "type";
        }
        if (presetGrid) {
            var btns = presetGrid.getElementsByClassName("anim-preset");
            for (var i = 0; i < btns.length; i++) {
                btns[i].classList.toggle("active", btns[i].getAttribute("data-preset") === currentPreset);
            }
        }
    }

    function applyAnimation(targetMode) {
        if (busy) { return; }
        var enIn = !enableInCheck || enableInCheck.checked;
        var enOut = Boolean(enableOutCheck && enableOutCheck.checked);
        if (!enIn && !enOut) {
            setStatus("animNeedInOrOut", null, "warn");
            return;
        }
        var inDur = Math.max(0.08, Math.min(4.0, parseFloat(inDurInput ? inDurInput.value : "0.45") || 0.45));
        var outDur = Math.max(0.08, Math.min(4.0, parseFloat(outDurInput ? outDurInput.value : "0.35") || 0.35));
        var stag = Math.max(0, Math.min(90, num(stagInput ? stagInput.value : "40", 40)));

        var payload = JSON.stringify({
            target: targetMode,
            animateBy: shared.isAfterEffects ? getRadioVal("animBy", "word") : "line",
            preset: currentPreset,
            direction: getRadioVal("animDir", "up"),
            enableIn: enIn,
            enableOut: enOut,
            inDuration: inDur,
            outDuration: outDur,
            stagger: stag,
            startOpacity: startOpInput ? (parseFloat(startOpInput.value) || 0) : 0,
            travelPx: parseFloat(travelPxInput && travelPxInput.value) || (shared.isAfterEffects ? 0 : 64),
            startScale: currentPreset === "pop" ? (shared.isAfterEffects ? 15 : 0) : (currentPreset === "blur" ? 108 : 100),
            blurAmount: blurAmtInput ? (parseFloat(blurAmtInput.value) || 32) : 32,
            wordDelay: wordDelayInput ? (parseFloat(wordDelayInput.value) || 0.08) : 0.08,
            infOut: outInfRange ? (parseInt(outInfRange.value, 10) || 66) : 66,
            infIn: inInfRange ? (parseInt(inInfRange.value, 10) || 64) : 64,
            bezier: bezier
        });

        var activeBtn = targetMode === "selected" ? applySelBtn : applyAllBtn;
        busy = true;
        applySelBtn.disabled = true;
        if (applyAllBtn) { applyAllBtn.disabled = true; }
        if (shared.setButtonLoading) { shared.setButtonLoading(activeBtn, true); }
        setStatus("animApplying", null, "");

        shared.evalHost("AutoRazorHost.applyTextAnimation(" + JSON.stringify(payload) + ")")
            .then(function (res) {
                if (!res || !res.ok) {
                    throw new Error((res && res.error) || "Failed to apply animation.");
                }
                setStatus("animApplied", { n: res.count || 0 }, "ok");
            })
            .catch(function (err) {
                setStatus("animErr", { msg: err.message || String(err) }, "err");
            })
            .then(function () {
                busy = false;
                applySelBtn.disabled = false;
                if (applyAllBtn) { applyAllBtn.disabled = false; }
                if (shared.setButtonLoading) { shared.setButtonLoading(activeBtn, false); }
            });
    }

    // ---- Restore saved state ----
    var savedBy = shared.safeGetStorage(K.by);
    if (savedBy === "line" || savedBy === "word" || savedBy === "char") { setRadioVal("animBy", savedBy); }
    var savedDir = shared.safeGetStorage(K.dir);
    if (savedDir === "up" || savedDir === "down" || savedDir === "left" || savedDir === "right") { setRadioVal("animDir", savedDir); }
    var savedEnIn = shared.safeGetStorage(K.enIn);
    if (enableInCheck && savedEnIn !== "") { enableInCheck.checked = (savedEnIn === "1"); }
    var savedEnOut = shared.safeGetStorage(K.enOut);
    if (enableOutCheck && savedEnOut !== "") { enableOutCheck.checked = (savedEnOut === "1"); }
    var savedInDur = parseFloat(shared.safeGetStorage(K.inDur));
    if (inDurInput && isFinite(savedInDur) && savedInDur >= 0.08 && savedInDur <= 4.0) { inDurInput.value = String(savedInDur); }
    var savedOutDur = parseFloat(shared.safeGetStorage(K.outDur));
    if (outDurInput && isFinite(savedOutDur) && savedOutDur >= 0.08 && savedOutDur <= 4.0) { outDurInput.value = String(savedOutDur); }
    var savedStag = parseInt(shared.safeGetStorage(K.stag), 10);
    if (stagInput && isFinite(savedStag) && savedStag >= 0 && savedStag <= 90) { stagInput.value = String(savedStag); }
    if (stagVal && stagInput) { stagVal.textContent = stagInput.value + "%"; }
    var savedBz = shared.safeGetStorage(K.bezier);
    if (savedBz) {
        var parts = savedBz.split(",");
        if (parts.length === 4 && parts.every(function (v) { return isFinite(parseFloat(v)); })) {
            bezier = [parseFloat(parts[0]), parseFloat(parts[1]), parseFloat(parts[2]), parseFloat(parts[3])];
        }
    }

    setRadioVal("animGraphMode", "speed");
    if (inDurInput) { inDurInput.addEventListener("change", renderBezierGraph); }
    for (var br = 0; br < document.getElementsByName("animBy").length; br++) {
        document.getElementsByName("animBy")[br].addEventListener("change", function () { setTimeout(playLivePreview, 0); });
    }

    // ---- Wire events ----
    if (presetGrid) {
        var presetBtns = presetGrid.getElementsByClassName("anim-preset");
        for (var p = 0; p < presetBtns.length; p++) {
            (function (btn) {
                btn.addEventListener("click", function () {
                    currentPreset = btn.getAttribute("data-preset") || "pop";
                    shared.safeSetStorage(K.preset, currentPreset);
                    applyPresetDefaults(currentPreset);
                    var list = $("animPresetList");
                    if (list) { list.open = false; }
                    syncControlVisibility();
                    playLivePreview();
                });
            })(presetBtns[p]);
        }
    }
    var byRadios = document.getElementsByName("animBy");
    for (var r = 0; r < byRadios.length; r++) {
        byRadios[r].addEventListener("change", function () {
            shared.safeSetStorage(K.by, getRadioVal("animBy", "word"));
            syncControlVisibility();
        });
    }
    var dirRadios = document.getElementsByName("animDir");
    for (var dr = 0; dr < dirRadios.length; dr++) {
        dirRadios[dr].addEventListener("change", function () {
            shared.safeSetStorage(K.dir, getRadioVal("animDir", "up"));
            playLivePreview();
        });
    }
    if (enableInCheck) {
        enableInCheck.addEventListener("change", function () {
            shared.safeSetStorage(K.enIn, enableInCheck.checked ? "1" : "0");
            syncControlVisibility();
            playLivePreview();
        });
    }
    if (enableOutCheck) {
        enableOutCheck.addEventListener("change", function () {
            shared.safeSetStorage(K.enOut, enableOutCheck.checked ? "1" : "0");
            syncControlVisibility();
            playLivePreview();
        });
    }
    if (inDurInput) {
        inDurInput.addEventListener("change", function () {
            var v = Math.max(0.08, Math.min(4.0, parseFloat(inDurInput.value) || 0.45));
            inDurInput.value = String(Math.round(v * 100) / 100);
            shared.safeSetStorage(K.inDur, inDurInput.value);
            playLivePreview();
        });
    }
    if (outDurInput) {
        outDurInput.addEventListener("change", function () {
            var v = Math.max(0.08, Math.min(4.0, parseFloat(outDurInput.value) || 0.35));
            outDurInput.value = String(Math.round(v * 100) / 100);
            shared.safeSetStorage(K.outDur, outDurInput.value);
            playLivePreview();
        });
    }
    if (stagInput) {
        stagInput.addEventListener("input", function () {
            if (stagVal) { stagVal.textContent = stagInput.value + "%"; }
            shared.safeSetStorage(K.stag, stagInput.value);
        });
    }

    var curvePresetBtns = document.getElementsByClassName("curve-preset-btn");
    for (var cp = 0; cp < curvePresetBtns.length; cp++) {
        (function (cBtn) {
            cBtn.addEventListener("click", function () {
                var raw = (cBtn.getAttribute("data-curve") || "").split(",");
                if (raw.length === 4) {
                    bezier = [parseFloat(raw[0]), parseFloat(raw[1]), parseFloat(raw[2]), parseFloat(raw[3])];
                    shared.safeSetStorage(K.bezier, bezier.join(","));
                    renderBezierGraph();
                    playLivePreview();
                }
            });
        })(curvePresetBtns[cp]);
    }

    var graphModeRadios = document.getElementsByName("animGraphMode");
    for (var gm = 0; gm < graphModeRadios.length; gm++) {
        graphModeRadios[gm].addEventListener("change", renderBezierGraph);
    }
    if (outInfRange) {
        outInfRange.addEventListener("input", function () {
            bezier[0] = Math.max(0.05, Math.min(0.95, (parseInt(outInfRange.value, 10) || 66) / 100));
            shared.safeSetStorage(K.bezier, bezier.join(","));
            renderBezierGraph();
        });
    }
    if (inInfRange) {
        inInfRange.addEventListener("input", function () {
            bezier[2] = Math.max(0.05, Math.min(0.95, 1 - ((parseInt(inInfRange.value, 10) || 64) / 100)));
            shared.safeSetStorage(K.bezier, bezier.join(","));
            renderBezierGraph();
        });
    }
    wireKnobDrag(knob1, true);
    wireKnobDrag(knob2, false);
    if (saveGraphBtn) { saveGraphBtn.addEventListener("click", saveCustomGraph); }
    if (liveStage) { liveStage.addEventListener("click", playLivePreview); }
    if (replayBtn) {
        replayBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            playLivePreview();
        });
    }
    var animTabBtnEl = document.getElementById("tabBtnAnim");
    if (animTabBtnEl) {
        animTabBtnEl.addEventListener("click", function () {
            setTimeout(playLivePreview, 80);
        });
    }

    applySelBtn.addEventListener("click", function () { applyAnimation("selected"); });
    if (applyAllBtn) {
        applyAllBtn.addEventListener("click", function () { applyAnimation("captions"); });
    }

    shared.onLangChange(function () {
        renderStatus();
        renderSavedGraphs();
        updatePresetLabel();
    });

    if (shared.safeGetStorage("autorazor_anim_defaults_v3") !== "1") {
        applyPresetDefaults(currentPreset);
        shared.safeSetStorage("autorazor_anim_defaults_v3", "1");
    }
    startMiniPreviews();
    syncControlVisibility();
    renderBezierGraph();
    renderSavedGraphs();
    renderStatus();
})();
