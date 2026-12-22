/* CutLine — complaints & suggestions: sent through Supabase, which forwards them to Telegram. */
(function () {
    "use strict";
    var btn = document.getElementById("feedbackBtn");
    if (!btn) { return; }
    var HOST = "oojgozyccrvzfjghnfec.supabase.co";
    var KEY = "sb_publishable_C-U-_WhsJkaycCeHMiMCjQ_dDw3rHzW";
    var T = {
        en: { title: "Suggestions & complaints", idea: "Suggestion", bug: "Complaint", ph: "Write here...",
              send: "Send", close: "Close", sending: "Sending...", ok: "Sent, thank you.",
              fail: "Could not send. Check the internet and try again.", empty: "Write your message first." },
        ar: { title: "اقتراحات وشكاوي", idea: "اقتراح", bug: "شكوى", ph: "اكتب هنا...",
              send: "إرسال", close: "قفل", sending: "بيتبعت...", ok: "اتبعت، شكرا.",
              fail: "ما اتبعتش. اتأكد من النت وجرب تاني.", empty: "اكتب رسالتك الأول." }
    };
    function t() { return T[document.documentElement.lang === "ar" ? "ar" : "en"]; }
    function el(tag, css, parent) {
        var e = document.createElement(tag);
        if (css) { e.style.cssText = css; }
        if (parent) { parent.appendChild(e); }
        return e;
    }

    var overlay = el("div", "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.6);display:none;align-items:center;justify-content:center;padding:14px", document.body);
    var box = el("div", "width:100%;max-width:340px;background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:10px", overlay);
    var title = el("strong", "", box);
    var type = el("select", "", box);
    var optIdea = el("option", "", type); optIdea.value = "اقتراح";
    var optBug = el("option", "", type); optBug.value = "شكوى";
    var text = el("textarea", "width:100%;box-sizing:border-box;min-height:110px;resize:vertical;background:var(--surface-alt);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:8px;font:inherit", box);
    text.maxLength = 1500;
    text.dir = "auto";
    var note = el("div", "font-size:.85rem;min-height:1.2em", box);
    var row = el("div", "display:flex;gap:8px;justify-content:flex-end", box);
    var closeBtn = el("button", "", row); closeBtn.type = "button"; closeBtn.className = "btn-ghost";
    var sendBtn = el("button", "", row); sendBtn.type = "button"; sendBtn.className = "btn-ghost";

    // "coming soon" face until the Telegram side is set up; set SOON to false to turn the form on
    var SOON = true;
    var soon = el("div", "display:none;flex-direction:column;align-items:center;gap:12px;padding:14px 0", null);
    var spin = el("div", "width:44px;height:44px;border-radius:50%;border:4px solid var(--surface-alt);border-top-color:var(--accent)", soon);
    var soonText = el("strong", "font-size:1.05rem", soon);
    box.insertBefore(soon, row);
    if (spin.animate) { spin.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: 900, iterations: Infinity }); }
    var dots = null;

    function showSoon() {
        var label = document.documentElement.lang === "ar" ? "لسه بتتعمل، قريباً" : "Coming soon";
        var n = 0;
        type.style.display = text.style.display = note.style.display = sendBtn.style.display = "none";
        soon.style.display = "flex";
        soonText.textContent = label;
        clearInterval(dots);
        dots = setInterval(function () { n = (n + 1) % 4; soonText.textContent = label + "...".slice(0, n); }, 400);
    }

    function open() {
        var s = t();
        title.textContent = s.title; optIdea.textContent = s.idea; optBug.textContent = s.bug;
        text.placeholder = s.ph; closeBtn.textContent = s.close; sendBtn.textContent = s.send;
        note.textContent = "";
        overlay.style.display = "flex";
        if (SOON) { showSoon(); } else { text.focus(); }
    }
    function close() { overlay.style.display = "none"; clearInterval(dots); }

    function post(message) {
        return new Promise(function (resolve, reject) {
            var https = require("https");
            var body = JSON.stringify({ p_message: message });
            var req = https.request({
                hostname: HOST, path: "/rest/v1/rpc/send_cutline_feedback", method: "POST", timeout: 20000,
                headers: { "apikey": KEY, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
            }, function (res) {
                res.resume();
                res.on("end", function () {
                    if (res.statusCode >= 200 && res.statusCode < 300) { resolve(); }
                    else { reject(new Error("HTTP " + res.statusCode)); }
                });
            });
            req.on("timeout", function () { req.destroy(new Error("timeout")); });
            req.on("error", reject);
            req.end(body);
        });
    }

    sendBtn.addEventListener("click", function () {
        var msg = text.value.trim();
        if (!msg) { note.textContent = t().empty; return; }
        var ver = document.getElementById("appVersionLabel");
        sendBtn.disabled = true;
        note.textContent = t().sending;
        post(type.value + " (MVP " + (ver ? ver.textContent : "") + ")\n" + msg)
            .then(function () { text.value = ""; note.textContent = t().ok; })
            .catch(function () { note.textContent = t().fail; })
            .then(function () { sendBtn.disabled = false; });
    });
    btn.addEventListener("click", open);
    closeBtn.addEventListener("click", close);
    overlay.addEventListener("click", function (ev) { if (ev.target === overlay) { close(); } });
})();
