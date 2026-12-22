/* MVP caption extras: language, transcriber, on-device model, SRT import, cut snapping, clear errors. */
(function () {
    var fs = require("fs"), path = require("path"), os = require("os");
    var host = document.getElementById("capExtraOpts");
    function isAr() { return document.documentElement.lang === "ar" || document.documentElement.dir === "rtl"; }
    function L(ar, en) { return isAr() ? ar : en; }
    function get(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
    function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
    function el(tag, cls, parent) {
        var n = document.createElement(tag);
        if (cls) { n.className = cls; }
        if (parent) { parent.appendChild(n); }
        return n;
    }
    var texts = [];
    function label(node, ar, en) { texts.push([node, ar, en]); node.textContent = L(ar, en); return node; }
    function group(ar, en) {
        var g = el("div", "control-group", host);
        label(el("label", "", el("div", "control-label-row", g)), ar, en);
        return g;
    }
    function select(g, key, def, items) {
        var s = el("select", "num-input wide-input", g.firstChild);
        items.forEach(function (it) { var o = el("option", "", s); o.value = it[0]; label(o, it[1], it[2]); });
        s.value = get(key, def);
        s.addEventListener("change", function () { set(key, s.value); refresh(); });
        return s;
    }

    var lang = select(group("اللغة", "Language"), "mvp_cap_lang", "ar", [
        ["ar", "عربي + إنجليزي", "Arabic + English"], ["en", "إنجليزي", "English"], ["auto", "تلقائي", "Auto detect"]]);
    var engine = select(group("التفريغ", "Transcriber"), "mvp_cap_engine", "local", [
        ["local", "على جهازك (مجاني)", "On this device (free)"], ["scribe", "ElevenLabs Scribe", "ElevenLabs Scribe"]]);

    var scribeBox = el("div", "control-group", host);
    var scribeKey = el("input", "num-input wide-input", scribeBox);
    scribeKey.type = "password";
    scribeKey.dir = "ltr";
    scribeKey.placeholder = "ElevenLabs API key";
    scribeKey.value = get("mvp_scribe_key", "");
    scribeKey.addEventListener("input", function () { set("mvp_scribe_key", scribeKey.value.trim()); });
    label(el("div", "ai-note", scribeBox),
        "بيرفع الصوت لـ ElevenLabs. الخطة المجانية محدودة ومش للشغل التجاري.",
        "Uploads audio to ElevenLabs. The free plan is limited and not for commercial work.");

    var localBox = el("div", "control-group", host);
    var info = el("div", "ai-note", localBox);
    var del = label(el("button", "btn-ghost", localBox), "امسح الموديل", "Delete model");
    del.type = "button";

    var model = document.getElementById("capModel");
    var hub = path.join(os.homedir(), ".cache", "huggingface", "hub");
    function modelDir() {
        try {
            var name = "faster-whisper-" + model.value;
            var hit = fs.readdirSync(hub).filter(function (d) { return d.slice(-name.length) === name; })[0];
            return hit ? path.join(hub, hit) : "";
        } catch (e) { return ""; }
    }
    function sizeOf(p) {
        var st = fs.lstatSync(p);
        if (!st.isDirectory()) { return st.size; }
        return fs.readdirSync(p).reduce(function (a, f) { return a + sizeOf(path.join(p, f)); }, 0);
    }
    function removeDir(p) {
        if (fs.lstatSync(p).isDirectory()) {
            fs.readdirSync(p).forEach(function (f) { removeDir(path.join(p, f)); });
            fs.rmdirSync(p);
        } else { fs.unlinkSync(p); }
    }
    function refresh() {
        var local = engine.value === "local";
        scribeBox.hidden = local;
        localBox.hidden = !local;
        var dir = modelDir(), size = 0;
        try { size = dir ? sizeOf(dir) : 0; } catch (e) {}
        info.textContent = L("شغال على جهازك من غير مفاتيح ولا ليمت. ", "Runs on your device, no keys or limits. ") +
            (size > 1048576 ? L("متحمّل: ", "Downloaded: ") + (size / 1073741824).toFixed(2) + " GB"
                : L("هيتحمّل أول مرة (محتاج نت).", "Downloads on first use (needs internet)."));
        del.hidden = !(size > 1048576);
    }
    del.addEventListener("click", function () {
        var dir = modelDir();
        if (dir && window.confirm(L("تمسح الموديل؟ هيتحمل تاني لو استخدمته.", "Delete the model? It downloads again if used."))) {
            try { removeDir(dir); } catch (e) { window.alert(e.message); }
            refresh();
        }
    });
    model.addEventListener("change", refresh);

    var file = el("input", "", host);
    file.type = "file";
    file.accept = ".srt";
    file.hidden = true;
    var imp = label(el("button", "btn-ghost", host), "استيراد ملف SRT", "Import SRT file");
    imp.type = "button";
    imp.addEventListener("click", function () { file.value = ""; file.click(); });
    file.addEventListener("change", function () {
        var f = file.files && file.files[0];
        if (!f || !f.path) { return; }
        var n = 0;
        try { n = window.MvpCapLoadSrt(f.path); } catch (e) {}
        window.alert(n ? L("اتحمّل " + n + " سطر. دوس Drop it.", n + " lines loaded. Press Drop it.")
            : L("الملف مش SRT صالح.", "Not a valid SRT file."));
    });

    new MutationObserver(function () {
        texts.forEach(function (t) { t[0].textContent = L(t[1], t[2]); });
        refresh();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "dir"] });
    refresh();

    var RULES = [
        [/SCRIBE_HTTP_401/, "مفتاح ElevenLabs غلط", "Wrong ElevenLabs key"],
        [/SCRIBE_HTTP_(402|429)/, "رصيد أو حد ElevenLabs خلص", "ElevenLabs limit reached"],
        [/SCRIBE_/, "ElevenLabs مردش. جرب تاني أو اختار على جهازك", "ElevenLabs failed. Retry or use on-device"],
        [/429|rate limit|quota/i, "حد الاستخدام المجاني خلص، استنى شوية", "Free limit reached, try later"],
        [/api[ _-]?key|HTTP (401|403)/i, "مفتاح الـ AI غلط أو ناقص", "AI key is wrong or missing"],
        [/ENOTFOUND|ECONN|ETIMEDOUT|timed out|network/i, "مفيش اتصال بالنت", "No internet connection"],
        [/faster.?whisper|No module named/i, "أدوات التفريغ مش متثبتة، شغّل ملف التثبيت تاني", "Transcription tools missing, run the installer again"],
        [/start caption engine|spawn \S*(python|py\.exe)|python was not found/i, "Python مش موجود على الجهاز", "Python is not installed"],
        [/huggingface|snapshot|download/i, "تحميل الموديل فشل، اتأكد من النت والمساحة", "Model download failed, check internet and space"],
        [/ffmpeg(\.exe)? (was )?not found|ffmpeg\S* ENOENT/i, "ffmpeg مش شغال، شغّل ملف التثبيت تاني", "ffmpeg failed, run the installer again"],
        [/No speech/i, "مفيش كلام في المدى ده", "No speech in this range"],
        [/No clips/i, "مفيش كليبات في المدى ده", "No clips in this range"]
    ];

    window.MvpCapExtra = {
        options: function () {
            var key = scribeKey.value.trim();
            if (engine.value === "scribe" && !key) { return { error: L("حط مفتاح ElevenLabs أو اختار على جهازك", "Add an ElevenLabs key or use on-device") }; }
            return { language: lang.value, scribeKey: engine.value === "scribe" ? key : "" };
        },
        friendly: function (msg) {
            var s = String(msg || "");
            for (var i = 0; i < RULES.length; i++) {
                if (RULES[i][0].test(s)) { return L(RULES[i][1], RULES[i][2]); }
            }
            return s.length > 120 ? s.slice(0, 117) + "..." : s;
        },
        // pull caption edges that sit within 0.25 s of a cut onto the cut
        snapToCuts: function (blocks, slices, stamp) {
            var TOL = 0.25, MIN = 0.2, cuts = [], changed = 0;
            (slices || []).forEach(function (s) { cuts.push(Number(s.seqStart), Number(s.seqEnd)); });
            function near(t) {
                var best = null;
                cuts.forEach(function (c) { if (Math.abs(c - t) <= TOL && (best === null || Math.abs(c - t) < Math.abs(best - t))) { best = c; } });
                return best;
            }
            (blocks || []).forEach(function (b, i) {
                var s = b.startSec, e = b.endSec, c = near(s), prev = blocks[i - 1];
                if (c !== null && c < e - MIN && (!prev || c >= prev.startSec + MIN)) { s = c; }
                c = near(e);
                if (c !== null && c > s + MIN) { e = c; }
                if (prev && prev.endSec > s) { prev.endSec = s; prev.timeLine = stamp(prev.startSec) + " --> " + stamp(s); changed++; }
                if (s !== b.startSec || e !== b.endSec) { changed++; }
                b.startSec = s;
                b.endSec = e;
                b.timeLine = stamp(s) + " --> " + stamp(e);
            });
            return changed;
        }
    };
})();
