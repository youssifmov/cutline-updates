/* Clients tab: one folder per client (text styles, colors, logos, anything) ready to use on the timeline. */
(function () {
    "use strict";
    var shared = window.AutoRazorShared;
    var pane = document.getElementById("tabBrands");
    if (!shared || !pane) { return; }
    var fs = require("fs");
    var path = require("path");
    var os = require("os");
    var LAST_KEY = "cutline_brands_last", OLD_ROOT_KEY = "cutline_brands_root";
    var HOME = path.join(os.homedir(), ".cutline");
    var STORE = path.join(HOME, "clients.json");
    var COPY_LIMIT = 100 * 1024 * 1024; // bigger files are pinned where they are

    var data = load();
    var current = localStorage.getItem(LAST_KEY) || "";
    var note = "", opened = false; // false = the list of clients
    var openSec = {}; // sections start closed

    function load() {
        try {
            var d = JSON.parse(fs.readFileSync(STORE, "utf8"));
            if (d && d.clients) { return d; }
        } catch (e) {
            // never overwrite a library that exists but cannot be read
            try { if (fs.existsSync(STORE)) { fs.writeFileSync(STORE + ".bad", fs.readFileSync(STORE)); } } catch (e2) {}
        }
        return importOld({ clients: {} });
    }
    // clients made with the earlier folder-based version become pins
    function importOld(d) {
        try {
            var root = localStorage.getItem(OLD_ROOT_KEY);
            if (!root) { return d; }
            fs.readdirSync(root).forEach(function (n) {
                var dir = path.join(root, n);
                if (n.charAt(0) === "." || !fs.statSync(dir).isDirectory()) { return; }
                var c = d.clients[n] = { colors: [], pins: [] };
                fs.readdirSync(dir).forEach(function (f) {
                    var p = path.join(dir, f);
                    if (f === "palette.json") { try { c.colors = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) {} }
                    else if (f.charAt(0) !== "." && fs.statSync(p).isFile()) { c.pins.push({ name: f, path: p }); }
                });
            });
        } catch (e) {}
        return d;
    }
    function save() {
        try {
            if (!fs.existsSync(HOME)) { fs.mkdirSync(HOME); }
            fs.writeFileSync(STORE, JSON.stringify(data, null, 1), "utf8");
            return true;
        } catch (e) { note = L("معرفتش أحفظ.", "Could not save."); return false; }
    }

    function ar() { return (document.documentElement.lang || "") === "ar" || document.documentElement.dir === "rtl"; }
    function L(a, e) { return ar() ? a : e; }
    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) { n.className = cls; }
        if (text !== undefined) { n.textContent = text; }
        return n;
    }
    function button(cls, text, fn) {
        var b = el("button", cls, text);
        b.type = "button";
        b.addEventListener("click", fn);
        return b;
    }
    function say(msg) { note = msg; render(); }

    function clients() { return Object.keys(data.clients).sort(); }
    function client() { return data.clients[current]; }

    function addClient(name) {
        name = String(name || "").replace(/[\\\/:*?"<>|]+/g, " ").trim();
        if (!name || name.charAt(0) === "." || name === "__proto__") { return say(L("اكتب اسم المشروع.", "Type the project name.")); }
        if (!Object.prototype.hasOwnProperty.call(data.clients, name)) { data.clients[name] = { colors: [], pins: [] }; }
        save();
        openClient(name);
    }

    function openClient(name) {
        current = name;
        opened = true;
        localStorage.setItem(LAST_KEY, current);
        note = "";
        render();
    }

    function fileUrl(p) { return "file://" + encodeURI(String(p).replace(/\\/g, "/").replace(/^([A-Za-z]:)/, "/$1")).replace(/#/g, "%23").replace(/\?/g, "%3F"); }

    function avatar(name) {
        var c = data.clients[name], a = el("span", "br-avatar", name.charAt(0));
        if (c.photo && fs.existsSync(c.photo)) {
            a.textContent = "";
            a.style.backgroundImage = 'url("' + fileUrl(c.photo) + '")';
        }
        return a;
    }

    function setPhoto() {
        var r = window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx
            ? window.cep.fs.showOpenDialogEx(false, false, L("اختار صورة", "Choose a picture"), "", ["png", "jpg", "jpeg", "gif", "webp"]) : null;
        if (!r || !r.data || !r.data.length) { return; }
        client().photo = keep(String(r.data[0]));
        save();
        say("");
    }

    /* drag from the Project panel (or Finder) onto a client */
    function droppedPaths(dt) {
        var out = [], seen = {}, i, v;
        function add(p) {
            if (!p) { return; }
            if (p.indexOf("file://") === 0) { try { p = decodeURIComponent(p.replace(/^file:\/\/(localhost)?/, "")).replace(/^\/([A-Za-z]:)/, "$1"); } catch (e) { return; } }
            if (!seen[p]) { seen[p] = true; out.push(p); }
        }
        for (i = 0; (v = dt.getData("com.adobe.cep.dnd.file." + i)); i++) { add(v); }
        for (i = 0; dt.files && i < dt.files.length; i++) { add(dt.files[i].path); }
        return out;
    }

    var DRAG_PIN = "text/cutline-pin";
    // one handler for client rows, the client page and its folders; folder "" means no folder
    function dropTarget(node, name, folder) {
        function over(ev) {
            ev.preventDefault();
            ev.stopPropagation();
            var allowed = ev.dataTransfer.effectAllowed;
            if (/copy|all|uninitialized/i.test(allowed)) { ev.dataTransfer.dropEffect = "copy"; }
            node.classList.add("br-over");
        }
        node.addEventListener("dragenter", over);
        node.addEventListener("dragover", over);
        node.addEventListener("dragleave", function () { node.classList.remove("br-over"); });
        node.addEventListener("drop", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            node.classList.remove("br-over");
            var moved = ev.dataTransfer.getData(DRAG_PIN);
            var from = current, dragged = moved && opened ? client().pins[Number(moved)] : null;
            var paths = moved ? [] : droppedPaths(ev.dataTransfer);
            if (current !== name || !opened) { openClient(name); }
            if (folder) { openSec[folder] = true; }
            if (moved) {
                if (dragged) {
                    if (from !== name) {
                        data.clients[from].pins.splice(data.clients[from].pins.indexOf(dragged), 1);
                        client().pins.push(dragged);
                    }
                    dragged.folder = folder || ""; save(); say("");
                }
                return;
            }
            if (paths.length) { pin(paths, 0, folder); }
            else { pinFromPremiere("project", folder); } // no file in the drag: take what is selected
        });
    }

    // keep our own copy so the pin still works after the project or the original moves
    function keep(src) {
        try {
            if (fs.statSync(src).size > COPY_LIMIT) { return src; }
            var dir = HOME;
            [null, "assets", current].forEach(function (part) {
                if (part) { dir = path.join(dir, part); }
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir); }
            });
            var ext = path.extname(src), base = path.basename(src, ext), dest = path.join(dir, base + ext), n = 2;
            while (fs.existsSync(dest)) { dest = path.join(dir, base + " " + (n++) + ext); }
            fs.copyFileSync(src, dest);
            return dest;
        } catch (e) { return src; }
    }

    function pin(sources, extraSkipped, folder) {
        var c = client(), added = [], skipped = extraSkipped || 0;
        sources.forEach(function (src) {
            var name = path.basename(src);
            var has = c.pins.some(function (p) { return p.source === src || p.path === src; });
            if (has || !fs.existsSync(src)) { skipped++; return; }
            c.pins.push({ name: name, path: keep(src), source: src, folder: folder || "" });
            added.push(name);
        });
        save();
        say((added.length ? L("اتثبت: ", "Pinned: ") + added.join("، ") : L("مفيش حاجة اتضافت", "Nothing was added"))
            + (skipped ? L("، واتساب " + skipped + " (متثبت قبل كده أو ملوش ملف)", ", skipped " + skipped + " (already pinned or has no file)") : ""));
    }

    // Premiere gives scripts no way to read or apply a Text Style item, so it goes in as a template
    var STYLE_HELP_AR = "التيكست ستايل ما ينفعش يتسحب لوحده. كليك يمين على التيكست في التايم لاين، ثم Export As Motion Graphics Template، واسحب ملف mogrt هنا.";
    var STYLE_HELP_EN = "A text style cannot be pinned by itself. Right-click the text on the timeline, Export As Motion Graphics Template, then drag the mogrt file here.";

    function pinFromPremiere(from, folder) {
        // items that are not files (color matte, adjustment layer) get saved by the host into this folder
        var dir = HOME;
        [null, "assets", current].forEach(function (part) {
            if (part) { dir = path.join(dir, part); }
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir); }
        });
        var owner = client();
        say(L("بثبّت...", "Pinning..."));
        shared.evalHost("AutoRazorHost.brandPick(" + JSON.stringify(from) + "," + JSON.stringify(dir) + ")").then(function (r) {
            if (!r || !r.ok) { return say((r && r.error) || L("منفعش.", "Failed.")); }
            var kits = r.kits || [], failed = r.failed || [], paths = r.paths || [];
            if (!paths.length && !kits.length && !failed.length && !r.skipped) {
                if (from === "project") { return pinFromPremiere("timeline", folder); }
                return say(L("معرفتش أقرا اللي سحبته. علّم عليه واسحبه تاني.", "Could not read what you dragged. Select it and drag again."));
            }
            kits.forEach(function (k) { owner.pins.push({ name: k.name, path: k.path, folder: folder || "", nodeId: k.nodeId, project: k.project }); });
            if (kits.length) { save(); }
            if (paths.length) {
                if (client() === owner) { pin(paths, r.skipped, folder); } else { paths.forEach(function (p) { owner.pins.push({ name: path.basename(p), path: p, source: p, folder: folder || "" }); }); save(); }
            }
            if (failed.length) {
                return say(L("دول منفعوش: " + failed.join("، ") + ". " + STYLE_HELP_AR, "Could not pin: " + failed.join(", ") + ". " + STYLE_HELP_EN));
            }
            if (!paths.length) {
                say(kits.length ? L("اتثبت: ", "Pinned: ") + kits.map(function (k) { return k.name; }).join("، ")
                    : L(STYLE_HELP_AR, STYLE_HELP_EN));
            }
        }, function (e) { say(String((e && e.message) || e)); });
    }

    function unpin(i) {
        if (i < 0) { return; }
        var p = client().pins.splice(i, 1)[0];
        // only delete copies we made ourselves
        try { if (p.path.indexOf(path.join(HOME, "assets") + path.sep) === 0) { fs.unlinkSync(p.path); } } catch (e) {}
        save();
        say("");
    }

    function copyText(text) {
        var t = el("textarea");
        t.value = text;
        document.body.appendChild(t);
        t.select();
        try { document.execCommand("copy"); } catch (e) {}
        t.remove();
    }

    function folders() { var c = client(); return c.folders || (c.folders = []); }

    // the user's own folders, closed by default; drop on one to file things in it
    function folderBox(card, name) {
        var c = client(), mine = c.pins.filter(function (p) { return p.folder === name; });
        var box = el("div", "br-sec" + (openSec[name] ? " open" : ""));
        var line = el("div", "br-sec-line");
        var head = button("br-sec-head", "", function () { openSec[name] = !openSec[name]; render(); });
        head.appendChild(el("span", "br-arrow"));
        head.appendChild(el("span", "br-sec-title", name));
        head.appendChild(el("span", "br-count", mine.length ? String(mine.length) : ""));
        var x = button("br-x", "×", function () {
            folders().splice(folders().indexOf(name), 1);
            mine.forEach(function (p) { p.folder = ""; }); // the things stay, outside the folder
            save();
            say("");
        });
        x.title = L("امسح الفولدر (الحاجات بتفضل)", "Delete folder (items stay)");
        line.appendChild(head);
        line.appendChild(x);
        box.appendChild(line);
        card.appendChild(box);
        dropTarget(box, current, name);
        if (!openSec[name]) { return; }
        var body = el("div", "br-sec-body");
        box.appendChild(body);
        grid(body, mine);
    }

    // pictures: images as they are; video, PSD, TIFF and templates get one made once in ~/.cutline/thumbs
    var thumbTried = {};
    function thumbOf(p) {
        if (/\.(png|jpe?g|gif|webp|svg)$/i.test(p.path)) { return fs.existsSync(p.path) ? p.path : ""; }
        if (/\.prproj$/i.test(p.path)) {
            var shot = p.path.replace(/\.prproj$/i, ".png");
            return fs.existsSync(shot) ? shot : "";
        }
        var dir = path.join(HOME, "thumbs");
        var out = path.join(dir, require("crypto").createHash("md5").update(p.path).digest("hex") + ".png");
        if (fs.existsSync(out)) { return out; }
        if (!thumbTried[out]) {
            thumbTried[out] = true;
            makeThumb(p.path, dir, out);
        }
        return "";
    }

    function makeThumb(src, dir, out) {
        try {
            var cp = require("child_process");
            if (!fs.existsSync(HOME)) { fs.mkdirSync(HOME, { recursive: true }); }
            if (!fs.existsSync(dir)) { fs.mkdirSync(dir); }
            var done = function (err) { if (!err && fs.existsSync(out) && opened) { render(); } };
            if (/\.mogrt$/i.test(src)) {
                // a template is a zip with its own thumbnail inside
                var py = shared.resolvePythonCommand();
                cp.execFile(py.exe, py.prefixArgs.concat(["-c", "import sys,zipfile; open(sys.argv[2],'wb').write(zipfile.ZipFile(sys.argv[1]).read('thumb.png'))", src, out]), { windowsHide: true }, done);
            } else if (/\.(mp4|mov|mxf|avi|webm|psd|tiff?)$/i.test(src)) {
                var ff = path.join(shared.resolveBridgeLocation().rootDir, "bin", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
                if (!fs.existsSync(ff)) { ff = "ffmpeg"; }
                cp.execFile(ff, ["-y", "-i", src, "-frames:v", "1", "-vf", "scale=240:-1", out], done);
            }
        } catch (e) {}
    }

    function grid(parent, list) {
        if (!list.length) { return; }
        var box = el("div", "br-grid");
        list.forEach(function (p) { pinTile(box, p); });
        parent.appendChild(box);
    }

    function pinTile(parent, p) {
        var pins = client().pins;
        var cell = el("div", "br-tile");
        var label = p.name.replace(/\.prproj$/i, "");
        var file = button("br-thumb", "", function () { use(p); });
        file.title = label;
        var pic = thumbOf(p);
        if (pic) { file.style.backgroundImage = 'url("' + fileUrl(pic) + '")'; }
        else { file.appendChild(el("span", "br-thumbname", label)); }
        file.draggable = true;
        file.addEventListener("dragstart", function (ev) { ev.dataTransfer.setData(DRAG_PIN, String(pins.indexOf(p))); });
        cell.appendChild(file);
        var x = button("br-x br-tilex", "×", function () { unpin(pins.indexOf(p)); });
        x.title = L("فك التثبيت", "Unpin");
        cell.appendChild(x);
        parent.appendChild(cell);
    }

    // a "+" row that turns into a name field
    function plusRow(card, title, placeholder, done) {
        var plus = button("br-client br-plus", "", function () {
            var input = el("input", "br-input br-newname");
            input.type = "text";
            input.placeholder = placeholder;
            input.addEventListener("keydown", function (ev) {
                if (ev.key === "Enter") { done(input.value); }
                if (ev.key === "Escape") { render(); }
            });
            input.addEventListener("blur", function () {
                if (!input.value.trim() && input.parentNode) { input.parentNode.replaceChild(plus, input); }
            });
            plus.parentNode.replaceChild(input, plus);
            input.focus();
        });
        plus.title = title;
        plus.appendChild(el("span", "br-avatar", "+"));
        card.appendChild(plus);
    }

    function addFolder(name) {
        name = String(name || "").trim();
        if (!name) { return render(); }
        if (folders().indexOf(name) < 0) { folders().push(name); save(); }
        openSec[name] = true;
        say("");
    }

    function use(p) {
        var file = p.path, name = p.name;
        if (!fs.existsSync(file)) { return say(L("الملف مش موجود مكانه، شيله وثبّته تاني.", "File is missing. Unpin it and pin it again.")); }
        say(L("بضيف ", "Adding ") + name + "...");
        shared.evalHost("AutoRazorHost.brandInsert(" + JSON.stringify(file) + "," + JSON.stringify(current) + "," + JSON.stringify(name) + "," + JSON.stringify(p.project ? p.nodeId || "" : "") + ")").then(function (r) {
            if (!r || !r.ok) { return say((r && r.error) || L("منفعش.", "Failed.")); }
            say(r.imported ? L("دخل في البروجكت، في فولدر " + r.bin + ". اسحبه بإيدك.", "Imported into the " + r.bin + " bin. Drag it yourself.")
                : L("اتحط على التايم لاين.", "Placed on the timeline."));
        }, function (e) { say(String((e && e.message) || e)); });
    }

    function render() {
        pane.textContent = "";
        var card = el("section", "card br-card");
        pane.appendChild(card);
        card.appendChild(el("p", "br-brief", L("مكان واحد لكل مشروع: اسحب حاجته هنا، وحطها على التايم لاين بضغطة.",
            "One place per project: drag its things here, add them to your timeline in one click.")));
        var list = clients();
        if (list.indexOf(current) < 0) { current = list[0] || ""; opened = false; }

        if (!opened) {
            list.forEach(function (n) {
                var row = button("br-client", "", function () { openClient(n); });
                row.appendChild(avatar(n));
                row.appendChild(el("span", "br-name", n));
                dropTarget(row, n);
                card.appendChild(row);
            });
            plusRow(card, L("مشروع جديد", "New project"), L("اسم المشروع ثم Enter", "Project name, then Enter"), addClient);
        } else {
            var head = el("div", "br-head");
            head.appendChild(button("pb-chip br-add", L("→ الكل", "← All"), function () { opened = false; note = ""; render(); }));
            head.appendChild(avatar(current));
            head.appendChild(el("span", "br-name", current));
            head.appendChild(button("br-change", L("صورة", "Picture"), setPhoto));
            var addF = button("br-change br-addfolder", L("+ فولدر", "+ Folder"), function () {
                if (addF.nextSibling && addF.nextSibling.className === "br-input br-newname") { return addF.nextSibling.focus(); }
                var input = el("input", "br-input br-newname");
                input.type = "text";
                input.placeholder = L("اسم الفولدر ثم Enter", "Folder name, then Enter");
                input.addEventListener("keydown", function (ev) {
                    if (ev.key === "Enter") { addFolder(input.value); }
                    if (ev.key === "Escape") { input.remove(); }
                });
                input.addEventListener("blur", function () { if (!input.value.trim()) { input.remove(); } });
                addF.parentNode.insertBefore(input, addF.nextSibling);
                input.focus();
            });
            card.appendChild(head);
            dropTarget(card, current, "");
            card.appendChild(el("div", "br-drop", L("اسحب بالماوس وارمي هنا", "Drag with the mouse and drop here")));
            card.appendChild(addF);
            if (note) { card.appendChild(el("p", "br-hint", note)); note = ""; }
            folders().forEach(function (n) { folderBox(card, n); });
            grid(card, client().pins.filter(function (p) { return !p.folder || folders().indexOf(p.folder) < 0; }));
        }
        if (note) { card.appendChild(el("p", "br-hint", note)); }
    }

    var tab = document.getElementById("tabBtnBrands");
    function label() { if (tab) { tab.textContent = L("أعمالي", "Projects"); } }
    if (tab) { tab.addEventListener("click", function () { note = ""; opened = false; render(); }); }
    // a drop that misses a target must not make the panel open the file
    ["dragover", "drop"].forEach(function (t) { pane.addEventListener(t, function (ev) { ev.preventDefault(); }); });
    if (shared.onLangChange) { shared.onLangChange(function () { setTimeout(function () { label(); render(); }, 0); }); }
    label();
    render();
})();
