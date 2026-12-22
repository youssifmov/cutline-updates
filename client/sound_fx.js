/**
 * CutLine Sound FX Library — smart auto-categorization (EN + AR), usage ranking
 * (Most Used / Recent / Favorites), duplicate-format folding (prefers WAV over MP3),
 * async non-blocking folder scan, safe preview playback, and non-destructive insertion.
 */
(function () {
    "use strict";

    var shared = window.AutoRazorShared;
    if (!shared) { return; }

    var fs = require("fs");
    var path = require("path");

    function $(id) { return document.getElementById(id); }
    var browseBtn = $("sfxBrowseBtn");
    var rescanBtn = $("sfxRescanBtn");
    var dedupeBtn = $("sfxDedupeBtn");
    var folderChipsEl = $("sfxFolderChips");
    var searchInput = $("sfxSearchInput");
    var searchClearBtn = $("sfxSearchClearBtn");
    var sortSelect = $("sfxSortSelect");
    var quickTabsEl = $("sfxQuickTabs");
    var folderPillsEl = $("sfxFolderPills");
    var listEl = $("sfxList");
    var listFooterEl = $("sfxListFooter");
    var shownMetaEl = $("sfxShownMeta");
    var showMoreBtn = $("sfxShowMoreBtn");
    var countPill = $("sfxCountPill");
    var statusEl = $("sfxStatus");
    if (!browseBtn || !listEl) { return; }

    var AUDIO_EXT_RE = /\.(wav|mp3|ogg|flac|m4a|aac|aiff?)$/i;
    var FORMAT_PRIORITY = { wav: 5, aiff: 4, aif: 4, flac: 4, m4a: 3, aac: 2, ogg: 2, mp3: 1 };
    var MAX_FILES = 5000;
    var MAX_DEPTH = 6;
    var PAGE_SIZE = 240;

    var SMART_KEYWORDS = [
        {
            key: "Whoosh",
            re: /whoosh|woosh|swoosh|swish|wind|whip|zoom|fly[\s_-]?by|pass[\s_-]?by|air[\s_-]?cut|ووش|سويش|هواء/i
        },
        {
            key: "Hits",
            re: /hit|impact|boom|thud|punch|slam|bass[\s_-]?drop|sub[\s_-]?drop|cinematic|stomp|kick|ضربة|بوم|صدمة/i
        },
        {
            key: "Money",
            re: /money|cash|register|coin|cha[\s_-]?ching|apple[\s_-]?pay|dollar|gold|bank|فلوس|كاش/i
        },
        {
            key: "Risers",
            re: /riser|rise|build[\s_-]?up|swell|reverse|tension|uplift|sweep|رايزر|تصاعد/i
        },
        {
            key: "Glitch",
            re: /glitch|static|buzz|zap|digital|data|cyber|electric|radio|synth|readout|sci[\s_-]?fi|جليتش|كهرباء|رقمي/i
        },
        {
            key: "Foley",
            re: /paper|type|typing|keyboard|camera|shutter|photo|step|footstep|cloth|chalk|marker|pen|pencil|draw|drow|write|scribble|page|book|zip|door|glass|wood|metal|ورق|كيبورد|كاميرا|قلم|طباشير|كتابة/i
        },
        {
            key: "Clicks & UI",
            re: /click|pop|tap|beep|ding|bell|notif|notize|ui|switch|button|hint|bubble|discord|facetime|success|activate|counter|loss|win|level|error|confirm|tick|snap|wheel|gear|كليك|ضغطة|نقرة|اشعار|إشعار|جرس|بوب/i
        },
        {
            key: "Ambient",
            re: /ambien|room|drone|pad|rain|fire|nature|forest|city|ocean|wave|بيئة|مطر|جو/i
        },
        {
            key: "Vocal",
            re: /laugh|scream|gasp|sigh|crowd|applause|cheer|vo[\s_-]|voice|breath|cough|ضحك|تصفيق|صوت/i
        }
    ];

    var rootFolders = [];
    var usageStats = {};        // { fullPath: { count, lastUsed } }
    var favorites = {};         // { fullPath: true }
    var hideDupes = true;
    var sortMode = "smart";     // "smart" | "recent" | "name"
    var quickView = "all";      // "all" | "fav" | "top" | "recent"
    var activeCategory = "__ALL__";
    var rawSounds = [];
    var displaySounds = [];
    var renderLimit = PAGE_SIZE;
    var scanToken = 0;
    var isScanning = false;
    var inFlightPaths = {};
    var durationCache = {};

    var audioPlayer = new Audio();
    var playingPath = "";
    var playingRowEl = null;
    var playProgressRaf = 0;
    var lastStatus = { key: "sfxReady", vars: null, kind: "", raw: "" };

    function tr(key, vars) { return shared.t(key, vars); }

    // Safe file:// URL for macOS (single leading slash -> file:///Users/...) & Windows,
    // encoding every path segment so #, ?, %, spaces, Arabic, and Cyrillic always play.
    function fileUrl(p) {
        var norm = String(p || "").replace(/\\/g, "/");
        var isWinDrive = /^[A-Za-z]:\//.test(norm);
        var parts = norm.split("/");
        var encoded = [];
        for (var i = 0; i < parts.length; i++) {
            var seg = parts[i];
            if (i === 0 && !seg) { continue; }
            if (i === 0 && isWinDrive) { encoded.push(seg); }
            else { encoded.push(encodeURIComponent(seg)); }
        }
        return "file:///" + encoded.join("/");
    }

    function detectSmartGroup(stem) {
        for (var i = 0; i < SMART_KEYWORDS.length; i++) {
            if (SMART_KEYWORDS[i].re.test(stem)) { return SMART_KEYWORDS[i].key; }
        }
        return "Other";
    }

    function localizeCatLabel(key) {
        if (key === "Other") { return tr("sfxOtherGroup"); }
        var map = {
            "Whoosh": "sfxCatWhoosh",
            "Hits": "sfxCatHits",
            "Money": "sfxCatMoney",
            "Risers": "sfxCatRisers",
            "Glitch": "sfxCatGlitch",
            "Foley": "sfxCatFoley",
            "Clicks & UI": "sfxCatUi",
            "Ambient": "sfxCatAmbient",
            "Vocal": "sfxCatVocal"
        };
        return map[key] ? tr(map[key]) : key;
    }

    function cleanDisplayTitle(stem) {
        var s = String(stem || "").trim();
        // Strip noisy leading library IDs like "169125_" or "239271-"
        var stripped = s.replace(/^\d{5,}[\s_-]+/, "");
        stripped = stripped.replace(/[_]+/g, " ").replace(/\s{2,}/g, " ").trim();
        return stripped || s;
    }

    function normStemKey(stem) {
        return cleanDisplayTitle(stem).toLowerCase().replace(/[\s\-_]+/g, " ").trim();
    }

    function getGroupMode() {
        var radios = document.getElementsByName("sfxGroupMode");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) { return radios[i].value === "disk" ? "disk" : "smart"; }
        }
        return "smart";
    }

    function setGroupMode(val) {
        var radios = document.getElementsByName("sfxGroupMode");
        for (var i = 0; i < radios.length; i++) {
            radios[i].checked = (radios[i].value === val);
        }
    }

    function setStatus(key, vars, kind, raw) {
        lastStatus = { key: key, vars: vars, kind: kind || "", raw: raw || "" };
        renderStatus();
    }

    function renderStatus() {
        if (!statusEl) { return; }
        statusEl.textContent = lastStatus.raw ? lastStatus.raw : tr(lastStatus.key, lastStatus.vars);
        statusEl.className = "status-box sfx-status-box" + (lastStatus.kind ? " status-" + lastStatus.kind : "");
    }

    function configPath() {
        var d = shared.getDataDir();
        return d ? path.join(d, "sfx_library.json") : "";
    }

    function loadConfig() {
        var fp = configPath();
        rootFolders = [];
        usageStats = {};
        favorites = {};
        hideDupes = true;
        sortMode = "smart";
        try {
            if (fp && fs.existsSync(fp)) {
                var parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (parsed && typeof parsed === "object") {
                    if (Array.isArray(parsed.folders)) {
                        for (var i = 0; i < parsed.folders.length; i++) {
                            if (parsed.folders[i] && typeof parsed.folders[i] === "string" &&
                                rootFolders.indexOf(parsed.folders[i]) === -1) {
                                rootFolders.push(parsed.folders[i]);
                            }
                        }
                    }
                    if (parsed.stats && typeof parsed.stats === "object") {
                        usageStats = parsed.stats;
                    }
                    if (parsed.favorites && typeof parsed.favorites === "object") {
                        favorites = parsed.favorites;
                    }
                    if (typeof parsed.hideDupes === "boolean") {
                        hideDupes = parsed.hideDupes;
                    }
                    if (parsed.sort === "smart" || parsed.sort === "recent" || parsed.sort === "name") {
                        sortMode = parsed.sort;
                    }
                    if (parsed.groupMode === "smart" || parsed.groupMode === "disk") {
                        setGroupMode(parsed.groupMode);
                    }
                }
            }
        } catch (eLoad) {}
        if (sortSelect) { sortSelect.value = sortMode; }
        syncDedupeBtn();
    }

    function saveConfig() {
        var fp = configPath();
        if (!fp) { return; }
        try {
            fs.writeFileSync(fp, JSON.stringify({
                folders: rootFolders,
                stats: usageStats,
                favorites: favorites,
                hideDupes: hideDupes,
                sort: sortMode,
                groupMode: getGroupMode()
            }, null, 2), "utf8");
        } catch (eSave) {}
    }

    function getStat(fp) {
        return (usageStats && usageStats[fp]) ? usageStats[fp] : { count: 0, lastUsed: 0 };
    }

    function recordUsage(fp) {
        var cur = getStat(fp);
        usageStats[fp] = {
            count: (Number(cur.count) || 0) + 1,
            lastUsed: Date.now()
        };
        saveConfig();
    }

    function isFav(fp) {
        return Boolean(favorites && favorites[fp]);
    }

    function toggleFav(fp) {
        if (isFav(fp)) { delete favorites[fp]; }
        else { favorites[fp] = true; }
        saveConfig();
        renderQuickTabs();
        renderSoundList();
    }

    function syncDedupeBtn() {
        if (!dedupeBtn) { return; }
        dedupeBtn.classList.toggle("active", hideDupes);
        dedupeBtn.setAttribute("aria-pressed", hideDupes ? "true" : "false");
    }

    function renderFolderChips() {
        if (!folderChipsEl) { return; }
        folderChipsEl.innerHTML = "";
        if (!rootFolders.length) {
            folderChipsEl.hidden = true;
            return;
        }
        folderChipsEl.hidden = false;
        for (var i = 0; i < rootFolders.length; i++) {
            (function (idx) {
                var dir = rootFolders[idx];
                var exists = false;
                try { exists = fs.existsSync(dir); } catch (eEx) {}
                var chip = document.createElement("span");
                chip.className = "sfx-folder-chip" + (exists ? "" : " is-missing");
                chip.title = dir + (exists ? "" : " (disconnected)");
                var lbl = document.createElement("span");
                lbl.className = "sfx-folder-chip-lbl";
                lbl.setAttribute("dir", "auto");
                lbl.textContent = (exists ? "📁 " : "⚠ ") + (path.basename(dir) || dir);
                var rm = document.createElement("button");
                rm.type = "button";
                rm.className = "sfx-folder-chip-del";
                rm.setAttribute("aria-label", "Remove folder");
                rm.textContent = "×";
                rm.addEventListener("click", function () {
                    rootFolders.splice(idx, 1);
                    saveConfig();
                    rebuildIndex();
                });
                chip.appendChild(lbl);
                chip.appendChild(rm);
                folderChipsEl.appendChild(chip);
            })(i);
        }
    }

    // Async non-blocking folder scanner with symlink loop guard
    function scanRootsAsync(folders, token, onDone) {
        var found = [];
        var seenFiles = {};
        var visitedDirs = {};
        var queue = [];
        for (var i = 0; i < folders.length; i++) {
            queue.push({ base: folders[i], dir: folders[i], depth: 0 });
        }

        function finish() {
            if (token !== scanToken) { return; }
            onDone(found);
        }

        function stepQueue() {
            if (token !== scanToken) { return; }
            if (!queue.length || found.length >= MAX_FILES) {
                finish();
                return;
            }
            var job = queue.shift();
            if (job.depth > MAX_DEPTH) {
                setTimeout(stepQueue, 0);
                return;
            }
            fs.realpath(job.dir, function (errReal, realDir) {
                if (token !== scanToken) { return; }
                var dirKey = (!errReal && realDir ? realDir : job.dir).toLowerCase();
                if (visitedDirs[dirKey]) {
                    setTimeout(stepQueue, 0);
                    return;
                }
                visitedDirs[dirKey] = true;
                fs.readdir(job.dir, function (errRd, entries) {
                    if (token !== scanToken) { return; }
                    if (errRd || !entries || !entries.length) {
                        setTimeout(stepQueue, 0);
                        return;
                    }
                    var idx = 0;
                    function processChunk() {
                        if (token !== scanToken) { return; }
                        var end = Math.min(entries.length, idx + 45);
                        var pending = 0;
                        function afterItem() {
                            pending--;
                            if (pending === 0) {
                                if (idx < entries.length && found.length < MAX_FILES) {
                                    setTimeout(processChunk, 0);
                                } else {
                                    setTimeout(stepQueue, 0);
                                }
                            }
                        }
                        var kicked = false;
                        for (; idx < end && found.length < MAX_FILES; idx++) {
                            (function (name) {
                                if (!name || name.charAt(0) === ".") { return; }
                                var full = path.join(job.dir, name);
                                pending++;
                                kicked = true;
                                fs.stat(full, function (errSt, st) {
                                    if (!errSt && st && token === scanToken) {
                                        if (st.isDirectory()) {
                                            queue.push({ base: job.base, dir: full, depth: job.depth + 1 });
                                        } else if (st.isFile() && AUDIO_EXT_RE.test(name)) {
                                            var normKey = full.toLowerCase();
                                            if (!seenFiles[normKey]) {
                                                seenFiles[normKey] = true;
                                                var relDir = path.relative(job.base, job.dir).replace(/\\/g, "/");
                                                var rootTag = path.basename(job.base);
                                                var ext = path.extname(name).replace(".", "").toLowerCase();
                                                var stemStr = name.replace(/\.[^.]+$/, "");
                                                found.push({
                                                    name: name,
                                                    stem: stemStr,
                                                    title: cleanDisplayTitle(stemStr),
                                                    stemKey: normStemKey(stemStr),
                                                    ext: ext,
                                                    extUpper: ext.toUpperCase(),
                                                    category: relDir ? relDir.split("/")[0] : rootTag,
                                                    smartCat: detectSmartGroup(stemStr),
                                                    subPath: relDir ? (rootTag + " / " + relDir) : rootTag,
                                                    rootTag: rootTag,
                                                    fullPath: full,
                                                    altCount: 0
                                                });
                                            }
                                        }
                                    }
                                    afterItem();
                                });
                            })(entries[idx]);
                        }
                        if (!kicked) {
                            if (idx < entries.length && found.length < MAX_FILES) {
                                setTimeout(processChunk, 0);
                            } else {
                                setTimeout(stepQueue, 0);
                            }
                        }
                    }
                    processChunk();
                });
            });
        }
        stepQueue();
    }

    function applyDeduplication(items) {
        if (!hideDupes) {
            return items.map(function (it) {
                it.altCount = 0;
                return it;
            });
        }
        var byKey = {};
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            var grpKey = it.subPath.toLowerCase() + "::" + it.stemKey;
            if (!byKey[grpKey]) {
                byKey[grpKey] = [];
            }
            byKey[grpKey].push(it);
        }
        var out = [];
        var keys = Object.keys(byKey);
        for (var k = 0; k < keys.length; k++) {
            var bucket = byKey[keys[k]];
            if (bucket.length === 1) {
                bucket[0].altCount = 0;
                out.push(bucket[0]);
                continue;
            }
            bucket.sort(function (a, b) {
                var fa = isFav(a.fullPath) ? 1 : 0;
                var fb = isFav(b.fullPath) ? 1 : 0;
                if (fb !== fa) { return fb - fa; }
                var ca = Number(getStat(a.fullPath).count) || 0;
                var cb = Number(getStat(b.fullPath).count) || 0;
                if (cb !== ca) { return cb - ca; }
                var pa = FORMAT_PRIORITY[a.ext] || 0;
                var pb = FORMAT_PRIORITY[b.ext] || 0;
                return pb - pa;
            });
            bucket[0].altCount = bucket.length - 1;
            out.push(bucket[0]);
        }
        return out;
    }

    function rebuildDisplayList() {
        displaySounds = applyDeduplication(rawSounds);
        renderFolderChips();
        renderQuickTabs();
        renderCategoryPills();
        renderSoundList();
        if (countPill) {
            var txt = tr("sfxCount", { n: displaySounds.length });
            if (hideDupes && rawSounds.length > displaySounds.length) {
                countPill.title = rawSounds.length + " total files (" + (rawSounds.length - displaySounds.length) + " duplicate format(s) folded)";
            } else {
                countPill.title = "";
            }
            countPill.textContent = txt;
        }
    }

    function rebuildIndex() {
        stopAudio();
        renderFolderChips();
        if (!rootFolders.length) {
            scanToken++; // drop a scan that is still running
            rawSounds = [];
            displaySounds = [];
            isScanning = false;
            rebuildDisplayList();
            return;
        }
        isScanning = true;
        var myToken = ++scanToken;
        setStatus("sfxScanning", null, "");
        if (countPill) { countPill.textContent = "…"; }
        scanRootsAsync(rootFolders.slice(), myToken, function (items) {
            isScanning = false;
            rawSounds = items;
            renderLimit = PAGE_SIZE;
            rebuildDisplayList();
            setStatus("sfxIndexed", { n: displaySounds.length }, displaySounds.length ? "ok" : "warn");
        });
    }

    function itemCat(item) {
        return getGroupMode() === "smart" ? item.smartCat : item.category;
    }

    function renderQuickTabs() {
        if (!quickTabsEl) { return; }
        quickTabsEl.hidden = displaySounds.length === 0;
        var favCount = 0;
        var usedCount = 0;
        for (var i = 0; i < displaySounds.length; i++) {
            var fp = displaySounds[i].fullPath;
            if (isFav(fp)) { favCount++; }
            if ((Number(getStat(fp).count) || 0) > 0) { usedCount++; }
        }
        var btns = quickTabsEl.getElementsByClassName("sfx-quick-pill");
        for (var b = 0; b < btns.length; b++) {
            var v = btns[b].getAttribute("data-view");
            btns[b].classList.toggle("active", quickView === v);
            if (v === "fav") {
                btns[b].textContent = tr("sfxViewFav") + (favCount ? " " + favCount : "");
            } else if (v === "top") {
                btns[b].textContent = tr("sfxViewTop") + (usedCount ? " " + usedCount : "");
            } else if (v === "recent") {
                btns[b].textContent = tr("sfxViewRecent");
            } else {
                btns[b].textContent = tr("sfxViewAll");
            }
        }
    }

    function renderCategoryPills() {
        if (!folderPillsEl) { return; }
        folderPillsEl.innerHTML = "";
        if (!displaySounds.length) {
            folderPillsEl.hidden = true;
            return;
        }
        var counts = {};
        for (var i = 0; i < displaySounds.length; i++) {
            var c = itemCat(displaySounds[i]);
            if (c) { counts[c] = (counts[c] || 0) + 1; }
        }
        var cats = Object.keys(counts);
        cats.sort(function (a, b) {
            if (a === "Other") { return 1; }
            if (b === "Other") { return -1; }
            return counts[b] - counts[a];
        });
        if (cats.length <= 1) {
            activeCategory = "__ALL__";
            folderPillsEl.hidden = true;
            return;
        }
        if (activeCategory !== "__ALL__" && !counts[activeCategory]) {
            activeCategory = "__ALL__";
        }
        folderPillsEl.hidden = false;

        var allItems = [{ id: "__ALL__", label: tr("sfxAllPill"), count: displaySounds.length }];
        for (var k = 0; k < cats.length; k++) {
            allItems.push({
                id: cats[k],
                label: getGroupMode() === "smart" ? localizeCatLabel(cats[k]) : cats[k],
                count: counts[cats[k]]
            });
        }
        for (var p = 0; p < allItems.length; p++) {
            (function (pillInfo) {
                var btn = document.createElement("button");
                btn.type = "button";
                btn.className = "btn-ghost sfx-cat-pill" + (activeCategory === pillInfo.id ? " active" : "");
                var nameSpan = document.createElement("span");
                nameSpan.textContent = pillInfo.label;
                var cntSpan = document.createElement("span");
                cntSpan.className = "sfx-cat-count";
                cntSpan.textContent = String(pillInfo.count);
                btn.appendChild(nameSpan);
                btn.appendChild(cntSpan);
                btn.addEventListener("click", function () {
                    activeCategory = pillInfo.id;
                    renderLimit = PAGE_SIZE;
                    renderCategoryPills();
                    renderSoundList();
                });
                folderPillsEl.appendChild(btn);
            })(allItems[p]);
        }
    }

    function stopPlayProgress() {
        if (playProgressRaf) {
            window.cancelAnimationFrame(playProgressRaf);
            playProgressRaf = 0;
        }
        if (playingRowEl) {
            playingRowEl.style.setProperty("--play-pct", "0%");
            playingRowEl = null;
        }
    }

    function tickPlayProgress() {
        if (!playingPath || audioPlayer.paused || !playingRowEl) {
            playProgressRaf = 0;
            return;
        }
        var dur = audioPlayer.duration;
        if (isFinite(dur) && dur > 0) {
            durationCache[playingPath] = dur;
            var pct = Math.max(0, Math.min(100, (audioPlayer.currentTime / dur) * 100));
            playingRowEl.style.setProperty("--play-pct", pct.toFixed(1) + "%");
        }
        playProgressRaf = window.requestAnimationFrame(tickPlayProgress);
    }

    function stopAudio() {
        stopPlayProgress();
        try {
            audioPlayer.pause();
            audioPlayer.currentTime = 0;
        } catch (eStop) {}
        playingPath = "";
        syncPlayingUI();
    }

    var playToken = 0;
    function togglePlay(soundPath) {
        if (playingPath === soundPath) {
            stopAudio();
            return;
        }
        stopAudio();
        playingPath = soundPath;
        audioPlayer.src = fileUrl(soundPath);
        var mine = ++playToken;
        audioPlayer.play().then(function () {
            if (mine !== playToken) { return; }
            syncPlayingUI();
            if (playingRowEl) {
                playProgressRaf = window.requestAnimationFrame(tickPlayProgress);
            }
        }).catch(function (err) {
            if (mine !== playToken) { return; }
            playingPath = "";
            syncPlayingUI();
            setStatus("aiErr", { msg: (err && err.message) || String(err) }, "err");
        });
        syncPlayingUI();
    }

    audioPlayer.addEventListener("loadedmetadata", function () {
        if (playingPath && isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
            durationCache[playingPath] = audioPlayer.duration;
        }
    });
    audioPlayer.addEventListener("ended", stopAudio);

    function syncPlayingUI() {
        if (!listEl) { return; }
        playingRowEl = null;
        var rows = listEl.getElementsByClassName("sfx-row");
        for (var i = 0; i < rows.length; i++) {
            var rp = rows[i].getAttribute("data-path");
            var isPlay = Boolean(playingPath && rp === playingPath);
            rows[i].classList.toggle("is-playing", isPlay);
            if (!isPlay) { rows[i].style.setProperty("--play-pct", "0%"); }
            else { playingRowEl = rows[i]; }
            var pb = rows[i].querySelector(".sfx-play-btn");
            if (pb) { pb.textContent = isPlay ? "■" : "▶"; }
        }
    }

    // The host needs the real length to find a lane with enough room.
    function ensureDuration(fp) {
        if (durationCache[fp]) { return Promise.resolve(durationCache[fp]); }
        return new Promise(function (resolve) {
            var probe = new Audio(), done = false;
            function finish(d) {
                if (done) { return; }
                done = true;
                clearTimeout(timer);
                try { probe.removeAttribute("src"); probe.load(); } catch (eFree) {}
                if (d > 0) { durationCache[fp] = d; }
                resolve(d);
            }
            probe.preload = "metadata";
            probe.addEventListener("loadedmetadata", function () { finish(isFinite(probe.duration) ? probe.duration : 0); });
            probe.addEventListener("error", function () { finish(0); });
            var timer = setTimeout(function () { finish(0); }, 2500);
            probe.src = fileUrl(fp);
        });
    }

    // ---- Level applied to a sound as it lands on the timeline (dB) ----
    var sfxGain = 0;
    try { sfxGain = Math.max(-30, Math.min(6, Number(window.localStorage.getItem("mvp_sfx_gain")) || 0)); } catch (eGainRead) {}
    (function () {
        var list = $("sfxList");
        if (!list) { return; }
        var row = document.createElement("label");
        row.className = "sfx-gain";
        row.innerHTML = '<span></span><input type="range" dir="ltr" min="-30" max="6" step="1"><bdi dir="ltr"></bdi>';
        var label = row.firstChild, range = label.nextSibling, out = range.nextSibling;
        function paint() {
            label.textContent = shared.getLang && shared.getLang() === "ar" ? "مستوى الصوت" : "Volume";
            out.textContent = (sfxGain > 0 ? "+" : "") + sfxGain + " dB";
        }
        range.value = String(sfxGain);
        range.addEventListener("input", function () {
            sfxGain = Number(range.value) || 0;
            paint();
            try { window.localStorage.setItem("mvp_sfx_gain", String(sfxGain)); } catch (eGainWrite) {}
        });
        range.addEventListener("dblclick", function () { range.value = "0"; range.dispatchEvent(new Event("input")); });
        if (shared.onLangChange) { shared.onLangChange(function () { setTimeout(paint, 30); }); }
        paint();
        list.parentNode.insertBefore(row, list);
    })();

    function placeSound(item, btnEl, targetId) {
        if (!item || inFlightPaths[item.fullPath] || (btnEl && btnEl.disabled)) { return; }
        inFlightPaths[item.fullPath] = true;
        if (btnEl) { btnEl.disabled = true; }
        if (shared.setButtonLoading) { shared.setButtonLoading(btnEl, true); }
        ensureDuration(item.fullPath)
            .then(function (dur) {
                var args = JSON.stringify(item.fullPath) + "," + JSON.stringify(dur || 0), gain = sfxGain;
                return shared.evalHost(targetId
                    ? "AutoRazorHost.replaceSelectedSound(" + args + "," + JSON.stringify(targetId) + "," + gain + ")"
                    : "AutoRazorHost.insertAudioAsset(" + args + "," + gain + ")");
            })
            .then(function (res) {
                if (!res || !res.ok) {
                    throw new Error((res && res.error) || "Could not place the sound.");
                }
                recordUsage(item.fullPath);
                renderQuickTabs();
                renderSoundList();
                var trackNote = res.track ? (" (A" + res.track + (res.addedTrack ? " · +track" : "") + ")") : "";
                if (res.gainFailed) { trackNote += " · volume not set"; }
                setStatus(targetId ? (res.trimmed ? "sfxReplacedTrim" : "sfxReplaced") : "sfxInserted", { file: item.title + trackNote }, "ok");
            })
            .catch(function (err) {
                setStatus("aiErr", { msg: (err && err.message) || String(err) }, "err");
            })
            .then(function () {
                delete inFlightPaths[item.fullPath];
                if (btnEl) { btnEl.disabled = false; }
                if (shared.setButtonLoading) { shared.setButtonLoading(btnEl, false); }
                pollTarget();
            });
    }

    function insertSound(item, btnEl) { placeSound(item, btnEl, ""); }
    function replaceSound(item, btnEl) { if (target) { placeSound(item, btnEl, target.id); } }

    // ---- Timeline selection (what "Replace" acts on), checked only while this tab is open ----
    var target = null;
    var targetHint = "sfxTargetNone";
    var targetBusy = false;
    var tabEl = $("tabSound");
    var targetTextEl = $("sfxTargetText");

    function renderTarget() {
        if (!tabEl || !targetTextEl) { return; }
        tabEl.classList.toggle("has-target", Boolean(target));
        targetTextEl.textContent = target ? tr("sfxTargetOn", { name: target.name, track: target.track }) : tr(targetHint);
    }

    function pollTarget() {
        if (targetBusy || !tabEl || tabEl.hidden || document.hidden) { return; }
        targetBusy = true;
        shared.evalHost("AutoRazorHost.getSelectedSound()").then(function (res) {
            target = (res && res.ok && res.sel) || null;
            targetHint = res && res.count > 1 ? "sfxTargetMany" : (res && res.notSound ? "sfxTargetNot" : "sfxTargetNone");
        }).catch(function () { target = null; targetHint = "sfxTargetNone"; }).then(function () {
            targetBusy = false;
            renderTarget();
        });
    }
    // Each check runs on Premiere's main thread and walks every audio clip, which gets heavy after a cut.
    // Check when the mouse comes back to the panel, with a slow timer as a backup.
    document.addEventListener("mouseenter", pollTarget);
    window.addEventListener("focus", pollTarget);
    setInterval(pollTarget, 15000);

    function sortFilteredList(arr) {
        arr.sort(function (a, b) {
            if (quickView === "recent" || sortMode === "recent") {
                var la = Number(getStat(a.fullPath).lastUsed) || 0;
                var lb = Number(getStat(b.fullPath).lastUsed) || 0;
                if (lb !== la) { return lb - la; }
            }
            if (sortMode === "smart" && quickView !== "recent") {
                var fa = isFav(a.fullPath) ? 1 : 0;
                var fb = isFav(b.fullPath) ? 1 : 0;
                if (fb !== fa) { return fb - fa; }
                var ca = Number(getStat(a.fullPath).count) || 0;
                var cb = Number(getStat(b.fullPath).count) || 0;
                if (cb !== ca) { return cb - ca; }
            }
            if (quickView === "top") {
                var ta = Number(getStat(a.fullPath).count) || 0;
                var tb = Number(getStat(b.fullPath).count) || 0;
                if (tb !== ta) { return tb - ta; }
            }
            return a.title.localeCompare(b.title);
        });
    }

    function renderSoundList() {
        if (!listEl) { return; }
        var keepScroll = listEl.scrollTop;
        listEl.innerHTML = "";
        if (listFooterEl) { listFooterEl.hidden = true; }
        if (!rootFolders.length) {
            var empty = document.createElement("div");
            empty.className = "sfx-empty-state";
            empty.textContent = tr("sfxEmptyState");
            listEl.appendChild(empty);
            return;
        }
        if (isScanning) {
            var loading = document.createElement("div");
            loading.className = "sfx-empty-state";
            loading.textContent = tr("sfxScanning");
            listEl.appendChild(loading);
            return;
        }
        if (!displaySounds.length) {
            var noFiles = document.createElement("div");
            noFiles.className = "sfx-empty-state";
            noFiles.textContent = tr("sfxNoMatch");
            listEl.appendChild(noFiles);
            return;
        }

        var q = (searchInput && searchInput.value || "").trim().toLowerCase();
        if (searchClearBtn) { searchClearBtn.hidden = !q; }
        var multiRoot = rootFolders.length > 1;
        var filtered = [];
        for (var i = 0; i < displaySounds.length; i++) {
            var it = displaySounds[i];
            if (quickView === "fav" && !isFav(it.fullPath)) { continue; }
            if (quickView === "top" && (Number(getStat(it.fullPath).count) || 0) === 0) { continue; }
            if (quickView === "recent" && (Number(getStat(it.fullPath).lastUsed) || 0) === 0) { continue; }
            if (activeCategory !== "__ALL__" && itemCat(it) !== activeCategory) { continue; }
            if (q) {
                var catLabel = localizeCatLabel(it.smartCat).toLowerCase();
                var hit = it.title.toLowerCase().indexOf(q) !== -1 ||
                    it.name.toLowerCase().indexOf(q) !== -1 ||
                    it.subPath.toLowerCase().indexOf(q) !== -1 ||
                    it.smartCat.toLowerCase().indexOf(q) !== -1 ||
                    catLabel.indexOf(q) !== -1 ||
                    it.ext.indexOf(q) !== -1;
                if (!hit) { continue; }
            }
            filtered.push(it);
        }
        sortFilteredList(filtered);

        if (!filtered.length) {
            var none = document.createElement("div");
            none.className = "sfx-empty-state";
            none.textContent = quickView === "fav"
                ? tr("sfxNoFavs")
                : (quickView === "top" || quickView === "recent" ? tr("sfxNoHistory") : tr("sfxNoMatch"));
            listEl.appendChild(none);
            return;
        }

        var shownCount = Math.min(filtered.length, renderLimit);
        var frag = document.createDocumentFragment();
        for (var f = 0; f < shownCount; f++) {
            (function (sound) {
                var st = getStat(sound.fullPath);
                var countVal = Number(st.count) || 0;
                var favVal = isFav(sound.fullPath);
                var isPlaying = playingPath === sound.fullPath;

                var row = document.createElement("div");
                row.className = "sfx-row" + (isPlaying ? " is-playing" : "") + (favVal ? " is-fav" : "");
                row.setAttribute("data-path", sound.fullPath);

                var left = document.createElement("div");
                left.className = "sfx-left";

                var playBtn = document.createElement("button");
                playBtn.type = "button";
                playBtn.className = "sfx-play-btn";
                playBtn.textContent = isPlaying ? "■" : "▶";
                playBtn.title = isPlaying ? "Stop" : "Preview";
                playBtn.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    togglePlay(sound.fullPath);
                });

                var info = document.createElement("div");
                info.className = "sfx-info";
                var nm = document.createElement("span");
                nm.className = "sfx-name";
                nm.setAttribute("dir", "auto");
                nm.textContent = sound.title;
                nm.title = sound.name + (sound.altCount ? " (+" + sound.altCount + " duplicate format)" : "");

                var meta = document.createElement("div");
                meta.className = "sfx-meta";

                var catBadge = document.createElement("span");
                catBadge.className = "sfx-meta-cat";
                catBadge.textContent = getGroupMode() === "smart"
                    ? localizeCatLabel(sound.smartCat)
                    : sound.category;
                meta.appendChild(catBadge);

                var extBadge = document.createElement("span");
                extBadge.className = "sfx-fmt-badge sfx-fmt-" + (sound.ext === "wav" ? "wav" : "other");
                extBadge.textContent = sound.extUpper + (sound.altCount ? "+" : "");
                meta.appendChild(extBadge);

                if (countVal > 0) {
                    var useBadge = document.createElement("span");
                    useBadge.className = "sfx-use-badge";
                    useBadge.textContent = "×" + countVal;
                    meta.appendChild(useBadge);
                }
                if (multiRoot) {
                    var rootBadge = document.createElement("span");
                    rootBadge.className = "sfx-meta-root";
                    rootBadge.textContent = sound.rootTag;
                    meta.appendChild(rootBadge);
                }

                info.appendChild(nm);
                info.appendChild(meta);
                left.appendChild(playBtn);
                left.appendChild(info);

                var right = document.createElement("div");
                right.className = "sfx-right";

                var favBtn = document.createElement("button");
                favBtn.type = "button";
                favBtn.className = "sfx-fav-btn" + (favVal ? " active" : "");
                favBtn.textContent = favVal ? "★" : "☆";
                favBtn.title = favVal ? "Remove favorite" : "Add favorite";
                favBtn.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    toggleFav(sound.fullPath);
                });

                var insBtn = document.createElement("button");
                insBtn.type = "button";
                insBtn.className = "btn-ghost sfx-insert-btn";
                insBtn.textContent = tr("sfxInsertBtn");
                insBtn.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    insertSound(sound, insBtn);
                });

                var repBtn = document.createElement("button");
                repBtn.type = "button";
                repBtn.className = "sfx-replace-btn";
                repBtn.textContent = tr("sfxReplaceBtn");
                repBtn.addEventListener("click", function (ev) {
                    ev.stopPropagation();
                    replaceSound(sound, repBtn);
                });
                // A double click on a button must not also insert the row's sound.
                right.addEventListener("dblclick", function (ev) { ev.stopPropagation(); });
                left.addEventListener("click", function () { togglePlay(sound.fullPath); });

                right.appendChild(favBtn);
                right.appendChild(repBtn);
                right.appendChild(insBtn);

                row.addEventListener("dblclick", function () { insertSound(sound, insBtn); });
                row.appendChild(left);
                row.appendChild(right);
                frag.appendChild(row);
            })(filtered[f]);
        }
        listEl.appendChild(frag);
        listEl.scrollTop = keepScroll;
        syncPlayingUI();

        if (listFooterEl && shownMetaEl) {
            listFooterEl.hidden = false;
            shownMetaEl.textContent = tr("sfxShowingMeta", { s: shownCount, t: filtered.length });
            if (showMoreBtn) { showMoreBtn.hidden = shownCount >= filtered.length; }
        }
    }

    // ---- Wire events ----
    browseBtn.addEventListener("click", function () {
        if (!shared.pickFolder) { return; }
        var startDir = rootFolders.length ? rootFolders[rootFolders.length - 1] : "";
        shared.pickFolder(tr("sfxPickTitle"), startDir).then(function (chosen) {
            if (!chosen || !fs.existsSync(chosen)) { return; }
            if (rootFolders.indexOf(chosen) === -1) {
                rootFolders.push(chosen);
                saveConfig();
            }
            rebuildIndex();
        });
    });

    if (rescanBtn) { rescanBtn.addEventListener("click", rebuildIndex); }
    if (dedupeBtn) {
        dedupeBtn.addEventListener("click", function () {
            hideDupes = !hideDupes;
            syncDedupeBtn();
            saveConfig();
            rebuildDisplayList();
        });
    }
    if (sortSelect) {
        sortSelect.addEventListener("change", function () {
            sortMode = sortSelect.value || "smart";
            saveConfig();
            renderSoundList();
        });
    }
    if (searchInput) {
        searchInput.addEventListener("input", function () {
            renderLimit = PAGE_SIZE;
            renderSoundList();
        });
    }
    if (searchClearBtn && searchInput) {
        searchClearBtn.addEventListener("click", function () {
            searchInput.value = "";
            searchInput.focus();
            renderLimit = PAGE_SIZE;
            renderSoundList();
        });
    }
    if (quickTabsEl) {
        var qBtns = quickTabsEl.getElementsByClassName("sfx-quick-pill");
        for (var qi = 0; qi < qBtns.length; qi++) {
            (function (btn) {
                btn.addEventListener("click", function () {
                    quickView = btn.getAttribute("data-view") || "all";
                    renderLimit = PAGE_SIZE;
                    renderQuickTabs();
                    renderSoundList();
                });
            })(qBtns[qi]);
        }
    }
    var sfxModeRadios = document.getElementsByName("sfxGroupMode");
    for (var sm = 0; sm < sfxModeRadios.length; sm++) {
        sfxModeRadios[sm].addEventListener("change", function () {
            activeCategory = "__ALL__";
            renderLimit = PAGE_SIZE;
            saveConfig();
            renderCategoryPills();
            renderSoundList();
        });
    }
    if (showMoreBtn) {
        showMoreBtn.addEventListener("click", function () {
            renderLimit += PAGE_SIZE;
            renderSoundList();
        });
    }
    document.addEventListener("keydown", function (ev) {
        if (ev.key === "Escape" && playingPath) {
            stopAudio();
        }
    });

    shared.onLangChange(function () {
        if (countPill && !isScanning) { countPill.textContent = tr("sfxCount", { n: displaySounds.length }); }
        renderQuickTabs();
        renderCategoryPills();
        renderSoundList();
        renderStatus();
        renderTarget();
    });

    loadConfig();
    rebuildIndex();
    renderStatus();
    renderTarget();
})();
