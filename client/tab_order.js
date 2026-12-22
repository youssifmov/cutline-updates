/* Drag the main tabs with the mouse to reorder them; the order is remembered */
(function () {
    "use strict";
    var nav = document.getElementById("mainTabsNav");
    if (!nav) { return; }
    var KEY = "autorazor_tab_order";
    var indicator = document.getElementById("tabSlideIndicator");
    function tabs() { return Array.prototype.slice.call(nav.getElementsByClassName("tab-btn")); }
    function refresh() {
        var a = nav.querySelector(".tab-btn.active");
        if (a && indicator) {
            indicator.style.width = a.offsetWidth + "px";
            indicator.style.transform = "translateX(" + a.offsetLeft + "px)";
        }
    }
    try {
        (localStorage.getItem(KEY) || "").split(",").forEach(function (id) {
            var el = id && document.getElementById(id);
            if (el) { nav.insertBefore(el, indicator); }
        });
    } catch (e) {}
    setTimeout(refresh, 60);
    var drag = null, startX = 0, moved = false;
    nav.addEventListener("mousedown", function (ev) {
        var b = ev.target.closest(".tab-btn");
        if (b && ev.button === 0) { drag = b; startX = ev.clientX; moved = false; }
    });
    window.addEventListener("mousemove", function (ev) {
        if (!drag || (!moved && Math.abs(ev.clientX - startX) < 8)) { return; }
        moved = true;
        drag.style.cursor = "grabbing";
        drag.classList.add("tab-dragging");
        var over = tabs().filter(function (t) {
            var r = t.getBoundingClientRect();
            return t !== drag && ev.clientX >= r.left && ev.clientX <= r.right;
        })[0];
        if (!over) { return; }
        var list = tabs();
        nav.insertBefore(drag, list.indexOf(drag) < list.indexOf(over) ? over.nextSibling : over);
        refresh();
    });
    window.addEventListener("mouseup", function () {
        if (!drag) { return; }
        drag.style.cursor = "";
        drag.classList.remove("tab-dragging");
        drag = null;
        setTimeout(function () { moved = false; }, 0); // released outside the bar: no click follows
        if (moved) {
            try { localStorage.setItem(KEY, tabs().map(function (t) { return t.id; }).join(",")); } catch (e) {}
            refresh();
        }
    });
    nav.addEventListener("click", function (ev) {
        if (moved) { ev.stopPropagation(); ev.preventDefault(); moved = false; }
    }, true);
})();
