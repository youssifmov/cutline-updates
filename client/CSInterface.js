/**
 * Minimal self-contained CSInterface wrapper for Adobe CEP panels.
 */
(function (global) {
    "use strict";

    function CSInterface() {
        this.hostEnvironment = null;
        if (global.__adobe_cep__) {
            try {
                this.hostEnvironment = JSON.parse(global.__adobe_cep__.getHostEnvironment());
            } catch (e) {
                this.hostEnvironment = null;
            }
        }
    }

    CSInterface.prototype.evalScript = function (script, callback) {
        var cb = typeof callback === "function" ? callback : function () {};
        if (global.__adobe_cep__ && typeof global.__adobe_cep__.evalScript === "function") {
            global.__adobe_cep__.evalScript(script, cb);
        } else {
            cb("EvalScript error: __adobe_cep__ not available");
        }
    };

    CSInterface.prototype.getHostEnvironment = function () {
        return this.hostEnvironment;
    };

    CSInterface.prototype.getSystemPath = function (pathType) {
        if (!global.__adobe_cep__ || typeof global.__adobe_cep__.getSystemPath !== "function") {
            return "";
        }
        return decodeURI(global.__adobe_cep__.getSystemPath(pathType));
    };

    CSInterface.prototype.addEventListener = function (type, listener, obj) {
        if (global.__adobe_cep__ && typeof global.__adobe_cep__.addEventListener === "function") {
            global.__adobe_cep__.addEventListener(type, listener, obj);
        }
    };

    CSInterface.prototype.removeEventListener = function (type, listener, obj) {
        if (global.__adobe_cep__ && typeof global.__adobe_cep__.removeEventListener === "function") {
            global.__adobe_cep__.removeEventListener(type, listener, obj);
        }
    };

    CSInterface.SystemPath = {
        USER_DATA: "userData",
        COMMON_FILES: "commonFiles",
        MY_DOCUMENTS: "myDocuments",
        APPLICATION: "application",
        EXTENSION: "extension",
        HOST_APPLICATION: "hostApplication"
    };

    global.CSInterface = CSInterface;
})(window);
