/* CutLine — a small ring where you click. */
document.addEventListener("pointerdown", function (ev) {
    var t = ev.target.closest && ev.target.closest("button, .br-client");
    if (!t || t.disabled) { return; }
    var r = document.createElement("span");
    r.className = "fx-ripple";
    r.style.left = ev.clientX + "px";
    r.style.top = ev.clientY + "px";
    document.body.appendChild(r);
    setTimeout(function () { r.remove(); }, 500);
}, true);
