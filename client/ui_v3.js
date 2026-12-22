/* CutLine UI v3 - layout layer, visible Undo, and "remove gaps" after a cut-only run.
 * Loaded last. To go back to the old UI remove the ui_v3 <link> and <script> from index.html. */
(function () {
    "use strict";
  var UNDO_KEY = /Win/.test(navigator.platform) ? "Ctrl+Z" : "Cmd+Z";
    var shared = window.AutoRazorShared;
    if (!shared || typeof CSInterface === "undefined") { return; }
    var $ = function (id) { return document.getElementById(id); };
    function ar() { return shared.getLang && shared.getLang() === "ar"; }
    function L(a, e) { return ar() ? a : e; }
    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) { n.className = cls; }
        if (text !== undefined) { n.textContent = text; }
        return n;
    }
    document.body.classList.add("v3");
    var relabel = [];

    /* ---------- one box per choice: hover (or click) shows the other option ---------- */
    function hoverBox(seg, titleAr, titleEn) {
        var box = el("div", "hv");
        var title = el("span", "hv-title");
        seg.parentNode.insertBefore(box, seg);
        box.appendChild(title);
        box.appendChild(seg);
        function sync() {
            var labels = seg.getElementsByTagName("label");
            for (var i = 0; i < labels.length; i++) {
                labels[i].classList.toggle("hv-on", labels[i].getElementsByTagName("input")[0].checked);
            }
        }
        seg.addEventListener("change", function () { sync(); box.classList.remove("open"); box.classList.add("picked"); });
        seg.addEventListener("click", function (ev) {
            var lab = ev.target.closest("label");
            if (lab && lab.classList.contains("hv-on")) { box.classList.remove("picked"); box.classList.toggle("open"); }
        });
        box.addEventListener("mouseleave", function () { box.classList.remove("open", "picked"); });
        relabel.push(function () { title.textContent = L(titleAr, titleEn); });
        sync();
        box.sync = sync;
        return box;
    }
    var scope = document.querySelector('input[name="scope"]');
    var mode = document.querySelector('input[name="cutMode"]');
    if (scope && mode) {
        var scopeSeg = scope.closest(".segmented"), modeSeg = mode.closest(".segmented");
        var row = el("div", "hv-row");
        scopeSeg.parentNode.insertBefore(row, scopeSeg);
        row.appendChild(scopeSeg);
        row.appendChild(modeSeg);
        hoverBox(scopeSeg, "المدى", "Range");
        hoverBox(modeSeg, "العملية", "Action");
    }

    /* ---------- video type presets: hidden behind an arrow ---------- */
    var select = $("pacingPresetSelect");
    if (select) {
        var oldRow = select.parentNode;
        var pb = el("div", "pb");
        var head = el("button", "pb-head");
        head.type = "button";
        var panel = el("div", "pb-panel");
        var chips = el("div", "pb-chips");
        oldRow.parentNode.insertBefore(pb, oldRow);
        pb.appendChild(head);
        pb.appendChild(panel);
        panel.appendChild(chips);
        panel.appendChild(oldRow);
        var paintPresets = function () {
            var cur = select.options[select.selectedIndex];
            head.textContent = L("نوع الفيديو: ", "Video type: ") + (cur ? cur.textContent : "");
            chips.innerHTML = "";
            Array.prototype.forEach.call(select.options, function (o) {
                var b = el("button", "pb-chip" + (o.value === select.value ? " on" : ""), o.textContent);
                b.type = "button";
                b.addEventListener("click", function () {
                    select.value = o.value;
                    select.dispatchEvent(new Event("change", { bubbles: true }));
                    pb.classList.remove("open");
                    paintPresets();
                });
                chips.appendChild(b);
            });
        };
        head.addEventListener("click", function () { paintPresets(); pb.classList.toggle("open"); });
        pb.addEventListener("mouseenter", paintPresets);
        pb.addEventListener("mouseleave", function () { pb.classList.remove("open"); });
        select.addEventListener("change", paintPresets);
        document.addEventListener("input", function () { setTimeout(paintPresets, 0); });
        relabel.push(paintPresets);
    }

    /* ---------- captions tab: the same option boxes as Cut ---------- */
    var capScope = document.querySelector('input[name="capScope"]');
    var capMode = document.querySelector('input[name="capLineMode"]');
    if (capScope && capMode) {
        var capScopeSeg = capScope.closest(".segmented"), capModeSeg = capMode.closest(".segmented");
        var capModeGroup = capModeSeg.closest(".control-group"), strictNote = $("capStrictNote");
        var capRow = el("div", "hv-row");
        capScopeSeg.parentNode.insertBefore(capRow, capScopeSeg);
        capRow.appendChild(capScopeSeg);
        capRow.appendChild(capModeSeg);
        hoverBox(capScopeSeg, "المدى", "Range");
        var modeBox = hoverBox(capModeSeg, "تقسيم السطور", "Lines");
        if (strictNote) { capRow.parentNode.insertBefore(strictNote, capRow.nextSibling); }
        capModeGroup.parentNode.removeChild(capModeGroup);

        // a setting folded behind an arrow, like the video type on Cut
        var fold = function (content, title) {
            var box = el("div", "pb"), head = el("button", "pb-head"), panel = el("div", "pb-panel");
            head.type = "button";
            content.parentNode.insertBefore(box, content);
            box.appendChild(head);
            box.appendChild(panel);
            panel.appendChild(content);
            var paint = function () { head.textContent = title(); };
            head.addEventListener("click", function () { paint(); box.classList.toggle("open"); });
            box.addEventListener("mouseleave", function () { box.classList.remove("open"); });
            content.addEventListener("click", function (ev) {
                setTimeout(function () { paint(); modeBox.sync(); }, 0);
            });
            content.addEventListener("change", paint);
            relabel.push(paint);
            paint();
        };
        var words = $("capWordsGroup"), model = $("capModel");
        if (words) {
            words.addEventListener("click", function () { setTimeout(modeBox.sync, 0); });
        }
        if (model) {
            var modelGroup = model.closest(".control-group");
            // the folded panel hides selects, so offer the models as chips
            var modelChips = el("div", "pb-chips");
            var paintChips = function () {
                modelChips.innerHTML = "";
                Array.prototype.forEach.call(model.options, function (o) {
                    var b = el("button", "pb-chip" + (o.value === model.value ? " on" : ""), o.value);
                    b.type = "button";
                    b.title = o.textContent;
                    b.addEventListener("click", function () {
                        model.value = o.value;
                        model.dispatchEvent(new Event("change", { bubbles: true }));
                        paintChips();
                        modelChips.closest(".pb").classList.remove("open");
                    });
                    modelChips.appendChild(b);
                });
            };
            modelGroup.querySelector(".control-label-row").style.display = "none";
            modelGroup.appendChild(modelChips);
            paintChips();
            fold(modelGroup, function () {
                var cur = model.options[model.selectedIndex];
                return L("الموديل: ", "Model: ") + (cur ? cur.value : "");
            });
        }
    }

    /* ---------- manual level stays open ---------- */
    var lm = $("lmDetails");
    if (lm) {
        lm.open = true;
        lm.addEventListener("toggle", function () { if (!lm.open) { lm.open = true; } });
        setTimeout(function () { window.dispatchEvent(new Event("resize")); }, 250);
    }

    /* ---------- track every timeline change so it can be undone ---------- */
    var TRACKED = {
        applyAutoRazorCuts: ["الكت", "cut"],
        dropCaptionsToTimeline: ["الكابشن", "captions"],
        insertAudioAsset: ["إضافة صوت", "add sound"],
        replaceSelectedSound: ["استبدال صوت", "replace sound"],
        applyTextAnimation: ["الأنيميشن", "animation"],
        brandInsert: ["ملف العميل", "client asset"]
    };
    var history = [];
    var lastCut = null; // state of the "after cut" card
    var bar = el("div", "undo-bar");
    var undoBtn = el("button", "undo-btn");
    undoBtn.type = "button";
    var undoNote = el("div", "undo-note");
    bar.appendChild(undoNote);
    bar.appendChild(undoBtn);
    document.body.appendChild(bar);
    var armed = false;

    function paintUndo() {
        var top = history[history.length - 1];
        undoBtn.disabled = !top;
        undoBtn.textContent = !top ? L("↶ رجوع خطوة", "↶ Step back")
            : (armed ? L("↶ أيوه، ارجع برضه", "↶ Step back anyway") : L("↶ رجوع خطوة: إلغاء " + top.label[0], "↶ Step back: undo " + top.label[1]));
    }

    var rawEval = CSInterface.prototype.evalScript;
    var self = null;
    function host(script) {
        return new Promise(function (resolve) {
            rawEval.call(self || new CSInterface(), script, function (r) {
                try { resolve(JSON.parse(r)); } catch (e) { resolve({ ok: false, error: String(r) }); }
            });
        });
    }

    CSInterface.prototype.evalScript = function (script, callback) {
        self = this;
        var m = /^AutoRazorHost\.(\w+)\(([\s\S]*)\)$/.exec(script);
        if (!m || !TRACKED[m[1]]) { return rawEval.call(this, script, callback); }
        var name = m[1], cutPayload = null;
        if (name === "applyAutoRazorCuts") {
            try { cutPayload = JSON.parse(JSON.parse(m[2])); } catch (e) {}
        }
        var wrapped = "(typeof AutoRazorHost.tracked==='function'?AutoRazorHost.tracked(function(){return " + script + ";}):" + script + ")";
        return rawEval.call(this, wrapped, function (result) {
            try {
                var res = JSON.parse(result);
                if (res && res.ok) {
                    var label = TRACKED[name];
                    if (cutPayload && cutPayload.cutMode === "ripple") { label = ["مسح الفراغات", "remove gaps"]; }
                    var entry = null;
                    if (res._u && (res._u[0] < 0 || res._u[1] > res._u[0])) {
                        entry = { label: label, before: res._u[0], after: res._u[1], card: lastCut };
                        history.push(entry);
                    }
                    if (cutPayload) {
                        if (cutPayload.cutMode === "cut_only") { openAfterCut(cutPayload, entry); }
                        else { closeAfterCut(); }
                    }
                    armed = false;
                    undoNote.textContent = "";
                    paintUndo();
                }
            } catch (e) {}
            if (callback) { callback(result); }
        });
    };

    undoBtn.addEventListener("click", function () {
        var top = history[history.length - 1];
        if (!top) { return; }
        undoBtn.disabled = true;
        host("AutoRazorHost.undoRange(" + top.before + "," + top.after + "," + (armed ? "true" : "false") + ")").then(function (r) {
            if (r.needConfirm) {
                armed = true;
                undoNote.textContent = L("عملت تعديلات في التايم لاين بعدها، والتراجع هيلغيها هي كمان.", "You edited the timeline after this. Undo will revert those edits too.");
            } else if (!r.ok) {
                armed = false;
                undoNote.textContent = L("التراجع منفعش من البلاجن، استخدم " + UNDO_KEY + ". ", "Could not undo from the panel, use " + UNDO_KEY + ". ") + (r.error || "");
            } else {
                armed = false;
                history.pop();
                undoNote.textContent = L("اتلغى: " + top.label[0], "Undone: " + top.label[1]);
                lastCut = top.card;
                paintAfterCut();
            }
            paintUndo();
        });
    });

    /* ---------- after "cut only": remove the gaps and whatever the user marked ---------- */
    var card = el("section", "card ac-card");
    card.hidden = true;
    var preview = $("cutPreviewCard");
    if (preview) { preview.parentNode.insertBefore(card, preview.nextSibling); }

    function pieces(payload) {
        var out = [], cur = payload.rangeStart;
        payload.segments.slice().sort(function (a, b) { return a.start - b.start; }).forEach(function (s) {
            if (s.start - cur > 0.02) { out.push({ start: cur, end: s.start, gap: false, on: false }); }
            out.push({ start: s.start, end: s.end, gap: true, on: true });
            cur = s.end;
        });
        if (payload.rangeEnd - cur > 0.02) { out.push({ start: cur, end: payload.rangeEnd, gap: false, on: false }); }
        return out;
    }
    function openAfterCut(payload, entry) {
        lastCut = { payload: payload, items: pieces(payload), after: entry ? entry.after : -1, warned: false };
        paintAfterCut();
        setTimeout(function () { try { card.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {} }, 100);
    }
    function closeAfterCut() { lastCut = null; paintAfterCut(); }

    function paintAfterCut() {
        card.innerHTML = "";
        var old = bar.querySelector(".ac-go");
        if (old) { bar.removeChild(old); }
        card.hidden = !lastCut;
        if (!lastCut) { return; }
        var st = lastCut, n = 0, gone = 0, mine = 0;
        st.items.forEach(function (p) {
            if (p.on) { n++; gone += p.end - p.start; if (!p.gap) { mine++; } }
        });
        card.appendChild(el("div", "card-title", st.trim ? L("مراجعة أخيرة: الفريمات الزيادة", "Final review: extra frames")
            : L("اتعمل الكت. راجع وبعدين امسح", "Cut done. Review, then remove")));
        var strip = el("div", "ac-strip");
        strip.dir = "ltr";
        var total = st.payload.rangeEnd - st.payload.rangeStart;
        st.items.forEach(function (p) {
            var b = el("button", "ac-piece" + (p.on ? " on" : "") + (p.gap ? " gap" : ""));
            b.type = "button";
            b.style.flexGrow = String(Math.max((p.end - p.start) / total, 0.004));
            b.title = p.start.toFixed(1) + "s – " + p.end.toFixed(1) + "s";
            b.setAttribute("aria-label", b.title);
            b.addEventListener("click", function () {
                p.on = !p.on;
                shared.evalHost("AutoRazorHost.seekToSeconds(" + p.start + ")").catch(function () {});
                paintAfterCut();
            });
            strip.appendChild(b);
        });
        card.appendChild(strip);
        card.appendChild(el("p", "ac-hint", L("الأحمر هيتمسح. دوس على أي جزء مش عايزه عشان يتعلّم، ودوس تاني عشان تسيبه.",
            "Red will be removed. Click a part you don't want to mark it, click again to keep it.")));
        var go = el("button", "btn-primary ac-go", L("الخطوة الجاية: احذف " + n + " جزء (" + gone.toFixed(1) + " ث)" + (mine ? "، منهم " + mine + " اخترتهم" : ""),
            "Next step: delete " + n + " parts (" + gone.toFixed(1) + " s)" + (mine ? ", " + mine + " picked by you" : "")));
        go.type = "button";
        go.disabled = !n;
        go.addEventListener("click", function () {
            go.disabled = true;
            // refuse to reuse old times if the timeline changed since the cut
            host("AutoRazorHost.undoIndex()").then(function (u) {
                if (!st.warned && st.after >= 0 && u.ok && u.index !== st.after) {
                    st.warned = true;
                    paintAfterCut();
                    card.appendChild(el("p", "ac-warn", L("التايم لاين اتغيّر بعد الكت، فالأماكن ممكن تكون اتزحزحت. دوس تاني لو متأكد.",
                        "The timeline changed after the cut, so positions may have moved. Click again if you are sure.")));
                    return;
                }
                var p = st.payload;
                var segs = st.items.filter(function (x) { return x.on; }).map(function (x) { return { start: x.start, end: x.end }; });
                var body = { rangeStart: p.rangeStart, rangeEnd: p.rangeEnd, cutMode: "ripple", disableSilentClips: false, segments: segs };
                shared.evalHost("AutoRazorHost.applyAutoRazorCuts(" + JSON.stringify(JSON.stringify(body)) + ")").then(function (r) {
                    if (r && !r.ok) { throw new Error(r.error); }
                    if (r && r.rippleWarning) { undoNote.textContent = r.rippleWarning; }
                }).catch(function (e) {
                    paintAfterCut();
                    card.appendChild(el("p", "ac-warn", e.message || String(e)));
                });
            });
        });
        // the next step sits beside Undo, only while the Cut tab is open
        go.hidden = Boolean($("tabRazor") && $("tabRazor").hidden);
        bar.appendChild(go);
    }

    /* ---------- final review: extra frames at the start / end of every clip ---------- */
    var reviewBtn = el("button", "btn-ghost ac-review");
    reviewBtn.type = "button";
    var reviewNote = el("p", "ac-hint ac-review-note");
    if (preview) {
        bar.insertBefore(reviewNote, bar.firstChild);
        bar.insertBefore(reviewBtn, reviewNote);
    }
    relabel.push(function () { reviewBtn.textContent = L("مراجعة أخيرة: قص الفريمات الزيادة", "Final review: trim extra frames"); });

    // keep only silence that sits on a clip's first or last frames, never a pause inside a sentence
    function edgeParts(segments, slices) {
        var TOL = 0.15, out = [];
        segments.forEach(function (s) {
            slices.forEach(function (c) {
                var a = Math.max(s.start, c.seqStart), b = Math.min(s.end, c.seqEnd);
                if (b - a <= 0) { return; }
                var head = a - c.seqStart <= TOL, tail = c.seqEnd - b <= TOL;
                if (!head && !tail) { return; }
                if (head) { a = c.seqStart; }
                if (tail) { b = c.seqEnd; }
                if (b - a >= 0.04 && b - a < c.seqEnd - c.seqStart - 0.04) { out.push({ start: a, end: b }); }
            });
        });
        out.sort(function (x, y) { return x.start - y.start; });
        return out.filter(function (x, i) { return !i || x.start >= out[i - 1].end - 0.001; });
    }

    reviewBtn.addEventListener("click", function () {
        var fs = require("fs"), path = require("path");
        var scopeEl = document.querySelector('input[name="scope"]:checked');
        var track = $("audioTrackSelect") ? $("audioTrackSelect").value : "all";
        var tmp = null, ctx = null;
        reviewBtn.disabled = true;
        reviewNote.textContent = L("بيراجع أطراف الكليبات…", "Checking clip edges…");
        shared.evalHost("AutoRazorHost.inspectSequenceContext(" + JSON.stringify(scopeEl ? scopeEl.value : "inout") + "," + JSON.stringify(track) + ")")
            .then(function (c) {
                if (!c.ok || !c.slices || !c.slices.length) { throw new Error(c.error || c.warning || "No clips"); }
                ctx = c;
                var levels = window.CutLineLevels ? window.CutLineLevels.getPayload() : {};
                tmp = path.join(shared.resolveNonCTempDir(c.projectDir || "", c.slices), "_cutline_trim_" + Date.now() + ".json");
                fs.writeFileSync(tmp, JSON.stringify({
                    rangeStart: c.rangeStart, rangeEnd: c.rangeEnd, slices: c.slices, projectDir: c.projectDir || "",
                    thresholdDb: Number($("thresholdNum").value) || -33,
                    ignoreBelowDb: levels.ignoreBelowDb, voiceDb: levels.voiceDb, voiceSampled: levels.voiceSampled,
                    minSilenceDuration: 0.08, minSpeechDuration: 0.05, prePadding: 0.03, postPadding: 0.06, minClipDuration: 0
                }), "utf8");
                return shared.runPythonBridge(["--request-file", tmp], null, null);
            })
            .then(function (a) {
                if (!a.ok) { throw new Error(a.error || "Analysis failed"); }
                var parts = edgeParts(a.silenceSegments || [], ctx.slices);
                if (!parts.length) { reviewNote.textContent = L("مفيش فريمات زيادة في الأطراف.", "No extra frames on the edges."); return; }
                return host("AutoRazorHost.undoIndex()").then(function (u) {
                    reviewNote.textContent = "";
                    lastCut = {
                        trim: true, warned: false, after: u.ok ? u.index : -1,
                        payload: { rangeStart: ctx.rangeStart, rangeEnd: ctx.rangeEnd, segments: parts },
                        items: pieces({ rangeStart: ctx.rangeStart, rangeEnd: ctx.rangeEnd, segments: parts })
                    };
                    paintAfterCut();
                });
            })
            .catch(function (e) { reviewNote.textContent = e.message || String(e); })
            .then(function () {
                reviewBtn.disabled = false;
                if (tmp && shared.unlinkTempFilesSafe) { shared.unlinkTempFilesSafe([tmp]); }
            });
    });

    if ($("tabRazor") && $("runBtn")) { $("tabRazor").appendChild($("runBtn")); }

    function syncBar() {
        var away = Boolean($("tabRazor") && $("tabRazor").hidden);
        reviewBtn.hidden = away;
        reviewNote.hidden = away;
        setTimeout(function () { document.body.style.paddingBottom = (bar.offsetHeight + 12) + "px"; }, 0);
    }
    setTimeout(syncBar, 300);
    new MutationObserver(syncBar).observe(bar, { childList: true, subtree: true, characterData: true });
    if ($("tabRazor")) { new MutationObserver(syncBar).observe($("tabRazor"), { attributes: true, attributeFilter: ["hidden"] }); }
    document.addEventListener("click", function () {
        var go = bar.querySelector(".ac-go");
        if (go && $("tabRazor")) { go.hidden = $("tabRazor").hidden; }
    });

    function relabelAll() { relabel.forEach(function (f) { f(); }); paintUndo(); paintAfterCut(); }
    if (shared.onLangChange) { shared.onLangChange(function () { setTimeout(relabelAll, 0); }); }
    relabelAll();
})();
