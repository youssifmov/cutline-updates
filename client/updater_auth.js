/**
 * CutLine First-Launch OTP Activation (Supabase Auth + Telegram RPC),
 * Automatic GitHub Releases (.zip) Updater, and First-Run Bootstrapper.
 */
(function () {
    "use strict";

    // =========================================================================
    // PRODUCTION ENDPOINTS
    // =========================================================================
    var SUPABASE_URL = "https://oojgozyccrvzfjghnfec.supabase.co";
    var SUPABASE_ANON_KEY = "sb_publishable_C-U-_WhsJkaycCeHMiMCjQ_dDw3rHzW";
    var GITHUB_REPO = "youssifmov/cutline-updates";
    var GITHUB_RELEASES_API = "https://api.github.com/repos/" + GITHUB_REPO + "/releases/latest";
    // =========================================================================

    var shared = window.AutoRazorShared;
    if (!shared) { return; }

    var fs = require("fs");
    var path = require("path");
    var os = require("os");
    var https = require("https");
    var crypto = require("crypto");
    var urlMod = require("url");
    var childProcess = require("child_process");

    function $(id) { return document.getElementById(id); }

    // Updater UI elements
    var updateHeaderBtn = $("updateAppBtn");
    var updateDot = $("updateAvailDot");
    var settingsCheckUpdBtn = $("settingsCheckUpdateBtn");
    var updateStatusBox = $("updateStatusBox");
    var updateReleaseCard = $("updateReleaseCard");
    var updateNewVerBadge = $("updateNewVerBadge");
    var updateReleaseNotes = $("updateReleaseNotes");
    var updateNowBtn = $("updateNowBtn");
    var appVersionLabel = $("appVersionLabel");

    // Activation Gate & Settings Account UI elements
    var licOverlay = $("licenseGateOverlay");
    var authStep1 = $("authStep1");
    var authStep2 = $("authStep2");
    var authUsernameInput = $("authUsernameInput");
    var authEmailInput = $("authEmailInput");
    var authSubmitBtn = $("authSubmitBtn");
    var authSentEmailNote = $("authSentEmailNote");
    var authOtpInput = $("authOtpInput");
    var authVerifyBtn = $("authVerifyBtn");
    var authResendBtn = $("authResendBtn");
    var authChangeEmailBtn = $("authChangeEmailBtn");
    var licGateStatus = $("licGateStatus");

    var licStatusBadge = $("licStatusBadge");
    var settingsAcctUser = $("settingsAcctUser");
    var settingsAcctEmail = $("settingsAcctEmail");
    var licLogoutBtn = $("licLogoutBtn");

    // First-run bootstrapper UI elements
    var bootBanner = $("bootstrapBanner");
    var bootText = $("bootstrapStatusText");
    var bootFill = $("bootstrapProgressFill");
    var bootDismiss = $("bootstrapDismissBtn");

    var localVersion = "2.3.0";
    var pendingRelease = null;
    var checkingUpdate = false;
    var downloadingUpdate = false;
    var pendingUsername = "";
    var pendingEmail = "";
    var authBusy = false;

    function tr(key, vars) { return shared.t(key, vars); }

    // ---------- HTTPS Helper (Safe Redirect Handling for GitHub S3 Assets) ----------
    function httpsReq(opts, redirects) {
        return new Promise(function (resolve, reject) {
            var u = urlMod.parse(opts.url);
            var headers = {};
            if (opts.headers) {
                for (var hk in opts.headers) {
                    if (Object.prototype.hasOwnProperty.call(opts.headers, hk)) {
                        headers[hk] = opts.headers[hk];
                    }
                }
            }
            var bodyBuf = null;
            if (opts.body !== undefined && opts.body !== null) {
                bodyBuf = Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(String(opts.body), "utf8");
                headers["Content-Length"] = bodyBuf.length;
            }
            var req = https.request({
                hostname: u.hostname,
                port: u.port || 443,
                path: u.path,
                method: opts.method || "GET",
                headers: headers
            }, function (res) {
                if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (redirects || 0) < 6) {
                    res.resume();
                    var nextUrl = urlMod.resolve(opts.url, res.headers.location);
                    var nextParsed = urlMod.parse(nextUrl);
                    var redirHeaders = { "User-Agent": headers["User-Agent"] || "CutLine-Updater/2.2" };
                    if (nextParsed.hostname === u.hostname && headers["Accept"]) {
                        redirHeaders["Accept"] = headers["Accept"];
                    }
                    resolve(httpsReq({
                        url: nextUrl,
                        method: "GET",
                        headers: redirHeaders,
                        timeout: opts.timeout
                    }, (redirects || 0) + 1));
                    return;
                }
                var chunks = [];
                res.on("data", function (c) { chunks.push(c); });
                res.on("end", function () {
                    resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) });
                });
            });
            req.on("error", reject);
            req.setTimeout(opts.timeout || 25000, function () {
                try { req.destroy(); } catch (eAb) {}
                reject(new Error("Network request timed out."));
            });
            if (bodyBuf) { req.write(bodyBuf); }
            req.end();
        });
    }

    function parseJsonSafe(buf) {
        try { return JSON.parse(buf.toString("utf8")); } catch (e) { return null; }
    }

    function extractSupabaseError(res, fallback) {
        var j = parseJsonSafe(res.body);
        if (j) {
            var msg = j.msg || j.error_description || j.message || (j.error && (j.error.message || j.error));
            if (typeof msg === "string" && msg.trim()) { return msg.trim(); }
        }
        return fallback || ("HTTP " + res.status);
    }

    // =========================================================================
    // 1. PERSISTENT DEVICE ID & SUPABASE OTP + TELEGRAM RPC ACTIVATION
    // =========================================================================
    function externalStorageDir() {
        var d = shared.getDataDir();
        if (d) { return d; }
        var fallback = process.platform === "darwin"
            ? path.join(os.homedir(), "Library", "Application Support", "CutLine")
            : path.join(process.env.LOCALAPPDATA || os.homedir(), "CutLine_Data");
        try {
            if (!fs.existsSync(fallback)) { fs.mkdirSync(fallback, { recursive: true }); }
            return fallback;
        } catch (eFb) {
            return "";
        }
    }

    function deviceIdFilePath() {
        var d = externalStorageDir();
        return d ? path.join(d, "device_id.json") : "";
    }

    function activationFilePath() {
        var d = externalStorageDir();
        return d ? path.join(d, "activation.json") : "";
    }

    function getOrCreateDeviceId() {
        var fp = deviceIdFilePath();
        try {
            if (fp && fs.existsSync(fp)) {
                var parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (parsed && typeof parsed.device_id === "string" && parsed.device_id.trim().length >= 8) {
                    return parsed.device_id.trim();
                }
            }
        } catch (eReadDev) {}

        var hostHash = crypto.createHash("sha256")
            .update([os.hostname(), os.platform(), os.arch()].join("|"))
            .digest("hex")
            .substring(0, 6)
            .toUpperCase();
        var randHex = crypto.randomBytes(6).toString("hex").toUpperCase();
        var newId = "CL-" + hostHash + "-" + randHex;

        try {
            if (fp) {
                fs.writeFileSync(fp, JSON.stringify({
                    device_id: newId,
                    created_at: new Date().toISOString()
                }, null, 2), "utf8");
            }
        } catch (eWriteDev) {}
        return newId;
    }

    function loadActivationRecord() {
        var fp = activationFilePath();
        try {
            if (fp && fs.existsSync(fp)) {
                var rec = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (rec && rec.email && rec.username && rec.device_id && rec.activated_at) {
                    return rec;
                }
            }
        } catch (eAct) {}
        return null;
    }

    function saveActivationRecord(rec) {
        var fp = activationFilePath();
        if (!fp) { return; }
        try {
            if (rec) {
                fs.writeFileSync(fp, JSON.stringify(rec, null, 2), "utf8");
            } else if (fs.existsSync(fp)) {
                fs.unlinkSync(fp);
            }
        } catch (eSaveAct) {}
    }

    function setGateStatus(msg, kind, show) {
        if (!licGateStatus) { return; }
        if (!show || !msg) {
            licGateStatus.hidden = true;
            licGateStatus.textContent = "";
            return;
        }
        licGateStatus.hidden = false;
        licGateStatus.textContent = msg;
        licGateStatus.className = "status-box gemini-status-note" + (kind ? " status-" + kind : "");
    }

    function syncAccountSettingsUI(rec) {
        if (settingsAcctUser) {
            settingsAcctUser.textContent = (rec && rec.username) ? rec.username : "—";
        }
        if (settingsAcctEmail) {
            settingsAcctEmail.textContent = (rec && rec.email) ? rec.email : "—";
        }
        if (licStatusBadge) {
            if (rec && rec.email) {
                licStatusBadge.textContent = tr("licActivePill");
                licStatusBadge.className = "pill ai-badge-free";
            } else {
                licStatusBadge.textContent = tr("licBlockedPill");
                licStatusBadge.className = "pill ai-badge-paid";
            }
        }
    }

    function showActivationStep(stepNum) {
        if (authStep1) { authStep1.hidden = (stepNum !== 1); }
        if (authStep2) { authStep2.hidden = (stepNum !== 2); }
    }

    function showActivationGate() {
        showActivationStep(1);
        setGateStatus("", "", false);
        if (licOverlay) { licOverlay.hidden = false; }
    }

    function hideActivationGate() {
        if (licOverlay) { licOverlay.hidden = true; }
    }

    function setAuthBusy(busyFlag, btnEl) {
        authBusy = busyFlag;
        var btns = [authSubmitBtn, authVerifyBtn, authResendBtn, authChangeEmailBtn];
        for (var i = 0; i < btns.length; i++) {
            if (btns[i]) {
                btns[i].disabled = busyFlag;
                if (!busyFlag && shared.setButtonLoading) { shared.setButtonLoading(btns[i], false); }
            }
        }
        if (busyFlag && btnEl && shared.setButtonLoading) {
            shared.setButtonLoading(btnEl, true);
        }
    }

    function requestSupabaseOtp(emailAddr) {
        var baseUrl = SUPABASE_URL.replace(/\/+$/, "");
        return httpsReq({
            url: baseUrl + "/auth/v1/otp",
            method: "POST",
            headers: {
                "apikey": SUPABASE_ANON_KEY,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                email: emailAddr,
                create_user: true
            }),
            timeout: 25000
        }).then(function (res) {
            if (res.status < 200 || res.status >= 300) {
                throw new Error(extractSupabaseError(res, "OTP request failed (HTTP " + res.status + ")"));
            }
            return true;
        });
    }

    function verifySupabaseOtpWithFallback(emailAddr, tokenCode) {
        var baseUrl = SUPABASE_URL.replace(/\/+$/, "");
        var verifyUrl = baseUrl + "/auth/v1/verify";
        var baseHeaders = {
            "apikey": SUPABASE_ANON_KEY,
            "Content-Type": "application/json"
        };

        function attemptType(otpType) {
            return httpsReq({
                url: verifyUrl,
                method: "POST",
                headers: baseHeaders,
                body: JSON.stringify({
                    email: emailAddr,
                    token: tokenCode,
                    type: otpType
                }),
                timeout: 25000
            });
        }

        return attemptType("email").then(function (res1) {
            if (res1.status >= 200 && res1.status < 300) {
                return parseJsonSafe(res1.body) || {};
            }
            // Automatic fallback to type: "signup" for first-time user signups
            return attemptType("signup").then(function (res2) {
                if (res2.status >= 200 && res2.status < 300) {
                    return parseJsonSafe(res2.body) || {};
                }
                throw new Error(extractSupabaseError(res2, extractSupabaseError(res1, "Invalid or expired code.")));
            });
        });
    }

    function registerTelegramRpc(emailAddr, usernameStr, deviceId, accessToken) {
        var baseUrl = SUPABASE_URL.replace(/\/+$/, "");
        var rpcUrl = baseUrl + "/rest/v1/rpc/register_cutline_otp_user";
        var payloadStr = JSON.stringify({
            p_email: emailAddr,
            p_device_id: usernameStr + " | " + deviceId
        });

        var headersWithAuth = {
            "apikey": SUPABASE_ANON_KEY,
            "Content-Type": "application/json"
        };
        if (accessToken && typeof accessToken === "string") {
            headersWithAuth["Authorization"] = "Bearer " + accessToken;
        }

        return httpsReq({
            url: rpcUrl,
            method: "POST",
            headers: headersWithAuth,
            body: payloadStr,
            timeout: 20000
        }).then(function (res) {
            if (res.status === 401 && headersWithAuth["Authorization"]) {
                return httpsReq({
                    url: rpcUrl,
                    method: "POST",
                    headers: {
                        "apikey": SUPABASE_ANON_KEY,
                        "Content-Type": "application/json"
                    },
                    body: payloadStr,
                    timeout: 20000
                });
            }
            return res;
        }).then(function (res) {
            if (res.status < 200 || res.status >= 300) {
                throw new Error(extractSupabaseError(res, "RPC HTTP " + res.status));
            }
            return true;
        });
    }

    var syncingRecord = false;
    function syncRegistration() {
        var rec = loadActivationRecord();
        if (!rec || rec.synced || syncingRecord) { return; }
        syncingRecord = true;
        registerTelegramRpc(rec.email, rec.username, rec.device_id, "")
            .then(function () {
                rec.synced = true;
                saveActivationRecord(rec);
            })
            .catch(function (err) {
                if (shared.recordError) { shared.recordError("Registration", err.message || String(err)); }
            })
            .then(function () { syncingRecord = false; });
    }

    var lastOtpSentAt = 0;
    function otpWaitMessage() {
        var left = Math.ceil((60000 - (Date.now() - lastOtpSentAt)) / 1000);
        return left > 0 ? "استنى " + left + " ثانية قبل طلب كود جديد / Wait " + left + "s before requesting a new code." : "";
    }

    function handleStep1Submit() {
        if (authBusy) { return; }
        var uName = String((authUsernameInput && authUsernameInput.value) || "").trim();
        var uEmail = String((authEmailInput && authEmailInput.value) || "").trim().toLowerCase();
        var emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uEmail);
        if (!uName || !emailOk) {
            setGateStatus(tr("authNeedUserEmail"), "warn", true);
            return;
        }

        if (uEmail === pendingEmail && otpWaitMessage()) {
            pendingUsername = uName;
            showActivationStep(2);
            setGateStatus(otpWaitMessage(), "warn", true);
            return;
        }
        if (!AUTH_ENABLED) {
            saveActivationRecord({
                username: uName,
                email: uEmail,
                device_id: getOrCreateDeviceId(),
                activated_at: new Date().toISOString()
            });
            setGateStatus("", "", false);
            hideActivationGate();
            syncAccountSettingsUI(loadActivationRecord());
            syncRegistration();
            return;
        }
        pendingUsername = uName;
        pendingEmail = uEmail;
        setAuthBusy(true, authSubmitBtn);
        setGateStatus(tr("authSendingOtp"), "", true);

        requestSupabaseOtp(pendingEmail)
            .then(function () {
                lastOtpSentAt = Date.now();
                showActivationStep(2);
                if (authSentEmailNote) {
                    authSentEmailNote.textContent = tr("authSentToMsg", { email: pendingEmail });
                }
                if (authOtpInput) {
                    authOtpInput.value = "";
                    authOtpInput.focus();
                }
                setGateStatus("", "", false);
            })
            .catch(function (err) {
                var msg = err.message || String(err);
                if (shared.recordError) { shared.recordError("Auth OTP", msg); }
                setGateStatus(msg, "err", true);
            })
            .then(function () {
                setAuthBusy(false);
            });
    }

    function handleStep2Verify() {
        if (authBusy) { return; }
        var rawOtp = String((authOtpInput && authOtpInput.value) || "").replace(/\s+/g, "");
        if (!/^\d{6,8}$/.test(rawOtp)) {
            setGateStatus(tr("authNeedOtp"), "warn", true);
            return;
        }

        var deviceId = getOrCreateDeviceId();
        setAuthBusy(true, authVerifyBtn);
        setGateStatus(tr("authVerifyingOtp"), "", true);

        verifySupabaseOtpWithFallback(pendingEmail, rawOtp)
            .then(function (sessionData) {
                var token = (sessionData && sessionData.access_token) ||
                    (sessionData && sessionData.session && sessionData.session.access_token) || "";
                return registerTelegramRpc(pendingEmail, pendingUsername, deviceId, token);
            })
            .then(function () {
                var record = {
                    username: pendingUsername,
                    email: pendingEmail,
                    device_id: deviceId,
                    activated_at: new Date().toISOString()
                };
                saveActivationRecord(record);
                syncAccountSettingsUI(record);
                setGateStatus(tr("authVerifiedOk"), "ok", true);
                setTimeout(hideActivationGate, 350);
            })
            .catch(function (err) {
                var msg = err.message || String(err);
                if (shared.recordError) { shared.recordError("Auth Verify", msg); }
                setGateStatus(msg, "err", true);
            })
            .then(function () {
                setAuthBusy(false);
            });
    }

    function handleResendOtp() {
        if (authBusy || !pendingEmail) { return; }
        if (otpWaitMessage()) { setGateStatus(otpWaitMessage(), "warn", true); return; }
        setAuthBusy(true, authResendBtn);
        setGateStatus(tr("authSendingOtp"), "", true);
        requestSupabaseOtp(pendingEmail)
            .then(function () {
                lastOtpSentAt = Date.now();
                setGateStatus(tr("authSentToMsg", { email: pendingEmail }), "ok", true);
            })
            .catch(function (err) {
                setGateStatus(err.message || String(err), "err", true);
            })
            .then(function () {
                setAuthBusy(false);
            });
    }

    function handleChangeEmail() {
        if (authBusy) { return; }
        if (authOtpInput) { authOtpInput.value = ""; }
        setGateStatus("", "", false);
        showActivationStep(1);
        if (authEmailInput) { authEmailInput.focus(); }
    }

    function handleLogoutActivation() {
        saveActivationRecord(null);
        syncAccountSettingsUI(null);
        if (authOtpInput) { authOtpInput.value = ""; }
        showActivationGate();
    }

    // The server part (email code + Telegram) is off for now: the first screen only saves
    // the name and email on this computer. Set AUTH_ENABLED to true to bring the server back.
    var AUTH_ENABLED = false;

    // GATE_OPEN_DIRECTLY: set to true to skip the username/email screen entirely.
    var GATE_OPEN_DIRECTLY = false;

    function initActivationGate() {
        if (!AUTH_ENABLED) {
            var acct = licLogoutBtn && licLogoutBtn.closest(".settings-section");
            if (acct) { acct.style.display = "none"; }
        }
        if (GATE_OPEN_DIRECTLY) {
            hideActivationGate();
            return;
        }
        getOrCreateDeviceId();
        var saved = loadActivationRecord();
        syncAccountSettingsUI(saved);
        if (saved) {
            hideActivationGate();
            if (!AUTH_ENABLED) { syncRegistration(); }
        } else {
            showActivationGate();
        }
    }

    // =========================================================================
    // 2. GITHUB RELEASES (.ZIP) AUTO-UPDATER (youssifmov/cutline-updates)
    // =========================================================================
    function resolveInstallRoot() {
        try { return shared.resolveBridgeLocation().rootDir; } catch (e) { return ""; }
    }

    function resolveExtensionDir() {
        var root = resolveInstallRoot();
        if (root && fs.existsSync(path.join(root, "cep_extension", "CSXS", "manifest.xml"))) {
            return path.join(root, "cep_extension");
        }
        if (root && fs.existsSync(path.join(root, "CSXS", "manifest.xml"))) {
            return root;
        }
        if (process.env.APPDATA) {
            var winCep = path.join(process.env.APPDATA, "Adobe", "CEP", "extensions", "com.premiere.autorazor");
            if (fs.existsSync(winCep)) { return winCep; }
        }
        if (process.platform === "darwin") {
            var macCep = path.join(os.homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions", "com.premiere.autorazor");
            if (fs.existsSync(macCep)) { return macCep; }
        }
        return root;
    }

    function readLocalVersion() {
        var extDir = resolveExtensionDir();
        var root = resolveInstallRoot();
        var vJsonCandidates = [];
        if (extDir) { vJsonCandidates.push(path.join(extDir, "version.json")); }
        if (root) {
            vJsonCandidates.push(path.join(root, "cep_extension", "version.json"));
            vJsonCandidates.push(path.join(root, "version.json"));
        }
        var found = "";
        for (var i = 0; i < vJsonCandidates.length; i++) {
            try {
                if (fs.existsSync(vJsonCandidates[i])) {
                    var j = JSON.parse(fs.readFileSync(vJsonCandidates[i], "utf8"));
                    if (j && j.version) {
                        found = String(j.version).replace(/^v/i, "").trim();
                        break;
                    }
                }
            } catch (eVj) {}
        }
        if (!found && extDir) {
            try {
                var xml = fs.readFileSync(path.join(extDir, "CSXS", "manifest.xml"), "utf8");
                var m = /ExtensionBundleVersion="([^"]+)"/.exec(xml);
                if (m && m[1]) { found = m[1].replace(/^v/i, "").trim(); }
            } catch (eXml) {}
        }
        if (found) { localVersion = found; }
        if (appVersionLabel) { appVersionLabel.textContent = "v" + localVersion; }
    }

    function compareSemver(a, b) {
        var pa = String(a || "0").replace(/^v/i, "").split(/[-.+]/);
        var pb = String(b || "0").replace(/^v/i, "").split(/[-.+]/);
        for (var i = 0; i < 3; i++) {
            var na = parseInt(pa[i] || "0", 10) || 0;
            var nb = parseInt(pb[i] || "0", 10) || 0;
            if (na > nb) { return 1; }
            if (na < nb) { return -1; }
        }
        return 0;
    }

    // Forced update: a line "min-version: X.Y.Z" in the latest GitHub release notes
    // blocks every copy older than X.Y.Z until it updates. Remembered for offline launches.
    var FORCE_KEY = "mvp_forced_update";
    var forceOverlay = null;
    var forceNote = null;
    var forceBtn = null;

    function isForced(rel) {
        return !!(rel && rel.minVersion && rel.zipUrl &&
            compareSemver(localVersion, rel.minVersion) < 0 &&
            compareSemver(rel.version, rel.minVersion) >= 0);
    }

    function rememberForced(rel) {
        try {
            if (isForced(rel)) { window.localStorage.setItem(FORCE_KEY, JSON.stringify(rel)); }
            else { window.localStorage.removeItem(FORCE_KEY); }
        } catch (e) {}
    }

    function showForcedUpdate(rel) {
        pendingRelease = rel;
        if (forceOverlay) { return; }
        forceOverlay = document.createElement("div");
        forceOverlay.className = "license-overlay";
        forceOverlay.id = "forcedUpdateOverlay";
        forceOverlay.style.zIndex = "3000";
        forceOverlay.innerHTML =
            '<div class="card license-modal" style="text-align:center">' +
            '<div dir="rtl" style="font-size:18px">لازم تحدّث البلاجن علشان تكمل</div>' +
            '<div dir="ltr" style="opacity:.7">Update required: v' + String(rel.version).replace(/[<>&"]/g, "") + '</div>' +
            '<button type="button" class="btn-primary auth-primary-btn">حدّث دلوقتي / Update Now</button>' +
            '<div class="ai-note" dir="auto" hidden></div></div>';
        forceBtn = forceOverlay.querySelector("button");
        forceNote = forceOverlay.querySelector(".ai-note");
        forceBtn.addEventListener("click", applyPendingUpdate);
        document.body.appendChild(forceOverlay);
    }

    function restoreForcedUpdate() {
        var rel = null;
        try { rel = JSON.parse(window.localStorage.getItem(FORCE_KEY) || "null"); } catch (e) {}
        if (isForced(rel)) { showForcedUpdate(rel); }
    }

    function setUpdateNote(msg, isVisible) {
        if (forceNote) {
            forceNote.hidden = !isVisible;
            forceNote.textContent = msg || "";
        }
        if (!updateStatusBox) { return; }
        updateStatusBox.hidden = !isVisible;
        updateStatusBox.textContent = msg || "";
    }

    function renderReleaseCard(rel) {
        if (!updateReleaseCard) { return; }
        if (!rel) {
            updateReleaseCard.hidden = true;
            return;
        }
        updateReleaseCard.hidden = false;
        if (updateNewVerBadge) { updateNewVerBadge.textContent = "v" + rel.version; }
        if (updateReleaseNotes) {
            updateReleaseNotes.textContent = rel.notes || ("MVP v" + rel.version + " is ready to install.");
        }
    }

    function fetchLatestGithubRelease() {
        return httpsReq({
            url: GITHUB_RELEASES_API,
            method: "GET",
            headers: {
                "User-Agent": "CutLine-Updater/2.2",
                "Accept": "application/vnd.github+json",
                "Cache-Control": "no-cache"
            },
            timeout: 20000
        }).then(function (res) {
            if (res.status === 404) {
                return null;
            }
            if (res.status < 200 || res.status >= 300) {
                throw new Error("GitHub HTTP " + res.status);
            }
            var data = parseJsonSafe(res.body);
            if (!data || !data.tag_name) {
                return null;
            }
            var ver = String(data.tag_name).replace(/^v/i, "").trim();
            var zipUrl = "";
            if (Array.isArray(data.assets)) {
                for (var i = 0; i < data.assets.length; i++) {
                    var a = data.assets[i];
                    if (a && a.browser_download_url && /\.zip$/i.test(a.name || a.browser_download_url)) {
                        zipUrl = a.browser_download_url;
                        break;
                    }
                }
            }
            if (!zipUrl && data.zipball_url) {
                zipUrl = data.zipball_url;
            }
            var body = String(data.body || "");
            var minRe = /^[ \t]*min-version[ \t]*:[ \t]*v?(\d+(?:\.\d+){0,2})[ \t]*$/im;
            var minMatch = minRe.exec(body);
            return {
                version: ver,
                minVersion: minMatch ? minMatch[1] : "",
                notes: body.replace(minRe, "").trim(),
                zipUrl: zipUrl
            };
        });
    }

    function checkForUpdates(silentCheck) {
        if (checkingUpdate || downloadingUpdate) { return; }
        checkingUpdate = true;
        if (!silentCheck) {
            if (shared.setButtonLoading) {
                shared.setButtonLoading(updateHeaderBtn, true);
                shared.setButtonLoading(settingsCheckUpdBtn, true);
            }
            setUpdateNote(tr("updChecking"), true);
        }

        fetchLatestGithubRelease()
            .then(function (rel) {
                if (rel) { rememberForced(rel); }
                if (isForced(rel)) { showForcedUpdate(rel); }
                if (!rel || !rel.version || compareSemver(rel.version, localVersion) <= 0) {
                    pendingRelease = null;
                    if (updateDot) { updateDot.hidden = true; }
                    renderReleaseCard(null);
                    if (!silentCheck) {
                        var upMsg = tr("updUpToDate", { v: localVersion });
                        setUpdateNote(upMsg, true);
                        if (shared.setStatus) { shared.setStatus(upMsg, "ok"); }
                    }
                    return;
                }
                pendingRelease = rel;
                if (updateDot) { updateDot.hidden = false; }
                renderReleaseCard(rel);
                setUpdateNote(tr("updAvailable", { v: rel.version }), true);
                if (!silentCheck && shared.showView) {
                    shared.showView("tabSettings");
                }
            })
            .catch(function (err) {
                if (!silentCheck) {
                    var errTxt = tr("updError", { msg: err.message || String(err) });
                    if (shared.recordError) { shared.recordError("Updater", errTxt); }
                    setUpdateNote(errTxt, true);
                }
            })
            .then(function () {
                checkingUpdate = false;
                if (shared.setButtonLoading) {
                    shared.setButtonLoading(updateHeaderBtn, false);
                    shared.setButtonLoading(settingsCheckUpdBtn, false);
                }
            });
    }

    function extractAndApplyZipUpdate(zipPath, stagingDir, installRoot, extDir) {
        return new Promise(function (resolve, reject) {
            var py = shared.resolvePythonCommand();
            var pyApplyScript = path.join(stagingDir, "_apply_cutline_upd.py");
            var pyCode = [
                "import os, shutil, sys, zipfile",
                "zip_path, stage_dir, root_dir, ext_dir = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]",
                "extract_dir = os.path.join(stage_dir, 'extracted')",
                "os.makedirs(extract_dir, exist_ok=True)",
                "extract_real = os.path.realpath(extract_dir)",
                "with zipfile.ZipFile(zip_path, 'r') as zf:",
                "    for member in zf.infolist():",
                "        dest = os.path.realpath(os.path.join(extract_dir, member.filename))",
                "        if dest != extract_real and not dest.startswith(extract_real + os.sep):",
                "            raise RuntimeError('Unsafe path in update archive: ' + member.filename)",
                "    zf.extractall(extract_dir)",
                "entries = [e for e in os.listdir(extract_dir) if not e.startswith('__MACOSX')]",
                "src_root = os.path.join(extract_dir, entries[0]) if len(entries) == 1 and os.path.isdir(os.path.join(extract_dir, entries[0])) else extract_dir",
                "PRESERVE = {'bridge_config.json', 'activation.json', 'device_id.json', 'ai_keys.json', 'learned_dictionary.json', 'sfx_library.json', 'saved_graphs.json'}",
                "def copy_tree(src, dst):",
                "    os.makedirs(dst, exist_ok=True)",
                "    for item in os.listdir(src):",
                "        if item in PRESERVE or item == '.git' or item == '__pycache__':",
                "            continue",
                "        s = os.path.join(src, item)",
                "        d = os.path.join(dst, item)",
                "        if os.path.isdir(s):",
                "            copy_tree(s, d)",
                "        else:",
                "            tmp_d = d + '.upd_tmp'",
                "            shutil.copy2(s, tmp_d)",
                "            os.replace(tmp_d, d)",
                "has_sub_cep = os.path.isdir(os.path.join(src_root, 'cep_extension'))",
                "if has_sub_cep:",
                "    if root_dir and os.path.isdir(os.path.join(root_dir, 'cep_extension')):",
                "        copy_tree(src_root, root_dir)",
                "    else:",
                "        copy_tree(os.path.join(src_root, 'cep_extension'), ext_dir)",
                "        for f in os.listdir(src_root):",
                "            if f.endswith('.py'):",
                "                shutil.copy2(os.path.join(src_root, f), os.path.join(ext_dir, f))",
                "else:",
                "    copy_tree(src_root, ext_dir)",
                "bin_dir = os.path.join(ext_dir, 'bin')",
                "if os.path.isdir(bin_dir):",
                "    for f in os.listdir(bin_dir):",
                "        os.chmod(os.path.join(bin_dir, f), 0o755)"
            ].join("\n");

            try {
                fs.writeFileSync(pyApplyScript, pyCode, "utf8");
            } catch (eWr) {
                reject(eWr);
                return;
            }

            var args = py.prefixArgs.concat([pyApplyScript, zipPath, stagingDir, installRoot || "", extDir || ""]);
            var child;
            try {
                child = childProcess.spawn(py.exe, args, { windowsHide: true });
            } catch (eSp) {
                reject(eSp);
                return;
            }
            var errOut = "";
            child.stderr.on("data", function (d) { errOut += d.toString("utf8"); });
            child.on("error", reject);
            child.on("close", function (code) {
                if (code === 0) {
                    resolve();
                } else {
                    reject(new Error("Update extract failed (code " + code + "): " + errOut.substring(0, 200)));
                }
            });
        });
    }

    function cleanupDirRecursive(dirPath) {
        if (!dirPath || !fs.existsSync(dirPath)) { return; }
        try {
            if (typeof fs.rmSync === "function") {
                fs.rmSync(dirPath, { recursive: true, force: true });
                return;
            }
        } catch (eRm) {}
        try {
            var items = fs.readdirSync(dirPath);
            for (var i = 0; i < items.length; i++) {
                var cur = path.join(dirPath, items[i]);
                if (fs.statSync(cur).isDirectory()) {
                    cleanupDirRecursive(cur);
                } else {
                    fs.unlinkSync(cur);
                }
            }
            fs.rmdirSync(dirPath);
        } catch (eWalk) {}
    }

    function applyPendingUpdate() {
        if (downloadingUpdate || !pendingRelease || !pendingRelease.zipUrl) { return; }
        var installRoot = resolveInstallRoot();
        var extDir = resolveExtensionDir();
        if (!extDir) {
            setUpdateNote("Could not locate MVP extension folder.", true);
            return;
        }

        downloadingUpdate = true;
        if (forceBtn) { forceBtn.disabled = true; }
        if (updateNowBtn) { updateNowBtn.disabled = true; }
        if (shared.setButtonLoading) { shared.setButtonLoading(updateNowBtn, true); }

        var tempBase = shared.resolveNonCTempDir("", null);
        var runTag = String(Date.now());
        var zipPath = path.join(tempBase, "cutline_upd_" + pendingRelease.version + "_" + runTag + ".zip");
        var stagingDir = path.join(tempBase, "cutline_upd_stage_" + runTag);
        try { fs.mkdirSync(stagingDir, { recursive: true }); } catch (eMkS) {}

        var dlMsg = tr("updDownloading", { v: pendingRelease.version, done: 1, total: 2 });
        setUpdateNote(dlMsg, true);

        httpsReq({
            url: pendingRelease.zipUrl,
            method: "GET",
            headers: { "User-Agent": "CutLine-Updater/2.2" },
            timeout: 120000
        }).then(function (res) {
            if (res.status < 200 || res.status >= 300 || !res.body || res.body.length < 200) {
                throw new Error("Download failed (HTTP " + res.status + ")");
            }
            fs.writeFileSync(zipPath, res.body);
            setUpdateNote(tr("updDownloading", { v: pendingRelease.version, done: 2, total: 2 }), true);
            return extractAndApplyZipUpdate(zipPath, stagingDir, installRoot, extDir);
        }).then(function () {
            var doneMsg = tr("updDoneReload", { v: pendingRelease.version });
            setUpdateNote(doneMsg, true);
            if (shared.setStatus) { shared.setStatus(doneMsg, "ok"); }
            setTimeout(function () { window.location.reload(); }, 650);
        }).catch(function (err) {
            var errTxt = tr("updError", { msg: err.message || String(err) });
            if (shared.recordError) { shared.recordError("Update Apply", errTxt); }
            setUpdateNote(errTxt, true);
        }).then(function () {
            downloadingUpdate = false;
            if (forceBtn) { forceBtn.disabled = false; }
            if (updateNowBtn) { updateNowBtn.disabled = false; }
            if (shared.setButtonLoading) { shared.setButtonLoading(updateNowBtn, false); }
            shared.unlinkTempFilesSafe([zipPath]);
            cleanupDirRecursive(stagingDir);
        });
    }

    // =========================================================================
    // 3. FIRST-RUN DEPENDENCY & MODEL AUTO-BOOTSTRAPPER
    // =========================================================================
    function runBootstrapper() {
        var rootDir = resolveInstallRoot();
        var dataDir = shared.getDataDir();
        if (!rootDir || !dataDir) { return; }
        var script = path.join(rootDir, "bootstrap_deps.py");
        if (!fs.existsSync(script)) {
            script = path.join(rootDir, "bootstrap_deps.pyc");
        }
        if (!fs.existsSync(script)) {
            var extDir = resolveExtensionDir();
            if (extDir) {
                script = path.join(extDir, "bootstrap_deps.py");
                if (!fs.existsSync(script)) { script = path.join(extDir, "bootstrap_deps.pyc"); }
            }
        }
        if (!fs.existsSync(script)) { return; }
        var py = shared.resolvePythonCommand();

        function spawnStep(modeFlag, onProg) {
            return new Promise(function (resolve) {
                var args = py.prefixArgs.concat([script, modeFlag, "--data-dir", dataDir]);
                var child;
                try {
                    child = childProcess.spawn(py.exe, args, { cwd: path.dirname(script), windowsHide: true });
                } catch (eSp) { resolve(null); return; }
                var out = "";
                child.stdout.on("data", function (d) { out += d.toString("utf8"); });
                child.stderr.on("data", function (d) {
                    if (!onProg) { return; }
                    var lines = d.toString("utf8").split(/\r?\n/);
                    for (var i = 0; i < lines.length; i++) {
                        var ln = lines[i].trim();
                        if (ln.indexOf("PROGRESS: ") === 0) {
                            var body = ln.substring(10);
                            var barIdx = body.indexOf("|");
                            if (barIdx !== -1) {
                                onProg(parseInt(body.substring(0, barIdx), 10) || 30, body.substring(barIdx + 1));
                            }
                        }
                    }
                });
                child.on("close", function () {
                    var lines = out.trim().split(/\r?\n/);
                    try { resolve(JSON.parse(lines[lines.length - 1])); } catch (eJ) { resolve(null); }
                });
                child.on("error", function () { resolve(null); });
            });
        }

        spawnStep("--check", null).then(function (chk) {
            if (!chk || !chk.ok || chk.ready) { return; }
            if (bootBanner) { bootBanner.hidden = false; }
            if (bootFill) { bootFill.style.width = "18%"; }
            if (bootText) { bootText.textContent = tr("bootChecking"); }

            return spawnStep("--install", function (pct, msg) {
                if (bootFill) { bootFill.style.width = Math.max(15, Math.min(100, pct)) + "%"; }
                if (bootText) { bootText.textContent = tr("bootDownloading", { msg: msg }); }
            }).then(function (res) {
                if (res && res.ok && res.ready) {
                    if (bootFill) { bootFill.style.width = "100%"; }
                    if (bootText) { bootText.textContent = tr("bootReady"); }
                    setTimeout(function () { if (bootBanner) { bootBanner.hidden = true; } }, 2400);
                } else if (bootDismiss) {
                    bootDismiss.hidden = false;
                }
            });
        });
    }

    // ---------- Wire Events ----------
    if (authSubmitBtn) { authSubmitBtn.addEventListener("click", handleStep1Submit); }
    if (authEmailInput) {
        authEmailInput.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") { ev.preventDefault(); handleStep1Submit(); }
        });
    }
    if (authUsernameInput) {
        authUsernameInput.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") {
                ev.preventDefault();
                if (authEmailInput && !authEmailInput.value.trim()) { authEmailInput.focus(); }
                else { handleStep1Submit(); }
            }
        });
    }
    if (authVerifyBtn) { authVerifyBtn.addEventListener("click", handleStep2Verify); }
    if (authOtpInput) {
        authOtpInput.addEventListener("input", function () {
            authOtpInput.value = authOtpInput.value.replace(/[^\d]/g, "").substring(0, 8);
        });
        authOtpInput.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") { ev.preventDefault(); handleStep2Verify(); }
        });
    }
    if (authResendBtn) { authResendBtn.addEventListener("click", handleResendOtp); }
    if (authChangeEmailBtn) { authChangeEmailBtn.addEventListener("click", handleChangeEmail); }
    if (licLogoutBtn) { licLogoutBtn.addEventListener("click", handleLogoutActivation); }

    if (updateHeaderBtn) {
        updateHeaderBtn.addEventListener("click", function () {
            if (pendingRelease && shared.showView) {
                shared.showView("tabSettings");
            } else {
                checkForUpdates(false);
            }
        });
    }
    if (settingsCheckUpdBtn) {
        settingsCheckUpdBtn.addEventListener("click", function () { checkForUpdates(false); });
    }
    if (updateNowBtn) {
        updateNowBtn.addEventListener("click", applyPendingUpdate);
    }
    if (bootDismiss && bootBanner) {
        bootDismiss.addEventListener("click", function () { bootBanner.hidden = true; });
    }

    shared.onLangChange(function () {
        syncAccountSettingsUI(loadActivationRecord());
    });

    readLocalVersion();
    initActivationGate();
    restoreForcedUpdate();
    setTimeout(function () { checkForUpdates(true); }, 1500);
    setTimeout(runBootstrapper, 1800);
})();
