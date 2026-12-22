/* MVP bench look: logo and line icons. Visual only. */
(function () {
  var t = document.querySelector(".brand-block");
  if (t) { t.insertAdjacentHTML("afterbegin", '<svg class="mvp-logo" role="img" aria-label="MVP" width="78" height="32" viewBox="0 0 325 134" fill="currentColor" style="display:block;color:var(--text)" fill-rule="evenodd"><path transform="translate(0 2)" d="M0 0H32L52 40L72 0H104V100H77V48L61 80H43L27 48V100H0Z"/><g transform="translate(109 9) scale(1.1)"><defs><clipPath id="amvpl"><path d="M-5 -5H105V58L-5 78Z"/></clipPath><clipPath id="bmvpl"><path d="M-5 78L105 58V105H-5Z"/></clipPath></defs><path d="M0 0H31L50 45L69 0H100L65 80H35Z" clip-path="url(#amvpl)"/><g transform="translate(-3 16)"><path fill="#3F6FE0" d="M0 0H31L50 45L69 0H100L56 100H30L48 62Z" clip-path="url(#bmvpl)"/></g></g><path transform="translate(230 2)" d="M0 0H56A33 33 0 0 1 56 66H29V100H0Z M29 23V43H52A10 10 0 0 0 52 23Z"/></svg>'); }
  function icon(id, d) {
    var b = document.getElementById(id);
    if (b) { b.innerHTML = '<svg class="bi" width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="' + d + '"></path></svg>'; }
  }
  icon("feedbackBtn", "M3 4h14v10H9l-4 3v-3H3z");
  icon("settingsBtn", "M3 6h9M16 6h1M3 14h1M8 14h9M14 4v4M6 12v4");

  var shared = window.AutoRazorShared;
  function $(id) { return document.getElementById(id); }
  function ar() { return shared && shared.getLang && shared.getLang() === "ar"; }
  function make(tag, cls, text) { var n = document.createElement(tag); if (cls) { n.className = cls; } if (text) { n.textContent = text; } return n; }

  /* appearance: the bench colours are the default, the other presets still work. No accent list, no model list. */
  var root = document.documentElement;
  /* the new look is the default: move off an older saved appearance once */
  try {
    if (!localStorage.getItem("mvp_calm")) {
      localStorage.setItem("mvp_calm", "1");
      var bench = document.querySelector('.bg-preset-btn[data-bg="obsidian"]');
      if (bench) { bench.click(); }
    }
  } catch (e) {}
  function look(id) { root.classList.toggle("look-bench", !id || id === "obsidian" || id === "default" || id === "emerald"); }
  look(shared && shared.safeGetStorage ? shared.safeGetStorage("autorazor_ui_bg") : (document.querySelector(".bg-preset-btn.active") || {}).dataset && document.querySelector(".bg-preset-btn.active").dataset.bg);
  Array.prototype.forEach.call(document.querySelectorAll(".bg-preset-btn"), function (b) {
    b.addEventListener("click", function () { look(b.getAttribute("data-bg")); });
  });
  var accent = document.querySelector(".accent-swatch-grid");
  if (accent) { accent.closest(".settings-section").style.display = "none"; }
  var model = $("capModel");
  /* hovering a model for a moment explains it */
  var INFO = {
    "large-v3-turbo": ["سريع ودقته عالية. الأنسب لأغلب الشغل. حجمه حوالي 1.6 جيجا، بيتحمّل أول مرة بس.", "Fast and accurate. Best for most work. About 1.6 GB, downloaded once."],
    "large-v3": ["أدق واحد، بس أبطأ وأتقل على الجهاز. حجمه حوالي 3 جيجا، بيتحمّل أول مرة بس.", "Most accurate, but slower and heavier. About 3 GB, downloaded once."],
    "small": ["خفيف وسريع، بس بيغلط أكتر خصوصًا في العربي. حجمه حوالي نص جيجا، بيتحمّل أول مرة بس.", "Light and quick, but more mistakes, especially in Arabic. About 0.5 GB, downloaded once."]
  };
  var fold = model && model.closest(".pb"), tip = document.createElement("div"), timer = 0;
  tip.className = "model-tip";
  tip.hidden = true;
  document.body.appendChild(tip);
  function hideTip() { clearTimeout(timer); tip.hidden = true; }
  if (fold) {
    fold.addEventListener("mouseover", function (ev) {
      var b = ev.target.closest(".pb-chip, .pb-head");
      if (!b) { return; }
      var id = b.classList.contains("pb-head") ? model.value : b.textContent;
      if (!INFO[id]) { return; }
      b.removeAttribute("title");
      hideTip();
      timer = setTimeout(function () {
        var isAr = document.documentElement.dir === "rtl" || document.documentElement.lang === "ar";
        tip.dir = isAr ? "rtl" : "ltr";
        tip.innerHTML = "<b dir=\"ltr\">" + id + "</b><span>" + INFO[id][isAr ? 0 : 1] + "</span>";
        tip.hidden = false;
        var r = b.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
        tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
        tip.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + "px";
      }, 500);
    });
    fold.addEventListener("mouseout", hideTip);
    fold.addEventListener("click", hideTip);
    window.addEventListener("scroll", hideTip, true);
  }

  /* every group of choices is one rectangle showing the current one */
  var OPT = ".seg-option,.words-pill,.sfx-mode-opt,.lm-seg-btn";
  function thumbs() {
    Array.prototype.forEach.call(document.querySelectorAll(".segmented,.words-pill-group,.sfx-mode-switch,.lm-seg"), function (g) {
      if (g.closest(".hv")) { return; }
      var opts = g.querySelectorAll(OPT), cur = null;
      Array.prototype.forEach.call(opts, function (o) {
        var i = o.querySelector("input");
        var on = i ? i.checked : o.classList.contains("active");
        o.classList.toggle("cur", on);
        if (on) { cur = o; }
      });
      if (!cur && opts[0]) { opts[0].classList.add("cur"); }
      g.classList.add("one");
    });
  }
  document.addEventListener("click", function (ev) {
    var o = ev.target.closest(OPT), g = o && o.parentNode;
    /* in the Cut and Captions boxes, stop the label from clicking its own radio, which would close the box again */
    if (o && ev.target.tagName !== "INPUT" && o.classList.contains("hv-on")) { ev.preventDefault(); }
    Array.prototype.forEach.call(document.querySelectorAll(".one.open"), function (x) { if (x !== g) { x.classList.remove("open"); } });
    if (!g || !g.classList.contains("one")) { return; }
    if (g.classList.contains("open")) {
      g.classList.remove("open");
      setTimeout(thumbs, 0);
    } else if (o.classList.contains("cur")) {
      ev.preventDefault();
      ev.stopPropagation();
      g.classList.add("open");
    }
  }, true);
  document.addEventListener("change", function () { setTimeout(thumbs, 0); });
  setTimeout(thumbs, 1500);

  /* every drop-down list becomes an animated menu; the real <select> stays underneath */
  function dropdown(sel) {
    if (sel.dataset.dd || sel.id === "pacingPresetSelect" || sel.id === "capModel") { return; }
    sel.dataset.dd = "1";
    var box = make("div", "dd"), btn = make("button", "dd-btn"), txt = make("span"), menu = make("div", "dd-menu");
    btn.type = "button";
    btn.appendChild(txt); box.appendChild(btn); box.appendChild(menu);
    sel.parentNode.insertBefore(box, sel.nextSibling);
    sel.classList.add("dd-src");
    function paint() {
      var c = sel.options[sel.selectedIndex], v = c ? c.textContent : "";
      if (txt.textContent !== v) { txt.textContent = v; }
    }
    btn.addEventListener("click", function (ev) {
      ev.preventDefault();
      var open = !box.classList.contains("open");
      closeMenus();
      if (!open) { return; }
      menu.innerHTML = "";
      Array.prototype.forEach.call(sel.options, function (o) {
        var b = make("button", "dd-opt" + (o.selected ? " on" : ""), o.textContent);
        b.type = "button";
        b.disabled = o.disabled;
        b.addEventListener("click", function (e) {
          e.preventDefault();
          sel.value = o.value;
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          closeMenus(); paint();
        });
        menu.appendChild(b);
      });
      box.classList.add("open");
    });
    sel.addEventListener("change", paint);
    new MutationObserver(paint).observe(sel, { childList: true, subtree: true, characterData: true });
    painters.push(paint); /* values restored by code fire no event */
    paint();
  }
  var painters = [];
  function closeMenus() { Array.prototype.forEach.call(document.querySelectorAll(".dd.open"), function (d) { d.classList.remove("open"); }); }
  document.addEventListener("click", function (ev) { if (!ev.target.closest(".dd")) { closeMenus(); } setTimeout(thumbs, 30); });
  setInterval(function () {
    if (document.hidden) { return; }
    painters.forEach(function (p) { p(); });
  }, 700);
  function selects() { Array.prototype.forEach.call(document.querySelectorAll("select"), dropdown); }

  /* Cut: one quiet strip of film drawn from the real analysis */
  var razor = $("tabRazor"), hero = make("div", "hero"), film = make("div", "hero-film"), cv = make("canvas"), note = make("div", "hero-note"), cut = null;
  film.appendChild(cv); hero.appendChild(film); hero.appendChild(note);
  if (razor) { razor.insertBefore(hero, razor.firstChild); }
  function draw() {
    var w = cv.clientWidth, h = cv.clientHeight, r = window.devicePixelRatio || 1;
    if (!w) { return; }
    cv.width = w * r; cv.height = h * r;
    var c = cv.getContext("2d"), st = getComputedStyle(root), x, i;
    c.scale(r, r);
    var ink = st.getPropertyValue("--text").trim(), line = st.getPropertyValue("--line2").trim(), red = st.getPropertyValue("--accent").trim();
    var env = cut ? cut.env : [], lo = 0, hi = 1, mid = h / 2, span = cut ? cut.re - cut.rs : 1;
    if (env.length && window.CutLineWave) {
      lo = window.CutLineWave.percentile(env, 0.1); hi = Math.max(lo + 12, window.CutLineWave.percentile(env, 0.995));
    }
    c.fillStyle = line;
    for (x = 0; x < w - 5; x += 14) { c.fillRect(x, 0, 6, 5); c.fillRect(x, h - 5, 6, 5); }
    for (x = 0; x < w; x += 4) {
      var a = 0.02, quiet = false;
      if (env.length) {
        i = Math.floor((x / w) * (env.length - 1));
        a = Math.max(0.03, Math.min(1, (env[i] - lo) / (hi - lo)));
      }
      if (cut) {
        var t = cut.rs + (x / w) * span;
        quiet = cut.segs.some(function (s) { return t >= s.start && t <= s.end; });
      }
      c.fillStyle = quiet ? red : (env.length ? ink : line);
      c.fillRect(x, mid - a * (mid - 14), 2, Math.max(1, a * (h - 28)));
    }
    var gone = cut ? cut.segs.reduce(function (n, s) { return n + s.end - s.start; }, 0) : 0;
    note.textContent = cut ? (ar() ? "هيتشال " + Math.round(gone) + " ثانية" : Math.round(gone) + " s to remove")
      : (ar() ? "دوس قص والسكتات هتتعلّم هنا" : "Run the cut to mark silences here");
  }
  var pv = window.CutLinePreview;
  if (pv && pv.show) {
    var show = pv.show;
    pv.show = function (o) {
      cut = { env: o.envelope || [], rs: Number(o.rangeStart), re: Number(o.rangeEnd),
        segs: (o.segments || []).map(function (s) { return { start: Number(s.start), end: Number(s.end) }; }) };
      draw();
      return show.apply(this, arguments).then(function (kept) { if (kept) { cut.segs = kept; draw(); } return kept; });
    };
  }

  /* the run button stays in reach at the bottom of the Cut tab */
  var run = $("runBtn"), bar = document.querySelector(".undo-bar");
  if (run && bar && razor) {
    bar.insertBefore(run, bar.firstChild);
    var cancel = $("cancelRazorBtn");
    if (cancel) { bar.insertBefore(cancel, run.nextSibling); }
    var sync = function () { run.hidden = razor.hidden; document.body.style.paddingBottom = (bar.offsetHeight + 12) + "px"; };
    new MutationObserver(function () { setTimeout(function () { sync(); draw(); thumbs(); }, 30); }).observe(razor, { attributes: true, attributeFilter: ["hidden"] });
    setTimeout(sync, 400);
  }

  /* Captions: an empty lightbox until there are captions */
  var cards = $("capSampleCards");
  if (cards) {
    var lb = make("div", "lightbox");
    var pane = $("tabCaptions");
    pane.insertBefore(cards, pane.firstChild);
    pane.insertBefore(lb, cards.nextSibling);
  }
  function words() {
    if (lb) {
      lb.innerHTML = "";
      [ar() ? "الكابشن هينزل هنا" : "Captions land here", "", ""].forEach(function (t) { lb.appendChild(make("div", "strip", t)); });
    }
    var obs = document.querySelector('.bg-preset-btn[data-bg="obsidian"] span:last-child');
    if (obs) { obs.removeAttribute("data-i18n"); obs.textContent = ar() ? "ترابيزة المونتير" : "Editor's bench"; }
  }

  /* Projects: show the list as film cans */
  var brands = $("tabBrands");
  function cans() {
    var card = brands && brands.querySelector(".br-card");
    if (card) { card.classList.toggle("cans", !card.querySelector(".br-head")); }
    Array.prototype.forEach.call(card ? card.querySelectorAll(".br-client:not(.br-plus)") : [], function (row) {
      var av = row.querySelector(".br-avatar");
      row.classList.toggle("has-photo", Boolean(av && av.style.backgroundImage));
    });
  }
  if (brands) {
    new MutationObserver(function () { cans(); }).observe(brands, { childList: true, subtree: true });
    new MutationObserver(function () { cans(); }).observe(brands, { attributes: true, attributeFilter: ["hidden"] });
  }

  /* each listed sound gets its own waveform, decoded from the file */
  var peaks = {}, queue = [], busy = false, audio = null;
  function paintWave(c, p) {
    var g = c.getContext("2d");
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = getComputedStyle(root).getPropertyValue("--muted").trim();
    p.forEach(function (v, i) { var h = Math.max(1, v * c.height); g.fillRect(i * 5, (c.height - h) / 2, 3, h); });
  }
  function nextWave() {
    if (busy || !queue.length) { return; }
    var job = queue.shift();
    if (!job.canvas.isConnected) { return nextWave(); }
    if (peaks[job.path]) { paintWave(job.canvas, peaks[job.path]); return nextWave(); }
    busy = true;
    var done = function () {
      busy = false;
      if (!queue.length && audio) { try { audio.close(); } catch (eClose) {} audio = null; }
      setTimeout(nextWave, 0);
    };
    try {
      var fs = require("fs");
      if (fs.statSync(job.path).size > 8 * 1024 * 1024) { return done(); }
      var buf = fs.readFileSync(job.path);
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      audio.decodeAudioData(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), function (a) {
        var d = a.getChannelData(0), n = 60, step = Math.max(1, Math.floor(d.length / n)), out = [], max = 0.0001;
        for (var i = 0; i < n; i++) {
          var m = 0;
          for (var k = i * step; k < (i + 1) * step && k < d.length; k += 16) { m = Math.max(m, Math.abs(d[k])); }
          out.push(m); max = Math.max(max, m);
        }
        peaks[job.path] = out.map(function (v) { return v / max; });
        paintWave(job.canvas, peaks[job.path]);
        done();
      }, done);
    } catch (e) { done(); }
  }
  function waves() {
    Array.prototype.forEach.call(document.querySelectorAll("#sfxList .sfx-row[data-path]"), function (row) {
      var info = row.querySelector(".sfx-info");
      if (!info || info.querySelector(".sfx-wave")) { return; }
      var c = make("canvas", "sfx-wave");
      c.width = 300; c.height = 36;
      info.appendChild(c);
      queue.push({ canvas: c, path: row.getAttribute("data-path") });
    });
    nextWave();
  }
  if ($("sfxList")) { new MutationObserver(waves).observe($("sfxList"), { childList: true }); waves(); }

  selects(); words(); cans(); draw(); thumbs();
  var selTimer = null;
  new MutationObserver(function () {
    if (selTimer === null) { selTimer = setTimeout(function () { selTimer = null; selects(); }, 200); }
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener("click", function () { setTimeout(function () { draw(); }, 60); });
  window.addEventListener("resize", function () { draw(); thumbs(); });
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { setTimeout(thumbs, 50); }); }
  if (shared && shared.onLangChange) { shared.onLangChange(function () { setTimeout(function () { words(); draw(); thumbs(); }, 30); }); }

  /* dark / light switch, remembered */
  var modeBtn = make("button", "btn-ghost icon-btn"), head = document.querySelector(".header-actions");
  modeBtn.type = "button";
  modeBtn.id = "modeBtn";
  var SUN = '<circle cx="10" cy="10" r="3.6"></circle><path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M15.7 4.3l-1.4 1.4M5.7 14.3l-1.4 1.4"></path>';
  var MOON = '<path d="M16 12.5A6.5 6.5 0 0 1 7.5 4a6.5 6.5 0 1 0 8.5 8.5z"></path>';
  function mode(m) {
    var light = m === "light";
    root.classList.toggle("light", light);
    modeBtn.innerHTML = '<svg class="bi" width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">' + (light ? MOON : SUN) + "</svg>";
    modeBtn.title = light ? "Dark mode / داكن" : "Light mode / فاتح";
    modeBtn.setAttribute("aria-label", modeBtn.title);
    draw();
  }
  modeBtn.addEventListener("click", function () {
    var next = root.classList.contains("light") ? "dark" : "light";
    try { localStorage.setItem("mvp_mode", next); } catch (e) {}
    mode(next);
  });
  if (head) { head.insertBefore(modeBtn, head.firstChild); }
  var saved = "dark";
  try { saved = localStorage.getItem("mvp_mode") || "dark"; } catch (e) {}
  mode(saved);

  /* the signature stays in view, under the bottom buttons */
  var sig = document.querySelector(".panel-footer");
  if (sig && bar) { bar.appendChild(sig); setTimeout(function () { document.body.style.paddingBottom = (bar.offsetHeight + 12) + "px"; }, 500); }
})();
/* "ready, let's go" is a plain sentence; anything else in that place (the summary) keeps its box */
(function () {
  ["statusBox", "capStatus"].forEach(function (id) {
    var box = document.getElementById(id);
    if (!box) { return; }
    function mark() { box.classList.toggle("ready", /يلا بينا|let's go/.test(box.textContent)); }
    new MutationObserver(mark).observe(box, { childList: true, characterData: true, subtree: true });
    mark();
  });
})();
/* a small ? beside each advanced timing setting */
(function () {
  var HELP = {
    thresholdInput: ["بيحدد إيه اللي يتحسب صمت. كل ما تقرب من ‎-10‎ يقص أكتر، وكل ما تقرب من ‎-60‎ يقص أقل. ‎-33‎ هي النقطة المحايدة.", "What counts as silence. Towards -10 cuts more, towards -60 cuts less. -33 is neutral."],
    minSilenceInput: ["أي سكتة أقصر من الرقم ده بتفضل زي ما هي. قلّله لو عايز إيقاع أسرع.", "Pauses shorter than this are kept. Lower it for a faster pace."],
    minSpeechInput: ["أي صوت أقصر من الرقم ده بين سكتتين (خبطة أو نَفَس) بيتحسب صمت ويتقص معاهم. لو بياكل كلمات قصيرة، قلّله.", "A sound shorter than this between two pauses (a click, a breath) counts as silence. Lower it if short words get lost."],
    prePadNum: ["وقت بيتساب قبل ما الكلام يبدأ، عشان أول الحرف ميتاكلش.", "Time kept before speech starts, so the first sound is not clipped."],
    postPadNum: ["وقت بيتساب بعد ما الكلام يخلص، عشان آخر الكلمة متتقطعش.", "Time kept after speech ends, so the end of a word is not clipped."],
    minClipNum: ["لو القص هيطلع كليب أقصر من الرقم ده، بيلغي سكتة قصيرة جنبه ويلزقه في اللي بعده أو قبله، عشان القص ميبقاش متقطع.", "If a cut would leave a clip shorter than this, a short pause next to it is kept so it joins its neighbour."]
  };
  var tip = document.createElement("div"), open = null;
  tip.className = "model-tip";
  tip.hidden = true;
  document.body.appendChild(tip);
  function isAr() { var s = window.AutoRazorShared; return !s || !s.getLang || s.getLang() === "ar"; }
  function hide() { tip.hidden = true; open = null; }
  function show(q, id) {
    tip.dir = isAr() ? "rtl" : "ltr";
    tip.textContent = HELP[id][isAr() ? 0 : 1];
    tip.hidden = false;
    open = q;
    var r = q.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
    tip.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : r.bottom + 8) + "px";
  }
  Object.keys(HELP).forEach(function (id) {
    var label = document.querySelector('label[for="' + id + '"]');
    if (!label) { return; }
    var wrap = document.createElement("span"), q = document.createElement("button");
    wrap.className = "help-wrap";
    q.type = "button";
    q.className = "help-q";
    q.textContent = "?";
    q.setAttribute("aria-label", "?");
    label.parentNode.insertBefore(wrap, label);
    wrap.appendChild(label);
    wrap.appendChild(q);
    q.addEventListener("mouseenter", function () { show(q, id); });
    q.addEventListener("mouseleave", hide);
    q.addEventListener("click", function (ev) { ev.preventDefault(); show(q, id); });
  });
  window.addEventListener("scroll", hide, true);
  document.addEventListener("click", function (ev) { if (open && ev.target !== open) { hide(); } });
})();

/* layout batch: pairs, settings, header order, SFX filter, quota notice */
(function () {
  var shared = window.AutoRazorShared;
  function $(id) { return document.getElementById(id); }
  function isAr() { return !shared || !shared.getLang || shared.getLang() === "ar"; }
  function make(tag, cls, text) { var n = document.createElement(tag); if (cls) { n.className = cls; } if (text) { n.textContent = text; } return n; }
  var texts = [];
  function say(node, a, e) { texts.push(function () { node.textContent = isAr() ? a : e; }); node.textContent = isAr() ? a : e; return node; }
  function relabel() { texts.forEach(function (f) { f(); }); }

  /* Cut: range and action side by side */
  var scope = document.querySelector('input[name="scope"]');
  if (scope && scope.closest(".hv-row")) { scope.closest(".hv-row").classList.add("pair"); }

  /* Captions: words per line beside line grouping, range stays under them */
  var words = $("capWordsGroup"), lineMode = document.querySelector('input[name="capLineMode"]');
  if (words && lineMode && lineMode.closest(".hv")) {
    var wordsBox = words.closest(".control-group"), pair = make("div", "pair");
    wordsBox.parentNode.insertBefore(pair, wordsBox);
    pair.appendChild(wordsBox);
    pair.appendChild(lineMode.closest(".hv"));
  }

  /* Captions: model beside language; the transcriber lives in Settings */
  var model = $("capModel"), extra = $("capExtraOpts"), theme = document.querySelector(".bg-swatch-grid");
  var groups = extra ? Array.prototype.filter.call(extra.children, function (n) { return n.classList.contains("control-group"); }) : [];
  var fold = model && model.closest(".pb");
  if (fold && groups[0]) {
    var row = make("div", "pair"), cell = make("div", "control-group"), head = fold.querySelector(".pb-head");
    fold.parentNode.insertBefore(row, fold);
    cell.appendChild(say(make("span", "pair-label"), "الموديل", "Model"));
    cell.appendChild(fold);
    row.appendChild(cell);
    row.appendChild(groups[0]);
    var trim = function () { var t = head.textContent.replace(/^(الموديل|Model):\s*/, ""); if (t !== head.textContent) { head.textContent = t; } };
    new MutationObserver(trim).observe(head, { childList: true, characterData: true, subtree: true });
    trim();
  }
  function section(after, a, e) {
    var s = make("div", "settings-section");
    s.appendChild(say(make("div", "settings-row-label"), a, e));
    after.parentNode.insertBefore(s, after.nextSibling);
    return s;
  }
  var themeSec = theme && theme.closest(".settings-section");
  if (themeSec) {
    var looks = section(themeSec, "المظهر", "Appearance"), modeBtn = $("modeBtn");
    if (modeBtn) { modeBtn.className = "btn-ghost mode-row"; looks.appendChild(modeBtn); }
    if (groups.length > 3) {
      var tr = section(looks, "التفريغ (الكابشن)", "Transcriber (captions)");
      groups.slice(1, 4).forEach(function (g) { tr.appendChild(g); });
    }
  }

  /* header icons: drag with the mouse to reorder, the order is remembered */
  var bar = document.querySelector(".header-actions");
  if (bar) {
    try {
      (localStorage.getItem("mvp_icons") || "").split(",").forEach(function (id) { var n = id && $(id); if (n && n.parentNode === bar) { bar.appendChild(n); } });
    } catch (e) {}
    var drag = null, x0 = 0, moved = false, eat = false;
    bar.addEventListener("mousedown", function (ev) {
      var b = ev.target.closest("button");
      if (b && ev.button === 0) { drag = b; x0 = ev.clientX; moved = false; eat = false; }
    });
    window.addEventListener("mousemove", function (ev) {
      if (!drag || (!moved && Math.abs(ev.clientX - x0) < 8)) { return; }
      moved = true;
      drag.classList.add("dragging");
      var others = Array.prototype.filter.call(bar.children, function (n) { return n !== drag; });
      var before = others.filter(function (n) { var r = n.getBoundingClientRect(); return ev.clientX < r.left + r.width / 2; })[0];
      if (before) { bar.insertBefore(drag, before); } else { bar.appendChild(drag); }
      ev.preventDefault();
    });
    window.addEventListener("mouseup", function () {
      if (!drag) { return; }
      drag.classList.remove("dragging");
      drag = null;
      if (moved) {
        eat = true;
        setTimeout(function () { eat = false; }, 60);
        try { localStorage.setItem("mvp_icons", Array.prototype.map.call(bar.children, function (n) { return n.id; }).join(",")); } catch (e) {}
      }
    });
    bar.addEventListener("click", function (ev) { if (eat) { ev.stopPropagation(); ev.preventDefault(); eat = false; } }, true);
  }

  /* SFX: one button for the folders (left) and one Filter button, instead of rows of boxes */
  var folders = $("sfxFolderPills"), quick = $("sfxQuickTabs");
  if (folders && quick) {
    var tools = make("div", "sfx-tools"), catBtn = make("button", "tool-btn"), filterBtn = make("button", "tool-btn");
    catBtn.type = filterBtn.type = "button";
    quick.parentNode.insertBefore(tools, quick);
    tools.appendChild(catBtn);
    tools.appendChild(filterBtn);
    var paint = function () {
      var cat = folders.querySelector(".active"), view = quick.querySelector(".active");
      catBtn.hidden = folders.hidden;
      filterBtn.hidden = quick.hidden;
      var a = "☰  " + (cat ? cat.textContent : (isAr() ? "الفولدرات" : "Folders"));
      var b = (isAr() ? "فلتر: " : "Filter: ") + (view ? view.textContent : "");
      if (catBtn.textContent !== a) { catBtn.textContent = a; }
      if (filterBtn.textContent !== b) { filterBtn.textContent = b; }
    };
    var toggle = function (list, other) { other.classList.remove("open"); list.classList.toggle("open"); };
    catBtn.addEventListener("click", function () { toggle(folders, quick); });
    filterBtn.addEventListener("click", function () { toggle(quick, folders); });
    [folders, quick].forEach(function (list) {
      list.addEventListener("click", function (ev) { if (ev.target.closest("button")) { list.classList.remove("open"); setTimeout(paint, 0); } });
      new MutationObserver(paint).observe(list, { attributes: true, childList: true, subtree: true, characterData: true });
    });
    texts.push(paint);
    paint();
  }

  /* the free AI limit ran out: say so clearly */
  var note = $("capGeminiNote");
  if (note) {
    var box = make("div", "quota-pop"), card = make("div", "quota-card"), ok = make("button", "btn-ghost");
    box.hidden = true;
    ok.type = "button";
    card.appendChild(say(make("b"), "حد الـ AI المجاني خلص", "Free AI limit reached"));
    card.appendChild(say(make("p"), "الكابشن اتكتب على جهازك من غير مراجعة Gemini أو Groq، فممكن يبقى فيه أخطاء أكتر. راجعه قبل ما تنزله، أو جرب المراجعة بعد شوية.",
      "Captions were written on your device without the Gemini or Groq review, so expect more mistakes. Check them before dropping, or try the review again later."));
    card.appendChild(say(ok, "تمام", "OK"));
    box.appendChild(card);
    document.body.appendChild(box);
    ok.addEventListener("click", function () { box.hidden = true; });
    var last = "";
    new MutationObserver(function () {
      var t = note.textContent;
      if (t !== last && note.classList.contains("note-fallback") && /حد الاستخدام|Free limit|429|quota|rate limit/i.test(t)) { box.hidden = false; }
      last = t;
    }).observe(note, { childList: true, characterData: true, subtree: true, attributes: true });
  }

  /* one language at a time */
  var pv = $("previewToggle");
  if (pv && pv.parentNode.querySelector("span")) { say(pv.parentNode.querySelector("span"), "معاينة القص قبل التنفيذ", "Preview cuts before applying"); }
  var adv = $("minClipNum") && $("minClipNum").closest("details");
  if (adv) { adv.classList.add("adv"); say(adv.querySelector("summary"), "إعدادات متقدمة", "Advanced timing"); }

  /* final review: stands out, with a ? that explains it */
  var review = document.querySelector(".ac-review");
  if (review) {
    var q = make("button", "help-q review-q", "?"), tip = make("div", "model-tip");
    q.type = "button";
    tip.hidden = true;
    review.parentNode.insertBefore(q, review.nextSibling);
    document.body.appendChild(tip);
    var show = function () {
      tip.dir = isAr() ? "rtl" : "ltr";
      tip.textContent = isAr() ? "بيلف على أول وآخر كل كليب بعد القص ويدور على فريمات صمت زيادة. بيعلّمها بالأحمر، ومفيش حاجة بتتمسح غير لما تدوس احذف. السكتات جوه الجملة مش بيلمسها."
        : "Checks the start and end of every clip after a cut for extra silent frames. It marks them in red; nothing is removed until you press delete. Pauses inside a sentence are left alone.";
      tip.hidden = false;
      var r = q.getBoundingClientRect();
      tip.style.left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8, r.left - tip.offsetWidth / 2)) + "px";
      tip.style.top = Math.max(8, r.top - tip.offsetHeight - 8) + "px";
    };
    q.addEventListener("mouseenter", show);
    q.addEventListener("click", show);
    q.addEventListener("mouseleave", function () { tip.hidden = true; });
  }

  if (shared && shared.onLangChange) { shared.onLangChange(function () { setTimeout(relabel, 40); }); }
})();

/* welcome screen: the same MVP logo as the header, bigger */
(function () {
  var logo = document.querySelector('.mvp-logo'), title = document.querySelector('.auth-brand-title');
  if (!logo || !title) return;
  var c = logo.cloneNode(true);
  c.setAttribute('width', '176'); c.setAttribute('height', '72');
  // second copy needs its own clip ids
  c.innerHTML = c.innerHTML.replace(/amvpl/g, 'amvpg').replace(/bmvpl/g, 'bmvpg');
  title.textContent = '';
  title.appendChild(c);
})();
