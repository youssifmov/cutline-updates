(function () {
    "use strict";

    var shared = window.AutoRazorShared;
    var fs = require("fs");
    var path = require("path");
    var os = require("os");
    var https = require("https");
    var childProcess = require("child_process");

    var generateBtn = document.getElementById("capGenerateBtn");
    var cancelBtn = document.getElementById("capCancelBtn");
    var dropTimelineBtn = document.getElementById("capDropTimelineBtn");
    var geminiNoteEl = document.getElementById("capGeminiNote");
    var summaryMeta = document.getElementById("capSummaryMeta");
    var sampleCards = document.getElementById("capSampleCards");
    var statusBox = document.getElementById("capStatus");
    var pill = document.getElementById("capPill");
    var modelSel = document.getElementById("capModel");
    var maxWordsNum = document.getElementById("capMaxWords");
    var wordsGroup = document.getElementById("capWordsGroup");
    var strictNoteEl = document.getElementById("capStrictNote");
    var proofPopover = document.getElementById("capProofPopover");

    var lastSrtPath = "";
    var lastSrtText = "";
    var lastRangeStart = 0;
    var lastSummaryData = null;
    var activeCapCancel = null;
    var popoverHideTimer = null;
    var genTimerId = null;
    var genStartMs = 0;
    var activeProgressRaw = "";
    var activeProgressKey = null;
    var activeProgressVars = null;
    var idleState = { pillKey: "capCount", pillVars: { n: 0 }, statusKey: "capReady", statusVars: null, rawMsg: "", kind: "" };

    // ---- Silent Self-Learning Caption Dictionary (learned_dictionary.json, stored off C: in CutLine data dir) ----
    var learnedCache = null;

    function learnedFilePath() {
        var dir = (shared && shared.getDataDir) ? shared.getDataDir() : "";
        return dir ? path.join(dir, "learned_dictionary.json") : "";
    }

    function loadLearned() {
        if (learnedCache) { return learnedCache; }
        var data = { version: 1, pairs: {} };
        var fp = learnedFilePath();
        try {
            if (fp && fs.existsSync(fp)) {
                var parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (parsed && typeof parsed.pairs === "object" && parsed.pairs) {
                    data.pairs = parsed.pairs;
                }
            }
        } catch (eLoad) {}
        learnedCache = data;
        return data;
    }

    function saveLearned() {
        var fp = learnedFilePath();
        if (!fp || !learnedCache) { return false; }
        try {
            fs.writeFileSync(fp, JSON.stringify(learnedCache, null, 2), "utf8");
            return true;
        } catch (eSave) {
            return false;
        }
    }

    function learnPair(wrong, right) {
        var w = String(wrong || "").trim();
        var r = String(right || "").trim();
        if (!w || !r || w === r || w.length > 60 || r.length > 60) { return; }
        var data = loadLearned();
        var prev = Object.prototype.hasOwnProperty.call(data.pairs, w) ? data.pairs[w] : null;
        data.pairs[w] = {
            to: r,
            count: (prev && prev.to === r ? (Number(prev.count) || 1) : 0) + 1,
            updated: Date.now()
        };
        if (Object.prototype.hasOwnProperty.call(data.pairs, r) && data.pairs[r].to === w) {
            delete data.pairs[r];
        }
        saveLearned();
    }

    // Diff old/new caption text by tokens (common prefix/suffix trimmed) and learn small replacements.
    function learnFromEdit(oldText, newText) {
        var a = String(oldText || "").trim().split(/\s+/);
        var b = String(newText || "").trim().split(/\s+/);
        if (!a[0] || !b[0]) { return; }
        var pre = 0;
        while (pre < a.length && pre < b.length && a[pre] === b[pre]) { pre++; }
        var suf = 0;
        while (suf < (a.length - pre) && suf < (b.length - pre) &&
               a[a.length - 1 - suf] === b[b.length - 1 - suf]) { suf++; }
        var segA = a.slice(pre, a.length - suf);
        var segB = b.slice(pre, b.length - suf);
        if (!segA.length || !segB.length || segA.length > 2 || segB.length > 2) { return; }
        learnPair(segA.join(" "), segB.join(" "));
    }

    function applyLearnedToText(text, data) {
        var out = String(text || "");
        var keys = Object.keys(data.pairs);
        keys.sort(function (x, y) { return y.length - x.length; });
        for (var i = 0; i < keys.length; i++) {
            var to = data.pairs[keys[i]] && data.pairs[keys[i]].to;
            if (!to || to === keys[i]) { continue; }
            var matches = findWholeTokenMatches(out, keys[i], null);
            for (var m = matches.length - 1; m >= 0; m--) {
                out = out.substring(0, matches[m].start) + to + out.substring(matches[m].end);
            }
        }
        return out;
    }

    // Deterministic exact replacements over words[] and blocks[]; returns number of changed items.
    function applyLearnedToCaptions(words, blocks) {
        var data = loadLearned();
        if (!Object.keys(data.pairs).length) { return 0; }
        var changed = 0;
        var i, nt;
        if (Array.isArray(words)) {
            for (i = 0; i < words.length; i++) {
                if (words[i] && typeof words[i].text === "string" && data.pairs[words[i].text.trim()]) {
                    nt = data.pairs[words[i].text.trim()].to;
                    if (nt && nt !== words[i].text) { words[i].text = nt; changed++; }
                }
            }
        }
        if (Array.isArray(blocks)) {
            for (i = 0; i < blocks.length; i++) {
                nt = applyLearnedToText(blocks[i].text, data);
                if (nt !== blocks[i].text) { blocks[i].text = nt; changed++; }
            }
        }
        return changed;
    }

    function buildLearnedPromptContext() {
        var data = loadLearned();
        var keys = Object.keys(data.pairs);
        if (!keys.length) { return ""; }
        keys.sort(function (x, y) {
            var cx = Number(data.pairs[x].count) || 1, cy = Number(data.pairs[y].count) || 1;
            if (cy !== cx) { return cy - cx; }
            return (Number(data.pairs[y].updated) || 0) - (Number(data.pairs[x].updated) || 0);
        });
        var top = [];
        for (var i = 0; i < keys.length && i < 40; i++) {
            top.push(JSON.stringify(keys[i]) + " -> " + JSON.stringify(data.pairs[keys[i]].to));
        }
        return "User's learned vocabulary (custom spelling context: recurring names, brands, Egyptian/English terms). " +
            "Always prefer the right-hand spelling, never flag the right-hand words as wrong, and watch for similar mistakes: " +
            top.join("; ");
    }

    function getLineMode() {
        var radios = document.getElementsByName("capLineMode");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) { return radios[i].value === "strict" ? "strict" : "smart"; }
        }
        return "smart";
    }

    function syncLineModeUI() {
        var isStrict = getLineMode() === "strict";
        if (strictNoteEl) { strictNoteEl.hidden = !isStrict; }
        if (isStrict && maxWordsNum && String(maxWordsNum.value).toLowerCase() === "auto") {
            maxWordsNum.value = "3";
            if (wordsGroup) {
                var pills = wordsGroup.getElementsByClassName("words-pill");
                for (var k = 0; k < pills.length; k++) {
                    pills[k].classList.toggle("active", pills[k].getAttribute("data-words") === "3");
                }
            }
        }
    }

    function tr(key, vars) {
        return (shared && shared.t) ? shared.t(key, vars) : key;
    }

    function isAr() {
        return Boolean(shared && shared.getLang && shared.getLang() === "ar");
    }

    function formatElapsed(ms) {
        var totalSec = Math.max(0, Math.floor(ms / 1000));
        var m = Math.floor(totalSec / 60);
        var s = totalSec % 60;
        return (m < 10 ? "0" + m : String(m)) + ":" + (s < 10 ? "0" + s : String(s));
    }

    function localizeProgressText(raw) {
        if (!raw || !isAr()) { return raw; }
        if (raw.indexOf("still working - ") === 0) {
            return "جاري العمل — " + localizeProgressText(raw.substring(16));
        }
        var m;
        if ((m = /^exporting temp WAV \((\d+) slice\(s\)\)/.exec(raw))) {
            return "جاري استخراج الصوت المؤقت (" + m[1] + " مقطع)...";
        }
        if ((m = /^\[stage a\] audio slicing\/mixdown done in ([\d.]+)s/.exec(raw))) {
            return "[مرحلة أ] تم تجهيز الصوت خلال " + m[1] + "ث";
        }
        if ((m = /^loading model (\S+) on (\S+) \(([^)]+)\)/.exec(raw))) {
            return "جاري تحميل الموديل " + m[1] + " على " + m[2] + " (" + m[3] + ")...";
        }
        if ((m = /^\[stage b\] model loaded in ([\d.]+)s on (\S+)/.exec(raw))) {
            return "[مرحلة ب] تم تحميل الموديل خلال " + m[1] + "ث (" + m[2] + ")";
        }
        if ((m = /^transcribed up to ([\d.]+)s \((\d+) (?:captions|words)\)/.exec(raw))) {
            return "تم تفريغ الكلام حتى " + m[1] + "ث (" + m[2] + " كلمة)";
        }
        if ((m = /^\[stage c\] whisper transcription done in ([\d.]+)s/.exec(raw))) {
            return "[مرحلة ج] اكتمل تفريغ الكلام خلال " + m[1] + "ث";
        }
        if (raw.indexOf("not fully cached locally") !== -1) {
            return "الموديل غير مخزن محلياً بالكامل؛ جاري التحميل من HuggingFace...";
        }
        return raw;
    }

    function setCapStatus(msg, kind) {
        statusBox.textContent = msg;
        statusBox.className = "status-box" + (kind ? " status-" + kind : "");
    }

    // ---- live percentage; only the transcription part has a measurable speed, so only it gets an ETA ----
    var capPct = 0, capRangeSec = 0, etaFrom = null, progBox = null;

    function setCapPct(p) { capPct = Math.max(capPct, Math.min(99, p)); }

    function trackProgress(msg) {
        var m;
        if (/^exporting temp WAV/.test(msg)) { setCapPct(3); }
        else if (/^\[stage a\]/.test(msg)) { setCapPct(8); }
        else if (/^loading model/.test(msg)) { setCapPct(10); }
        else if (/^\[stage b\]/.test(msg)) { setCapPct(15); etaFrom = { ms: Date.now(), pct: 15 }; }
        else if ((m = /^transcribed up to ([\d.]+)s/.exec(msg)) && capRangeSec > 0) {
            setCapPct(15 + 70 * Math.min(1, Number(m[1]) / capRangeSec));
        } else if (/^\[stage c\]/.test(msg)) { setCapPct(85); etaFrom = null; }
    }

    function paintProgress() {
        if (!progBox) {
            progBox = document.createElement("div");
            progBox.style.cssText = "margin-bottom:8px;text-align:center";
            progBox.innerHTML = '<div dir="ltr" style="font-size:2.4rem;font-weight:800;font-variant-numeric:tabular-nums;color:var(--accent)"></div>' +
                '<div style="height:8px;border-radius:6px;background:var(--surface-alt);overflow:hidden" dir="ltr"><div style="height:100%;width:0;background:var(--accent);transition:width .4s"></div></div>' +
                '<div style="margin-top:6px;font-size:.85rem;color:var(--muted)"></div>';
            statusBox.parentNode.insertBefore(progBox, statusBox);
        }
        progBox.hidden = genTimerId === null;
        if (progBox.hidden) { return; }
        var shown = Math.floor(capPct);
        progBox.children[0].textContent = shown + "%";
        progBox.children[1].firstChild.style.width = shown + "%";
        var left = "";
        if (etaFrom && capPct - etaFrom.pct >= 5) {
            var sec = (Date.now() - etaFrom.ms) / 1000 * (85 - capPct) / (capPct - etaFrom.pct);
            left = isAr() ? " · باقي على التفريغ حوالي " + formatElapsed(sec * 1000)
                : " · about " + formatElapsed(sec * 1000) + " of transcription left";
        }
        progBox.children[2].textContent = (isAr() ? "فات " : "Elapsed ") + formatElapsed(Date.now() - genStartMs) + left;
    }

    function refreshCapLiveDisplay() {
        if (genTimerId !== null) {
            paintProgress();
            var elapsed = formatElapsed(Date.now() - genStartMs);
            pill.textContent = tr("capRunningTimer", { t: elapsed });
            var bodyMsg = activeProgressKey
                ? tr(activeProgressKey, activeProgressVars)
                : localizeProgressText(activeProgressRaw);
            setCapStatus("[" + elapsed + "] " + bodyMsg, "");
            return;
        }
        if (idleState.pillKey) {
            pill.textContent = tr(idleState.pillKey, idleState.pillVars);
        }
        if (idleState.rawMsg) {
            setCapStatus(idleState.rawMsg, idleState.kind);
        } else if (idleState.statusKey) {
            setCapStatus(tr(idleState.statusKey, idleState.statusVars), idleState.kind);
        }
    }

    function startGenTimer() {
        stopGenTimer();
        genStartMs = Date.now();
        capPct = 0;
        capRangeSec = 0;
        etaFrom = null;
        genTimerId = setInterval(refreshCapLiveDisplay, 500);
        refreshCapLiveDisplay();
    }

    function stopGenTimer() {
        if (genTimerId !== null) {
            clearInterval(genTimerId);
            genTimerId = null;
        }
        if (progBox) { progBox.hidden = true; }
    }

    function getCapScope() {
        var radios = document.getElementsByName("capScope");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) {
                return radios[i].value;
            }
        }
        return "inout";
    }

    // ---- caption_engine.py runner ----
    function findEngineScript(rootDir) {
        var dirs = [rootDir, path.dirname(rootDir)];
        try {
            var cfg = JSON.parse(fs.readFileSync(path.join(rootDir, "bridge_config.json"), "utf8"));
            if (cfg && cfg.projectRoot) {
                dirs.push(cfg.projectRoot);
            }
        } catch (e) {}
        for (var i = 0; i < dirs.length; i++) {
            var p = path.join(dirs[i], "caption_engine.py");
            var pc = path.join(dirs[i], "caption_engine.pyc");
            if (fs.existsSync(p)) {
                return { script: p, cwd: dirs[i] };
            }
            if (fs.existsSync(pc)) {
                return { script: pc, cwd: dirs[i] };
            }
        }
        throw new Error("Could not locate caption_engine.py.");
    }

    var HOST_TIMEOUT_MS = 30000;        // ExtendScript call must answer within 30s
    var IDLE_TIMEOUT_MS = 120000;       // engine prints a heartbeat every ~10s
    var HARD_TIMEOUT_MS = 60 * 60000;   // absolute cap

    function logStep(msg, kind) {
        try {
            console.log("[AutoCaptions] " + msg);
        } catch (e) {}
        activeProgressKey = null;
        activeProgressVars = null;
        activeProgressRaw = msg;
        trackProgress(msg);
        if (genTimerId !== null) {
            refreshCapLiveDisplay();
        } else {
            setCapStatus(localizeProgressText(msg), kind || "");
        }
    }

    function logStepI18n(key, vars, kind) {
        var resolved = tr(key, vars);
        try {
            console.log("[AutoCaptions] " + resolved);
        } catch (e) {}
        activeProgressKey = key;
        activeProgressVars = vars || null;
        activeProgressRaw = resolved;
        if (genTimerId !== null) {
            refreshCapLiveDisplay();
        } else {
            idleState.statusKey = key;
            idleState.statusVars = vars || null;
            idleState.rawMsg = "";
            idleState.kind = kind || "";
            setCapStatus(resolved, kind || "");
        }
    }

    function setIdleOutcome(pillKey, pillVars, statusKey, statusVars, rawMsg, kind) {
        stopGenTimer();
        idleState.pillKey = pillKey;
        idleState.pillVars = pillVars || null;
        idleState.statusKey = statusKey;
        idleState.statusVars = statusVars || null;
        idleState.rawMsg = rawMsg || "";
        idleState.kind = kind || "";
        refreshCapLiveDisplay();
    }

    function hostCall(expr, label) {
        return new Promise(function (resolve, reject) {
            var done = false;
            var timer = setTimeout(function () {
                if (!done) {
                    done = true;
                    reject(new Error("Premiere (ExtendScript) did not respond within " +
                        (HOST_TIMEOUT_MS / 1000) + "s during: " + label + "."));
                }
            }, HOST_TIMEOUT_MS);
            shared.evalHost(expr).then(function (v) {
                if (!done) { done = true; clearTimeout(timer); resolve(v); }
            }, function (e) {
                if (!done) { done = true; clearTimeout(timer); reject(e); }
            });
        });
    }

    function formatSrtTimestamp(seconds) {
        var totalMs = Math.max(0, Math.round(Number(seconds || 0) * 1000));
        var h = Math.floor(totalMs / 3600000);
        var rem = totalMs % 3600000;
        var m = Math.floor(rem / 60000);
        rem = rem % 60000;
        var s = Math.floor(rem / 1000);
        var ms = rem % 1000;
        var hh = h < 10 ? "0" + h : String(h);
        var mm = m < 10 ? "0" + m : String(m);
        var ss = s < 10 ? "0" + s : String(s);
        var mmm = ms < 10 ? "00" + ms : (ms < 100 ? "0" + ms : String(ms));
        return hh + ":" + mm + ":" + ss + "," + mmm;
    }

    function normalizeLineFormatting(raw) {
        // keep the marks inside "don't", "3.5" and the casing of "iPhone"
        var stripped = String(raw || "").replace(/([A-Za-z])['’](?=[A-Za-z])/g, "$1\u0001").replace(/(\d)[.,:](?=\d)/g, function (m) { return m.charAt(0) + (m.charAt(1) === "." ? "\u0002" : (m.charAt(1) === "," ? "\u0003" : "\u0004")); });
        stripped = stripped.replace(/[.,،؛!?؟:"'«»()\[\]{}…—–]+/g, " ");
        stripped = stripped.replace(/[A-Za-z][A-Za-z0-9\u0001]*/g, function (w) {
            return /[A-Z]/.test(w.slice(1)) ? w : w.charAt(0).toUpperCase() + w.slice(1);
        });
        stripped = stripped.replace(/\u0001/g, "'").replace(/\u0002/g, ".").replace(/\u0003/g, ",").replace(/\u0004/g, ":");
        return stripped.replace(/\s+/g, " ").trim();
    }

    function parseSrtTimestampSec(ts) {
        var m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(ts || "");
        if (!m) { return 0; }
        return parseInt(m[1], 10) * 3600 +
            parseInt(m[2], 10) * 60 +
            parseInt(m[3], 10) +
            parseInt((m[4] + "00").substring(0, 3), 10) / 1000;
    }

    function parseSrtBlocks(srtText) {
        var rawBlocks = String(srtText || "").split(/\r?\n\r?\n+/);
        var parsed = [];
        for (var i = 0; i < rawBlocks.length; i++) {
            var lines = rawBlocks[i].split(/\r?\n/);
            var timeLine = "";
            var textParts = [];
            for (var j = 0; j < lines.length; j++) {
                var ln = lines[j].trim();
                if (!ln) { continue; }
                if (!timeLine && ln.indexOf("-->") !== -1) {
                    timeLine = ln;
                    continue;
                }
                if (!timeLine && /^\d+$/.test(ln)) {
                    continue;
                }
                textParts.push(ln);
            }
            if (timeLine && textParts.length) {
                var arrowParts = timeLine.split("-->");
                parsed.push({
                    timeLine: timeLine,
                    startSec: parseSrtTimestampSec(arrowParts[0]),
                    endSec: parseSrtTimestampSec(arrowParts[1]),
                    text: textParts.join(" "),
                    flags: []
                });
            }
        }
        return parsed;
    }

    function rebuildSrtFromBlocks(blocks) {
        var chunks = [];
        for (var i = 0; i < blocks.length; i++) {
            chunks.push((i + 1) + "\n" + blocks[i].timeLine + "\n" + blocks[i].text + "\n");
        }
        return chunks.join("\n");
    }

    function cancelHidePopover() {
        if (popoverHideTimer !== null) {
            clearTimeout(popoverHideTimer);
            popoverHideTimer = null;
        }
    }

    function hideProofPopover() {
        cancelHidePopover();
        if (proofPopover) {
            proofPopover.hidden = true;
            proofPopover.innerHTML = "";
        }
    }

    function scheduleHidePopover() {
        cancelHidePopover();
        popoverHideTimer = setTimeout(function () {
            hideProofPopover();
        }, 220);
    }

    function isTokenBoundary(str, start, end) {
        var boundaryRe = /[\s.,،؛!?؟:"'«»()\[\]{}…—–]/;
        var beforeOk = (start <= 0) || boundaryRe.test(str.charAt(start - 1));
        var afterOk = (end >= str.length) || boundaryRe.test(str.charAt(end));
        return beforeOk && afterOk;
    }

    function normalizeArabicSearchChars(str) {
        return String(str || "")
            .replace(/[أإآ]/g, "ا")
            .replace(/ة/g, "ه")
            .replace(/ى/g, "ي");
    }

    function findWholeTokenMatches(text, wrong, flagRef) {
        var found = [];
        var w = String(wrong || "").replace(/\s+/g, " ").trim();
        if (!w || !text) { return found; }
        function scan(haystack, needle) {
            var res = [];
            var searchFrom = 0;
            while (searchFrom < haystack.length) {
                var pos = haystack.indexOf(needle, searchFrom);
                if (pos === -1) { break; }
                var endPos = pos + needle.length;
                if (isTokenBoundary(text, pos, endPos)) {
                    res.push({ start: pos, end: endPos, flag: flagRef });
                    searchFrom = endPos;
                } else {
                    searchFrom = pos + 1;
                }
            }
            return res;
        }
        found = scan(text, w);
        if (!found.length) {
            var strippedW = w.replace(/^[.,،؛!?؟:"'«»()\[\]{}…—–]+|[.,،؛!?؟:"'«»()\[\]{}…—–]+$/g, "").trim();
            if (strippedW && strippedW !== w) {
                found = scan(text, strippedW);
                w = strippedW;
            }
        }
        if (!found.length) {
            var lowerText = text.toLowerCase();
            var lowerW = w.toLowerCase();
            if (lowerW && lowerText.length === text.length) {
                found = scan(lowerText, lowerW);
            }
        }
        if (!found.length) {
            var normText = normalizeArabicSearchChars(text).toLowerCase();
            var normW = normalizeArabicSearchChars(w).toLowerCase();
            if (normW && normText.length === text.length) {
                found = scan(normText, normW);
            }
        }
        return found;
    }

    function countTotalFlagOccurrences(blocks) {
        if (!Array.isArray(blocks)) { return 0; }
        var total = 0;
        for (var i = 0; i < blocks.length; i++) {
            var blk = blocks[i];
            var flags = (blk && blk.flags) || [];
            for (var f = 0; f < flags.length; f++) {
                if (!flags[f] || !flags[f].suggestions || !flags[f].suggestions.length) { continue; }
                total += findWholeTokenMatches(String(blk.text || ""), flags[f].wrong, flags[f]).length;
            }
        }
        return total;
    }

    function renderGeminiRunNote() {
        if (!geminiNoteEl) { return; }
        if (!lastSummaryData || !lastSummaryData.geminiState) {
            geminiNoteEl.hidden = true;
            geminiNoteEl.textContent = "";
            geminiNoteEl.className = "gemini-run-note";
            return;
        }
        var st = lastSummaryData.geminiState;
        var provLabel = st.provider || "AI";
        geminiNoteEl.hidden = false;
        if (st.mode === "active") {
            var liveCount = countTotalFlagOccurrences(lastSummaryData.blocks);
            var fixCount = Number(st.fixes) || 0;
            var lineTotal = (lastSummaryData.blocks && lastSummaryData.blocks.length) || 0;
            if (fixCount > 0 && liveCount > 0) {
                geminiNoteEl.className = "gemini-run-note note-flagged";
                geminiNoteEl.textContent = tr("gemNoteAppliedFlagged", { prov: provLabel, fixes: fixCount, lines: lineTotal, n: liveCount });
            } else if (fixCount > 0) {
                geminiNoteEl.className = "gemini-run-note note-clean";
                geminiNoteEl.textContent = tr("gemNoteAppliedClean", { prov: provLabel, fixes: fixCount, lines: lineTotal });
            } else if (liveCount > 0) {
                geminiNoteEl.className = "gemini-run-note note-flagged";
                geminiNoteEl.textContent = tr("gemNoteFlagged", { prov: provLabel, n: liveCount });
            } else {
                geminiNoteEl.className = "gemini-run-note note-clean";
                geminiNoteEl.textContent = tr("gemNoteClean", { prov: provLabel, lines: lineTotal });
            }
        } else if (st.mode === "fallback") {
            geminiNoteEl.className = "gemini-run-note note-fallback";
            geminiNoteEl.textContent = tr("gemNoteFallback", { reason: (window.MvpCapExtra ? window.MvpCapExtra.friendly(st.reason || "offline") : st.reason || "offline") });
        } else {
            geminiNoteEl.className = "gemini-run-note";
            geminiNoteEl.textContent = tr("gemNoteOffline");
        }
    }

    function removeFlagFromBlock(blk, wrongWord) {
        if (!blk || !blk.flags) { return; }
        var kept = [];
        for (var i = 0; i < blk.flags.length; i++) {
            if (blk.flags[i].wrong !== wrongWord) {
                kept.push(blk.flags[i]);
            }
        }
        blk.flags = kept;
    }

    function openProofPopover(anchorEl, blk, flagObj, matchRange) {
        if (!proofPopover || !anchorEl || !flagObj) { return; }
        cancelHidePopover();
        proofPopover.innerHTML = "";
        proofPopover.setAttribute("dir", "auto");

        var sugs = flagObj.suggestions || [];
        for (var i = 0; i < sugs.length; i++) {
            (function (sugText) {
                var btn = document.createElement("button");
                btn.type = "button";
                btn.className = "proof-sug-btn";
                btn.textContent = sugText;
                btn.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    var cleanedSug = String(sugText || "")
                        .replace(/[.,،؛!?؟:"'«»()\[\]{}…—–]+/g, " ")
                        .replace(/\s+/g, " ")
                        .trim();
                    if (cleanedSug) {
                        var curText = String(blk.text || "");
                        var surfaceWrong = flagObj.wrong;
                        if (matchRange && matchRange.start >= 0 && matchRange.end > matchRange.start && matchRange.end <= curText.length) {
                            surfaceWrong = curText.substring(matchRange.start, matchRange.end) || flagObj.wrong;
                            blk.text = (curText.substring(0, matchRange.start) + cleanedSug + curText.substring(matchRange.end))
                                .replace(/\s+/g, " ").trim();
                        } else {
                            var fallbackMatches = findWholeTokenMatches(curText, flagObj.wrong, flagObj);
                            if (fallbackMatches.length) {
                                var fm = fallbackMatches[0];
                                surfaceWrong = curText.substring(fm.start, fm.end) || flagObj.wrong;
                                blk.text = (curText.substring(0, fm.start) + cleanedSug + curText.substring(fm.end))
                                    .replace(/\s+/g, " ").trim();
                            }
                        }
                        learnPair(surfaceWrong, cleanedSug);
                        if (normalizeArabicSearchChars(cleanedSug).toLowerCase() === normalizeArabicSearchChars(flagObj.wrong).toLowerCase()) {
                            removeFlagFromBlock(blk, flagObj.wrong);
                        }
                    }
                    if (findWholeTokenMatches(String(blk.text || ""), flagObj.wrong, flagObj).length === 0) {
                        removeFlagFromBlock(blk, flagObj.wrong);
                    }
                    hideProofPopover();
                    syncBlocksToDisk();
                    renderCaptionSummary();
                });
                proofPopover.appendChild(btn);
            })(sugs[i]);
        }

        var ignoreBtn = document.createElement("button");
        ignoreBtn.type = "button";
        ignoreBtn.className = "btn-ghost proof-ignore-btn";
        ignoreBtn.textContent = tr("capIgnoreFlagBtn");
        ignoreBtn.addEventListener("click", function (ev) {
            ev.stopPropagation();
            removeFlagFromBlock(blk, flagObj.wrong);
            hideProofPopover();
            renderCaptionSummary();
        });
        proofPopover.appendChild(ignoreBtn);

        proofPopover.hidden = false;
        var rect = anchorEl.getBoundingClientRect();
        var popW = proofPopover.offsetWidth || 160;
        var popH = proofPopover.offsetHeight || 34;
        var left = Math.max(6, Math.min(window.innerWidth - popW - 6, rect.left));
        var top = rect.top - popH - 6;
        if (top < 6) {
            top = Math.min(window.innerHeight - popH - 6, rect.bottom + 6);
        }
        proofPopover.style.left = Math.round(left) + "px";
        proofPopover.style.top = Math.round(top) + "px";
    }

    function renderBlockTextWithFlags(container, blk) {
        container.innerHTML = "";
        var text = String(blk.text || "");
        var flags = blk.flags || [];
        if (!flags.length) {
            container.textContent = text;
            return;
        }
        var matches = [];
        for (var f = 0; f < flags.length; f++) {
            var w = String(flags[f].wrong || "").trim();
            if (!w || !flags[f].suggestions || !flags[f].suggestions.length) { continue; }
            var found = findWholeTokenMatches(text, w, flags[f]);
            for (var fm = 0; fm < found.length; fm++) {
                matches.push(found[fm]);
            }
        }
        if (!matches.length) {
            container.textContent = text;
            return;
        }
        matches.sort(function (a, b) {
            return a.start !== b.start ? (a.start - b.start) : ((b.end - b.start) - (a.end - a.start));
        });
        var cursor = 0;
        for (var m = 0; m < matches.length; m++) {
            var item = matches[m];
            if (item.start < cursor) { continue; }
            if (item.start > cursor) {
                container.appendChild(document.createTextNode(text.substring(cursor, item.start)));
            }
            (function (matchedFlag, surfaceText, rangeObj) {
                var span = document.createElement("span");
                span.className = "cap-flagged-word";
                span.textContent = surfaceText;
                span.addEventListener("mouseenter", function () {
                    openProofPopover(span, blk, matchedFlag, rangeObj);
                });
                span.addEventListener("mouseleave", function () {
                    scheduleHidePopover();
                });
                span.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    openProofPopover(span, blk, matchedFlag, rangeObj);
                });
                container.appendChild(span);
            })(item.flag, text.substring(item.start, item.end), { start: item.start, end: item.end });
            cursor = item.end;
        }
        if (cursor < text.length) {
            container.appendChild(document.createTextNode(text.substring(cursor)));
        }
    }

    function syncBlocksToDisk() {
        if (!lastSummaryData) { return; }
        lastSummaryData.count = lastSummaryData.blocks.length;
        lastSrtText = rebuildSrtFromBlocks(lastSummaryData.blocks);
        if (lastSrtPath) {
            try {
                fs.writeFileSync(lastSrtPath, lastSrtText, "utf8");
            } catch (eWrite) {}
        }
        idleState.pillKey = "capCount";
        idleState.pillVars = { n: lastSummaryData.count };
        if (idleState.statusKey === "capDone" && idleState.statusVars) {
            idleState.statusVars.n = lastSummaryData.count;
        }
        refreshCapLiveDisplay();
    }

    function renderCaptionSummary() {
        hideProofPopover();
        renderGeminiRunNote();
        if (!summaryMeta || !sampleCards) { return; }
        if (!lastSummaryData) {
            summaryMeta.hidden = true;
            summaryMeta.innerHTML = "";
            sampleCards.hidden = true;
            sampleCards.innerHTML = "";
            return;
        }
        summaryMeta.innerHTML = "";
        var baseModeLabel = lastSummaryData.modeVal === "auto"
            ? tr("capWordsAuto")
            : String(lastSummaryData.modeVal);
        var modeLabel = baseModeLabel + (lastSummaryData.lineMode === "strict" ? " · Strict" : " · Smart");
        var stats = [
            { label: tr("statCaptions"), val: String(lastSummaryData.count), ltr: true },
            { label: tr("statMode"), val: modeLabel, ltr: false },
            { label: tr("statElapsed"), val: lastSummaryData.totalSec + "s", ltr: true }
        ];
        for (var s = 0; s < stats.length; s++) {
            var sc = document.createElement("div");
            sc.className = "summary-stat-card";
            var lb = document.createElement("span");
            lb.className = "summary-stat-label";
            lb.textContent = stats[s].label;
            var vl = document.createElement("span");
            vl.className = "summary-stat-val";
            if (stats[s].ltr) { vl.setAttribute("dir", "ltr"); }
            vl.textContent = stats[s].val;
            sc.appendChild(lb);
            sc.appendChild(vl);
            summaryMeta.appendChild(sc);
        }
        summaryMeta.hidden = false;

        sampleCards.innerHTML = "";
        var blocks = lastSummaryData.blocks || [];
        var selIdx = lastSummaryData.selectedIdx;

        for (var c = 0; c < blocks.length; c++) {
            (function (idx) {
                var blk = blocks[idx];
                var isSelected = selIdx === idx;
                var lineCard = document.createElement("div");
                lineCard.className = "caption-line-card" + (isSelected ? " selected" : "");

                var head = document.createElement("div");
                head.className = "cap-card-head";
                head.setAttribute("dir", "ltr");
                var numSpan = document.createElement("span");
                numSpan.textContent = "#" + (idx + 1);

                var metaRight = document.createElement("span");
                metaRight.className = "cap-card-meta-right";
                var timeSpan = document.createElement("span");
                timeSpan.className = "cap-card-time";
                timeSpan.textContent = blk.startSec.toFixed(1) + "s - " + blk.endSec.toFixed(1) + "s";
                metaRight.appendChild(timeSpan);

                head.appendChild(numSpan);
                head.appendChild(metaRight);
                lineCard.appendChild(head);

                var txtDiv = document.createElement("div");
                txtDiv.className = "cap-card-text";
                txtDiv.setAttribute("dir", "auto");
                renderBlockTextWithFlags(txtDiv, blk);
                lineCard.appendChild(txtDiv);

                if (isSelected) {
                    var editor = document.createElement("div");
                    editor.className = "cap-card-editor";
                    editor.addEventListener("click", function (ev) { ev.stopPropagation(); });

                    var editIn = document.createElement("input");
                    editIn.type = "text";
                    editIn.className = "cap-edit-input";
                    editIn.setAttribute("dir", "auto");
                    editIn.value = blk.text;

                    function saveEditedLine() {
                        var cleaned = editIn.value.trim();
                        if (cleaned) {
                            if (cleaned !== blk.text) { learnFromEdit(blk.text, cleaned); }
                            blk.text = cleaned;
                            syncBlocksToDisk();
                        }
                        lastSummaryData.selectedIdx = -1;
                        renderCaptionSummary();
                    }

                    editIn.addEventListener("keydown", function (ev) {
                        if (ev.key === "Enter") {
                            ev.preventDefault();
                            saveEditedLine();
                        } else if (ev.key === "Escape") {
                            ev.preventDefault();
                            lastSummaryData.selectedIdx = -1;
                            renderCaptionSummary();
                        }
                    });

                    var actRow = document.createElement("div");
                    actRow.className = "cap-card-actions";

                    var jumpBtn = document.createElement("button");
                    jumpBtn.type = "button";
                    jumpBtn.className = "btn-ghost cap-act-btn";
                    jumpBtn.textContent = tr("capJumpBtn");
                    jumpBtn.addEventListener("click", function () {
                        hostCall("AutoRazorHost.seekToSeconds(" + JSON.stringify(blk.startSec) + ")", "seek").catch(function () {});
                    });

                    var saveBtn = document.createElement("button");
                    saveBtn.type = "button";
                    saveBtn.className = "btn-ghost cap-act-btn";
                    saveBtn.textContent = tr("capSaveLineBtn");
                    saveBtn.addEventListener("click", saveEditedLine);

                    var delBtn = document.createElement("button");
                    delBtn.type = "button";
                    delBtn.className = "btn-ghost cap-act-btn cap-act-del";
                    delBtn.textContent = tr("capDeleteLineBtn");
                    delBtn.addEventListener("click", function () {
                        blocks.splice(idx, 1);
                        lastSummaryData.selectedIdx = -1;
                        syncBlocksToDisk();
                        renderCaptionSummary();
                    });

                    actRow.appendChild(jumpBtn);
                    actRow.appendChild(saveBtn);
                    actRow.appendChild(delBtn);
                    editor.appendChild(editIn);
                    editor.appendChild(actRow);
                    lineCard.appendChild(editor);
                }

                lineCard.addEventListener("click", function () {
                    hostCall("AutoRazorHost.seekToSeconds(" + JSON.stringify(blk.startSec) + ")", "seek").catch(function () {});
                    lastSummaryData.selectedIdx = isSelected ? -1 : idx;
                    renderCaptionSummary();
                });

                sampleCards.appendChild(lineCard);
            })(c);
        }
        sampleCards.hidden = blocks.length === 0;
    }

    function runEngine(requestFile, runHandle) {
        return new Promise(function (resolve, reject) {
            if (runHandle && runHandle.cancelled) {
                reject({ isCancelled: true });
                return;
            }
            var engine, py;
            try {
                engine = findEngineScript(shared.resolveBridgeLocation().rootDir);
                py = shared.resolvePythonCommand();
            } catch (err) {
                reject(err);
                return;
            }
            var args = py.prefixArgs.concat([engine.script, "--request-file", requestFile]);
            var child, settled = false, outBuf = "", errTail = "", idleTimer, hardTimer;

            function finish(err, val) {
                if (settled) { return; }
                settled = true;
                clearTimeout(idleTimer);
                clearTimeout(hardTimer);
                if (runHandle) { runHandle.kill = null; }
                if (err) { reject(err); } else { resolve(val); }
            }
            function killChild() {
                if (shared && shared.killProcessTree) {
                    shared.killProcessTree(child);
                } else {
                    try { child.kill(); } catch (e) {}
                }
            }
            function armIdle() {
                clearTimeout(idleTimer);
                idleTimer = setTimeout(function () {
                    killChild();
                    finish(new Error("Caption engine produced no output for " + (IDLE_TIMEOUT_MS / 1000) +
                        "s and was stopped. Last: " + (errTail || "(nothing)")));
                }, IDLE_TIMEOUT_MS);
            }

            try {
                child = childProcess.spawn(py.exe, args, { cwd: engine.cwd, windowsHide: true, detached: process.platform !== "win32" });
            } catch (eSpawn) {
                reject(new Error("Cannot start caption engine: " + eSpawn.message));
                return;
            }
            if (runHandle) {
                runHandle.kill = function () {
                    killChild();
                    finish({ isCancelled: true });
                };
            }
            armIdle();
            hardTimer = setTimeout(function () {
                killChild();
                finish(new Error("Caption generation exceeded " + (HARD_TIMEOUT_MS / 60000) + " minutes and was stopped."));
            }, HARD_TIMEOUT_MS);

            child.on("error", function (e) {
                if (runHandle && runHandle.cancelled) { finish({ isCancelled: true }); return; }
                finish(new Error("Caption engine error: " + e.message));
            });
            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");
            var errRest = "";
            child.stdout.on("data", function (d) {
                outBuf += d;
                armIdle();
            });
            child.stderr.on("data", function (d) {
                armIdle();
                var lines = (errRest + d).split(/\r?\n/);
                errRest = lines.pop();
                for (var i = 0; i < lines.length; i++) {
                    var ln = lines[i].trim();
                    if (!ln) { continue; }
                    errTail = ln;
                    if (ln.indexOf("PROGRESS: ") === 0) {
                        var prog = ln.substring(10);
                        if (prog.indexOf("python:") === 0 || prog.indexOf("ffmpeg:") === 0) {
                            continue;
                        }
                        logStep(prog);
                    }
                }
            });
            child.on("close", function (code) {
                if (errRest.trim()) { errTail = errRest.trim(); }
                if (runHandle && runHandle.cancelled) {
                    finish({ isCancelled: true });
                    return;
                }
                var text = outBuf.trim();
                if (!text) {
                    finish(new Error("Caption engine exited (code " + code + ") with no output. " + (errTail || "")));
                    return;
                }
                try {
                    finish(null, JSON.parse(text));
                } catch (eParse) {
                    finish(new Error("Unreadable engine output (code " + code + "): " + text.substring(0, 200)));
                }
            });
        });
    }


    // ---- Enforced Single-Batch Dual-AI Supervisor (Gemini <-> Groq) & Smart/Strict Grouping ----
    var AI_SUP_TIMEOUT_MS = 45000;
    var VERIFIED_GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.8-flash"];
    var VERIFIED_GROQ_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
    var DANGLING_WORDS_SET = {
        "في": 1, "من": 1, "على": 1, "علي": 1, "عن": 1, "مع": 1, "إلى": 1, "الى": 1,
        "إن": 1, "ان": 1, "أن": 1, "لو": 1, "عشان": 1, "علشان": 1, "اللي": 1, "يا": 1,
        "و": 1, "أو": 1, "او": 1, "مش": 1, "ما": 1, "لم": 1, "لن": 1, "كل": 1, "أي": 1,
        "اي": 1, "غير": 1, "بدون": 1, "زي": 1, "قبل": 1, "بعد": 1, "بين": 1, "تحت": 1,
        "فوق": 1, "لما": 1, "لأن": 1, "لان": 1, "كأن": 1, "ولا": 1, "بس": 1,
        "the": 1, "a": 1, "an": 1, "to": 1, "in": 1, "on": 1, "at": 1, "of": 1, "for": 1,
        "with": 1, "from": 1, "by": 1, "and": 1, "or": 1, "but": 1, "if": 1, "that": 1,
        "this": 1, "these": 1, "those": 1, "my": 1, "your": 1, "our": 1, "their": 1
    };

    function delayMs(ms, runHandle) {
        return new Promise(function (resolve, reject) {
            if (runHandle && runHandle.cancelled) { reject({ isCancelled: true }); return; }
            setTimeout(function () {
                if (runHandle && runHandle.cancelled) { reject({ isCancelled: true }); return; }
                resolve();
            }, ms);
        });
    }

    function dedupeList(items) {
        var out = [];
        for (var i = 0; i < items.length; i++) {
            var s = String(items[i] || "").trim();
            if (s && out.indexOf(s) === -1) { out.push(s); }
        }
        return out;
    }

    function makeBlockFromWordSlice(wordSlice) {
        var toks = [];
        for (var k = 0; k < wordSlice.length; k++) {
            var tStr = String(wordSlice[k].text || "").trim();
            if (tStr) { toks.push(tStr); }
        }
        var sSec = Number(wordSlice[0].start || 0);
        var eSec = Math.max(sSec + 0.08, Number(wordSlice[wordSlice.length - 1].end || (sSec + 0.20)));
        var txt = normalizeLineFormatting(toks.join(" "));
        if (!txt) { return null; }
        return {
            timeLine: formatSrtTimestamp(sSec) + " --> " + formatSrtTimestamp(eSec),
            startSec: sSec,
            endSec: eSec,
            text: txt,
            flags: []
        };
    }

    // Strict mode: exact target word count per line even if mid-sentence
    function groupWordsStrictJs(words, maxWords) {
        if (!Array.isArray(words) || !words.length) { return []; }
        var step = (maxWords === "auto") ? 3 : Math.max(1, parseInt(maxWords, 10) || 3);
        var out = [];
        for (var pos = 0; pos < words.length; pos += step) {
            var blk = makeBlockFromWordSlice(words.slice(pos, pos + step));
            if (blk) { out.push(blk); }
        }
        return out;
    }

    function partitionSentenceSmartJs(sent, target) {
        var m = sent.length;
        if (!m) { return []; }
        if (target <= 1) { return groupWordsStrictJs(sent, 1); }
        var minW = Math.max(2, target - 1);
        var maxW = target + 1;
        if (m <= maxW) {
            var single = makeBlockFromWordSlice(sent);
            return single ? [single] : [];
        }
        var inf = 1e9;
        var dp = new Array(m + 1);
        var nxt = new Array(m + 1);
        for (var z = 0; z <= m; z++) { dp[z] = inf; nxt[z] = -1; }
        dp[m] = 0;

        for (var i = m - 1; i >= 0; i--) {
            var rem = m - i;
            if (rem === 1) { continue; }
            var maxTry = Math.min(maxW, rem);
            for (var len = 2; len <= maxTry; len++) {
                var j = i + len;
                if (dp[j] >= inf * 0.5) { continue; }
                var cost = Math.abs(len - target) * 1.15;
                if (len < minW) { cost += (minW - len) * 2.2; }
                var charLen = Math.max(0, len - 1);
                for (var c = i; c < j; c++) { charLen += String(sent[c].text || "").length; }
                if (charLen > 36) { cost += (charLen - 36) * 0.25; }
                if (j < m) {
                    var lastTok = String(sent[j - 1].text || "").trim().toLowerCase();
                    if (DANGLING_WORDS_SET[lastTok] || lastTok.indexOf("الـ") === 0) {
                        cost += 4.5;
                    }
                    var gap = Math.max(0, Number(sent[j].start || 0) - Number(sent[j - 1].end || 0));
                    if (sent[j - 1].comma) { cost -= 2.2; }
                    if (gap >= 0.25) { cost -= 2.0; }
                    else if (gap >= 0.12) { cost -= 0.9; }
                }
                var total = cost + dp[j];
                if (total < dp[i]) {
                    dp[i] = total;
                    nxt[i] = j;
                }
            }
        }

        var blocks = [];
        var cur = 0;
        while (cur < m) {
            var endIdx = nxt[cur];
            if (endIdx <= cur) {
                var left = m - cur;
                if (left <= maxW) {
                    endIdx = m;
                } else {
                    var step = target;
                    if (left - step === 1 && step > 2) { step--; }
                    endIdx = Math.min(m, cur + step);
                }
            }
            var blk = makeBlockFromWordSlice(sent.slice(cur, endIdx));
            if (blk) { blocks.push(blk); }
            cur = endIdx;
        }
        return blocks;
    }

    // Smart / Flexible mode: sentence-boundary & pause aware with ±1 word flexibility around target
    function groupWordsSmartJs(words, maxWords) {
        if (!Array.isArray(words) || !words.length) { return []; }
        var target = (maxWords === "auto") ? 3 : Math.max(1, parseInt(maxWords, 10) || 3);
        if (target === 1) { return groupWordsStrictJs(words, 1); }

        var sentences = [[words[0]]];
        for (var i = 1; i < words.length; i++) {
            var prevW = words[i - 1];
            var curW = words[i];
            var gap = Math.max(0, Number(curW.start || 0) - Number(prevW.end || 0));
            var curSent = sentences[sentences.length - 1];
            if (prevW.eos || gap >= 0.42 || (prevW.comma && gap >= 0.22 && curSent.length >= Math.max(2, target - 1))) {
                sentences.push([curW]);
            } else {
                curSent.push(curW);
            }
        }

        // Prevent a trailing/isolated 1-word fragment unless separated by a very long explicit pause (>= 1.0s) or true 1-word sentence
        var LONG_PAUSE_SEC = 1.0;
        var merged = [];
        for (var s = 0; s < sentences.length; s++) {
            var curSentArr = sentences[s];
            if (curSentArr.length === 1 && merged.length > 0) {
                var prevSentArr = merged[merged.length - 1];
                var prevLast = prevSentArr[prevSentArr.length - 1];
                var onlyW = curSentArr[0];
                var gapBefore = Math.max(0, Number(onlyW.start || 0) - Number(prevLast.end || 0));
                var isLongPauseBefore = gapBefore >= LONG_PAUSE_SEC || (prevLast.eos && gapBefore >= 0.65);
                var isStandaloneMid = (s + 1 < sentences.length) && onlyW.eos &&
                    Math.max(0, Number(sentences[s + 1][0].start || 0) - Number(onlyW.end || 0)) >= 0.65;
                if (!isLongPauseBefore && !isStandaloneMid) {
                    prevSentArr.push(onlyW);
                    continue;
                }
            }
            merged.push(curSentArr);
        }
        if (merged.length > 1 && merged[0].length === 1) {
            var firstW = merged[0][0];
            var nextFirst = merged[1][0];
            var gapAfter0 = Math.max(0, Number(nextFirst.start || 0) - Number(firstW.end || 0));
            if (gapAfter0 < LONG_PAUSE_SEC && !(firstW.eos && gapAfter0 >= 0.65)) {
                merged[1].unshift(firstW);
                merged.shift();
            }
        }

        var out = [];
        for (var ms = 0; ms < merged.length; ms++) {
            var partBlocks = partitionSentenceSmartJs(merged[ms], target);
            for (var b = 0; b < partBlocks.length; b++) { out.push(partBlocks[b]); }
        }
        return out;
    }

    function buildBlocksFromSmartAiGroups(words, groups, maxWords) {
        if (!Array.isArray(groups) || !groups.length || !Array.isArray(words) || !words.length) {
            return null;
        }
        var target = (maxWords === "auto") ? 3 : Math.max(1, parseInt(maxWords, 10) || 3);
        var maxAllowed = target + 1;
        var ranges = [];
        var expected = 0;
        for (var i = 0; i < groups.length; i++) {
            var g = groups[i];
            if (!Array.isArray(g) || g.length < 2) { return null; }
            var sIdx = parseInt(g[0], 10);
            var eIdx = parseInt(g[1], 10);
            if (isNaN(sIdx) || isNaN(eIdx) || sIdx !== expected || eIdx < sIdx || eIdx >= words.length) {
                return null;
            }
            var count = eIdx - sIdx + 1;
            if (count > maxAllowed) {
                return null;
            }
            // Enforce strict sentence-boundary guardrail: never merge across eos or hard pause (>= 0.45s)
            for (var w = sIdx; w < eIdx; w++) {
                var gap = Number(words[w + 1].start || 0) - Number(words[w].end || 0);
                if (words[w].eos || gap >= 0.45) {
                    return null;
                }
            }
            ranges.push([sIdx, eIdx]);
            expected = eIdx + 1;
        }
        if (expected !== words.length || !ranges.length) {
            return null;
        }

        // Rebalance any 1-word orphan line with its adjacent line within maxAllowed unless at a very long explicit pause
        if (target >= 2 && ranges.length > 1) {
            var LONG_PAUSE_SEC = 1.0;
            for (var r = ranges.length - 1; r >= 0; r--) {
                var rng = ranges[r];
                if (rng[0] !== rng[1]) { continue; }
                var idx = rng[0];
                var gapBefore = idx > 0 ? Math.max(0, Number(words[idx].start || 0) - Number(words[idx - 1].end || 0)) : 999;
                var gapAfter = (idx + 1 < words.length) ? Math.max(0, Number(words[idx + 1].start || 0) - Number(words[idx].end || 0)) : 999;
                var isolatedBefore = (idx === 0) || gapBefore >= LONG_PAUSE_SEC || (words[idx - 1].eos && gapBefore >= 0.65);
                var isolatedAfter = (idx === words.length - 1) || gapAfter >= LONG_PAUSE_SEC || (words[idx].eos && gapAfter >= 0.65);
                if (isolatedBefore && isolatedAfter) { continue; }

                if (r > 0 && gapBefore < LONG_PAUSE_SEC && !(words[idx - 1].eos && gapBefore >= 0.65)) {
                    var prevRng = ranges[r - 1];
                    var prevCount = prevRng[1] - prevRng[0] + 1;
                    if (prevCount + 1 <= maxAllowed && gapBefore < 0.45 && !words[idx - 1].eos) {
                        prevRng[1] = rng[1];
                        ranges.splice(r, 1);
                    } else if (prevCount >= 3 && gapBefore < 0.45 && !words[idx - 1].eos) {
                        prevRng[1] -= 1;
                        rng[0] -= 1;
                    }
                } else if (r === 0 && ranges.length > 1 && gapAfter < LONG_PAUSE_SEC && !(words[idx].eos && gapAfter >= 0.65)) {
                    var nextRng = ranges[1];
                    var nextCount = nextRng[1] - nextRng[0] + 1;
                    if (nextCount + 1 <= maxAllowed && gapAfter < 0.45 && !words[idx].eos) {
                        nextRng[0] = rng[0];
                        ranges.splice(0, 1);
                    } else if (nextCount >= 3 && gapAfter < 0.45 && !words[idx].eos) {
                        rng[1] += 1;
                        nextRng[0] += 1;
                    }
                }
            }
        }

        var built = [];
        for (var bi = 0; bi < ranges.length; bi++) {
            var blk = makeBlockFromWordSlice(words.slice(ranges[bi][0], ranges[bi][1] + 1));
            if (blk) { built.push(blk); }
        }
        return built.length ? built : null;
    }

    function sanitizeFlags(rawFlags) {
        var out = [];
        var seen = {};
        if (!Array.isArray(rawFlags)) { return out; }
        for (var i = 0; i < rawFlags.length; i++) {
            var item = rawFlags[i];
            if (!item || typeof item !== "object") { continue; }
            var rawWrong = (typeof item.wrong === "string" && item.wrong) ||
                (typeof item.word === "string" && item.word) ||
                (typeof item.token === "string" && item.token) || "";
            var wrong = rawWrong.replace(/^[.,،؛!?؟:"'«»()\[\]{}…—–]+|[.,،؛!?؟:"'«»()\[\]{}…—–]+$/g, "").replace(/\s+/g, " ").trim();
            if (!wrong || wrong.length < 2) { continue; }
            var rawSugs = Array.isArray(item.suggestions)
                ? item.suggestions
                : (Array.isArray(item.alternatives) ? item.alternatives : (typeof item.suggestion === "string" ? [item.suggestion] : []));
            var sugs = [];
            for (var j = 0; j < rawSugs.length && sugs.length < 3; j++) {
                var s = String(rawSugs[j] || "")
                    .replace(/[.,،؛!?؟:"'«»()\[\]{}…—–]+/g, " ")
                    .replace(/\s+/g, " ")
                    .trim();
                if (s && s !== wrong && sugs.indexOf(s) === -1) {
                    sugs.push(s);
                }
            }
            if (sugs.length && !seen[wrong]) {
                seen[wrong] = 1;
                out.push({ wrong: wrong, suggestions: sugs });
            }
        }
        return out;
    }

    function attachFlagsToBlocks(blocks, cleanFlags) {
        if (!Array.isArray(blocks)) { return; }
        for (var i = 0; i < blocks.length; i++) {
            var blk = blocks[i];
            var matched = [];
            if (cleanFlags && cleanFlags.length) {
                for (var f = 0; f < cleanFlags.length; f++) {
                    if (findWholeTokenMatches(String(blk.text || ""), cleanFlags[f].wrong, cleanFlags[f]).length > 0) {
                        matched.push({
                            wrong: cleanFlags[f].wrong,
                            suggestions: cleanFlags[f].suggestions.slice()
                        });
                    }
                }
            }
            blk.flags = matched;
        }
    }

    function parseJsonLoose(rawTxt) {
        var txt = String(rawTxt || "").trim()
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, "")
            .trim();
        if (!txt) { return null; }
        try { return JSON.parse(txt); } catch (e1) {}
        var firstBrace = txt.indexOf("{");
        var lastBrace = txt.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            try { return JSON.parse(txt.substring(firstBrace, lastBrace + 1)); } catch (e2) {}
        }
        return null;
    }

    function httpsJsonPost(hostname, pathStr, headers, bodyObj, runHandle, label) {
        return new Promise(function (resolve, reject) {
            if (runHandle && runHandle.cancelled) {
                reject({ isCancelled: true });
                return;
            }
            var bodyStr = JSON.stringify(bodyObj);
            var reqHeaders = {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(bodyStr, "utf8")
            };
            for (var hk in headers) {
                if (Object.prototype.hasOwnProperty.call(headers, hk)) {
                    reqHeaders[hk] = headers[hk];
                }
            }
            var settled = false;
            var timer = null;
            var req = https.request({
                hostname: hostname,
                port: 443,
                path: pathStr,
                method: "POST",
                headers: reqHeaders
            }, function (res) {
                var raw = "";
                res.setEncoding("utf8");
                res.on("data", function (chunk) { raw += chunk; });
                res.on("end", function () {
                    if (settled) { return; }
                    settled = true;
                    clearTimeout(timer);
                    resolve({ statusCode: res.statusCode || 0, body: raw });
                });
            });
            req.on("error", function (err) {
                if (settled) { return; }
                settled = true;
                clearTimeout(timer);
                reject(err);
            });
            timer = setTimeout(function () {
                if (settled) { return; }
                settled = true;
                try { req.destroy(); } catch (eD) {}
                reject(new Error(label + " request timed out."));
            }, AI_SUP_TIMEOUT_MS + (JSON.stringify(bodyObj).length > 1000000 ? 135000 : 0)); // attached audio uploads slowly

            if (runHandle) {
                runHandle.kill = function () {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timer);
                        try { req.destroy(); } catch (eK) {}
                        reject({ isCancelled: true });
                    }
                };
            }
            req.write(bodyStr, "utf8");
            req.end();
        });
    }

    function extractApiErrorDetail(rawBody) {
        try {
            var parsed = JSON.parse(String(rawBody || ""));
            var msg = parsed && parsed.error && (parsed.error.message || parsed.error.status || parsed.error.code);
            if (msg) {
                return String(msg).replace(/\s+/g, " ").trim().substring(0, 160);
            }
        } catch (e) {}
        return "";
    }

    function callGeminiSingleBatch(primaryModel, apiKey, promptStr, runHandle) {
        var models = dedupeList([primaryModel].concat(VERIFIED_GEMINI_MODELS));
        var mIdx = 0;

        function tryModel(retryCount) {
            if (runHandle && runHandle.cancelled) { return Promise.reject({ isCancelled: true }); }
            var mod = models[mIdx];
            var genCfg = {
                temperature: 0.1,
                maxOutputTokens: 32768,
                responseMimeType: "application/json"
            };
            if (mod.indexOf("2.5") !== -1 && retryCount === 0) {
                genCfg.thinkingConfig = { thinkingBudget: 0 };
            } else if ((mod.indexOf("3.6") !== -1 || mod.indexOf("3.7") !== -1 || mod.indexOf("3.8") !== -1) && retryCount === 0) {
                genCfg.thinkingConfig = { thinkingLevel: "low" };
            }
            return httpsJsonPost(
                "generativelanguage.googleapis.com",
                "/v1beta/models/" + encodeURIComponent(mod) + ":generateContent",
                { "x-goog-api-key": apiKey },
                {
                    contents: [{ role: "user", parts: runHandle && runHandle.sendAudio && runHandle.reviewAudio
                        ? [{ text: promptStr + "\nThe audio of this run is attached. Listen to it and also fix any word that differs from what is actually said. Keep the Egyptian dialect as spoken and keep English words in English." },
                           { inline_data: { mime_type: "audio/mp3", data: runHandle.reviewAudio } }]
                        : [{ text: promptStr }] }],
                    generationConfig: genCfg
                },
                runHandle,
                "Gemini"
            ).then(function (resp) {
                var sc = resp.statusCode || 0;
                // Automatic model fallback on HTTP 404 or unsupported thinkingConfig (400)
                if (sc === 400 && genCfg.thinkingConfig) {
                    return tryModel(1);
                }
                if (sc === 404 || sc === 400) {
                    if (mIdx + 1 < models.length) {
                        mIdx++;
                        return tryModel(0);
                    }
                    var d400 = extractApiErrorDetail(resp.body);
                    throw new Error("Gemini HTTP " + sc + " [" + mod + "]" + (d400 ? " (" + d400 + ")" : ""));
                }
                if (sc === 429) {
                    if (mIdx + 1 < models.length) {
                        mIdx++;
                        return delayMs(450, runHandle).then(function () { return tryModel(0); });
                    }
                    throw new Error("Gemini 429 rate limit (" + mod + ")");
                }
                if (sc < 200 || sc >= 300) {
                    if (retryCount < 1 && sc >= 500) {
                        return delayMs(800, runHandle).then(function () { return tryModel(retryCount + 1); });
                    }
                    var dErr = extractApiErrorDetail(resp.body);
                    var httpErr = new Error("Gemini HTTP " + sc + " [" + mod + "]" + (dErr ? " (" + dErr + ")" : ""));
                    httpErr.tryNextModel = sc >= 500;
                    throw httpErr;
                }
                var parsedOuter = parseJsonLoose(resp.body);
                var cands = parsedOuter && parsedOuter.candidates;
                var txt = "";
                if (cands && cands.length && cands[0].content && cands[0].content.parts) {
                    for (var i = 0; i < cands[0].content.parts.length; i++) {
                        if (!cands[0].content.parts[i].thought) {
                            txt += (cands[0].content.parts[i].text || "");
                        }
                    }
                }
                var data = parseJsonLoose(txt);
                if (!data || typeof data !== "object") {
                    var jsonErr = new Error("Gemini invalid JSON [" + mod + "]");
                    jsonErr.tryNextModel = true;
                    throw jsonErr;
                }
                return { data: data, providerName: "Gemini (" + mod + ")" };
            }).catch(function (err) {
                // Bad reply, server error or timeout: move on to the next Gemini model.
                var retryable = err && (err.tryNextModel || /timed out/.test(String(err.message || "")));
                if (retryable && mIdx + 1 < models.length) {
                    mIdx++;
                    return tryModel(0);
                }
                throw err;
            });
        }

        return tryModel(0);
    }

    function callGroqSingleBatch(primaryModel, apiKey, promptStr, runHandle) {
        var models = dedupeList([primaryModel].concat(VERIFIED_GROQ_MODELS));
        var mIdx = 0;

        function tryGroqModel(retryCount) {
            if (runHandle && runHandle.cancelled) { return Promise.reject({ isCancelled: true }); }
            var mod = models[mIdx];
            return httpsJsonPost(
                "api.groq.com",
                "/openai/v1/chat/completions",
                { "Authorization": "Bearer " + apiKey },
                {
                    model: mod,
                    temperature: 0.1,
                    max_tokens: 4096,
                    response_format: { type: "json_object" },
                    messages: [
                        {
                            role: "system",
                            content: "You are CutLine's Egyptian-Arabic and English ASR Caption Supervisor. Respond strictly with valid JSON only."
                        },
                        {
                            role: "user",
                            content: promptStr
                        }
                    ]
                },
                runHandle,
                "Groq"
            ).then(function (resp) {
                var sc = resp.statusCode || 0;
                if (sc === 404 || sc === 400) {
                    if (mIdx + 1 < models.length) {
                        mIdx++;
                        return tryGroqModel(0);
                    }
                    var d400 = extractApiErrorDetail(resp.body);
                    throw new Error("Groq HTTP " + sc + (d400 ? " (" + d400 + ")" : ""));
                }
                if (sc === 429) {
                    if (mIdx + 1 < models.length) {
                        mIdx++;
                        return delayMs(450, runHandle).then(function () { return tryGroqModel(0); });
                    }
                    throw new Error("Groq 429 rate limit");
                }
                if (sc < 200 || sc >= 300) {
                    if (retryCount < 1 && sc >= 500) {
                        return delayMs(800, runHandle).then(function () { return tryGroqModel(retryCount + 1); });
                    }
                    var dErr = extractApiErrorDetail(resp.body);
                    throw new Error("Groq HTTP " + sc + (dErr ? " (" + dErr + ")" : ""));
                }
                var outer = JSON.parse(resp.body);
                var content = outer && outer.choices && outer.choices[0] &&
                    outer.choices[0].message && outer.choices[0].message.content;
                var data = parseJsonLoose(content);
                if (!data || typeof data !== "object") {
                    throw new Error("Groq invalid JSON");
                }
                var shortMod = mod.indexOf("/") !== -1 ? mod.split("/").pop() : mod;
                return { data: data, providerName: "Groq (" + shortMod + ")" };
            });
        }

        return tryGroqModel(0);
    }

    function buildSingleBatchSupervisorPrompt(words, fallbackBlocks, maxWords, lineMode, learnedCtx) {
        var targetNum = (maxWords === "auto") ? 3 : Math.max(1, parseInt(maxWords, 10) || 3);
        var hasWords = Array.isArray(words) && words.length > 0;
        var lines = [
            "You are CutLine's mandatory Egyptian-Arabic + English ASR Caption Supervisor.",
            "Process the ENTIRE caption run in this single structured response:",
            "1) AUTO-FIX ONLY UNAMBIGUOUS ASR ERRORS (`fixes`): fix 100% certain garbled ASR words, clear hamza/ta-marbuta mistakes ('انظمه'->'أنظمة', 'مشكله'->'مشكلة'), and obvious Arabic-transliterated English tech terms ('تايم لاين'->'Timeline', 'كي فريم'->'Keyframe', 'بي رول'->'B-Roll', 'بريمير'->'Premiere').",
            "   - Do NOT auto-fix uncertain proper names, brand names, ambiguous words, or words with multiple plausible interpretations in `fixes` — leave them untouched so you can list them in `flags` instead.",
            "   - Dialect Guardrail: KEEP natural Egyptian Arabic colloquial words ('النهارده', 'عشان', 'إزاي', 'كده', 'ده', 'دي', 'بتاع', 'عايز', 'دلوقتي', 'أوي') intact — never convert Egyptian slang into formal Fusha.",
            "   - Strip punctuation marks inside replacement words; each replacement at word index `idx` keeps that word slot clean."
        ];

        if (hasWords) {
            if (lineMode === "strict") {
                lines.push("2) LINE GROUPING: Strict mode is active (" + targetNum + " words/line); focus on word `fixes` and `flags` (set `groups` to []).");
            } else {
                lines.push("2) LINE GROUPING: handled separately; set `groups` to [].");
            }
            lines.push("3) SUSPECT / UNCERTAIN WORDS (`flags`): ALWAYS check for uncertain proper names, brand names, ambiguous Egyptian/Arabic homophones, or English/loanwords with plausible alternative spellings, and list them as `{\"wrong\": \"<exact word in final text>\", \"suggestions\": [\"alt1\", \"alt2\"]}` (do not put flagged words in `fixes` unless `wrong` matches the resulting text).");
            if (learnedCtx) { lines.push(learnedCtx); }
            lines.push('Return strict JSON only: {"fixes": [{"idx": 0, "to": "fixedWord"}], "groups": [[0, 2], [3, 5]], "flags": [{"wrong": "word", "suggestions": ["alt1", "alt2"]}]}');
            var compactWords = [];
            for (var w = 0; w < words.length; w++) {
                compactWords.push([
                    w,
                    words[w].text,
                    Number(words[w].start).toFixed(2),
                    Number(words[w].end).toFixed(2),
                    words[w].eos ? 1 : 0
                ]);
            }
            lines.push("Indexed Words [idx, word, startSec, endSec, sentenceEnd]: " + JSON.stringify(compactWords));
        } else {
            lines.push("2) Fix only 100% certain misheard words in `lineFixes`, and put any uncertain names/brands/ambiguous words in `flags` (`{\"wrong\": \"<exact word in final line>\", \"suggestions\": [\"alt1\", \"alt2\"]}`).");
            if (learnedCtx) { lines.push(learnedCtx); }
            lines.push('Return strict JSON only: {"lineFixes": [{"line": 0, "text": "corrected line"}], "flags": [{"wrong": "word", "suggestions": ["alt1", "alt2"]}]}');
            var compactLines = [];
            for (var b = 0; b < fallbackBlocks.length; b++) {
                compactLines.push([b, fallbackBlocks[b].text]);
            }
            lines.push("Indexed Lines: " + JSON.stringify(compactLines));
        }
        return lines.join("\n");
    }

    function buildLocalGroupedBlocks(words, maxWords, lineMode) {
        if (lineMode === "strict") {
            return groupWordsStrictJs(words, maxWords);
        }
        return groupWordsSmartJs(words, maxWords);
    }

    // ---- AI line breaking: the AI only picks where each line starts; words and timing stay from Whisper ----
    var AI_SEG_CHUNK_WORDS = 500;

    function splitSegmentationChunks(words) {
        var chunks = [], from = 0;
        while (from < words.length) {
            var to = Math.min(words.length, from + AI_SEG_CHUNK_WORDS);
            if (to < words.length) {
                // end the chunk on the longest pause among its last 80 words
                var best = to, bestGap = -1;
                for (var k = to; k > to - 80; k--) {
                    var gap = Number(words[k].start || 0) - Number(words[k - 1].end || 0);
                    if (gap > bestGap) { bestGap = gap; best = k; }
                }
                to = best;
            }
            chunks.push([from, to]);
            from = to;
        }
        return chunks;
    }

    function buildSegmentationPrompt(part, target) {
        var list = [];
        for (var i = 0; i < part.length; i++) {
            var gap = i ? Math.max(0, Number(part[i].start || 0) - Number(part[i - 1].end || 0)) : 0;
            list.push([i, part[i].text, Number(gap.toFixed(2))]);
        }
        return [
            "You break a spoken transcript (Egyptian Arabic, Classical Arabic and English mixed) into video caption lines BY MEANING.",
            "Decide only where each new line starts. Never change, add or drop words.",
            "Rules, in order of priority:",
            "1) A line never mixes two sentences or two ideas. A new sentence, a quotation, the end of a quotation, a closing formula after a quotation, an address to the audience or a change of speaker starts a new line, even with no pause and no punctuation.",
            "2) Keep words that belong together on one line (construct phrases, names, set expressions, a preposition with its noun).",
            "3) Aim for " + target + " words per line, at most " + (target + 1) + ". A shorter line is better than joining unrelated words.",
            'Return strict JSON only: {"starts": [0, 3, 7]} listing the index of the first word of every line.',
            "Words [index, word, pauseBeforeSeconds]: " + JSON.stringify(list)
        ].join("\n");
    }

    function buildBlocksFromAiStarts(part, starts, target) {
        var isStart = {}, valid = 0, i;
        for (i = 0; i < starts.length; i++) {
            var n = parseInt(starts[i], 10);
            if (n >= 0 && n < part.length) { isStart[n] = true; valid++; }
        }
        if (!valid || (valid < 2 && part.length > (target + 1) * 2)) { return null; }
        var out = [], from = 0;
        for (i = 1; i <= part.length; i++) {
            var cut = i === part.length || isStart[i] || part[i - 1].eos ||
                Number(part[i].start || 0) - Number(part[i - 1].end || 0) >= 0.45;
            if (!cut) { continue; }
            var seg = part.slice(from, i);
            if (seg.length > target + 1) {
                out = out.concat(partitionSentenceSmartJs(seg, target));
            } else {
                out.push(makeBlockFromWordSlice(seg));
            }
            from = i;
        }
        return out.filter(Boolean);
    }

    function aiSegmentBlocks(words, maxWords, queue, runHandle) {
        var target = (maxWords === "auto") ? 3 : Math.max(1, parseInt(maxWords, 10) || 3);
        var chunks = splitSegmentationChunks(words);
        var blocks = [], done = 0, lastError = "";

        function oneChunk(c) {
            if (runHandle && runHandle.cancelled) { return Promise.reject({ isCancelled: true }); }
            if (c >= chunks.length) {
                if (done < chunks.length && shared && shared.recordError) {
                    var msg = "Line breaking: " + done + "/" + chunks.length + " parts done by AI. " + lastError;
                    shared.recordError("AI Supervisor", shared.sanitizeSecretLeak ? shared.sanitizeSecretLeak(msg) : msg);
                }
                return Promise.resolve(done ? blocks : null);
            }
            if (typeof setCapPct === "function") { setCapPct(90 + 9 * c / chunks.length); }
            var part = words.slice(chunks[c][0], chunks[c][1]);
            var prompt = buildSegmentationPrompt(part, target);

            function tryProv(q) {
                if (q >= queue.length) { return Promise.resolve(null); }
                var prov = queue[q];
                var call = prov.id === "groq"
                    ? callGroqSingleBatch(prov.model, prov.key, prompt, runHandle)
                    : callGeminiSingleBatch(prov.model, prov.key, prompt, runHandle);
                return call.then(function (res) {
                    var starts = res && res.data && res.data.starts;
                    var built = Array.isArray(starts) ? buildBlocksFromAiStarts(part, starts, target) : null;
                    return built && built.length ? built : tryProv(q + 1);
                }).catch(function (err) {
                    if (err && err.isCancelled) { throw err; }
                    lastError = String((err && err.message) || err);
                    return tryProv(q + 1);
                });
            }

            return tryProv(0).then(function (built) {
                if (built) { done++; }
                blocks = blocks.concat(built || groupWordsSmartJs(part, maxWords));
                return oneChunk(c + 1);
            });
        }

        return oneChunk(0);
    }

    function runDualAiSupervisor(words, fallbackBlocks, maxWords, lineMode, runHandle) {
        var supCfg = (shared && shared.getAiSupervisorConfig) ? shared.getAiSupervisorConfig() : null;
        var hasWords = Array.isArray(words) && words.length > 0;
        var baseBlocks = hasWords ? buildLocalGroupedBlocks(words, maxWords, lineMode) : fallbackBlocks;
        var provMode = (supCfg && supCfg.provider) ? supCfg.provider : "auto";

        if (!supCfg || (provMode === "auto" && !supCfg.hasAnyKey)) {
            return Promise.resolve({
                blocks: baseBlocks,
                words: words || [],
                cleanFlags: [],
                regrouped: hasWords,
                appliedFixes: 0,
                geminiState: { mode: "offline" }
            });
        }

        // Respect explicit provider choice: never silently switch Gemini <-> Groq unless in "auto" mode.
        var queue = [];
        var missingReason = "";
        if (provMode === "gemini") {
            if (supCfg.geminiKey) {
                queue.push({ id: "gemini", label: "Gemini", key: supCfg.geminiKey, model: supCfg.geminiModel });
            } else {
                missingReason = isAr()
                    ? "Gemini: مفتاح Gemini API غير مضاف"
                    : "Gemini: API key not configured";
            }
        } else if (provMode === "groq") {
            if (supCfg.groqKey) {
                queue.push({ id: "groq", label: "Groq", key: supCfg.groqKey, model: supCfg.groqModel });
            } else {
                missingReason = isAr()
                    ? "Groq: مفتاح Groq API غير مضاف"
                    : "Groq: API key not configured";
            }
        } else {
            if (supCfg.geminiKey) { queue.push({ id: "gemini", label: "Gemini", key: supCfg.geminiKey, model: supCfg.geminiModel }); }
            if (supCfg.groqKey) { queue.push({ id: "groq", label: "Groq", key: supCfg.groqKey, model: supCfg.groqModel }); }
        }

        if (!queue.length) {
            if (shared && shared.recordError && missingReason) {
                shared.recordError("AI Supervisor", missingReason);
            }
            return Promise.resolve({
                blocks: baseBlocks,
                words: words || [],
                cleanFlags: [],
                regrouped: hasWords,
                appliedFixes: 0,
                geminiState: missingReason ? { mode: "fallback", reason: missingReason } : { mode: "offline" }
            });
        }

        var learnedCtx = buildLearnedPromptContext();
        var promptStr = buildSingleBatchSupervisorPrompt(words, baseBlocks, maxWords, lineMode, learnedCtx);
        var qIdx = 0;
        var reasons = [];

        function tryProvider() {
            if (runHandle && runHandle.cancelled) { return Promise.reject({ isCancelled: true }); }
            if (qIdx >= queue.length) {
                if (runHandle) { runHandle.kill = null; }
                var joinedReasons = reasons.join(" | ") || "offline";
                var safeReason = (shared && shared.sanitizeSecretLeak)
                    ? shared.sanitizeSecretLeak(joinedReasons)
                    : joinedReasons;
                if (shared && shared.recordError) {
                    shared.recordError("AI Supervisor", safeReason);
                }
                return Promise.resolve({
                    blocks: baseBlocks,
                    words: words || [],
                    cleanFlags: [],
                    regrouped: hasWords,
                    appliedFixes: 0,
                    geminiState: { mode: "fallback", reason: safeReason }
                });
            }

            var curProv = queue[qIdx++];
            setCapPct(86);
            logStepI18n("capStepAiSup", { prov: curProv.label }, "");

            if (runHandle) { runHandle.sendAudio = true; }
            var callPromise = curProv.id === "groq"
                ? callGroqSingleBatch(curProv.model, curProv.key, promptStr, runHandle)
                : callGeminiSingleBatch(curProv.model, curProv.key, promptStr, runHandle);
            // stays on until this call settles, so its retries still carry the audio
            return callPromise.then(function (resObj) {
                if (runHandle) { runHandle.sendAudio = false; }
                if (runHandle) { runHandle.kill = null; }
                var data = resObj.data || {};
                var appliedFixes = 0;
                var fixedFromTo = {};

                if (hasWords && Array.isArray(data.fixes)) {
                    for (var fx = 0; fx < data.fixes.length; fx++) {
                        var item = data.fixes[fx];
                        var idx = Array.isArray(item) ? parseInt(item[0], 10) : (typeof (item && item.idx) === "number" ? item.idx : parseInt(item && item.idx, 10));
                        var rawTo = Array.isArray(item) ? item[1] : (item && item.to);
                        var replacement = typeof rawTo === "string" ? normalizeLineFormatting(rawTo) : "";
                        if (!isNaN(idx) && idx >= 0 && idx < words.length && replacement && replacement !== words[idx].text) {
                            var prevRaw = String(words[idx].text || "").trim();
                            var prevClean = prevRaw.replace(/[.,،؛!?؟:"'«»()\[\]{}…—–]+/g, " ").replace(/\s+/g, " ").trim();
                            if (prevRaw) { fixedFromTo[prevRaw] = replacement; }
                            if (prevClean) { fixedFromTo[prevClean] = replacement; }
                            words[idx].text = replacement;
                            appliedFixes++;
                        }
                    }
                } else if (!hasWords && Array.isArray(data.lineFixes)) {
                    for (var lf = 0; lf < data.lineFixes.length; lf++) {
                        var row = data.lineFixes[lf];
                        var lIdx = row && typeof row.line === "number" ? row.line : parseInt(row && row.line, 10);
                        var newTxt = row && typeof row.text === "string" ? normalizeLineFormatting(row.text) : "";
                        if (!isNaN(lIdx) && lIdx >= 0 && lIdx < baseBlocks.length && newTxt && newTxt !== baseBlocks[lIdx].text) {
                            baseBlocks[lIdx].text = newTxt;
                            appliedFixes++;
                        }
                    }
                }

                var finalBlocks = null;
                if (hasWords) {
                    if (lineMode === "strict") {
                        finalBlocks = groupWordsStrictJs(words, maxWords);
                    } else {
                        if (Array.isArray(data.groups) && data.groups.length) {
                            finalBlocks = buildBlocksFromSmartAiGroups(words, data.groups, maxWords);
                        }
                        if (!finalBlocks || !finalBlocks.length) {
                            finalBlocks = groupWordsSmartJs(words, maxWords);
                        }
                    }
                } else {
                    finalBlocks = baseBlocks;
                }

                var cleanFlags = sanitizeFlags(data.flags);
                if (cleanFlags.length && Object.keys(fixedFromTo).length) {
                    var remappedFlags = [];
                    for (var cf = 0; cf < cleanFlags.length; cf++) {
                        var fl = cleanFlags[cf];
                        var mappedTo = Object.prototype.hasOwnProperty.call(fixedFromTo, fl.wrong) ? fixedFromTo[fl.wrong] : "";
                        if (mappedTo) {
                            var altSugs = [];
                            for (var sg = 0; sg < fl.suggestions.length; sg++) {
                                if (fl.suggestions[sg] !== mappedTo) { altSugs.push(fl.suggestions[sg]); }
                            }
                            if (altSugs.indexOf(fl.wrong) === -1) { altSugs.push(fl.wrong); }
                            if (altSugs.length) {
                                remappedFlags.push({ wrong: mappedTo, suggestions: altSugs.slice(0, 3) });
                            }
                        } else {
                            remappedFlags.push(fl);
                        }
                    }
                    cleanFlags = remappedFlags;
                }
                attachFlagsToBlocks(finalBlocks, cleanFlags);

                return {
                    blocks: finalBlocks,
                    words: words || [],
                    cleanFlags: cleanFlags,
                    regrouped: true,
                    appliedFixes: appliedFixes,
                    geminiState: {
                        mode: "active",
                        provider: curProv.label,
                        fixes: appliedFixes
                    }
                };
            }).catch(function (err) {
                if (runHandle) { runHandle.sendAudio = false; }
                if (err && err.isCancelled) { throw err; }
                var failMsg = String((err && err.message) || err || "error");
                reasons.push(curProv.label + ": " + failMsg.replace(/^(Gemini|Groq)\s*/i, ""));
                if (qIdx < queue.length) {
                    var nextProv = queue[qIdx];
                    logStepI18n("capStepAiFailover", {
                        from: curProv.label,
                        to: nextProv.label,
                        reason: failMsg.substring(0, 48)
                    }, "");
                }
                return tryProvider();
            });
        }

        return tryProvider().then(function (out) {
            if (!hasWords || lineMode === "strict" || (out.geminiState && out.geminiState.mode === "fallback")) { return out; }
            return aiSegmentBlocks(out.words, maxWords, queue, runHandle).then(function (blocks) {
                if (runHandle) { runHandle.kill = null; }
                if (blocks && blocks.length) {
                    attachFlagsToBlocks(blocks, out.cleanFlags);
                    out.blocks = blocks;
                    out.regrouped = true;
                }
                return out;
            });
        });
    }

    function regroupCurrentCaptionsLive() {
        if (!lastSummaryData || !Array.isArray(lastSummaryData.words) || !lastSummaryData.words.length || genTimerId !== null) {
            return;
        }
        var rawMaxWords = String(maxWordsNum.value || "3").trim().toLowerCase();
        var maxWords = rawMaxWords === "auto" ? "auto" : Math.min(5, Math.max(1, parseInt(rawMaxWords, 10) || 3));
        var lineMode = getLineMode();
        var nextBlocks = buildLocalGroupedBlocks(lastSummaryData.words, maxWords, lineMode);
        if (!nextBlocks.length) { return; }
        attachFlagsToBlocks(nextBlocks, lastSummaryData.cleanFlags || []);
        lastSummaryData.blocks = nextBlocks;
        lastSummaryData.modeVal = maxWords;
        lastSummaryData.lineMode = lineMode;
        lastSummaryData.selectedIdx = -1;
        syncBlocksToDisk();
        renderCaptionSummary();
    }


    // ---- Generate ----
    function generateCaptions() {
        syncLineModeUI();
        var scope = getCapScope();
        var lineMode = getLineMode();
        var rawMaxWords = String(maxWordsNum.value || "3").trim().toLowerCase();
        var maxWords = rawMaxWords === "auto" ? "auto" : Math.min(5, Math.max(1, parseInt(rawMaxWords, 10) || 3));
        var reqFile = null;
        var tempWavPath = "";
        var ctx = null;
        var proj = null;
        var engineRes = null;
        var reviewAudioPath = "";
        var runHandle = { cancelled: false, kill: null };

        activeCapCancel = function () {
            runHandle.cancelled = true;
            if (runHandle.kill) { runHandle.kill(); }
        };

        generateBtn.disabled = true;
        if (shared && shared.setButtonLoading) { shared.setButtonLoading(generateBtn, true); }
        if (cancelBtn) { cancelBtn.hidden = false; }
        if (dropTimelineBtn) { dropTimelineBtn.disabled = true; }
        lastSummaryData = null;
        renderCaptionSummary();
        activeProgressKey = "capStep1";
        activeProgressVars = null;
        activeProgressRaw = "";
        startGenTimer();

        hostCall("AutoRazorHost.getProjectDir()", "project lookup")
            .then(function (p) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                if (!p.ok) {
                    throw new Error(p.error);
                }
                proj = p;
                return hostCall("AutoRazorHost.inspectSequenceContext(" + JSON.stringify(scope) + ")", "sequence inspection");
            })
            .then(function (c) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                if (!c.ok) {
                    throw new Error(c.error || "Could not inspect sequence.");
                }
                if (!c.slices || c.slices.length === 0) {
                    throw new Error(c.warning || "No clips found on unlocked tracks in range.");
                }
                if (!(c.rangeEnd > c.rangeStart)) {
                    throw new Error("Invalid In/Out or sequence range (" + c.rangeStart + " -> " + c.rangeEnd + ").");
                }
                ctx = c;
                capRangeSec = Number(c.rangeEnd) - Number(c.rangeStart);
                lastRangeStart = Number(ctx.rangeStart || 0);
                logStepI18n("capStep2", { model: modelSel.value });
                var runTag = String(Date.now());
                var tempDir = (shared && shared.resolveNonCTempDir)
                    ? shared.resolveNonCTempDir(proj.projectDir, ctx.slices)
                    : proj.projectDir;
                var dataDir = (shared && shared.getDataDir) ? shared.getDataDir() : "";
                var outDir = proj.projectDir || (dataDir ? path.join(dataDir, "captions") : tempDir);
                reqFile = path.join(tempDir, "_autocaptions_req_" + runTag + ".json");
                tempWavPath = path.join(tempDir, "_autocaptions_tmp_" + runTag + ".wav");
                var extra = window.MvpCapExtra;
                var opts = extra ? extra.options() : {};
                if (opts.error) { throw new Error(opts.error); }
                reviewAudioPath = path.join(tempDir, "_autocaptions_review_" + runTag + ".mp3");
                fs.writeFileSync(reqFile, JSON.stringify({
                    language: opts.language || "ar",
                    scribeKey: opts.scribeKey || "",
                    reviewAudioPath: reviewAudioPath,
                    slices: ctx.slices,
                    rangeStart: ctx.rangeStart,
                    rangeEnd: ctx.rangeEnd,
                    model: modelSel.value,
                    maxWords: maxWords,
                    lineMode: lineMode,
                    tempDir: tempDir,
                    tempWavPath: tempWavPath,
                    projectDir: proj.projectDir || "",
                    outputDir: outDir,
                    outputName: proj.sequenceName
                }), "utf8");
                return runEngine(reqFile, runHandle);
            })
            .then(function (res) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                if (!res || !res.ok) {
                    throw new Error((res && res.error) || "Caption generation failed.");
                }
                if (!res.srt) {
                    throw new Error("Caption engine returned an empty result.");
                }
                engineRes = res;
                var initialBlocks = parseSrtBlocks(res.srt);
                var learnedWords = res.words || [];
                try {
                    applyLearnedToCaptions(learnedWords, initialBlocks);
                } catch (eLearned) {}
                runHandle.reviewAudio = "";
                try {
                    var st = fs.statSync(reviewAudioPath);
                    // Gemini inline requests are limited in size; longer audio is reviewed as text only
                    if (st.size > 0 && st.size < 14 * 1024 * 1024) {
                        runHandle.reviewAudio = fs.readFileSync(reviewAudioPath).toString("base64");
                    }
                } catch (eAudio) {}
                return runDualAiSupervisor(learnedWords, initialBlocks, maxWords, lineMode, runHandle);
            })
            .then(function (supOut) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                var res = engineRes;
                var finalBlocks = (supOut && supOut.blocks) ? supOut.blocks : parseSrtBlocks(res.srt);
                lastSrtPath = res.srtPath;
                var snapped = window.MvpCapExtra ? window.MvpCapExtra.snapToCuts(finalBlocks, ctx && ctx.slices, formatSrtTimestamp) : 0;
                var learnedChanged = 0;
                try {
                    learnedChanged = applyLearnedToCaptions((supOut && supOut.words) ? supOut.words : res.words, finalBlocks);
                } catch (eLearned2) {}
                if ((supOut && (supOut.regrouped || supOut.appliedFixes > 0)) || learnedChanged > 0 || snapped > 0) {
                    lastSrtText = rebuildSrtFromBlocks(finalBlocks);
                    try { fs.writeFileSync(lastSrtPath, lastSrtText, "utf8"); } catch (eSync) {}
                } else {
                    lastSrtText = res.srt;
                }
                if (dropTimelineBtn) { dropTimelineBtn.disabled = false; }
                var totalSecStr = ((Date.now() - genStartMs) / 1000).toFixed(1);
                var finalCount = finalBlocks.length || res.captionCount;
                lastSummaryData = {
                    count: finalCount,
                    modeVal: maxWords,
                    lineMode: lineMode,
                    words: (supOut && supOut.words) ? supOut.words : (res.words || []),
                    cleanFlags: (supOut && supOut.cleanFlags) ? supOut.cleanFlags : [],
                    totalSec: totalSecStr,
                    blocks: finalBlocks,
                    selectedIdx: -1,
                    geminiState: (supOut && supOut.geminiState) ? supOut.geminiState : { mode: "offline" }
                };
                renderCaptionSummary();

                var timingInfo = " [" + (res.device || "auto") + " " + (res.computeType || "") + " · " + totalSecStr + "s · layers " + (ctx && ctx.slices ? ctx.slices.length : "?") + (ctx && ctx.skipped && ctx.skipped.length ? " skipped " + ctx.skipped.join(",") : "") + " · range " + (ctx ? ctx.rangeStart + "-" + ctx.rangeEnd : "?") + "]";
                setIdleOutcome("capCount", { n: finalCount }, "capDone", {
                    n: finalCount,
                    timing: timingInfo,
                    file: path.basename(res.srtPath)
                }, "", "ok");
            })
            .catch(function (err) {
                if ((err && err.isCancelled) || runHandle.cancelled) {
                    lastSummaryData = null;
                    renderCaptionSummary();
                    setIdleOutcome("cancelledPill", null, "cancelledMsg", null, "", "warn");
                    return;
                }
                var cleanMsg = (shared && shared.sanitizeSecretLeak)
                    ? shared.sanitizeSecretLeak(err.message || String(err))
                    : (err.message || String(err));
                if (shared && shared.recordError) { shared.recordError("Captions", cleanMsg); }
                if (window.MvpCapExtra) { cleanMsg = window.MvpCapExtra.friendly(cleanMsg); }
                setIdleOutcome("error", null, null, null, cleanMsg, "err");
            })
            .finally(function () {
                stopGenTimer();
                activeCapCancel = null;
                generateBtn.disabled = false;
                if (shared && shared.setButtonLoading) { shared.setButtonLoading(generateBtn, false); }
                if (cancelBtn) { cancelBtn.hidden = true; }
                if (shared && shared.unlinkTempFilesSafe) {
                    shared.unlinkTempFilesSafe([reqFile, tempWavPath, reviewAudioPath]);
                } else {
                    var toClean = [reqFile, tempWavPath, reviewAudioPath];
                    for (var k = 0; k < toClean.length; k++) {
                        if (toClean[k] && fs.existsSync(toClean[k])) {
                            try { fs.unlinkSync(toClean[k]); } catch (e) {}
                        }
                    }
                }
            });
    }

    function persistCurrentSrt() {
        try {
            fs.writeFileSync(lastSrtPath, lastSrtText, "utf8");
            return true;
        } catch (err) {
            setIdleOutcome(idleState.pillKey, idleState.pillVars, "capSaveErr", { msg: err.message }, "", "err");
            return false;
        }
    }

    // ---- Drop Captions Directly onto Active Timeline ----
    function dropToTimeline() {
        if (!lastSrtPath || !lastSrtText) {
            return;
        }
        if (dropTimelineBtn) { dropTimelineBtn.disabled = true; }
        if (!persistCurrentSrt()) {
            if (dropTimelineBtn) { dropTimelineBtn.disabled = false; }
            return;
        }
        var firstCueSec = (lastSummaryData && lastSummaryData.blocks && lastSummaryData.blocks.length)
            ? lastSummaryData.blocks[0].startSec
            : lastRangeStart;
        var startOffset = (firstCueSec >= (lastRangeStart - 0.05)) ? 0 : Math.max(0, lastRangeStart);

        var dropPath = lastSrtPath.replace(/\.srt$/i, "") + "_" + Date.now() + ".srt";
        try { fs.writeFileSync(dropPath, lastSrtText, "utf8"); } catch (eCopy) { dropPath = lastSrtPath; }

        logStepI18n("capStepDrop", null, "");
        var TRACKS_KEY = "cutline_caption_tracks", have = [];
        try { have = JSON.parse(localStorage.getItem(TRACKS_KEY)) || []; } catch (eHave) {}
        // pressing again within 30 s means "the track is gone, make a new one"
        var forceNew = Date.now() - (dropToTimeline.importedAt || 0) < 30000;
        dropToTimeline.importedAt = 0;
        hostCall(
            "AutoRazorHost.dropCaptionsToTimeline(" + JSON.stringify(dropPath) + "," + JSON.stringify(startOffset) + "," + JSON.stringify(forceNew ? [] : have) + ")",
            "Drop to timeline"
        )
            .then(function (r) {
                if (!r.ok) {
                    throw new Error(r.error);
                }
                if (r.sequenceId && have.indexOf(r.sequenceId) < 0) {
                    have.push(r.sequenceId);
                    localStorage.setItem(TRACKS_KEY, JSON.stringify(have.slice(-200)));
                }
                if (r.importedOnly) {
                    dropToTimeline.importedAt = Date.now();
                    var isAr = document.documentElement.dir === "rtl" || document.documentElement.lang === "ar";
                    window.alert(isAr
                        ? "دخل في البروجكت من غير تراك جديد: " + r.file + "\nاسحبه على تراك الكابشن الموجود عند " + startOffset + " ثانية.\nلو التراك اتمسح، دوس Drop it تاني خلال 30 ثانية."
                        : "Imported without a new track: " + r.file + "\nDrag it onto your caption track at " + startOffset + "s.\nIf the track was deleted, press Drop it again within 30 seconds.");
                }
                setIdleOutcome(idleState.pillKey, idleState.pillVars, "capDroppedTimeline", { seq: r.sequenceName || "" }, "", "ok");
            })
            .catch(function (err) {
                if (shared && shared.recordError) { shared.recordError("Drop Captions", err.message || String(err)); }
                setIdleOutcome(idleState.pillKey, idleState.pillVars, null, null, err.message || String(err), "err");
            })
            .finally(function () {
                if (dropTimelineBtn) { dropTimelineBtn.disabled = false; }
            });
    }

    if (wordsGroup && maxWordsNum) {
        var wordPills = wordsGroup.getElementsByClassName("words-pill");
        for (var wp = 0; wp < wordPills.length; wp++) {
            (function (pillBtn) {
                pillBtn.addEventListener("click", function () {
                    var val = pillBtn.getAttribute("data-words") || "3";
                    if (val === "auto" && getLineMode() === "strict") {
                        var smartRadio = document.querySelector('input[name="capLineMode"][value="smart"]');
                        if (smartRadio) { smartRadio.checked = true; }
                        syncLineModeUI();
                    }
                    maxWordsNum.value = val;
                    for (var k = 0; k < wordPills.length; k++) {
                        wordPills[k].classList.toggle("active", wordPills[k] === pillBtn);
                    }
                    regroupCurrentCaptionsLive();
                });
            })(wordPills[wp]);
        }
    }

    var lineModeRadios = document.getElementsByName("capLineMode");
    for (var lmr = 0; lmr < lineModeRadios.length; lmr++) {
        lineModeRadios[lmr].addEventListener("change", function () {
            syncLineModeUI();
            regroupCurrentCaptionsLive();
        });
    }
    syncLineModeUI();

    if (proofPopover) {
        proofPopover.addEventListener("mouseenter", function () {
            cancelHidePopover();
        });
        proofPopover.addEventListener("mouseleave", function () {
            scheduleHidePopover();
        });
        proofPopover.addEventListener("click", function (ev) {
            ev.stopPropagation();
        });
    }
    if (sampleCards) {
        sampleCards.addEventListener("scroll", hideProofPopover);
    }
    document.addEventListener("click", hideProofPopover);

    if (cancelBtn) {
        cancelBtn.addEventListener("click", function () {
            if (activeCapCancel) { activeCapCancel(); }
        });
    }
    if (shared && shared.onLangChange) {
        shared.onLangChange(function () {
            refreshCapLiveDisplay();
            renderCaptionSummary();
        });
    }
    refreshCapLiveDisplay();

    generateBtn.addEventListener("click", generateCaptions);
    window.MvpCapLoadSrt = function (srtPath) {
        var text = fs.readFileSync(srtPath, "utf8").replace(/^\uFEFF/, "");
        var blocks = parseSrtBlocks(text);
        if (!blocks.length) { return 0; }
        lastSrtPath = srtPath.replace(/\.srt$/i, "") + "_mvp.srt";
        lastSrtText = rebuildSrtFromBlocks(blocks);
        fs.writeFileSync(lastSrtPath, lastSrtText, "utf8");
        lastRangeStart = 0;
        lastSummaryData = { count: blocks.length, modeVal: "auto", lineMode: "smart", words: [], cleanFlags: [], totalSec: "0", blocks: blocks, selectedIdx: -1, geminiState: null };
        renderCaptionSummary();
        if (dropTimelineBtn) { dropTimelineBtn.disabled = false; }
        return blocks.length;
    };
    if (dropTimelineBtn) {
        dropTimelineBtn.addEventListener("click", dropToTimeline);
    }
})();
