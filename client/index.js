(function () {
    "use strict";

    var csInterface = new CSInterface();
    var hostAppId = "PPRO";
    try {
        var hostEnvInfo = csInterface.getHostEnvironment();
        if (hostEnvInfo && hostEnvInfo.appId) { hostAppId = String(hostEnvInfo.appId).toUpperCase(); }
    } catch (eHostEnv) {}
    var fs = require("fs");
    var path = require("path");
    var os = require("os");
    var childProcess = require("child_process");

    // UI Elements
    var langToggleBtn = document.getElementById("langToggleBtn");
    var homeBtn = document.getElementById("homeBtn");
    var aiConfigBtn = document.getElementById("aiConfigBtn");
    var aiKeyDot = document.getElementById("aiKeyDot");
    var aiSupervisorPopover = document.getElementById("aiSupervisorPopover");
    var aiPopCloseBtn = document.getElementById("aiPopCloseBtn");
    var geminiModelSelect = document.getElementById("geminiModelSelect");
    var geminiApiKeyInput = document.getElementById("geminiApiKeyInput");
    var groqModelSelect = document.getElementById("groqModelSelect");
    var groqApiKeyInput = document.getElementById("groqApiKeyInput");
    var aiSupSaveBtn = document.getElementById("aiSupSaveBtn");
    var aiSupClearBtn = document.getElementById("aiSupClearBtn");
    var aiSupStatus = document.getElementById("aiSupStatus");
    var openAiStudioBtn = document.getElementById("openAiStudioBtn");
    var openGroqConsoleBtn = document.getElementById("openGroqConsoleBtn");
    var settingsBtn = document.getElementById("settingsBtn");
    var settingsBackBtn = document.getElementById("settingsBackBtn");
    var diagFfmpegBadge = document.getElementById("diagFfmpegBadge");
    var diagWhisperBadge = document.getElementById("diagWhisperBadge");
    var diagRefreshBtn = document.getElementById("diagRefreshBtn");
    var copyDiagnosticsBtn = document.getElementById("copyDiagnosticsBtn");
    var diagCopyMsg = document.getElementById("diagCopyMsg");
    var fontScaleDownBtn = document.getElementById("fontScaleDownBtn");
    var fontScaleUpBtn = document.getElementById("fontScaleUpBtn");
    var fontScaleResetBtn = document.getElementById("fontScaleResetBtn");
    var fontScaleVal = document.getElementById("fontScaleVal");
    var mainTabsNav = document.getElementById("mainTabsNav");
    var tabBtns = document.getElementsByClassName("tab-btn");
    var bgPresetBtns = document.getElementsByClassName("bg-preset-btn");
    var uiFontSelect = document.getElementById("uiFontSelect");
    var seqNameEl = document.getElementById("seqName");
    var inOutLabelEl = document.getElementById("inOutLabel");
    var audioTrackSelect = document.getElementById("audioTrackSelect");
    var refreshBtn = document.getElementById("refreshBtn");
    var runBtn = document.getElementById("runBtn");
    var cancelRazorBtn = document.getElementById("cancelRazorBtn");
    var statusBox = document.getElementById("statusBox");
    var summaryPill = document.getElementById("summaryPill");
    var razorSummaryCards = document.getElementById("razorSummaryCards");

    // ---- Localization (EN / AR), Settings, Dual-AI Supervisor & Saved Presets ----
    var LANG_STORAGE_KEY = "autorazor_ui_lang";
    var FONT_STORAGE_KEY = "autorazor_ui_font";
    var SCALE_STORAGE_KEY = "autorazor_ui_scale";
    var BG_STORAGE_KEY = "autorazor_ui_bg";
    var PRESET_CHOICE_KEY = "autorazor_pacing_choice";
    var PRESET_SAVED_KEY = "autorazor_pacing_saved";
    var LEGACY_GEMINI_KEY_STORAGE = "autorazor_gemini_key";
    var VALID_GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.8-flash"];
    var VALID_GROQ_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];
    var lastErrorEntry = null;
    var lastDiagCheck = null;

    var CURATED_FONTS = {
        "apple":   '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Tahoma, sans-serif',
        "default": '"Segoe UI", Tahoma, sans-serif',
        "cairo":   '"Cairo", -apple-system, "Segoe UI", Tahoma, sans-serif',
        "tajawal": '"Tajawal", -apple-system, "Segoe UI", Tahoma, sans-serif'
    };
    var BG_THEMES = {
        "default":  { bg: "#111216", surface: "#191b21", surfaceAlt: "#22252e", border: "#2c303c", accent: "classic" },
        "obsidian": { bg: "#111216", surface: "#191b21", surfaceAlt: "#22252e", border: "#2c303c", accent: "classic" },
        "midnight": { bg: "#0f1523", surface: "#161f31", surfaceAlt: "#1e2a42", border: "#293957", accent: "slate" },
        "mocha":    { bg: "#1b1615", surface: "#241e1d", surfaceAlt: "#2f2725", border: "#3d3330", accent: "amber" },
        "nord":     { bg: "#1a2029", surface: "#232b36", surfaceAlt: "#2c3644", border: "#384556", accent: "cyan" },
        "emerald":  { bg: "#101815", surface: "#17231e", surfaceAlt: "#1f2f29", border: "#2a4038", accent: "emerald" },
        "graphite": { bg: "#1b1a1c", surface: "#242226", surfaceAlt: "#2e2b31", border: "#3b3740", accent: "rose" },
        "cyber":    { bg: "#121021", surface: "#1a1730", surfaceAlt: "#242042", border: "#322d59", accent: "lavender" },
        "slate":    { bg: "#171c24", surface: "#1f2630", surfaceAlt: "#27303d", border: "#323d4e", accent: "slate" }
    };
    var currentLang = "en";
    var currentUiScale = 1.0;
    var lastActiveMainTab = "tabRazor";
    var langListeners = [];
    var lastRazorState = { pillKey: "cutsCount", pillVars: { n: 0 }, statusKey: "razorReady", statusVars: null, statusKind: "", rawStatus: "" };
    var lastRazorSummary = null;
    var lastSeqState = { state: "idle", ctx: null };
    var activeRazorCancel = null;

    var I18N = {
        en: {
            appSubtitle: "Smart cuts & captions",
            homeBtnTitle: "Home (Main Workspace)",
            aiBtnTitle: "AI Supervisor (Gemini & Groq)",
            aiSupTitle: "AI Supervisor",
            aiSupMandatoryPill: "Always Active",
            aiSupModeLabel: "Supervisor Provider & Failover",
            aiSupAuto: "Auto (Gemini ⇄ Groq)",
            geminiModelLabel: "Gemini Model",
            geminiKeyLabel: "Gemini API Key",
            groqModelLabel: "Groq Model",
            groqKeyLabel: "Groq API Key",
            aiSupSaveBtn: "Save Keys",
            geminiClearKeyBtn: "Clear",
            aiSupOfflineNote: "Add Gemini & Groq keys for enforced proofreading with automatic failover.",
            aiSupReadyBoth: "Dual AI active (Gemini ⇄ Groq failover ready).",
            aiSupReadySingle: "{prov} key saved locally — supervisor active.",
            aiSupMissingSelectedKey: "{prov} selected — add {prov} API key above.",
            geminiKeyClearedMsg: "AI keys cleared. Captions will use offline faster-whisper.",
            capLineModeLabel: "Line Grouping",
            capModeSmart: "Smart / Flexible (±1)",
            capModeStrict: "Strict Count",
            capStrictWarnNote: "Strict mode enforces exact word counts per line even mid-sentence, which may affect sentence flow/meaning.",
            acctSectionTitle: "Account & Activation",
            storageSectionTitle: "Local Storage Folder",
            acctUserLabel: "Username:",
            acctEmailLabel: "Email:",
            licLogoutBtn: "Logout / Reset Activation",
            updSectionTitle: "Updates & Version",
            updateNowBtn: "Update Now",
            diagSectionTitle: "System & Diagnostics",
            copyDiagBtn: "Copy Diagnostics",
            diagCopiedMsg: "Diagnostics report copied to clipboard.",
            diagReadyTag: "Ready",
            diagMissingTag: "Missing",
            authSubmitBtn: "Submit / إرسال الكود",
            authOtpLabel: "Verification Code / رمز التحقق",
            authResendBtn: "Resend / إعادة إرسال",
            authChangeEmailBtn: "Change Email / تغيير الإيميل",
            authSentToMsg: "Verification code sent to {email}",
            authNeedUserEmail: "Please enter a valid username and email address.",
            authNeedOtp: "Enter the verification code sent to your email.",
            authSendingOtp: "Sending verification code...",
            authVerifyingOtp: "Verifying code & activating MVP...",
            authVerifiedOk: "Activated! Welcome to MVP.",
            settingsBtnTitle: "Settings",
            settingsTitle: "Settings",
            settingsBackBtn: "← Back",
            uiFontLabel: "Font",
            fontApple: "Apple / iPhone (SF Pro)",
            fontDefault: "Segoe UI (Default)",
            fontCairo: "Cairo",
            fontTajawal: "Tajawal",
            uiScaleLabel: "Font Size",
            bgLabel: "Creator Theme",
            bgDefault: "Obsidian Pro",
            bgObsidian: "Obsidian Pro",
            bgSlate: "Classic Slate",
            bgGraphite: "Graphite Velvet",
            bgMidnight: "Deep Midnight",
            bgMocha: "Warm Mocha",
            bgNord: "Nord Frost",
            bgEmerald: "Emerald Studio",
            bgCyber: "Cyberpunk Indigo",
            tabRazor: "Cut",
            tabCaptions: "Captions",
            tabSound: "SFX",
            tabSettingsNav: "Settings",
            tabAI: "AI Studio",
            tabAnimation: "Animation · draft",
            learnedPillLabel: "📖 Learned ({n})",
            aiProviderPillTip: "Change provider in Settings",
            aiRerollBtn: "Reroll",
            aiPreviewRemoveBgBtn: "Remove BG (Cutout)",
            aiInsertBtn: "Insert to Timeline",
            aiSupervising: "Prompt Supervisor is refining your prompt...",
            aiPreviewReady: "Preview ready — reroll, cut out, or insert.",
            aiKeyLabelFal: "Fal.ai API Key",
            aiKeyLabelOpenAI: "OpenAI API Key",
            aiGeminiReuseNote: "Uses your Gemini API key automatically (AI button in the header).",
            aiPollinationsNote: "Free — no API key needed.",
            aiNoPreview: "Nothing to insert yet.",
            accentLabel: "Accent Color",
            accentClassic: "Studio Blue",
            accentSlate: "Slate Blue",
            accentCyan: "Nord Cyan",
            accentEmerald: "Emerald",
            accentLavender: "Cyber Violet",
            accentAmber: "Warm Amber",
            accentRose: "Velvet Rose",
            animCustomParamsTitle: "Motion Parameters",
            paramStartOpacity: "Start Opacity (%)",
            paramTravelDist: "Travel Offset (px)",
            paramStartScale: "Start Scale (%)",
            paramBlurAmt: "Blur Strength",
            paramWordDelay: "Word Stagger Delay (s)",
            graphModeValue: "Value Graph",
            graphModeSpeed: "Speed Graph",
            easeOutInf: "Ease Out",
            easeInInf: "Ease In",
            sfxModeSmart: "✦ Smart Folders",
            sfxModeDisk: "📁 Disk Folders",
            sfxOrganizeBtn: "Auto-Folder",
            sfxOrganizeTitle: "Organize matching files into real keyword subfolders on disk",
            sfxOrganizeConfirm: "Move {n} grouped audio files into keyword subfolders inside their root folder?",
            sfxOrganizedDone: "Organized {n} audio files into {g} folders on disk.",
            sfxOtherGroup: "Other",
            animByLabel: "Animate By",
            animByLine: "Line / Clip",
            animByWord: "Word",
            animByChar: "Character",
            animPresetLabel: "Motion Preset",
            presetPop: "Bounce",
            presetSlide: "Slide + Fade",
            presetBlur: "Blur In",
            presetType: "Typewriter",
            animDirLabel: "Slide Direction",
            dirUp: "Up ↑",
            dirDown: "Down ↓",
            dirLeft: "Left ←",
            dirRight: "Right →",
            animPproNote: "Premiere Pro mode: writes real editable Motion & Opacity keyframes on clips.",
            animTimingGroupTitle: "Manual IN / OUT Timing",
            animInCheck: "IN",
            animOutCheck: "OUT",
            animGraphGroupTitle: "Easing Curve & Saved Graphs",
            curveSnappy: "Snappy",
            curveOvershoot: "Overshoot",
            curveSmooth: "Smooth S",
            curveExpo: "Expo",
            graphNamePh: "Graph name...",
            saveGraphBtn: "Save",
            animSavedGraphsEmpty: "No saved custom graphs yet.",
            animNeedInOrOut: "Enable IN, OUT, or both before applying.",
            animDurationLabel: "Duration (s)",
            animStaggerLabel: "Stagger (%)",
            animMarkerNote: "Adds IN / OUT layer markers. Drag the IN marker to change how long the intro takes; drag OUT to change when the outro starts.",
            animApplySel: "Apply to Selected",
            animApplyAll: "Apply to All",
            animReady: "Select a layer/clip, or drop captions first.",
            animApplying: "Applying keyframes & curve...",
            animApplied: "Applied to {n} item(s).",
            animErr: "Animation error: {msg}",
            animOnlyAE: "The Animation tab works in After Effects only.",
            sfxTitle: "Sound FX Library",
            sfxCreatorManifesto: "Your personal library built from scratch — we want creators, not everyone making the same thing.",
            sfxBrowseBtn: "+ Folder",
            sfxRescanTitle: "Rescan folders",
            sfxClearFoldersBtn: "Clear",
            sfxDedupeBtn: "WAV+",
            sfxDedupeTitle: "Fold duplicate MP3/M4A when WAV exists",
            sfxSearchPlaceholder: "Search sounds, category, format...",
            sfxSortSmart: "Most Used",
            sfxSortRecent: "Recent",
            sfxSortName: "A → Z",
            sfxViewAll: "All",
            sfxViewFav: "★ Fav",
            sfxViewTop: "🔥 Top",
            sfxViewRecent: "Recent",
            sfxModeSmartShort: "Smart",
            sfxModeDiskShort: "Folders",
            sfxReady: "Add your local SFX folder to build your studio library.",
            sfxScanning: "Scanning your audio folders...",
            sfxIndexed: "{n} unique sound(s) ready.",
            sfxCount: "{n} SFX",
            sfxAllPill: "All",
            sfxEmptyState: "No folders added yet — click '+ Folder' to link your personal SFX folder.",
            sfxNoMatch: "No matching audio files.",
            sfxNoFavs: "No favorites yet — click ☆ on any sound to pin it here.",
            sfxNoHistory: "No sounds inserted yet — your most used sounds will appear here automatically.",
            sfxInsertBtn: "+ Add",
            sfxReplaceBtn: "Replace",
            sfxReplaced: "Replaced with {file}.",
            sfxReplacedTrim: "Replaced with {file}, shortened to fit before the next clip.",
            sfxTargetNone: "Select a sound on the timeline to replace it",
            sfxTargetMany: "Select one sound only to replace it",
            sfxTargetNot: "The selected clip is not a sound file",
            sfxTargetOn: "Selected: {name} (A{track})",
            sfxOptions: "Library options",
            sfxInserted: "Inserted {file} at playhead.",
            sfxPickTitle: "Select Sound FX Folder",
            sfxShowingMeta: "Showing {s} of {t}",
            sfxShowMore: "Show more",
            sfxCatWhoosh: "Whoosh",
            sfxCatHits: "Hits & Booms",
            sfxCatMoney: "Money & Cash",
            sfxCatRisers: "Risers",
            sfxCatGlitch: "Glitch & Digital",
            sfxCatFoley: "Foley & Typing",
            sfxCatUi: "Clicks & UI",
            sfxCatAmbient: "Ambient",
            sfxCatVocal: "Vocal",
            audioTrackLabel: "Analyze Track:",
            audioTrackAll: "All Unlocked Audio",
            browseBtn: "Browse",
            browseDataTitle: "Select MVP Storage Folder",
            updateBtnLabel: "Update",
            updateBtnTitle: "Check & install updates from GitHub",
            licSectionTitle: "License & Version",
            licActivePill: "Active",
            licDevPill: "Local Mode",
            licBlockedPill: "Blocked",
            licManageBtn: "License Key",
            checkUpdateBtn: "Check for Updates",
            licGateTitle: "Activate MVP",
            licGateSubtitle: "Enter your registered Email and License Key to unlock MVP on this machine.",
            licEmailLabel: "Email",
            licKeyLabel: "License Key",
            licActivateBtn: "Activate",
            licGateReady: "Machine-bound license verification.",
            licActivating: "Verifying license with server...",
            licSuccess: "License activated on this machine.",
            licInvalid: "Invalid Email or License Key.",
            licBanned: "This license has been disabled by the administrator.",
            licMachineMismatch: "This License Key is already registered to another device.",
            licNeedFields: "Enter both your Email and License Key.",
            licNotConfigured: "Set SUPABASE_URL and SUPABASE_ANON_KEY in client/updater_auth.js to enable online activation.",
            updChecking: "Checking GitHub for updates...",
            updUpToDate: "MVP is up to date (v{v}).",
            updAvailable: "Update v{v} available — click Update to install.",
            updDownloading: "Downloading update v{v} ({done}/{total})...",
            updDoneReload: "Updated to v{v}! Reloading...",
            updNotConfigured: "Set GITHUB_REPO in client/updater_auth.js to enable one-click updates.",
            updError: "Update check failed: {msg}",
            bootChecking: "Checking MVP AI models...",
            bootDownloading: "First-run setup: {msg}",
            bootReady: "MVP models ready.",
            aiProviderLabel: "Image Provider",
            provPollinations: "Pollinations.ai (Flux)",
            provGemini: "Gemini Image",
            provFal: "Fal.ai (Flux)",
            provOpenAI: "OpenAI",
            badgeFree: "Free - No Key",
            badgeFreeTier: "Free Tier",
            badgePaid: "Paid API",
            aiAspectLabel: "Aspect Ratio",
            aiStyleLabel: "Preset Style",
            styleNone: "None",
            stylePaper: "Paper Collage",
            style3D: "3D Clean Render",
            styleCinematic: "Cinematic B-Roll",
            styleSticker: "Minimal Sticker",
            aiPromptLabel: "Prompt",
            aiPromptPlaceholder: "Describe the image (Arabic or English)...",
            aiEnhanceBtn: "✨ Enhance/Translate",
            aiEnhanceTitle: "Translate Arabic/Egyptian prompts into a detailed English prompt with Gemini",
            aiEnhancing: "Enhancing prompt with Gemini...",
            aiEnhanceDone: "Prompt enhanced.",
            aiNeedGeminiKey: "Add your Gemini API key (Gemini button in the header) to use this feature.",
            aiStyleRefTitle: "Style Reference",
            aiUploadRef: "Upload Image",
            aiGrabFrame: "Grab Current Frame",
            aiClearRef: "Clear",
            aiStyleRefNote: "Extracts the art style, lighting, and color palette from the reference image and applies it to your prompt.",
            aiRefAnalyzing: "Analyzing reference style with Gemini Vision...",
            aiRefReady: "Style captured: {style}",
            aiRefNone: "No reference image",
            aiCutoutLabel: "Generate as Cutout (Transparent PNG)",
            aiCutoutNote: "Isolates a single object and automatically removes the background.",
            aiGenerateBtn: "Generate",
            aiRemoveBgBtn: "Remove BG…",
            aiRemoveBgTip: "Remove BG from Image / Selected Clip",
            aiHistoryTitle: "Session History",
            aiHistoryEmpty: "Generated images will appear here (last 5).",
            aiHistoryInsertTip: "Click to insert again",
            aiReady: "Ready to create.",
            aiNeedPrompt: "Write a prompt first.",
            aiNeedKeyFor: "{provider} needs an API key. Add it in Settings.",
            aiGenerating: "Generating image with {provider}...",
            aiRemovingBg: "Removing background locally (first run downloads the model)...",
            aiInserting: "Inserting into {host}...",
            aiDone: "Done — {file} inserted.",
            aiDoneNoInsert: "Image saved ({file}) but could not be inserted: {msg}",
            aiErr: "AI Studio error: {msg}",
            aiPickImage: "Choose an image file...",
            aiNoSelection: "No selected image layer/clip found. Pick a file instead.",
            aiSettingsTitle: "Image Provider",
            aiKeyFalLabel: "Fal.ai API Key",
            aiKeyOpenAILabel: "OpenAI API Key",
            aiGeminiImgModelLabel: "Gemini Image model",
            aiGeminiImgNote: "Gemini Image uses your Gemini API key (Gemini button in the header).",
            aiDataDirLabel: "CutLine data folder (off C:)",
            aiSaveBtn: "Save",
            aiSavedMsg: "Saved.",
            aiHostAeNote: "After Effects detected — Silence Cutter is disabled; AI Studio and Auto-Captions are active.",
            learnedTitle: "Learned Words",
            learnedNote: "Corrections you make in captions are remembered and applied automatically.",
            learnedEmpty: "No learned words yet.",
            learnedClearBtn: "Clear all",
            learnedDeleteTitle: "Delete this correction",
            seqScopeTitle: "Sequence & Scope",
            refreshBtn: "Refresh",
            refreshTitle: "Refresh active sequence & In/Out points",
            seqLabel: "Sequence:",
            inOutLabel: "In / Out:",
            scopeInOut: "In / Out Range",
            scopeFull: "Full Sequence",
            cutOnly: "Cut Only",
            cutOnlyTitle: "Perform non-destructive razor cuts without deleting",
            cutRipple: "Cut & Remove",
            cutRippleTitle: "Cut and ripple-delete silent segments",
            waveformTitle: "Pacing & Waveform Rules",
            presetReels: "Reels Fast",
            presetYoutube: "YouTube Natural",
            presetPodcast: "Podcast",
            presetCustom: "Saved Custom",
            savePresetBtn: "Save Preset",
            resetPresetTitle: "Reset to defaults",
            presetSavedMsg: "Preset saved.",
            presetResetMsg: "Preset reset to defaults.",
            thresholdLabel: "Auto sensitivity (dB)",
            minSilenceLabel: "Min Silence (s)",
            minSpeechLabel: "Min Speech (s)",
            prePadLabel: "Pre-Pad (s)",
            postPadLabel: "Post-Pad (s)",
            minClipLabel: "Min Clip (s)",
            disableSilentLabel: "Dim/Disable silent clips (Cut Only mode)",
            smartCutLabel: "Smart Speech Cut (Whisper word boundaries)",
            trimStuttersLabel: "Trim immediate stutters & hesitations",
            removeRetakesLabel: "Remove consecutive retakes / false starts",
            runRazorBtn: "Run Auto-Razor",
            cancelRunTitle: "Cancel active run",
            statusSegTitle: "Run Summary",
            statSegments: "Segments",
            statTrimmed: "Trimmed",
            statKept: "Kept",
            statCaptions: "Captions",
            statMode: "Line Mode",
            statElapsed: "Total Time",
            capSettingsTitle: "Caption Settings",
            capModelLabel: "Model",
            capModelTurbo: "large-v3-turbo (fast & accurate)",
            capModelV3: "large-v3 (max accuracy)",
            capMaxWordsLabel: "Words per line",
            capWordsAuto: "Auto",
            capGenerateBtn: "Generate Captions",
            capPreviewTitle: "Caption Summary",
            capDropTimelineBtn: "Drop it",
            cpsFastTip: "Fast reading speed: {cps} chars/s",
            noActiveSeq: "No Active Sequence",
            premiereDisconnected: "Premiere Not Connected",
            notSetFull: "Not Set (Full: 00:00.00 → {dur})",
            cutsCount: "{n} cuts",
            segCount: "{n} segments",
            trackCutsCount: "{n} track cuts",
            running: "Running...",
            runningTimer: "Running · {t}",
            cancelledPill: "Cancelled",
            cancelledMsg: "Run cancelled and temporary files cleaned up.",
            error: "Error",
            razorReady: "Ready, let's go?",
            inspectingSeq: "Inspecting active sequence & In/Out points...",
            analyzingAudio: "Analyzing audio waveform ({range})...",
            analyzingSmart: "Analyzing speech & boundaries ({range})...",
            applyingRipple: "Cutting & ripple-deleting ({n} segments)...",
            applyingRazor: "Applying non-destructive Razor Cuts ({n} segments)...",
            noSilenceFound: "No silence or removable segments found in {range} (kept speech intact).",
            scopeInOutShort: "In/Out ({range})",
            scopeFullFallback: "Full Sequence (no In/Out set)",
            doneRipple: "Done [{scope}]: {tc} track cuts, {rm} clips removed{smart}.",
            doneRazor: "Done [{scope}]: {pts} cut points ({tc} track cuts){smart}.",
            capReady: "Ready, let's go?",
            capCount: "{n} captions",
            capRunningTimer: "Running · {t}",
            capStep1: "Reading project & sequence from Premiere...",
            capStep2: "Exporting 16kHz WAV & running {model}...",
            capStepAiSup: "AI Supervisor ({prov}) proofreading & grouping lines...",
            capStepAiFailover: "{from} unavailable ({reason}) — failing over to {to}...",
            capStep5: "Importing SRT into project bin...",
            capStepDrop: "Placing captions onto timeline track...",
            capDone: "Ready ({n} captions){timing} — {file}",
            capSavedImported: "Imported into project bin: {file}",
            capDroppedTimeline: "Dropped onto sequence caption track ({seq}).",
            capSaveErr: "Could not save SRT: {msg}",
            capJumpBtn: "Jump",
            capSaveLineBtn: "Save",
            capDeleteLineBtn: "Delete",
            capIgnoreFlagBtn: "Ignore",
            gemNoteFlagged: "✦ {prov} proofread: {n} suggestion(s) highlighted — hover or click to fix",
            gemNoteAppliedClean: "✦ {prov} applied {fixes} word fix(es) & segmented {lines} lines",
            gemNoteAppliedFlagged: "✦ {prov} fixed {fixes} word(s), segmented {lines} lines · {n} suggestion(s)",
            gemNoteClean: "✦ {prov} verified & segmented {lines} caption lines",
            gemNoteOffline: "Offline mode (faster-whisper) — click AI above to configure Gemini & Groq proofreading",
            gemNoteFallback: "Raw faster-whisper used (AI providers unreachable: {reason})"
        },
        ar: {
            appSubtitle: "قص ذكي وكابشن تلقائي",
            homeBtnTitle: "الرئيسية (مساحة العمل)",
            aiBtnTitle: "مشرف الذكاء الاصطناعي (Gemini و Groq)",
            aiSupTitle: "مشرف الذكاء الاصطناعي",
            aiSupMandatoryPill: "مفعّل دائماً",
            aiSupModeLabel: "مزوّد المراجعة والتبديل التلقائي",
            aiSupAuto: "تلقائي (Gemini ⇄ Groq)",
            geminiModelLabel: "موديل Gemini",
            geminiKeyLabel: "مفتاح Gemini API",
            groqModelLabel: "موديل Groq",
            groqKeyLabel: "مفتاح Groq API",
            aiSupSaveBtn: "حفظ المفاتيح",
            geminiClearKeyBtn: "مسح",
            aiSupOfflineNote: "أضف مفاتيح Gemini و Groq للمراجعة الإلزامية مع التبديل التلقائي عند الضغط.",
            aiSupReadyBoth: "الذكاء المزدوج نشط (تبديل تلقائي Gemini ⇄ Groq).",
            aiSupReadySingle: "تم حفظ مفتاح {prov} محلياً — المشرف نشط.",
            aiSupMissingSelectedKey: "تم اختيار {prov} — أضف مفتاح {prov} بالأعلى.",
            geminiKeyClearedMsg: "تم مسح مفاتيح AI. سيعمل التفريغ أوفلاين عبر faster-whisper.",
            capLineModeLabel: "نظام تقسيم السطور",
            capModeSmart: "ذكي مرن (±1)",
            capModeStrict: "بالظبط",
            capStrictWarnNote: "الوضع الصارم يلتزم بالعدد المحدد للكلمات حتى وسط الجملة، مما قد يؤثر على تدفق المعنى.",
            acctSectionTitle: "الحساب والتفعيل",
            storageSectionTitle: "مجلد التخزين المحلي",
            acctUserLabel: "اسم المستخدم:",
            acctEmailLabel: "الإيميل:",
            licLogoutBtn: "تسجيل الخروج / إعادة التفعيل",
            updSectionTitle: "التحديثات والإصدار",
            updateNowBtn: "تحديث الآن",
            diagSectionTitle: "حالة النظام والتشخيص",
            copyDiagBtn: "نسخ تقرير التشخيص",
            diagCopiedMsg: "تم نسخ تقرير التشخيص إلى الحافظة.",
            diagReadyTag: "جاهز",
            diagMissingTag: "غير متوفر",
            authSubmitBtn: "إرسال الكود / Submit",
            authOtpLabel: "رمز التحقق / Code",
            authResendBtn: "إعادة إرسال / Resend",
            authChangeEmailBtn: "تغيير الإيميل / Change Email",
            authSentToMsg: "تم إرسال كود التفعيل إلى {email}",
            authNeedUserEmail: "يرجى إدخال اسم المستخدم وبريد إلكتروني صحيح.",
            authNeedOtp: "أدخل كود التحقق المرسل لبريدك.",
            authSendingOtp: "جاري إرسال كود التحقق...",
            authVerifyingOtp: "جاري التحقق وتفعيل MVP...",
            authVerifiedOk: "تم التفعيل بنجاح! مساء الجمال.",
            settingsBtnTitle: "الإعدادات",
            settingsTitle: "الإعدادات",
            settingsBackBtn: "رجوع →",
            uiFontLabel: "الخط",
            fontApple: "نمط آيفون / Apple (SF Pro)",
            fontDefault: "الافتراضي (Segoe UI)",
            fontCairo: "خط القاهرة (Cairo)",
            fontTajawal: "خط تجوال (Tajawal)",
            uiScaleLabel: "حجم الخط",
            bgLabel: "مظهر الواجهة",
            bgDefault: "أوبسيديان برو",
            bgObsidian: "أوبسيديان برو",
            bgSlate: "رمادي كلاسيكي",
            bgGraphite: "جرافيت مخملي",
            bgMidnight: "منتصف الليل",
            bgMocha: "موكا دافئ",
            bgNord: "نورد ثلجي",
            bgEmerald: "استوديو زمردي",
            bgCyber: "سايبربانك إنديجو",
            tabRazor: "تقطيع",
            tabCaptions: "كتابة",
            tabSound: "SFX",
            tabSettingsNav: "إعدادات",
            tabAI: "استوديو AI",
            tabAnimation: "أنيميشن (درافت)",
            learnedPillLabel: "📖 متعلَّم ({n})",
            aiProviderPillTip: "غيّر المزوّد من الإعدادات",
            aiRerollBtn: "إعادة",
            aiPreviewRemoveBgBtn: "إزالة الخلفية (Cutout)",
            aiInsertBtn: "إدراج في التايم لاين",
            aiSupervising: "المشرف الذكي يحسّن الوصف...",
            aiPreviewReady: "المعاينة جاهزة — أعد التوليد أو اقتطع الخلفية أو أدرج.",
            aiKeyLabelFal: "مفتاح Fal.ai API",
            aiKeyLabelOpenAI: "مفتاح OpenAI API",
            aiGeminiReuseNote: "يستخدم مفتاح Gemini تلقائياً (زر AI بالأعلى).",
            aiPollinationsNote: "مجاني — لا يحتاج مفتاح API.",
            aiNoPreview: "لا يوجد ما يمكن إدراجه بعد.",
            accentLabel: "اللون المميز",
            accentClassic: "أزرق استوديو",
            accentSlate: "أزرق رمادي",
            accentCyan: "سماوي نورد",
            accentEmerald: "زمردي",
            accentLavender: "بنفسجي سايبر",
            accentAmber: "عنبري دافئ",
            accentRose: "وردي مخملي",
            animCustomParamsTitle: "تخصيص خصائص الحركة",
            paramStartOpacity: "شفافية البداية (%)",
            paramTravelDist: "مسافة الحركة (px)",
            paramStartScale: "حجم البداية (%)",
            paramBlurAmt: "قوة الضبابية (Blur)",
            paramWordDelay: "تتابع الكلمات (ث)",
            graphModeValue: "جراف القيمة",
            graphModeSpeed: "جراف السرعة",
            easeOutInf: "نعومة البداية",
            easeInInf: "نعومة النهاية",
            sfxModeSmart: "✦ مجلدات ذكية",
            sfxModeDisk: "📁 مجلدات القرص",
            sfxOrganizeBtn: "تنظيم تلقائي",
            sfxOrganizeTitle: "نقل الملفات المتشابهة في الاسم إلى مجلدات فرعية حقيقية على القرص",
            sfxOrganizeConfirm: "هل تريد نقل {n} ملف صوتي إلى مجلدات فرعية حسب الاسم داخل مجلد المكتبة؟",
            sfxOrganizedDone: "تم تنظيم {n} ملف صوتي داخل {g} مجلدات بنجاح.",
            sfxOtherGroup: "أخرى",
            animByLabel: "التحريك حسب",
            animByLine: "سطر / كليب",
            animByWord: "كلمة",
            animByChar: "حرف",
            animPresetLabel: "نمط الحركة",
            presetPop: "ارتداد (Bounce)",
            presetSlide: "انزلاق + تلاشي",
            presetBlur: "ظهور بالضبابية",
            presetType: "آلة كاتبة",
            animDirLabel: "اتجاه الانزلاق",
            dirUp: "أعلى ↑",
            dirDown: "أسفل ↓",
            dirLeft: "يسار ←",
            dirRight: "يمين →",
            animPproNote: "وضع بريمير: يضيف Keyframes حقيقية قابلة للتعديل على الكليب المحدد.",
            animTimingGroupTitle: "تحكم يدوي في الدخول والخروج (IN / OUT)",
            animInCheck: "دخول IN",
            animOutCheck: "خروج OUT",
            animGraphGroupTitle: "منحنى الحركة والجرافات المحفوظة",
            curveSnappy: "سريع",
            curveOvershoot: "ارتدادي",
            curveSmooth: "ناعم S",
            curveExpo: "خاطف",
            graphNamePh: "اسم الجراف...",
            saveGraphBtn: "حفظ",
            animSavedGraphsEmpty: "لا توجد جرافات مخصصة محفوظة بعد.",
            animNeedInOrOut: "فعّل الدخول IN أو الخروج OUT أولاً.",
            animDurationLabel: "المدة (ث)",
            animStaggerLabel: "التتابع (%)",
            animMarkerNote: "يضيف علامات IN / OUT على الطبقة. اسحب علامة IN لتغيير مدة الدخول، واسحب OUT لتغيير بداية الخروج.",
            animApplySel: "تطبيق على المحدد",
            animApplyAll: "تطبيق على الكل",
            animReady: "حدد طبقة أو كليب، أو أدرج الكابشن أولاً.",
            animApplying: "جاري تطبيق الكيفريمز والمنحنى...",
            animApplied: "تم التطبيق على {n} عنصر.",
            animErr: "خطأ في الأنيميشن: {msg}",
            animOnlyAE: "تبويب الأنيميشن يعمل في After Effects فقط.",
            sfxTitle: "مكتبة المؤثرات الصوتية",
            sfxCreatorManifesto: "مكتبتك الشخصية بتبنيها بنفسك من الصفر — عايزين مبدعين مش كلنا بنعمل نفس الحاجة",
            sfxBrowseBtn: "+ مجلد",
            sfxRescanTitle: "إعادة فحص المجلدات",
            sfxClearFoldersBtn: "مسح",
            sfxDedupeBtn: "WAV+",
            sfxDedupeTitle: "دمج النسخ المكررة وتفضيل WAV تلقائياً",
            sfxSearchPlaceholder: "ابحث بالاسم أو التصنيف أو الصيغة...",
            sfxSortSmart: "الأكثر استخداماً",
            sfxSortRecent: "الأحدث",
            sfxSortName: "أ ← ي",
            sfxViewAll: "الكل",
            sfxViewFav: "★ المفضلة",
            sfxViewTop: "🔥 الأكثر",
            sfxViewRecent: "الأحدث",
            sfxModeSmartShort: "ذكي",
            sfxModeDiskShort: "مجلدات",
            sfxReady: "أضف مجلد المؤثرات الصوتية لبناء مكتبتك المرتبة.",
            sfxScanning: "جاري فحص المجلدات الصوتية...",
            sfxIndexed: "جاهز: {n} مؤثر صوتي.",
            sfxCount: "{n} صوت",
            sfxAllPill: "الكل",
            sfxEmptyState: "لم تضف أي مجلد بعد — اضغط '+ مجلد' لربط مكتبتك الصوتية الخاصة.",
            sfxNoMatch: "لا توجد ملفات صوتية مطابقة.",
            sfxNoFavs: "لا توجد مفضلات بعد — اضغط ☆ بجانب أي صوت لتثبيته هنا.",
            sfxNoHistory: "لم تدرج أي صوت بعد — أكثر الأصوات استخداماً ستظهر هنا تلقائياً.",
            sfxInsertBtn: "+ ضيف",
            sfxReplaceBtn: "بدّل",
            sfxReplaced: "اتبدل بـ {file}.",
            sfxReplacedTrim: "اتبدل بـ {file}، واتقصّر عشان ميدخلش على الكليب اللي بعده.",
            sfxTargetNone: "حدد صوت على التايم لاين لو عايز تبدّله",
            sfxTargetMany: "حدد صوت واحد بس عشان تبدّله",
            sfxTargetNot: "الكليب المتحدد مش ملف صوت",
            sfxTargetOn: "المتحدد: {name} (A{track})",
            sfxOptions: "إعدادات المكتبة",
            sfxInserted: "تم إدراج {file} عند المؤشر.",
            sfxPickTitle: "اختر مجلد المؤثرات الصوتية",
            sfxShowingMeta: "عرض {s} من {t}",
            sfxShowMore: "عرض المزيد",
            sfxCatWhoosh: "ووش وحركة",
            sfxCatHits: "ضربات وبوم",
            sfxCatMoney: "فلوس وكاش",
            sfxCatRisers: "رايزر وتصاعد",
            sfxCatGlitch: "جليتش ورقمي",
            sfxCatFoley: "كتابة وواقعي",
            sfxCatUi: "كليك وإشعارات",
            sfxCatAmbient: "خلفية وبيئة",
            sfxCatVocal: "أصوات بشرية",
            audioTrackLabel: "تراك التحليل:",
            audioTrackAll: "كل التراكات المفتوحة",
            browseBtn: "استعراض",
            browseDataTitle: "اختر مجلد تخزين MVP",
            updateBtnLabel: "تحديث",
            updateBtnTitle: "فحص وتثبيت التحديثات بضغطة واحدة",
            licSectionTitle: "الترخيص والإصدار",
            licActivePill: "مفعّل",
            licDevPill: "وضع محلي",
            licBlockedPill: "محظور",
            licManageBtn: "مفتاح الترخيص",
            checkUpdateBtn: "التحقق من التحديثات",
            licGateTitle: "تفعيل MVP",
            licGateSubtitle: "أدخل البريد الإلكتروني ومفتاح الترخيص لتفعيل الإضافة على هذا الجهاز.",
            licEmailLabel: "البريد الإلكتروني",
            licKeyLabel: "مفتاح الترخيص",
            licActivateBtn: "تفعيل",
            licGateReady: "تفعيل مرتبط بالجهاز.",
            licActivating: "جاري التحقق من الترخيص...",
            licSuccess: "تم تفعيل الترخيص على هذا الجهاز.",
            licInvalid: "البريد الإلكتروني أو مفتاح الترخيص غير صحيح.",
            licBanned: "تم إيقاف هذا الترخيص من قِبل الإدارة.",
            licMachineMismatch: "مفتاح الترخيص مرتبط بجهاز آخر بالفعل.",
            licNeedFields: "أدخل البريد الإلكتروني ومفتاح الترخيص.",
            licNotConfigured: "أضف SUPABASE_URL و SUPABASE_ANON_KEY في client/updater_auth.js لتفعيل نظام التراخيص.",
            updChecking: "جاري البحث عن تحديثات...",
            updUpToDate: "الإضافة محدّثة لآخر إصدار (v{v}).",
            updAvailable: "يتوفر تحديث v{v} — اضغط تحديث للتثبيت.",
            updDownloading: "جاري تحميل التحديث v{v} ({done}/{total})...",
            updDoneReload: "تم التحديث إلى v{v}! جاري إعادة التشغيل...",
            updNotConfigured: "أضف GITHUB_REPO في client/updater_auth.js لتفعيل التحديث التلقائي.",
            updError: "فشل فحص التحديث: {msg}",
            bootChecking: "جاري فحص ملفات الذكاء الاصطناعي...",
            bootDownloading: "إعداد أول تشغيل: {msg}",
            bootReady: "موديلات MVP جاهزة.",
            aiProviderLabel: "مزوّد الصور",
            provPollinations: "Pollinations.ai (Flux)",
            provGemini: "Gemini Image",
            provFal: "Fal.ai (Flux)",
            provOpenAI: "OpenAI",
            badgeFree: "مجاني - بدون مفتاح",
            badgeFreeTier: "طبقة مجانية",
            badgePaid: "API مدفوع",
            aiAspectLabel: "نسبة الأبعاد",
            aiStyleLabel: "ستايل جاهز",
            styleNone: "بدون",
            stylePaper: "كولاج ورقي",
            style3D: "رندر 3D نظيف",
            styleCinematic: "لقطات سينمائية B-Roll",
            styleSticker: "ستيكر بسيط",
            aiPromptLabel: "الوصف",
            aiPromptPlaceholder: "اوصف الصورة (عربي أو إنجليزي)...",
            aiEnhanceBtn: "✨ تحسين/ترجمة",
            aiEnhanceTitle: "ترجمة الوصف العربي/المصري إلى وصف إنجليزي مفصّل عبر Gemini",
            aiEnhancing: "جاري تحسين الوصف عبر Gemini...",
            aiEnhanceDone: "تم تحسين الوصف.",
            aiNeedGeminiKey: "أضف مفتاح Gemini (زر Gemini بالأعلى) لاستخدام هذه الميزة.",
            aiStyleRefTitle: "مرجع الستايل",
            aiUploadRef: "رفع صورة",
            aiGrabFrame: "التقاط الفريم الحالي",
            aiClearRef: "مسح",
            aiStyleRefNote: "يستخرج الأسلوب الفني والإضاءة وألوان الصورة المرجعية ويطبّقها على الوصف الخاص بك.",
            aiRefAnalyzing: "جاري تحليل ستايل الصورة عبر Gemini Vision...",
            aiRefReady: "تم التقاط الستايل: {style}",
            aiRefNone: "لا توجد صورة مرجعية",
            aiCutoutLabel: "توليد كـ Cutout (PNG شفاف)",
            aiCutoutNote: "يعزل عنصراً واحداً ويزيل الخلفية تلقائياً.",
            aiGenerateBtn: "توليد",
            aiRemoveBgBtn: "إزالة الخلفية…",
            aiRemoveBgTip: "إزالة الخلفية من صورة / كليب محدد",
            aiHistoryTitle: "سجل الجلسة",
            aiHistoryEmpty: "ستظهر الصور المولّدة هنا (آخر 5).",
            aiHistoryInsertTip: "اضغط للإدراج مرة أخرى",
            aiReady: "جاهز للإبداع.",
            aiNeedPrompt: "اكتب وصفاً أولاً.",
            aiNeedKeyFor: "{provider} يحتاج مفتاح API. أضفه من الإعدادات.",
            aiGenerating: "جاري توليد الصورة عبر {provider}...",
            aiRemovingBg: "جاري إزالة الخلفية محلياً (أول مرة يتم تحميل الموديل)...",
            aiInserting: "جاري الإدراج في {host}...",
            aiDone: "تم — تم إدراج {file}.",
            aiDoneNoInsert: "تم حفظ الصورة ({file}) لكن تعذر إدراجها: {msg}",
            aiErr: "خطأ في استوديو AI: {msg}",
            aiPickImage: "اختر ملف صورة...",
            aiNoSelection: "لم يتم العثور على طبقة/كليب صورة محدد. اختر ملفاً بدلاً من ذلك.",
            aiSettingsTitle: "مزوّد الصور",
            aiKeyFalLabel: "مفتاح Fal.ai API",
            aiKeyOpenAILabel: "مفتاح OpenAI API",
            aiGeminiImgModelLabel: "موديل Gemini Image",
            aiGeminiImgNote: "Gemini Image يستخدم مفتاح Gemini الخاص بك (زر Gemini بالأعلى).",
            aiDataDirLabel: "مجلد بيانات MVP (خارج C:)",
            aiSaveBtn: "حفظ",
            aiSavedMsg: "تم الحفظ.",
            aiHostAeNote: "تم اكتشاف After Effects — قص الصمت معطّل؛ استوديو AI والكابشن التلقائي يعملان.",
            learnedTitle: "الكلمات المتعلَّمة",
            learnedNote: "التصحيحات التي تجريها على الكابشن تُحفظ وتُطبَّق تلقائياً.",
            learnedEmpty: "لا توجد كلمات متعلَّمة بعد.",
            learnedClearBtn: "مسح الكل",
            learnedDeleteTitle: "حذف هذا التصحيح",
            seqScopeTitle: "السيكونس والنطاق",
            refreshBtn: "تحديث",
            refreshTitle: "تحديث السيكونس النشط ونقاط البداية والنهاية",
            seqLabel: "السيكونس:",
            inOutLabel: "نطاق In / Out:",
            scopeInOut: "نطاق In / Out",
            scopeFull: "السيكونس بالكامل",
            cutOnly: "قص فقط",
            cutOnlyTitle: "إجراء قص بدون حذف المقاطع الصامتة",
            cutRipple: "قص وحذف الصمت",
            cutRippleTitle: "قص وحذف المقاطع الصامتة مع ضم الفراغات",
            waveformTitle: "الإيقاع وإعدادات الموجة الصوتية",
            presetReels: "ريلز سريع",
            presetYoutube: "يوتيوب طبيعي",
            presetPodcast: "بودكاست",
            presetCustom: "ضبط محفوظ",
            savePresetBtn: "حفظ الضبط",
            resetPresetTitle: "استعادة الإعداد الافتراضي",
            presetSavedMsg: "تم حفظ الضبط بنجاح.",
            presetResetMsg: "تمت استعادة الإعداد الافتراضي.",
            thresholdLabel: "حساسية الوضع التلقائي (dB)",
            minSilenceLabel: "أقل مدة صمت (ث)",
            minSpeechLabel: "أقل مدة كلام (ث)",
            prePadLabel: "هامش قبل (ث)",
            postPadLabel: "هامش بعد (ث)",
            minClipLabel: "أقل كليب (ث)",
            disableSilentLabel: "تعطيل المقاطع الصامتة (في وضع القص فقط)",
            smartCutLabel: "قص ذكي بـ Whisper (حماية حدود الكلمات)",
            trimStuttersLabel: "حذف التلعثم والتكرار الفوري",
            removeRetakesLabel: "حذف الإعادات والبدايات الخاطئة",
            runRazorBtn: "تشغيل قص الصمت",
            cancelRunTitle: "إلغاء العملية الجارية",
            statusSegTitle: "ملخص التشغيل",
            statSegments: "المقاطع",
            statTrimmed: "المحذوف",
            statKept: "الصافي",
            statCaptions: "الكابشن",
            statMode: "نمط السطر",
            statElapsed: "الوقت الكلي",
            capSettingsTitle: "إعدادات الكابشن",
            capModelLabel: "الموديل",
            capModelTurbo: "large-v3-turbo (سريع ودقيق)",
            capModelV3: "large-v3 (أقصى دقة)",
            capMaxWordsLabel: "كلمات السطر",
            capWordsAuto: "تلقائي",
            capGenerateBtn: "توليد الكابشن",
            capPreviewTitle: "ملخص الكابشن",
            capDropTimelineBtn: "نزل في التايم لاين",
            cpsFastTip: "سرعة قراءة عالية: {cps} حرف/ث",
            noActiveSeq: "لا يوجد سيكونس نشط",
            premiereDisconnected: "بريمير غير متصل",
            notSetFull: "غير محدد (كامل: 00:00.00 → {dur})",
            cutsCount: "{n} قطع",
            segCount: "{n} مقاطع",
            trackCutsCount: "{n} قطع بالتراك",
            running: "جاري التنفيذ...",
            runningTimer: "جاري التنفيذ · {t}",
            cancelledPill: "ملغي",
            cancelledMsg: "تم إلغاء العملية وحذف الملفات المؤقتة.",
            error: "خطأ",
            razorReady: "أنا جاهز، يلا بينا؟",
            inspectingSeq: "جاري قراءة السيكونس ونقاط In/Out...",
            analyzingAudio: "جاري تحليل الموجة الصوتية ({range})...",
            analyzingSmart: "جاري تحليل الكلام والحدود ({range})...",
            applyingRipple: "جاري قص وحذف المقاطع ({n} مقطع)...",
            applyingRazor: "جاري تطبيق قص غير تدميري ({n} مقطع)...",
            noSilenceFound: "لم يتم العثور على صمت أو إعادات في النطاق {range}.",
            scopeInOutShort: "In/Out ({range})",
            scopeFullFallback: "السيكونس بالكامل (بدون In/Out)",
            doneRipple: "تم [{scope}]: {tc} قطع بالتراك، وحذف {rm} مقطع{smart}.",
            doneRazor: "تم [{scope}]: {pts} نقطة قص ({tc} قطع بالتراك){smart}.",
            capReady: "أنا جاهز، يلا بينا؟",
            capCount: "{n} كابشن",
            capRunningTimer: "جاري التوليد · {t}",
            capStep1: "جاري قراءة المشروع والسيكونس من بريمير...",
            capStep2: "جاري استخراج الصوت (16kHz) وتشغيل {model}...",
            capStepAiSup: "المشرف الذكي ({prov}) يراجع الكلمات ويقسم السطور...",
            capStepAiFailover: "تعذر {from} ({reason}) — جاري التبديل تلقائياً إلى {to}...",
            capStep5: "جاري استيراد ملف SRT داخل المشروع...",
            capStepDrop: "جاري إدراج الكابشن على تراك التايم لاين...",
            capDone: "جاهز ({n} كابشن){timing} — {file}",
            capSavedImported: "تم الاستيراد داخل المشروع: {file}",
            capDroppedTimeline: "تم إدراج الكابشن على التايم لاين ({seq}).",
            capSaveErr: "تعذر حفظ ملف SRT: {msg}",
            capJumpBtn: "انتقل",
            capSaveLineBtn: "حفظ",
            capDeleteLineBtn: "حذف",
            capIgnoreFlagBtn: "تجاهل",
            gemNoteFlagged: "✦ مراجعة {prov}: تم تمييز {n} اقتراح — مرر أو اضغط للتصحيح",
            gemNoteAppliedClean: "✦ صحّح {prov} عدد {fixes} كلمة وقسّم {lines} سطر",
            gemNoteAppliedFlagged: "✦ صحّح {prov} عدد {fixes} كلمة وقسّم {lines} سطر · {n} اقتراح إضافي",
            gemNoteClean: "✦ راجع {prov} النص وقسّم {lines} سطر كابشن",
            gemNoteOffline: "وضع أوفلاين (faster-whisper) — اضغط زر AI بالأعلى لإضافة مفاتيح Gemini و Groq",
            gemNoteFallback: "تم استخدام تفريغ faster-whisper الخام (تعذر الاتصال بمزوّدي AI: {reason})"
        }
    };

    function t(key, vars) {
        var dict = I18N[currentLang] || I18N.en;
        var str = dict[key] !== undefined ? dict[key] : (I18N.en[key] || key);
        if (vars) {
            for (var k in vars) {
                if (Object.prototype.hasOwnProperty.call(vars, k)) {
                    str = str.split("{" + k + "}").join(String(vars[k]));
                }
            }
        }
        return str;
    }

    function safeGetStorage(key) {
        try { return window.localStorage.getItem(key) || ""; } catch (e) { return ""; }
    }

    function safeSetStorage(key, val) {
        try { window.localStorage.setItem(key, val); } catch (e) {}
    }

    function openExternalUrl(url) {
        // only web links, and nothing cmd.exe would read as a command
        if (!/^https?:\/\/[^\s"<>^|]+$/i.test(String(url))) { return; }
        try {
            if (window.cep && window.cep.util && typeof window.cep.util.openURLInDefaultBrowser === "function") {
                window.cep.util.openURLInDefaultBrowser(url);
                return;
            }
        } catch (eCep) {}
        try {
            if (process.platform === "win32") {
                childProcess.spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true });
            } else {
                childProcess.spawn("open", [url]);
            }
        } catch (eOpen) {}
    }

    function applyBgTheme(themeId, skipSave) {
        var normId = (themeId === "default" || !themeId) ? "obsidian" : themeId;
        var key = BG_THEMES[normId] ? normId : "obsidian";
        var th = BG_THEMES[key];
        var rootStyle = document.documentElement.style;
        rootStyle.setProperty("--bg", th.bg);
        rootStyle.setProperty("--surface", th.surface);
        rootStyle.setProperty("--surface-alt", th.surfaceAlt);
        rootStyle.setProperty("--border", th.border);
        for (var i = 0; i < bgPresetBtns.length; i++) {
            if (bgPresetBtns[i].getAttribute("data-bg") === key) {
                bgPresetBtns[i].classList.add("active");
            } else {
                bgPresetBtns[i].classList.remove("active");
            }
        }
        if (!skipSave) {
            safeSetStorage(BG_STORAGE_KEY, key);
            if (th.accent) { applyAccent(th.accent, false); }
        }
    }

    var ACCENT_STORAGE_KEY = "autorazor_ui_accent";
    var ACCENTS = {
        "classic":  { a: "#388bfd", h: "#58a6ff", ink: "#ffffff", soft: "rgba(56,139,253,0.45)", glow: "rgba(56,139,253,0.14)" },
        "slate":    { a: "#7a98d1", h: "#95b0e4", ink: "#0e131b", soft: "rgba(122,152,209,0.45)", glow: "rgba(122,152,209,0.14)" },
        "cyan":     { a: "#5bc0cf", h: "#7bd3e0", ink: "#0c181b", soft: "rgba(91,192,207,0.45)", glow: "rgba(91,192,207,0.14)" },
        "emerald":  { a: "#5fae8c", h: "#78c5a3", ink: "#0c1612", soft: "rgba(95,174,140,0.45)", glow: "rgba(95,174,140,0.14)" },
        "lavender": { a: "#9d8df2", h: "#b3a6fa", ink: "#120f22", soft: "rgba(157,141,242,0.45)", glow: "rgba(157,141,242,0.15)" },
        "amber":    { a: "#d8a95a", h: "#e8be74", ink: "#1a1308", soft: "rgba(216,169,90,0.45)", glow: "rgba(216,169,90,0.14)" },
        "rose":     { a: "#d4849a", h: "#e49cb0", ink: "#1b0f14", soft: "rgba(212,132,154,0.45)", glow: "rgba(212,132,154,0.14)" }
    };

    function applyAccent(accentId, skipSave) {
        var key = ACCENTS[accentId] ? accentId : "classic";
        var ac = ACCENTS[key];
        var rs = document.documentElement.style;
        rs.setProperty("--accent", ac.a);
        rs.setProperty("--accent-hover", ac.h);
        rs.setProperty("--accent-ink", ac.ink);
        rs.setProperty("--accent-soft", ac.soft);
        rs.setProperty("--accent-glow", ac.glow);
        var sw = document.getElementsByClassName("accent-swatch");
        for (var i = 0; i < sw.length; i++) {
            if (sw[i].getAttribute("data-accent") === key) { sw[i].classList.add("active"); }
            else { sw[i].classList.remove("active"); }
        }
        if (!skipSave) { safeSetStorage(ACCENT_STORAGE_KEY, key); }
    }

    function normalizeFontChoice(raw) {
        var s = String(raw || "").trim().toLowerCase();
        if (s === "apple" || s.indexOf("sf pro") !== -1 || s.indexOf("apple") !== -1) { return "apple"; }
        if (s === "cairo") { return "cairo"; }
        if (s === "tajawal") { return "tajawal"; }
        if (s === "device") { return "device"; }
        return "default";
    }

    var DEVICE_FONT_KEY = "autorazor_ui_font_file";
    function loadDeviceFont(filePath) {
        try {
            var buf = require("fs").readFileSync(filePath);
            var tag = document.getElementById("deviceFontStyle");
            if (!tag) { tag = document.createElement("style"); tag.id = "deviceFontStyle"; document.head.appendChild(tag); }
            tag.textContent = "@font-face{font-family:'CutLineDevice';src:url(data:font/" + (/\.otf$/i.test(filePath) ? "otf" : "ttf") + ";base64," + buf.toString("base64") + ");}";
            return true;
        } catch (eFont) { return false; }
    }

    function applyUiFont(fontId, skipSave) {
        var key = normalizeFontChoice(fontId);
        var stack = CURATED_FONTS[key] || CURATED_FONTS["default"];
        var pickBtn = document.getElementById("uiFontPickBtn");
        if (pickBtn) { pickBtn.style.display = key === "device" ? "" : "none"; }
        if (key === "device") {
            var saved = safeGetStorage(DEVICE_FONT_KEY);
            if (saved && loadDeviceFont(saved)) { stack = "'CutLineDevice', " + CURATED_FONTS["default"]; }
        }
        document.documentElement.style.setProperty("--ui-font", stack);
        if (uiFontSelect) {
            uiFontSelect.value = key;
        }
        if (!skipSave) {
            safeSetStorage(FONT_STORAGE_KEY, key);
        }
    }

    function applyUiScale(scaleVal, skipSave) {
        var num = parseFloat(scaleVal);
        if (!isFinite(num)) { num = 1.0; }
        num = Math.max(0.85, Math.min(1.25, Math.round(num * 20) / 20));
        currentUiScale = num;
        document.documentElement.style.setProperty("--ui-scale", String(num));
        if (fontScaleVal) {
            fontScaleVal.textContent = Math.round(num * 100) + "%";
        }
        if (!skipSave) {
            safeSetStorage(SCALE_STORAGE_KEY, String(num));
        }
    }

    function sanitizeSecretLeak(rawText) {
        var s = String(rawText || "");
        s = s.replace(/AIza[0-9A-Za-z\-_]{15,}/g, "[REDACTED_GEMINI_KEY]");
        s = s.replace(/gsk_[0-9A-Za-z\-_]{15,}/g, "[REDACTED_GROQ_KEY]");
        s = s.replace(/sk-[0-9A-Za-z\-_]{15,}/g, "[REDACTED_API_KEY]");
        s = s.replace(/sk_[0-9A-Za-z]{20,}/g, "[REDACTED_API_KEY]");
        s = s.replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]");
        return s;
    }

    function recordError(source, rawMsg) {
        var clean = sanitizeSecretLeak(rawMsg);
        if (!clean) { return; }
        lastErrorEntry = {
            time: new Date().toISOString(),
            source: String(source || "CutLine"),
            message: clean.substring(0, 320)
        };
    }

    function normalizeGeminiModel(m) {
        var s = String(m || "").trim();
        return VALID_GEMINI_MODELS.indexOf(s) !== -1 ? s : "gemini-3.5-flash-lite";
    }

    function normalizeGroqModel(m) {
        var s = String(m || "").trim();
        return VALID_GROQ_MODELS.indexOf(s) !== -1 ? s : "openai/gpt-oss-120b";
    }

    var secretsCache = null;
    var secretsCacheMtime = -1;

    function secretsFilePath() {
        var d = getDataDir();
        return d ? path.join(d, "ai_keys.json") : "";
    }

    function getExternalSecrets() {
        var fp = secretsFilePath();
        var diskMtime = -1;
        try {
            if (fp && fs.existsSync(fp)) { diskMtime = fs.statSync(fp).mtimeMs || 0; }
        } catch (eStat) {}
        if (secretsCache && diskMtime === secretsCacheMtime) { return secretsCache; }
        var obj = {
            supervisorProvider: "auto",
            geminiKey: "",
            geminiModel: "gemini-3.5-flash-lite",
            groqKey: "",
            groqModel: "openai/gpt-oss-120b",
            falKey: "",
            openaiKey: ""
        };
        var loadedFromDisk = false;
        try {
            if (fp && fs.existsSync(fp)) {
                var parsed = JSON.parse(fs.readFileSync(fp, "utf8"));
                if (parsed && typeof parsed === "object") {
                    loadedFromDisk = true;
                    if (parsed.supervisorProvider === "gemini" || parsed.supervisorProvider === "groq" || parsed.supervisorProvider === "auto") {
                        obj.supervisorProvider = parsed.supervisorProvider;
                    }
                    obj.geminiKey = String(parsed.geminiKey || "").trim();
                    obj.geminiModel = normalizeGeminiModel(parsed.geminiModel);
                    obj.groqKey = String(parsed.groqKey || "").trim();
                    obj.groqModel = normalizeGroqModel(parsed.groqModel);
                    obj.falKey = String(parsed.falKey || "").trim();
                    obj.openaiKey = String(parsed.openaiKey || "").trim();
                }
            }
        } catch (eSecRead) {}

        // One-time seamless migration from legacy localStorage into external ai_keys.json
        var migrated = false;
        var legGem = safeGetStorage(LEGACY_GEMINI_KEY_STORAGE).trim();
        var legFal = safeGetStorage("autorazor_ai_fal_key").trim();
        var legOai = safeGetStorage("autorazor_ai_openai_key").trim();
        var legMod = safeGetStorage("autorazor_gemini_model").trim();
        if (legGem && !obj.geminiKey) { obj.geminiKey = legGem; migrated = true; }
        if (legFal && !obj.falKey) { obj.falKey = legFal; migrated = true; }
        if (legOai && !obj.openaiKey) { obj.openaiKey = legOai; migrated = true; }
        if (legMod && !loadedFromDisk) { obj.geminiModel = normalizeGeminiModel(legMod); migrated = true; }

        secretsCache = obj;
        secretsCacheMtime = diskMtime;
        if (migrated) {
            saveExternalSecrets(obj);
            safeSetStorage(LEGACY_GEMINI_KEY_STORAGE, "");
            safeSetStorage("autorazor_ai_fal_key", "");
            safeSetStorage("autorazor_ai_openai_key", "");
        }
        return secretsCache;
    }

    function saveExternalSecrets(partial) {
        var cur = getExternalSecrets();
        if (partial && typeof partial === "object") {
            if (partial.supervisorProvider !== undefined) {
                cur.supervisorProvider = (partial.supervisorProvider === "gemini" || partial.supervisorProvider === "groq")
                    ? partial.supervisorProvider
                    : "auto";
            }
            if (partial.geminiKey !== undefined) { cur.geminiKey = String(partial.geminiKey || "").trim(); }
            if (partial.geminiModel !== undefined) { cur.geminiModel = normalizeGeminiModel(partial.geminiModel); }
            if (partial.groqKey !== undefined) { cur.groqKey = String(partial.groqKey || "").trim(); }
            if (partial.groqModel !== undefined) { cur.groqModel = normalizeGroqModel(partial.groqModel); }
            if (partial.falKey !== undefined) { cur.falKey = String(partial.falKey || "").trim(); }
            if (partial.openaiKey !== undefined) { cur.openaiKey = String(partial.openaiKey || "").trim(); }
        }
        secretsCache = cur;
        var fp = secretsFilePath();
        if (fp) {
            try {
                fs.writeFileSync(fp, JSON.stringify(cur, null, 2), "utf8");
                secretsCacheMtime = fs.statSync(fp).mtimeMs || 0;
            } catch (eSecWrite) {}
        }
        return cur;
    }

    function getAiSupervisorConfig() {
        var sec = getExternalSecrets();
        return {
            provider: sec.supervisorProvider || "auto",
            geminiKey: sec.geminiKey || "",
            geminiModel: normalizeGeminiModel(sec.geminiModel),
            groqKey: sec.groqKey || "",
            groqModel: normalizeGroqModel(sec.groqModel),
            hasAnyKey: Boolean(sec.geminiKey || sec.groqKey)
        };
    }

    function getGeminiConfig() {
        var sup = getAiSupervisorConfig();
        return {
            apiKey: sup.geminiKey,
            model: sup.geminiModel,
            enabled: Boolean(sup.geminiKey)
        };
    }

    function setAiSupRadios(val) {
        var radios = document.getElementsByName("aiSupProvider");
        for (var i = 0; i < radios.length; i++) {
            radios[i].checked = (radios[i].value === val);
        }
    }

    function getAiSupRadioVal() {
        var radios = document.getElementsByName("aiSupProvider");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) { return radios[i].value; }
        }
        return "auto";
    }

    function refreshGeminiUI() {
        var sup = getAiSupervisorConfig();
        setAiSupRadios(sup.provider);
        if (geminiApiKeyInput && document.activeElement !== geminiApiKeyInput) {
            geminiApiKeyInput.value = sup.geminiKey;
        }
        if (geminiModelSelect) {
            geminiModelSelect.value = sup.geminiModel;
        }
        if (groqApiKeyInput && document.activeElement !== groqApiKeyInput) {
            groqApiKeyInput.value = sup.groqKey;
        }
        if (groqModelSelect) {
            groqModelSelect.value = sup.groqModel;
        }
        if (aiKeyDot) {
            if (sup.provider === "gemini") {
                aiKeyDot.hidden = !sup.geminiKey;
            } else if (sup.provider === "groq") {
                aiKeyDot.hidden = !sup.groqKey;
            } else {
                aiKeyDot.hidden = !sup.hasAnyKey;
            }
        }
        if (aiSupStatus) {
            if (sup.provider === "gemini") {
                if (sup.geminiKey) {
                    aiSupStatus.textContent = t("aiSupReadySingle", { prov: "Gemini" });
                    aiSupStatus.className = "status-box gemini-status-note status-ok";
                } else {
                    aiSupStatus.textContent = t("aiSupMissingSelectedKey", { prov: "Gemini" });
                    aiSupStatus.className = "status-box gemini-status-note status-warn";
                }
            } else if (sup.provider === "groq") {
                if (sup.groqKey) {
                    aiSupStatus.textContent = t("aiSupReadySingle", { prov: "Groq" });
                    aiSupStatus.className = "status-box gemini-status-note status-ok";
                } else {
                    aiSupStatus.textContent = t("aiSupMissingSelectedKey", { prov: "Groq" });
                    aiSupStatus.className = "status-box gemini-status-note status-warn";
                }
            } else if (sup.geminiKey && sup.groqKey) {
                aiSupStatus.textContent = t("aiSupReadyBoth");
                aiSupStatus.className = "status-box gemini-status-note status-ok";
            } else if (sup.geminiKey || sup.groqKey) {
                aiSupStatus.textContent = t("aiSupReadySingle", { prov: sup.geminiKey ? "Gemini" : "Groq" });
                aiSupStatus.className = "status-box gemini-status-note status-ok";
            } else {
                aiSupStatus.textContent = t("aiSupOfflineNote");
                aiSupStatus.className = "status-box gemini-status-note";
            }
        }
    }

    var thresholdRange = document.getElementById("thresholdInput");
    var thresholdNum = document.getElementById("thresholdNum");
    var minSilenceRange = document.getElementById("minSilenceInput");
    var minSilenceNum = document.getElementById("minSilenceNum");
    var minSpeechRange = document.getElementById("minSpeechInput");
    var minSpeechNum = document.getElementById("minSpeechNum");
    var prePadNum = document.getElementById("prePadNum");
    var postPadNum = document.getElementById("postPadNum");
    var minClipNum = document.getElementById("minClipNum");
    var disableCheckbox = document.getElementById("disableCheckbox");
    var smartCutCheckbox = document.getElementById("smartCutCheckbox");
    var trimStuttersCheckbox = document.getElementById("trimStuttersCheckbox");
    var removeRetakesCheckbox = document.getElementById("removeRetakesCheckbox");
    var smartCutSub = document.getElementById("smartCutSub");
    var pacingPresetSelect = document.getElementById("pacingPresetSelect");
    var savePresetBtn = document.getElementById("savePresetBtn");
    var resetPresetBtn = document.getElementById("resetPresetBtn");

    var FACTORY_PRESETS = {
        reels:   { threshold: -33.0, minSilence: 0.25, minSpeech: 0.22, prePad: 0.00, postPad: 0.12, minClip: 0.30 },
        youtube: { threshold: -35.0, minSilence: 0.40, minSpeech: 0.30, prePad: 0.00, postPad: 0.18, minClip: 0.55 },
        podcast: { threshold: -38.0, minSilence: 0.65, minSpeech: 0.35, prePad: 0.00, postPad: 0.25, minClip: 0.85 }
    };

    function loadSavedPresetsMap() {
        var raw = safeGetStorage(PRESET_SAVED_KEY);
        if (!raw) { return {}; }
        try {
            var parsed = JSON.parse(raw);
            return (parsed && typeof parsed === "object") ? parsed : {};
        } catch (e) {
            return {};
        }
    }

    var cachedPythonCmd = null;
    var cachedBridgeInfo = null;
    var lastAutoRefreshMs = 0;

    function resolveNonCTempDir(projectDir, slices) {
        var dd = getDataDir();
        if (process.platform !== "win32") {
            try {
                var macTmp = path.join(dd || path.join(os.homedir(), "Library", "Application Support", "CutLine"), "tmp");
                if (!fs.existsSync(macTmp)) { fs.mkdirSync(macTmp, { recursive: true }); }
                return macTmp;
            } catch (eMacTmp) {}
        }
        var candidates = [];
        if (dd && !/^[cC]:/.test(dd)) {
            candidates.push(path.join(dd, "tmp"));
        }
        if (projectDir && typeof projectDir === "string") {
            candidates.push(normalizeFsPath(projectDir));
        }
        if (slices && slices.length) {
            for (var s = 0; s < slices.length; s++) {
                if (slices[s] && slices[s].mediaPath) {
                    candidates.push(path.join(path.dirname(normalizeFsPath(slices[s].mediaPath)), ".cutline_tmp"));
                }
            }
        }
        for (var dc = 68; dc <= 90; dc++) {
            var letter = String.fromCharCode(dc);
            if (fs.existsSync(letter + ":\\")) {
                candidates.push(letter + ":\\CutLine_Data\\tmp");
                candidates.push(letter + ":\\.autorazor_tmp");
            }
        }

        for (var i = 0; i < candidates.length; i++) {
            var dir = candidates[i];
            if (!dir || /^[cC]:/.test(dir)) {
                continue;
            }
            try {
                var rootDrive = dir.substring(0, 3);
                if (!fs.existsSync(rootDrive)) {
                    continue;
                }
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
                return dir;
            } catch (eDir) {}
        }
        var localFallback = path.join(process.env.LOCALAPPDATA || os.tmpdir(), "CutLine", "tmp");
        try { if (!fs.existsSync(localFallback)) { fs.mkdirSync(localFallback, { recursive: true }); } return localFallback; } catch (eLf) {}
        return os.tmpdir();
    }

    // ---- CutLine external storage dir (NEVER inside the extension bundle; off C: on Windows) ----
    var DATA_DIR_STORAGE = "autorazor_data_dir";
    var cachedDataDir = null;

    function getDataDir(forceRefresh) {
        if (cachedDataDir && !forceRefresh && fs.existsSync(cachedDataDir)) {
            return cachedDataDir;
        }
        var candidates = [];
        var saved = safeGetStorage(DATA_DIR_STORAGE).trim();
        if (saved) { candidates.push(normalizeFsPath(saved)); }
        if (process.platform === "darwin") {
            candidates.push(path.join(os.homedir(), "Library", "Application Support", "CutLine"));
        } else if (process.platform === "win32") {
            for (var dc = 68; dc <= 90; dc++) {
                var drv = String.fromCharCode(dc) + ":\\";
                if (fs.existsSync(drv)) {
                    candidates.push(path.join(drv, "CutLine_Data"));
                }
            }
            // Single-drive C:-only PC fallback: still strictly outside the extension bundle
            if (process.env.LOCALAPPDATA) {
                candidates.push(path.join(process.env.LOCALAPPDATA, "CutLine_Data"));
            }
        } else {
            candidates.push(path.join(os.homedir(), ".cutline_data"));
        }
        for (var i = 0; i < candidates.length; i++) {
            var dir = candidates[i];
            if (!dir) { continue; }
            if (process.platform === "win32") {
                var isC = /^[cC]:/.test(dir);
                var isUserSaved = Boolean(saved && i === 0);
                var isSingleDriveFallback = (i === candidates.length - 1);
                if (isC && !isUserSaved && !isSingleDriveFallback) { continue; }
                var rootDrive = dir.substring(0, 3);
                if (!fs.existsSync(rootDrive)) { continue; }
            }
            try {
                if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); }
                cachedDataDir = dir;
                return dir;
            } catch (eMk) {}
        }
        return "";
    }

    function setDataDir(dir) {
        safeSetStorage(DATA_DIR_STORAGE, dir || "");
        cachedDataDir = null;
        secretsCache = null;
        return getDataDir(true);
    }

    function sweepStaleTempFiles() {
        try {
            var tmpDir = resolveNonCTempDir("", null);
            if (!tmpDir || !fs.existsSync(tmpDir)) { return; }
            var entries = fs.readdirSync(tmpDir);
            var cutoff = Date.now() - (2 * 3600 * 1000);
            for (var i = 0; i < entries.length; i++) {
                var nm = entries[i];
                if (/^(_autorazor_|_autocaptions_|cutline_upd_)/.test(nm)) {
                    var fp = path.join(tmpDir, nm);
                    try {
                        var st = fs.statSync(fp);
                        if (st.mtimeMs < cutoff && st.isFile()) { fs.unlinkSync(fp); }
                    } catch (eSw) {}
                }
            }
        } catch (eSweep) {}
    }

    function normalizeFsPath(rawPath) {
        if (!rawPath || typeof rawPath !== "string") {
            return "";
        }
        var cleaned = rawPath.trim();
        if (cleaned.indexOf("file://") === 0) {
            cleaned = cleaned.replace(/^file:\/\/(?:localhost)?/i, "");
        }
        try {
            cleaned = decodeURIComponent(cleaned);
        } catch (eDec) {}
        // Strip leading slash before Windows drive letter (e.g. /C:/Users -> C:/Users)
        cleaned = cleaned.replace(/^\/([A-Za-z]:[\\/])/, "$1");
        return path.normalize(cleaned);
    }

    function formatTime(sec) {
        if (typeof sec !== "number" || sec < 0 || !isFinite(sec)) {
            return "—";
        }
        var mins = Math.floor(sec / 60);
        var rem = sec - mins * 60;
        var mStr = mins < 10 ? "0" + mins : String(mins);
        var sStr = rem < 10 ? "0" + rem.toFixed(2) : rem.toFixed(2);
        return mStr + ":" + sStr;
    }

    function setStatus(message, kind) {
        statusBox.textContent = message;
        statusBox.className = "status-box";
        if (kind === "ok") {
            statusBox.classList.add("status-ok");
        } else if (kind === "warn") {
            statusBox.classList.add("status-warn");
        } else if (kind === "err") {
            statusBox.classList.add("status-err");
        }
    }

    function getSelectedScope() {
        var radios = document.getElementsByName("scope");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) {
                return radios[i].value;
            }
        }
        return "inout";
    }

    function getSelectedCutMode() {
        var radios = document.getElementsByName("cutMode");
        for (var i = 0; i < radios.length; i++) {
            if (radios[i].checked) {
                return radios[i].value;
            }
        }
        return "cut_only";
    }

    function syncCutModeUI() {
        var isRipple = getSelectedCutMode() === "ripple";
        disableCheckbox.disabled = isRipple;
    }

    function syncSmartCutUI() {
        var enabled = Boolean(smartCutCheckbox && smartCutCheckbox.checked);
        if (trimStuttersCheckbox) { trimStuttersCheckbox.disabled = !enabled; }
        if (removeRetakesCheckbox) { removeRetakesCheckbox.disabled = !enabled; }
        if (smartCutSub) {
            if (enabled) {
                smartCutSub.classList.remove("is-disabled");
            } else {
                smartCutSub.classList.add("is-disabled");
            }
        }
    }

    function getEffectivePresetValues(presetId) {
        var saved = loadSavedPresetsMap();
        if (saved[presetId] && typeof saved[presetId] === "object") {
            return saved[presetId];
        }
        return FACTORY_PRESETS[presetId] || FACTORY_PRESETS.reels;
    }

    function parseNumOr(raw, fallback) {
        var n = parseFloat(raw);
        return isFinite(n) ? n : fallback;
    }

    function readCurrentPacingValues() {
        return {
            threshold: parseNumOr(thresholdNum.value, -33.0),
            minSilence: Math.max(0.05, parseNumOr(minSilenceNum.value, 0.25)),
            minSpeech: Math.max(0, parseNumOr(minSpeechNum.value, 0.22)),
            prePad: Math.max(0, parseNumOr(prePadNum ? prePadNum.value : "0.00", 0)),
            postPad: Math.max(0, parseNumOr(postPadNum ? postPadNum.value : "0.12", 0)),
            minClip: Math.max(0, parseNumOr(minClipNum ? minClipNum.value : "0.30", 0))
        };
    }

    // One-time: presets saved before the "tight start, loose end" change carry the old padding.
    (function migrateSavedPads() {
        if (safeGetStorage("cutline_pads_v2") === "1") { return; }
        var saved = loadSavedPresetsMap(), changed = false;
        for (var k in saved) {
            if (saved[k] && typeof saved[k] === "object") {
                saved[k].prePad = 0;
                saved[k].postPad = Math.max(Number(saved[k].postPad) || 0, (FACTORY_PRESETS[k] || FACTORY_PRESETS.reels).postPad);
                changed = true;
            }
        }
        if (changed) { safeSetStorage(PRESET_SAVED_KEY, JSON.stringify(saved)); }
        safeSetStorage("cutline_pads_v2", "1");
    })();

    function applyPacingPreset(presetId, skipSave) {
        var key = (presetId === "youtube" || presetId === "podcast" || presetId === "custom") ? presetId : "reels";
        var p = getEffectivePresetValues(key);
        thresholdNum.value = Number(p.threshold).toFixed(1);
        thresholdRange.value = String(p.threshold);
        minSilenceNum.value = Number(p.minSilence).toFixed(2);
        minSilenceRange.value = String(Math.min(parseFloat(minSilenceRange.max), p.minSilence));
        minSpeechNum.value = Number(p.minSpeech).toFixed(2);
        minSpeechRange.value = String(Math.min(parseFloat(minSpeechRange.max), p.minSpeech));
        if (prePadNum) { prePadNum.value = Number(p.prePad).toFixed(2); }
        if (postPadNum) { postPadNum.value = Number(p.postPad).toFixed(2); }
        if (minClipNum) { minClipNum.value = Number(p.minClip).toFixed(2); }
        if (pacingPresetSelect) { pacingPresetSelect.value = key; }
        if (!skipSave) {
            safeSetStorage(PRESET_CHOICE_KEY, key);
        }
    }

    function markManualPacingEdit() {
        if (pacingPresetSelect) {
            pacingPresetSelect.value = "custom";
        }
    }

    function saveCurrentPreset() {
        var targetKey = (pacingPresetSelect && pacingPresetSelect.value) ? pacingPresetSelect.value : "custom";
        var saved = loadSavedPresetsMap();
        saved[targetKey] = readCurrentPacingValues();
        safeSetStorage(PRESET_SAVED_KEY, JSON.stringify(saved));
        safeSetStorage(PRESET_CHOICE_KEY, targetKey);
        setStatusI18n("presetSavedMsg", null, "ok");
    }

    function resetCurrentPreset() {
        var curKey = (pacingPresetSelect && pacingPresetSelect.value) ? pacingPresetSelect.value : "reels";
        var saved = loadSavedPresetsMap();
        delete saved[curKey];
        if (curKey === "custom") {
            delete saved.custom;
            curKey = "reels";
        }
        safeSetStorage(PRESET_SAVED_KEY, JSON.stringify(saved));
        applyPacingPreset(curKey, false);
        setStatusI18n("presetResetMsg", null, "ok");
    }

    function linkSliderAndNumber(rangeEl, numEl, decimals) {
        rangeEl.addEventListener("input", function () {
            numEl.value = Number(rangeEl.value).toFixed(decimals);
            markManualPacingEdit();
        });
        numEl.addEventListener("change", function () {
            var val = parseFloat(numEl.value);
            var minV = parseFloat(numEl.min);
            var maxV = parseFloat(numEl.max);
            if (!isFinite(val)) {
                val = parseFloat(rangeEl.value);
            }
            val = Math.max(minV, Math.min(maxV, val));
            numEl.value = val.toFixed(decimals);
            rangeEl.value = String(Math.min(parseFloat(rangeEl.max), val));
            markManualPacingEdit();
        });
    }

    linkSliderAndNumber(thresholdRange, thresholdNum, 1);
    linkSliderAndNumber(minSilenceRange, minSilenceNum, 2);
    linkSliderAndNumber(minSpeechRange, minSpeechNum, 2);
    if (prePadNum) { prePadNum.addEventListener("change", markManualPacingEdit); }
    if (postPadNum) { postPadNum.addEventListener("change", markManualPacingEdit); }
    if (minClipNum) { minClipNum.addEventListener("change", markManualPacingEdit); }
    if (pacingPresetSelect) {
        pacingPresetSelect.addEventListener("change", function () {
            applyPacingPreset(pacingPresetSelect.value, false);
        });
    }
    if (savePresetBtn) {
        savePresetBtn.addEventListener("click", saveCurrentPreset);
    }
    if (resetPresetBtn) {
        resetPresetBtn.addEventListener("click", resetCurrentPreset);
    }
    if (smartCutCheckbox) {
        smartCutCheckbox.addEventListener("change", syncSmartCutUI);
    }
    syncSmartCutUI();

    function resolveBridgeLocation() {
        if (cachedBridgeInfo && fs.existsSync(cachedBridgeInfo.bridgeScript)) {
            return cachedBridgeInfo;
        }

        var anchorDirs = [];
        var checkedPaths = [];
        var seenAnchor = {};

        function addAnchor(dirPath) {
            var norm = normalizeFsPath(dirPath);
            if (!norm || seenAnchor[norm]) {
                return;
            }
            seenAnchor[norm] = true;
            anchorDirs.push(norm);
        }

        // 1. Official CEP Extension path via CSInterface
        try {
            var extSysPath = csInterface.getSystemPath(CSInterface.SystemPath.EXTENSION);
            if (extSysPath) {
                addAnchor(extSysPath);
            }
        } catch (eExt) {}

        // 2. HTML document URL path fallback (handles --mixed-context where __dirname is undefined)
        try {
            if (window.location && window.location.pathname) {
                var htmlPath = normalizeFsPath(window.location.pathname);
                if (htmlPath) {
                    addAnchor(path.dirname(htmlPath));
                    addAnchor(path.resolve(path.dirname(htmlPath), ".."));
                }
            }
        } catch (eLoc) {}

        // 3. Node __dirname fallback if defined
        try {
            if (typeof __dirname === "string" && __dirname) {
                addAnchor(__dirname);
            }
        } catch (eDir) {}

        // 4. Standard Windows & macOS CEP extension install directories
        if (process.env.APPDATA) {
            addAnchor(path.join(process.env.APPDATA, "Adobe", "CEP", "extensions", "com.premiere.autorazor"));
        }
        if (process.platform === "darwin") {
            addAnchor(path.join(os.homedir(), "Library", "Application Support", "Adobe", "CEP", "extensions", "com.premiere.autorazor"));
            addAnchor("/Library/Application Support/Adobe/CEP/extensions/com.premiere.autorazor");
        }

        var candidateRoots = [];
        var seenRoot = {};
        function pushCandidateRoot(dirPath) {
            var norm = normalizeFsPath(dirPath);
            if (!norm || seenRoot[norm]) {
                return;
            }
            seenRoot[norm] = true;
            candidateRoots.push(norm);
        }

        for (var i = 0; i < anchorDirs.length; i++) {
            var base = anchorDirs[i];
            var searchStarts = [base];
            try {
                if (fs.existsSync(base)) {
                    var realBase = fs.realpathSync(base);
                    if (realBase && realBase !== base) {
                        searchStarts.push(realBase);
                    }
                }
            } catch (eReal) {}

            for (var s = 0; s < searchStarts.length; s++) {
                var cur = searchStarts[s];
                for (var up = 0; up < 4; up++) {
                    pushCandidateRoot(cur);
                    // Check bridge_config.json inside this directory if present
                    var cfgFile = path.join(cur, "bridge_config.json");
                    if (fs.existsSync(cfgFile)) {
                        try {
                            var cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
                            if (cfg && cfg.projectRoot) {
                                pushCandidateRoot(cfg.projectRoot);
                            }
                        } catch (eCfg) {}
                    }
                    var parentDir = path.dirname(cur);
                    if (!parentDir || parentDir === cur) {
                        break;
                    }
                    cur = parentDir;
                }
            }
        }

        // Prefer primary cep_bridge.py in project root
        for (var r = 0; r < candidateRoots.length; r++) {
            var primaryScript = path.join(candidateRoots[r], "cep_bridge.py");
            var primaryScriptC = path.join(candidateRoots[r], "cep_bridge.pyc");
            checkedPaths.push(primaryScript);
            if (fs.existsSync(primaryScript) || fs.existsSync(primaryScriptC)) {
                cachedBridgeInfo = {
                    rootDir: candidateRoots[r],
                    bridgeScript: fs.existsSync(primaryScript) ? primaryScript : primaryScriptC
                };
                return cachedBridgeInfo;
            }
        }

        // Fallback: bundled wrapper inside cep_extension/bridge/cep_bridge_fallback.py
        for (var f = 0; f < candidateRoots.length; f++) {
            var fallbackScript = path.join(candidateRoots[f], "bridge", "cep_bridge_fallback.py");
            var fallbackScriptC = path.join(candidateRoots[f], "bridge", "cep_bridge_fallback.pyc");
            checkedPaths.push(fallbackScript);
            if (fs.existsSync(fallbackScript) || fs.existsSync(fallbackScriptC)) {
                cachedBridgeInfo = {
                    rootDir: candidateRoots[f],
                    bridgeScript: fs.existsSync(fallbackScript) ? fallbackScript : fallbackScriptC
                };
                return cachedBridgeInfo;
            }
        }

        throw new Error(
            "Could not locate cep_bridge.py. Checked: " + checkedPaths.slice(0, 8).join(" | ")
        );
    }

    function resolvePythonCommand() {
        if (cachedPythonCmd) {
            return cachedPythonCmd;
        }

        if (process.platform !== "win32") {
            var unixCandidates = [
                path.join(os.homedir(), "Library", "Application Support", "CutLine", "venv", "bin", "python3"),
                "/opt/homebrew/bin/python3",
                "/usr/local/bin/python3",
                "/Library/Frameworks/Python.framework/Versions/3.13/bin/python3",
                "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3",
                "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3",
                "/usr/bin/python3"
            ];
            for (var u = 0; u < unixCandidates.length; u++) {
                if (fs.existsSync(unixCandidates[u])) {
                    cachedPythonCmd = { exe: unixCandidates[u], prefixArgs: [] };
                    return cachedPythonCmd;
                }
            }
            cachedPythonCmd = { exe: "python3", prefixArgs: [] };
            return cachedPythonCmd;
        }

        // the interpreter the installer put the components into
        try {
            var saved = fs.readFileSync(path.join(resolveBridgeLocation().rootDir, "python_path.txt"), "utf8").replace(/^\uFEFF/, "").trim();
            if (saved && fs.existsSync(saved)) {
                cachedPythonCmd = { exe: saved, prefixArgs: [] };
                return cachedPythonCmd;
            }
        } catch (eSaved) {}

        var localAppData = process.env.LOCALAPPDATA || "";
        var pyCandidates = [
            path.join(localAppData, "Programs", "Python", "Python312", "python.exe"),
            path.join(localAppData, "Programs", "Python", "Python311", "python.exe"),
            path.join(localAppData, "Programs", "Python", "Python313", "python.exe"),
            path.join(localAppData, "Programs", "Python", "Python310", "python.exe"),
            "C:\\Program Files\\Python312\\python.exe",
            "C:\\Program Files\\Python311\\python.exe",
            "C:\\Program Files\\Python313\\python.exe",
            "C:\\Program Files\\Python310\\python.exe",
            "C:\\Python312\\python.exe",
            "C:\\Python313\\python.exe"
        ];

        for (var i = 0; i < pyCandidates.length; i++) {
            if (pyCandidates[i] && fs.existsSync(pyCandidates[i])) {
                cachedPythonCmd = { exe: pyCandidates[i], prefixArgs: [] };
                return cachedPythonCmd;
            }
        }

        if (fs.existsSync("C:\\Windows\\py.exe")) {
            cachedPythonCmd = { exe: "C:\\Windows\\py.exe", prefixArgs: ["-3"] };
            return cachedPythonCmd;
        }

        cachedPythonCmd = { exe: "python", prefixArgs: [] };
        return cachedPythonCmd;
    }

    function killProcessTree(child) {
        if (!child) { return; }
        try {
            if (process.platform === "win32" && child.pid) {
                childProcess.spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
            }
        } catch (eTk) {}
        // macOS: the child leads its own group, so this also stops its ffmpeg
        try {
            if (process.platform !== "win32" && child.pid) { process.kill(-child.pid, "SIGTERM"); }
        } catch (eGroup) {}
        try { child.kill(); } catch (eKill) {}
    }

    function unlinkTempFilesSafe(files) {
        if (!files || !files.length) { return; }
        function sweep() {
            for (var i = 0; i < files.length; i++) {
                var f = files[i];
                if (f && fs.existsSync(f)) {
                    try { fs.unlinkSync(f); } catch (eU) {}
                }
            }
        }
        sweep();
        setTimeout(sweep, 180);
    }

    function runPythonBridge(args, onProgress, runHandle) {
        return new Promise(function (resolve, reject) {
            if (runHandle && runHandle.cancelled) {
                reject({ isCancelled: true });
                return;
            }
            var bridgeInfo;
            try {
                bridgeInfo = resolveBridgeLocation();
            } catch (err) {
                reject(err);
                return;
            }
            var rootDir = bridgeInfo.rootDir;
            var bridgeScript = bridgeInfo.bridgeScript;
            var pyCmd = resolvePythonCommand();
            var fullArgs = pyCmd.prefixArgs.concat([bridgeScript]).concat(args);

            var child, outBuf = "", errTail = "", settled = false;
            var idleTimer = null;
            function done(err, val) {
                if (settled) { return; }
                settled = true;
                clearTimeout(idleTimer);
                if (runHandle) { runHandle.kill = null; }
                if (err) { reject(err); } else { resolve(val); }
            }
            function resetIdle() {
                clearTimeout(idleTimer);
                idleTimer = setTimeout(function () {
                    killProcessTree(child);
                    done(new Error("Analysis timed out after 120s of inactivity. Last: " + (errTail || "(none)")));
                }, 120000);
            }
            try {
                child = childProcess.spawn(pyCmd.exe, fullArgs, { cwd: rootDir, windowsHide: true, detached: process.platform !== "win32" });
            } catch (eSpawn) {
                reject(new Error("Cannot start analysis process: " + eSpawn.message));
                return;
            }
            if (runHandle) {
                runHandle.kill = function () {
                    killProcessTree(child);
                    done({ isCancelled: true });
                };
            }
            resetIdle();
            child.on("error", function (e) {
                if (runHandle && runHandle.cancelled) { done({ isCancelled: true }); return; }
                done(new Error(e.message));
            });
            // setEncoding keeps an Arabic letter whole when it is split between two chunks
            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");
            var errRest = "";
            child.stdout.on("data", function (d) { outBuf += d; resetIdle(); });
            child.stderr.on("data", function (d) {
                resetIdle();
                var lines = (errRest + d).split(/\r?\n/);
                errRest = lines.pop();
                for (var idx = 0; idx < lines.length; idx++) {
                    var ln = lines[idx].trim();
                    if (!ln) { continue; }
                    errTail = ln;
                    if (onProgress && ln.indexOf("PROGRESS: ") === 0) {
                        onProgress(ln.substring(10));
                    }
                }
            });
            child.on("close", function (code) {
                if (errRest.trim()) { errTail = errRest.trim(); }
                if (runHandle && runHandle.cancelled) {
                    done({ isCancelled: true });
                    return;
                }
                var txt = outBuf.trim();
                if (txt) {
                    try {
                        done(null, JSON.parse(txt));
                        return;
                    } catch (eJson) {}
                }
                done(new Error("Analysis process exited (code " + code + "): " + (errTail || txt.substring(0, 180))));
            });
        });
    }

    function evalHost(expr) {
        return new Promise(function (resolve, reject) {
            csInterface.evalScript(expr, function (result) {
                if (!result || result === "EvalScript error.") {
                    reject(new Error("ExtendScript call failed."));
                    return;
                }
                if (typeof result === "string" && result.indexOf("EvalScript error:") === 0) {
                    reject(new Error(result));
                    return;
                }
                try {
                    resolve(JSON.parse(result));
                } catch (e) {
                    reject(new Error("Unexpected host response: " + result));
                }
            });
        });
    }

    function setStatusI18n(key, vars, kind) {
        lastRazorState.statusKey = key;
        lastRazorState.statusVars = vars || null;
        lastRazorState.statusKind = kind || "";
        lastRazorState.rawStatus = "";
        setStatus(t(key, vars), kind);
    }

    function setPillI18n(key, vars) {
        lastRazorState.pillKey = key;
        lastRazorState.pillVars = vars || null;
        summaryPill.textContent = t(key, vars);
    }

    function renderRazorSummary() {
        if (!razorSummaryCards) { return; }
        if (!lastRazorSummary) {
            razorSummaryCards.hidden = true;
            razorSummaryCards.innerHTML = "";
            return;
        }
        razorSummaryCards.innerHTML = "";
        var items = [
            { label: t("statSegments"), val: String(lastRazorSummary.segCount) },
            { label: t("statTrimmed"), val: lastRazorSummary.silenceSec.toFixed(1) + "s" },
            { label: t("statKept"), val: lastRazorSummary.keptSec.toFixed(1) + "s" }
        ];
        for (var i = 0; i < items.length; i++) {
            var card = document.createElement("div");
            card.className = "summary-stat-card";
            var lb = document.createElement("span");
            lb.className = "summary-stat-label";
            lb.textContent = items[i].label;
            var vl = document.createElement("span");
            vl.className = "summary-stat-val";
            vl.setAttribute("dir", "ltr");
            vl.textContent = items[i].val;
            card.appendChild(lb);
            card.appendChild(vl);
            razorSummaryCards.appendChild(card);
        }
        razorSummaryCards.hidden = false;
    }

    function syncAudioTrackSelect(tracks) {
        if (!audioTrackSelect) { return; }
        var prevVal = audioTrackSelect.value || "all";
        audioTrackSelect.innerHTML = "";
        var allOpt = document.createElement("option");
        allOpt.value = "all";
        allOpt.textContent = t("audioTrackAll");
        audioTrackSelect.appendChild(allOpt);
        var hasPrev = (prevVal === "all");
        if (Array.isArray(tracks)) {
            for (var i = 0; i < tracks.length; i++) {
                var trk = tracks[i];
                var opt = document.createElement("option");
                opt.value = String(trk.index);
                var flags = [];
                if (trk.locked) { flags.push("🔒"); }
                if (trk.muted) { flags.push("🔇"); }
                var lbl = "A" + (trk.index + 1) + (trk.name && trk.name !== ("Audio " + (trk.index + 1)) ? (" · " + trk.name) : "");
                if (typeof trk.clipCount === "number") { lbl += " (" + trk.clipCount + ")"; }
                if (flags.length) { lbl += " " + flags.join(""); }
                opt.textContent = lbl;
                if (opt.value === prevVal) { hasPrev = true; }
                audioTrackSelect.appendChild(opt);
            }
        }
        audioTrackSelect.value = hasPrev ? prevVal : "all";
    }

    function getSelectedAudioTrack() {
        return (audioTrackSelect && audioTrackSelect.value) ? audioTrackSelect.value : "all";
    }

    function renderSeqState() {
        if (lastSeqState.state === "no_seq") {
            seqNameEl.textContent = t("noActiveSeq");
            inOutLabelEl.textContent = "—";
            syncAudioTrackSelect([]);
        } else if (lastSeqState.state === "disconnected") {
            seqNameEl.textContent = t("premiereDisconnected");
            inOutLabelEl.textContent = "—";
            syncAudioTrackSelect([]);
        } else if (lastSeqState.state === "ok" && lastSeqState.ctx) {
            var c = lastSeqState.ctx;
            seqNameEl.textContent = c.sequenceName;
            if (c.hasInOut) {
                inOutLabelEl.textContent = formatTime(c.inPoint) + " → " + formatTime(c.outPoint);
            } else {
                inOutLabelEl.textContent = t("notSetFull", { dur: formatTime(c.sequenceDuration) });
            }
            inOutLabelEl.title = c.inOutDebug || "";
            if (Array.isArray(c.audioTracks)) {
                syncAudioTrackSelect(c.audioTracks);
            }
        }
    }

    function applyLang(lang, skipSave) {
        currentLang = lang === "ar" ? "ar" : "en";
        document.documentElement.lang = currentLang;
        document.documentElement.dir = currentLang === "ar" ? "rtl" : "ltr";
        if (langToggleBtn) {
            langToggleBtn.textContent = currentLang === "ar" ? "EN" : "عربي";
        }

        var nodes = document.querySelectorAll("[data-i18n]");
        for (var i = 0; i < nodes.length; i++) {
            var key = nodes[i].getAttribute("data-i18n");
            if (key) { nodes[i].textContent = t(key); }
        }
        var titled = document.querySelectorAll("[data-i18n-title]");
        for (var j = 0; j < titled.length; j++) {
            var tKey = titled[j].getAttribute("data-i18n-title");
            if (tKey) { titled[j].setAttribute("title", t(tKey)); }
        }
        var phs = document.querySelectorAll("[data-i18n-placeholder]");
        for (var p = 0; p < phs.length; p++) {
            var pKey = phs[p].getAttribute("data-i18n-placeholder");
            if (pKey) { phs[p].setAttribute("placeholder", t(pKey)); }
        }

        renderSeqState();
        renderRazorSummary();
        if (lastRazorState.pillKey) {
            summaryPill.textContent = t(lastRazorState.pillKey, lastRazorState.pillVars);
        }
        if (!lastRazorState.rawStatus && lastRazorState.statusKey) {
            setStatus(t(lastRazorState.statusKey, lastRazorState.statusVars), lastRazorState.statusKind);
        }

        if (!skipSave) {
            safeSetStorage(LANG_STORAGE_KEY, currentLang);
        }
        for (var fnIdx = 0; fnIdx < langListeners.length; fnIdx++) {
            try { langListeners[fnIdx](currentLang); } catch (eListener) {}
        }
    }

    function refreshSequenceInfo() {
        var scope = getSelectedScope();
        var trkFilter = getSelectedAudioTrack();
        return evalHost("AutoRazorHost.inspectSequenceContext(" + JSON.stringify(scope) + "," + JSON.stringify(trkFilter) + ")")
            .then(function (ctx) {
                if (!ctx.ok) {
                    lastSeqState = { state: "no_seq", ctx: null };
                    renderSeqState();
                    return ctx;
                }
                lastSeqState = { state: "ok", ctx: ctx };
                renderSeqState();
                return ctx;
            })
            .catch(function () {
                lastSeqState = { state: "disconnected", ctx: null };
                renderSeqState();
                return null;
            });
    }

    function formatElapsedSec(ms) {
        var sTotal = Math.max(0, Math.floor(ms / 1000));
        var m = Math.floor(sTotal / 60);
        var s = sTotal % 60;
        return (m < 10 ? "0" + m : String(m)) + ":" + (s < 10 ? "0" + s : String(s));
    }

    function localizeRazorProgress(raw) {
        if (!raw || currentLang !== "ar") { return raw; }
        var m;
        if ((m = /^Smart Cut: exporting temp WAV/.exec(raw))) {
            return "القص الذكي: جاري استخراج الصوت المؤقت...";
        }
        if ((m = /^Smart Cut: loading (\S+) on (\S+)/.exec(raw))) {
            return "القص الذكي: جاري تحميل " + m[1] + " على " + m[2] + "...";
        }
        if ((m = /^Smart Cut: analyzed speech up to ([\d.]+)s \((\d+) words\)/.exec(raw))) {
            return "القص الذكي: تم تحليل الكلام حتى " + m[1] + "ث (" + m[2] + " كلمة)";
        }
        if (raw.indexOf("Smart Cut: CUDA fallback") === 0) {
            return "القص الذكي: التحويل التلقائي للعمل على المعالج CPU...";
        }
        return raw;
    }

    function runAutoRazor() {
        var scope = getSelectedScope();
        var trkFilter = getSelectedAudioTrack();
        var cutMode = getSelectedCutMode();
        var thresholdDb = parseNumOr(thresholdNum.value, -33.0);
        var minSilence = Math.max(0.05, parseNumOr(minSilenceNum.value, 0.25));
        var minSpeech = Math.max(0, parseNumOr(minSpeechNum.value, 0.22));
        var prePad = Math.max(0, parseNumOr(prePadNum ? prePadNum.value : "0.00", 0));
        var postPad = Math.max(0, parseNumOr(postPadNum ? postPadNum.value : "0.12", 0));
        var minClip = Math.max(0, parseNumOr(minClipNum ? minClipNum.value : "0", 0));
        var capModelSel = document.getElementById("capModel");
        var smartModel = (capModelSel && capModelSel.value) ? capModelSel.value : "large-v3-turbo";
        var disableSilentClips = cutMode === "cut_only" && Boolean(disableCheckbox.checked);
        var smartCut = Boolean(smartCutCheckbox && smartCutCheckbox.checked);
        var trimStutters = smartCut && Boolean(trimStuttersCheckbox && trimStuttersCheckbox.checked);
        var removeRetakes = smartCut && Boolean(removeRetakesCheckbox && removeRetakesCheckbox.checked);

        runBtn.disabled = true;
        setButtonLoading(runBtn, true);
        if (cancelRazorBtn) { cancelRazorBtn.hidden = false; }
        lastRazorSummary = null;
        renderRazorSummary();

        var reqTmpFile = null;
        var smartTmpWav = null;
        var inspectedCtx = null;
        var runStartMs = Date.now();
        var liveBodyMsg = t("inspectingSeq");
        var runTimerId = null;
        var runHandle = { cancelled: false, kill: null };

        activeRazorCancel = function () {
            runHandle.cancelled = true;
            if (runHandle.kill) { runHandle.kill(); }
        };

        function stopRunTimer() {
            if (runTimerId !== null) {
                clearInterval(runTimerId);
                runTimerId = null;
            }
        }
        function tickRunTimer() {
            var el = formatElapsedSec(Date.now() - runStartMs);
            summaryPill.textContent = t("runningTimer", { t: el });
            setStatus("[" + el + "] " + liveBodyMsg, "");
        }
        runTimerId = setInterval(tickRunTimer, 500);
        tickRunTimer();

        function cleanupRazorRun() {
            stopRunTimer();
            activeRazorCancel = null;
            runBtn.disabled = false;
            setButtonLoading(runBtn, false);
            if (cancelRazorBtn) { cancelRazorBtn.hidden = true; }
            unlinkTempFilesSafe([reqTmpFile, smartTmpWav]);
        }

        evalHost("AutoRazorHost.inspectSequenceContext(" + JSON.stringify(scope) + "," + JSON.stringify(trkFilter) + ")")
            .then(function (ctx) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                inspectedCtx = ctx;
                if (!ctx.ok) {
                    throw new Error(ctx.error || "Could not inspect sequence.");
                }
                lastSeqState = { state: "ok", ctx: ctx };
                renderSeqState();

                if (!ctx.slices || ctx.slices.length === 0) {
                    throw new Error(ctx.warning || "No clips found on unlocked tracks in the selected range.");
                }

                var rangeText = formatTime(ctx.rangeStart) + " → " + formatTime(ctx.rangeEnd);
                liveBodyMsg = t(smartCut ? "analyzingSmart" : "analyzingAudio", { range: rangeText });
                tickRunTimer();

                var runTag = String(Date.now());
                var tempDir = resolveNonCTempDir(ctx.projectDir || "", ctx.slices);
                reqTmpFile = path.join(tempDir, "_autorazor_req_" + runTag + ".json");
                smartTmpWav = smartCut ? path.join(tempDir, "_autorazor_smart_" + runTag + ".wav") : "";
                var bridgePayload = {
                    rangeStart: ctx.rangeStart,
                    rangeEnd: ctx.rangeEnd,
                    thresholdDb: thresholdDb,
                    ignoreBelowDb: (window.CutLineLevels ? window.CutLineLevels.getPayload().ignoreBelowDb : null),
                    voiceDb: (window.CutLineLevels ? window.CutLineLevels.getPayload().voiceDb : null),
                    voiceSampled: (window.CutLineLevels ? window.CutLineLevels.getPayload().voiceSampled : false),
                    wantEnvelope: Boolean(window.CutLinePreview && window.CutLinePreview.isEnabled()),
                    minSilenceDuration: minSilence,
                    minSpeechDuration: minSpeech,
                    padding: prePad,
                    prePadding: prePad,
                    postPadding: postPad,
                    minClipDuration: minClip,
                    smartCut: smartCut,
                    smartModel: smartModel,
                    trimStutters: trimStutters,
                    removeRetakes: removeRetakes,
                    tempWavPath: smartTmpWav,
                    projectDir: ctx.projectDir || "",
                    slices: ctx.slices
                };
                fs.writeFileSync(reqTmpFile, JSON.stringify(bridgePayload), "utf8");
                return runPythonBridge(["--request-file", reqTmpFile], function (progLine) {
                    liveBodyMsg = localizeRazorProgress(progLine);
                    tickRunTimer();
                }, runHandle);
            })
            .then(function (analysis) {
                if (runHandle.cancelled) { throw { isCancelled: true }; }
                if (!analysis.ok) {
                    throw new Error(analysis.error || "Audio analysis failed.");
                }
                var segList = analysis.silenceSegments || [];
                lastRazorSummary = {
                    segCount: segList.length,
                    silenceSec: Number(analysis.silenceDuration || 0),
                    keptSec: Number(analysis.keptDuration || 0)
                };
                renderRazorSummary();

                if (segList.length === 0) {
                    stopRunTimer();
                    var rTxt = formatTime(inspectedCtx.rangeStart) + " → " + formatTime(inspectedCtx.rangeEnd);
                    setPillI18n("segCount", { n: 0 });
                    setStatusI18n("noSilenceFound", { range: rTxt }, "ok");
                    return null;
                }

                var gate;
                if (window.CutLinePreview && window.CutLinePreview.isEnabled() && !runHandle.cancelled) {
                    stopRunTimer();
                    activeRazorCancel = function () {
                        runHandle.cancelled = true;
                        if (runHandle.kill) { runHandle.kill(); }
                        window.CutLinePreview.cancel();
                    };
                    setStatus(window.CutLinePreview.waitingText(), "");
                    gate = window.CutLinePreview.show({
                        envelope: analysis.envelope || [],
                        rangeStart: inspectedCtx.rangeStart,
                        rangeEnd: inspectedCtx.rangeEnd,
                        segments: segList,
                        cutMode: cutMode
                    });
                } else {
                    gate = Promise.resolve(segList);
                }
                return gate.then(function (finalSegs) {
                    if (!finalSegs || runHandle.cancelled) { throw { isCancelled: true }; }
                    segList = finalSegs;
                    if (segList.length === 0) {
                        setPillI18n("segCount", { n: 0 });
                        setStatus(window.CutLinePreview ? window.CutLinePreview.noneText() : "No cuts selected.", "ok");
                        return null;
                    }
                    if (runTimerId === null) { runTimerId = setInterval(tickRunTimer, 500); }
                    liveBodyMsg = t(
                        cutMode === "ripple" ? "applyingRipple" : "applyingRazor",
                        { n: segList.length }
                    );
                    tickRunTimer();

                    var hostPayload = {
                        rangeStart: inspectedCtx.rangeStart,
                        rangeEnd: inspectedCtx.rangeEnd,
                        cutMode: cutMode,
                        disableSilentClips: disableSilentClips,
                        segments: segList
                    };
                    var callExpr = "AutoRazorHost.applyAutoRazorCuts(" + JSON.stringify(JSON.stringify(hostPayload)) + ")";
                    return evalHost(callExpr).then(function (applyRes) {
                        return { analysis: analysis, applyRes: applyRes };
                    });
                });
            })
            .then(function (combined) {
                stopRunTimer();
                if (!combined) {
                    return;
                }
                var applyRes = combined.applyRes;
                var analysis = combined.analysis;
                if (!applyRes.ok) {
                    throw new Error(applyRes.error || "Failed to apply razor cuts.");
                }

                var rangeStr = formatTime(inspectedCtx.rangeStart) + " → " + formatTime(inspectedCtx.rangeEnd);
                var scopeNote = inspectedCtx.effectiveScope === "inout"
                    ? t("scopeInOutShort", { range: rangeStr })
                    : (inspectedCtx.usedFallbackFull ? t("scopeFullFallback") : t("scopeFull"));

                var smartNote = "";
                if (analysis.smartInfo) {
                    var si = analysis.smartInfo;
                    smartNote = currentLang === "ar"
                        ? " | ذكي (تلعثم: " + si.stuttersRemoved + "، إعادات: " + si.retakesRemoved + ")"
                        : " | Smart (stutters: " + si.stuttersRemoved + ", retakes: " + si.retakesRemoved + ")";
                }

                setPillI18n("trackCutsCount", { n: applyRes.trackCutsApplied });
                if (cutMode === "ripple") {
                    var rippleStatusKind = applyRes.rippleWarning ? "warn" : "ok";
                    var extraWarn = applyRes.rippleWarning ? (" ⚠ " + applyRes.rippleWarning) : "";
                    if (extraWarn) {
                        lastRazorState.rawStatus = t("doneRipple", {
                            scope: scopeNote,
                            tc: applyRes.trackCutsApplied,
                            rm: applyRes.clipsRemoved,
                            smart: smartNote
                        }) + extraWarn;
                        setStatus(lastRazorState.rawStatus, rippleStatusKind);
                    } else {
                        setStatusI18n("doneRipple", {
                            scope: scopeNote,
                            tc: applyRes.trackCutsApplied,
                            rm: applyRes.clipsRemoved,
                            smart: smartNote
                        }, rippleStatusKind);
                    }
                } else {
                    setStatusI18n("doneRazor", {
                        scope: scopeNote,
                        pts: applyRes.razorPointsApplied,
                        tc: applyRes.trackCutsApplied,
                        smart: smartNote
                    }, "ok");
                    if (applyRes.rippleWarning) {
                        lastRazorState.rawStatus = t("doneRazor", {
                            scope: scopeNote,
                            pts: applyRes.razorPointsApplied,
                            tc: applyRes.trackCutsApplied,
                            smart: smartNote
                        }) + " ⚠ " + applyRes.rippleWarning;
                        setStatus(lastRazorState.rawStatus, "warn");
                    }
                }
            })
            .catch(function (err) {
                stopRunTimer();
                if ((err && err.isCancelled) || runHandle.cancelled) {
                    lastRazorSummary = null;
                    renderRazorSummary();
                    setPillI18n("cancelledPill");
                    setStatusI18n("cancelledMsg", null, "warn");
                    return;
                }
                setPillI18n("error");
                lastRazorState.rawStatus = sanitizeSecretLeak(err.message || String(err));
                recordError("Auto-Razor", lastRazorState.rawStatus);
                setStatus(lastRazorState.rawStatus, "err");
            })
            .then(cleanupRazorRun, cleanupRazorRun);
    }

    function maybeAutoRefresh() {
        var now = Date.now();
        if ((now - lastAutoRefreshMs) < 2000) {
            return;
        }
        lastAutoRefreshMs = now;
        refreshSequenceInfo();
    }

    var tabSlideIndicator = document.getElementById("tabSlideIndicator");
    var dataDirInput = document.getElementById("aiDataDirInput");
    var dataDirBrowseBtn = document.getElementById("aiDataDirBrowseBtn");
    var dataDirSaveBtn = document.getElementById("aiSettingsSaveBtn");
    var dataDirMsgEl = document.getElementById("aiSettingsMsg");
    var currentViewId = "tabRazor";

    function loadStorageSettingsUI() {
        if (!dataDirInput) { return; }
        dataDirInput.value = safeGetStorage(DATA_DIR_STORAGE) || "";
        var defPh = process.platform === "darwin" ? "~/Library/Application Support/CutLine" : "D:\\CutLine_Data";
        dataDirInput.placeholder = getDataDir() || defPh;
    }

    function saveStorageSettingsUI() {
        if (!dataDirInput) { return; }
        var dd = dataDirInput.value.trim();
        setDataDir(dd);
        var defPh = process.platform === "darwin" ? "~/Library/Application Support/CutLine" : "D:\\CutLine_Data";
        dataDirInput.placeholder = getDataDir() || defPh;
        refreshGeminiUI();
        if (dataDirMsgEl) {
            dataDirMsgEl.textContent = t("aiSavedMsg");
            setTimeout(function () { dataDirMsgEl.textContent = ""; }, 2200);
        }
    }

    function syncTabIndicator() {
        if (!tabSlideIndicator || !mainTabsNav || mainTabsNav.hidden) { return; }
        var activeBtn = null;
        for (var i = 0; i < tabBtns.length; i++) {
            if (tabBtns[i].classList.contains("active") && tabBtns[i].style.display !== "none" && !tabBtns[i].hidden) {
                activeBtn = tabBtns[i];
                break;
            }
        }
        if (!activeBtn) {
            tabSlideIndicator.style.opacity = "0";
            return;
        }
        tabSlideIndicator.style.opacity = "1";
        tabSlideIndicator.style.width = activeBtn.offsetWidth + "px";
        tabSlideIndicator.style.transform = "translateX(" + activeBtn.offsetLeft + "px)";
    }

    function closeAiPopover() {
        if (aiSupervisorPopover) { aiSupervisorPopover.hidden = true; }
        if (aiConfigBtn) { aiConfigBtn.classList.remove("active"); }
    }

    function toggleAiPopover() {
        if (!aiSupervisorPopover) { return; }
        var opening = aiSupervisorPopover.hidden;
        if (opening) {
            refreshGeminiUI();
            var panes = document.getElementsByClassName("tab-pane");
            for (var i = 0; i < panes.length; i++) { panes[i].hidden = true; }
            if (mainTabsNav) { mainTabsNav.hidden = true; }
            if (homeBtn) { homeBtn.classList.remove("active"); }
            if (settingsBtn) { settingsBtn.classList.remove("active"); }
            aiSupervisorPopover.hidden = false;
            if (aiConfigBtn) { aiConfigBtn.classList.add("active"); }
        } else {
            showView(currentViewId);
        }
    }

    function refreshSystemDiagnostics() {
        if (diagFfmpegBadge) { diagFfmpegBadge.textContent = "…"; diagFfmpegBadge.className = "pill"; }
        if (diagWhisperBadge) { diagWhisperBadge.textContent = "…"; diagWhisperBadge.className = "pill"; }
        return runPythonBridge(["--check"], null, null)
            .then(function (chk) {
                lastDiagCheck = chk || null;
                if (diagFfmpegBadge) {
                    if (chk && chk.ffmpegReady) {
                        diagFfmpegBadge.textContent = t("diagReadyTag");
                        diagFfmpegBadge.className = "pill ai-badge-free";
                        diagFfmpegBadge.title = chk.ffmpegPath || "";
                    } else {
                        diagFfmpegBadge.textContent = t("diagMissingTag");
                        diagFfmpegBadge.className = "pill ai-badge-paid";
                    }
                }
                if (diagWhisperBadge) {
                    if (chk && chk.whisperReady) {
                        var modeTag = String(chk.device || "cpu").toUpperCase() + " " + String(chk.computeType || "int8");
                        diagWhisperBadge.textContent = modeTag;
                        diagWhisperBadge.className = "pill ai-badge-free";
                        diagWhisperBadge.title = "Python " + (chk.pythonVersion || "") + " · " + (chk.pythonExecutable || "");
                    } else if (chk && chk.pythonVersion) {
                        diagWhisperBadge.textContent = "Py " + chk.pythonVersion + " (No Whisper)";
                        diagWhisperBadge.className = "pill ai-badge-paid";
                    } else {
                        diagWhisperBadge.textContent = t("diagMissingTag");
                        diagWhisperBadge.className = "pill ai-badge-paid";
                    }
                }
                return chk;
            })
            .catch(function (err) {
                lastDiagCheck = { ok: false, error: sanitizeSecretLeak(err.message || String(err)) };
                if (diagFfmpegBadge) { diagFfmpegBadge.textContent = t("diagMissingTag"); diagFfmpegBadge.className = "pill ai-badge-paid"; }
                if (diagWhisperBadge) { diagWhisperBadge.textContent = t("diagMissingTag"); diagWhisperBadge.className = "pill ai-badge-paid"; }
                return null;
            });
    }

    function copyTextFallback(text) {
        try {
            var ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.left = "-9999px";
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
        } catch (eCp) {}
        try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                navigator.clipboard.writeText(text).catch(function () {});
            }
        } catch (eNavCp) {}
    }

    function copyDiagnosticsReport() {
        if (copyDiagnosticsBtn) { copyDiagnosticsBtn.disabled = true; }
        Promise.all([
            lastDiagCheck ? Promise.resolve(lastDiagCheck) : refreshSystemDiagnostics(),
            evalHost("AutoRazorHost.getHostInfo()").catch(function () { return null; })
        ]).then(function (arr) {
            var chk = arr[0] || {};
            var hInfo = arr[1] || {};
            var sup = getAiSupervisorConfig();
            var sec = getExternalSecrets();
            var extDir = "";
            try { extDir = csInterface.getSystemPath(CSInterface.SystemPath.EXTENSION) || ""; } catch (eEx) {}
            var verEl = document.getElementById("appVersionLabel");
            var report = {
                cutlineVersion: verEl ? verEl.textContent : "v2.3.0",
                timestamp: new Date().toISOString(),
                os: {
                    platform: os.platform(),
                    release: os.release(),
                    arch: os.arch()
                },
                host: {
                    appId: (hInfo && hInfo.host) || hostAppId,
                    appVersion: (hInfo && hInfo.appVersion) || (hostEnvInfo && hostEnvInfo.appVersion) || "unknown",
                    activeTarget: Boolean(hInfo && hInfo.hasTarget)
                },
                compute: {
                    whisperReady: Boolean(chk.whisperReady),
                    device: chk.device || "unknown",
                    computeType: chk.computeType || "unknown",
                    beamSize: chk.beamSize || 3
                },
                paths: {
                    python: chk.pythonExecutable || resolvePythonCommand().exe,
                    pythonVersion: chk.pythonVersion || "unknown",
                    ffmpegReady: Boolean(chk.ffmpegReady),
                    ffmpeg: chk.ffmpegPath || "",
                    dataDir: getDataDir() || "",
                    extensionDir: normalizeFsPath(extDir)
                },
                aiProviders: {
                    supervisorMode: sup.provider,
                    geminiConfigured: Boolean(sup.geminiKey),
                    geminiModel: sup.geminiModel,
                    groqConfigured: Boolean(sup.groqKey),
                    groqModel: sup.groqModel
                },
                activated: Boolean(getDataDir() && fs.existsSync(path.join(getDataDir(), "activation.json"))),
                lastError: lastErrorEntry || "None"
            };
            copyTextFallback(JSON.stringify(report, null, 2));
            if (diagCopyMsg) {
                diagCopyMsg.hidden = false;
                diagCopyMsg.textContent = t("diagCopiedMsg");
                setTimeout(function () { diagCopyMsg.hidden = true; }, 2600);
            }
        }).then(function () {
            if (copyDiagnosticsBtn) { copyDiagnosticsBtn.disabled = false; }
        }, function () {
            if (copyDiagnosticsBtn) { copyDiagnosticsBtn.disabled = false; }
        });
    }

    function showView(viewId) {
        if (viewId === "tabAI") { viewId = lastActiveMainTab || "tabCaptions"; }
        currentViewId = viewId;
        closeAiPopover();
        var isSettings = (viewId === "tabSettings");
        if (!isSettings &&
            (viewId === "tabRazor" || viewId === "tabCaptions" || viewId === "tabSound" || viewId === "tabAnimation" || viewId === "tabBrands")) {
            lastActiveMainTab = viewId;
        }
        var panes = document.getElementsByClassName("tab-pane");
        for (var i = 0; i < panes.length; i++) {
            panes[i].hidden = panes[i].id !== viewId;
        }
        if (mainTabsNav) {
            mainTabsNav.hidden = isSettings;
        }
        if (homeBtn) {
            if (!isSettings) { homeBtn.classList.add("active"); }
            else { homeBtn.classList.remove("active"); }
        }
        if (settingsBtn) {
            if (isSettings) {
                settingsBtn.classList.add("active");
                loadStorageSettingsUI();
                refreshSystemDiagnostics();
            } else {
                settingsBtn.classList.remove("active");
            }
        }
        if (!isSettings) {
            for (var b = 0; b < tabBtns.length; b++) {
                if (tabBtns[b].getAttribute("data-tab") === viewId) {
                    tabBtns[b].classList.add("active");
                } else {
                    tabBtns[b].classList.remove("active");
                }
            }
            window.requestAnimationFrame(syncTabIndicator);
        }
    }

    function setButtonLoading(btn, isLoading) {
        if (!btn) { return; }
        if (isLoading) { btn.classList.add("is-loading"); }
        else { btn.classList.remove("is-loading"); }
    }

    function pickFolder(titleText, initialDir) {
        return new Promise(function (resolve) {
            try {
                if (window.cep && window.cep.fs && typeof window.cep.fs.showOpenDialogEx === "function") {
                    var dlg = window.cep.fs.showOpenDialogEx(false, true, titleText || "Select Folder", initialDir || "");
                    if (dlg && dlg.data && dlg.data.length && dlg.data[0]) {
                        resolve(normalizeFsPath(dlg.data[0]));
                        return;
                    }
                    if (dlg && dlg.err === 0) {
                        resolve("");
                        return;
                    }
                }
            } catch (eCepDlg) {}
            evalHost("AutoRazorHost.pickFolderDialog(" + JSON.stringify(titleText || "Select Folder") + ")")
                .then(function (res) {
                    resolve((res && res.ok && res.path) ? normalizeFsPath(res.path) : "");
                })
                .catch(function () { resolve(""); });
        });
    }

    for (var tbi = 0; tbi < tabBtns.length; tbi++) {
        tabBtns[tbi].addEventListener("click", function () {
            showView(this.getAttribute("data-tab"));
        });
    }
    if (dataDirSaveBtn) {
        dataDirSaveBtn.addEventListener("click", saveStorageSettingsUI);
    }
    if (dataDirBrowseBtn) {
        dataDirBrowseBtn.addEventListener("click", function () {
            pickFolder(t("browseDataTitle"), (dataDirInput && dataDirInput.value) || getDataDir())
                .then(function (picked) {
                    if (picked && dataDirInput) {
                        dataDirInput.value = picked;
                        saveStorageSettingsUI();
                    }
                });
        });
    }
    loadStorageSettingsUI();
    window.addEventListener("resize", syncTabIndicator);
    if (homeBtn) {
        homeBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            showView(lastActiveMainTab);
        });
    }
    if (settingsBtn) {
        settingsBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            var setPane = document.getElementById("tabSettings");
            if (setPane && setPane.hidden) {
                showView("tabSettings");
            } else {
                showView(lastActiveMainTab);
            }
        });
    }
    if (settingsBackBtn) {
        settingsBackBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            showView(lastActiveMainTab);
        });
    }

    // Clean AI Supervisor header popover handlers (Gemini + Groq + Auto failover)
    function saveAiSupervisorFromInputs() {
        saveExternalSecrets({
            supervisorProvider: getAiSupRadioVal(),
            geminiKey: geminiApiKeyInput ? geminiApiKeyInput.value.trim() : undefined,
            geminiModel: geminiModelSelect ? geminiModelSelect.value : undefined,
            groqKey: groqApiKeyInput ? groqApiKeyInput.value.trim() : undefined,
            groqModel: groqModelSelect ? groqModelSelect.value : undefined
        });
        refreshGeminiUI();
    }

    if (aiConfigBtn) {
        aiConfigBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            toggleAiPopover();
        });
    }
    if (aiPopCloseBtn) {
        aiPopCloseBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            showView(currentViewId);
        });
    }
    if (aiSupervisorPopover) {
        aiSupervisorPopover.addEventListener("click", function (ev) {
            ev.stopPropagation();
        });
    }

    var aiSupRadios = document.getElementsByName("aiSupProvider");
    for (var asr = 0; asr < aiSupRadios.length; asr++) {
        aiSupRadios[asr].addEventListener("change", function () {
            saveExternalSecrets({ supervisorProvider: getAiSupRadioVal() });
            refreshGeminiUI();
        });
    }
    if (aiSupSaveBtn) {
        aiSupSaveBtn.addEventListener("click", saveAiSupervisorFromInputs);
    }
    // CEP only hands keys (` = maximize panel, space, ...) to Premiere while no dropdown/field is focused,
    // so give the focus back as soon as a non-text control has been used.
    (function releaseKeysToHost() {
        function isText(el) { return el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|number|password|email|search)$/.test(el.type)); }
        document.addEventListener("change", function (ev) {
            if (ev.target && ev.target.blur && !isText(ev.target)) { ev.target.blur(); }
        });
        document.addEventListener("click", function () {
            var el = document.activeElement;
            if (el && el !== document.body && el.tagName !== "SELECT" && el.tagName !== "SUMMARY" && !isText(el)) { el.blur(); }
        });
    })();

    // Clipboard shortcuts (Cmd/Ctrl + C/V/X/A) do not work by default inside CEP panels on macOS.
    (function enableClipboardShortcuts() {
        try {
            var keys = [];
            [65, 67, 86, 88].forEach(function (k) {
                keys.push({ keyCode: k, metaKey: true });
                keys.push({ keyCode: k, ctrlKey: true });
            });
            csInterface.registerKeyEventsInterest(JSON.stringify(keys));
        } catch (eKey) {}

        function readClip() {
            try {
                if (process.platform === "darwin") {
                    return childProcess.execSync("pbpaste", { encoding: "utf8" });
                }
                if (process.platform === "win32") {
                    return childProcess.execSync("powershell -NoProfile -Command \"[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw\"", { encoding: "utf8", windowsHide: true }).replace(/\r?\n$/, "");
                }
            } catch (eRead) {}
            return null;
        }
        function writeClip(text) {
            try {
                var cmd = process.platform === "darwin" ? "pbcopy" : (process.platform === "win32" ? "clip" : "");
                if (!cmd) { return; }
                // clip.exe reads the legacy code page and garbles Arabic
                if (cmd === "clip") {
                    cmd = "powershell -NoProfile -Command \"[Console]::InputEncoding=[Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())\"";
                }
                childProcess.execSync(cmd, { input: text, windowsHide: true });
            } catch (eWrite) {}
        }
        document.addEventListener("keydown", function (ev) {
            if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) { return; }
            var el = document.activeElement;
            if (!el || (el.tagName !== "INPUT" && el.tagName !== "TEXTAREA")) { return; }
            var k = (ev.key || "").toLowerCase();
            var start = el.selectionStart, end = el.selectionEnd;
            if (el.readOnly && (k === "v" || k === "x")) { return; }
            // email and number boxes report no selection: act on the whole value
            if (start === null) {
                if (k === "v") {
                    var all = readClip();
                    if (all === null) { return; }
                    ev.preventDefault();
                    el.value = all.trim();
                    el.dispatchEvent(new Event("input", { bubbles: true }));
                } else if ((k === "c" || k === "x") && el.value) {
                    ev.preventDefault();
                    writeClip(el.value);
                    if (k === "x") { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
                } else if (k === "a") {
                    ev.preventDefault();
                    el.select();
                }
                return;
            }
            if (k === "v") {
                var txt = readClip();
                if (txt === null) { return; }
                ev.preventDefault();
                try { el.setRangeText(txt, start, end, "end"); } catch (eSet) { el.value = el.value.slice(0, start) + txt + el.value.slice(end); }
                el.dispatchEvent(new Event("input", { bubbles: true }));
            } else if (k === "c" || k === "x") {
                if (el.type === "password" || start === end) { return; }
                ev.preventDefault();
                writeClip(el.value.slice(start, end));
                if (k === "x") {
                    el.setRangeText("", start, end, "end");
                    el.dispatchEvent(new Event("input", { bubbles: true }));
                }
            } else if (k === "a") {
                ev.preventDefault();
                el.select();
            }
        }, true);
    })();

    if (geminiApiKeyInput) {
        geminiApiKeyInput.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") { ev.preventDefault(); saveAiSupervisorFromInputs(); }
        });
    }
    if (groqApiKeyInput) {
        groqApiKeyInput.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter") { ev.preventDefault(); saveAiSupervisorFromInputs(); }
        });
    }
    if (aiSupClearBtn) {
        aiSupClearBtn.addEventListener("click", function () {
            saveExternalSecrets({ geminiKey: "", groqKey: "" });
            if (geminiApiKeyInput) { geminiApiKeyInput.value = ""; }
            if (groqApiKeyInput) { groqApiKeyInput.value = ""; }
            refreshGeminiUI();
            if (aiSupStatus) {
                aiSupStatus.textContent = t("geminiKeyClearedMsg");
                aiSupStatus.className = "status-box gemini-status-note status-warn";
            }
        });
    }
    if (geminiModelSelect) {
        geminiModelSelect.addEventListener("change", function () {
            saveExternalSecrets({ geminiModel: geminiModelSelect.value });
        });
    }
    if (groqModelSelect) {
        groqModelSelect.addEventListener("change", function () {
            saveExternalSecrets({ groqModel: groqModelSelect.value });
        });
    }
    if (openAiStudioBtn) {
        openAiStudioBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            openExternalUrl("https://aistudio.google.com/apikey");
        });
    }
    if (openGroqConsoleBtn) {
        openGroqConsoleBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            openExternalUrl("https://console.groq.com/keys");
        });
    }
    if (diagRefreshBtn) {
        diagRefreshBtn.addEventListener("click", refreshSystemDiagnostics);
    }
    if (copyDiagnosticsBtn) {
        copyDiagnosticsBtn.addEventListener("click", copyDiagnosticsReport);
    }

    var accentSwatches = document.getElementsByClassName("accent-swatch");
    for (var axi = 0; axi < accentSwatches.length; axi++) {
        accentSwatches[axi].addEventListener("click", function () {
            applyAccent(this.getAttribute("data-accent"));
        });
    }
    // Automatic RTL for free-text fields (Arabic input), except explicit LTR path/key fields
    var textFields = document.querySelectorAll("textarea, input[type=text]");
    for (var tfi = 0; tfi < textFields.length; tfi++) {
        if (!textFields[tfi].getAttribute("dir")) { textFields[tfi].setAttribute("dir", "auto"); }
    }

    for (var bgi = 0; bgi < bgPresetBtns.length; bgi++) {
        bgPresetBtns[bgi].addEventListener("click", function () {
            applyBgTheme(this.getAttribute("data-bg"));
        });
    }

    if (langToggleBtn) {
        langToggleBtn.addEventListener("click", function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            applyLang(currentLang === "en" ? "ar" : "en");
            refreshGeminiUI();
        });
    }
    if (uiFontSelect) {
        uiFontSelect.addEventListener("change", function () {
            applyUiFont(uiFontSelect.value);
        });
    }
    if (fontScaleDownBtn) {
        fontScaleDownBtn.addEventListener("click", function () {
            applyUiScale(currentUiScale - 0.05);
        });
    }
    if (fontScaleUpBtn) {
        fontScaleUpBtn.addEventListener("click", function () {
            applyUiScale(currentUiScale + 0.05);
        });
    }
    if (fontScaleResetBtn) {
        fontScaleResetBtn.addEventListener("click", function () {
            applyUiScale(1.0);
        });
    }
    var fontFileInput = document.getElementById("uiFontFileInput");
    var fontPickBtn = document.getElementById("uiFontPickBtn");
    if (fontFileInput && fontPickBtn) {
        fontPickBtn.addEventListener("click", function () { fontFileInput.click(); });
        fontFileInput.addEventListener("change", function () {
            var f = fontFileInput.files && fontFileInput.files[0];
            if (f && f.path && loadDeviceFont(f.path)) {
                safeSetStorage(DEVICE_FONT_KEY, f.path);
                applyUiFont("device");
            }
        });
    }
    if (cancelRazorBtn) {
        cancelRazorBtn.addEventListener("click", function () {
            if (activeRazorCancel) { activeRazorCancel(); }
        });
    }

    refreshBtn.addEventListener("click", refreshSequenceInfo);
    runBtn.addEventListener("click", runAutoRazor);
    window.addEventListener("focus", maybeAutoRefresh);
    document.addEventListener("mouseenter", maybeAutoRefresh);
    document.addEventListener("visibilitychange", function () {
        if (!document.hidden) {
            maybeAutoRefresh();
        }
    });
    csInterface.addEventListener("com.adobe.csxs.events.ApplicationActivate", maybeAutoRefresh);

    var scopeRadios = document.getElementsByName("scope");
    for (var i = 0; i < scopeRadios.length; i++) {
        scopeRadios[i].addEventListener("change", refreshSequenceInfo);
    }
    if (audioTrackSelect) {
        audioTrackSelect.addEventListener("change", refreshSequenceInfo);
    }

    var cutModeRadios = document.getElementsByName("cutMode");
    for (var j = 0; j < cutModeRadios.length; j++) {
        cutModeRadios[j].addEventListener("change", syncCutModeUI);
    }
    syncCutModeUI();

    // Radial cursor spotlight tracking (rAF-throttled for smooth 60fps with zero layout thrash)
    var cursorRaf = 0;
    var lastPointerEvent = null;
    document.addEventListener("mousemove", function (ev) {
        lastPointerEvent = ev;
        if (cursorRaf) { return; }
        cursorRaf = window.requestAnimationFrame(function () {
            cursorRaf = 0;
            if (!lastPointerEvent || !lastPointerEvent.target || typeof lastPointerEvent.target.closest !== "function") { return; }
            var elTarget = lastPointerEvent.target.closest(".card, .btn-primary, .btn-ghost, .studio-pill, .sfx-row");
            if (!elTarget) { return; }
            var rect = elTarget.getBoundingClientRect();
            elTarget.style.setProperty("--mx", Math.round(lastPointerEvent.clientX - rect.left) + "px");
            elTarget.style.setProperty("--my", Math.round(lastPointerEvent.clientY - rect.top) + "px");
        });
    }, { passive: true });

    // Shared helpers for modular tabs (captions, ai_studio, animation, sound_fx, updater_auth)
    window.AutoRazorShared = {
        evalHost: evalHost,
        runPythonBridge: runPythonBridge,
        resolveBridgeLocation: resolveBridgeLocation,
        resolvePythonCommand: resolvePythonCommand,
        resolveNonCTempDir: resolveNonCTempDir,
        killProcessTree: killProcessTree,
        unlinkTempFilesSafe: unlinkTempFilesSafe,
        getGeminiConfig: getGeminiConfig,
        getAiSupervisorConfig: getAiSupervisorConfig,
        getExternalSecrets: getExternalSecrets,
        saveExternalSecrets: saveExternalSecrets,
        recordError: recordError,
        sanitizeSecretLeak: sanitizeSecretLeak,
        refreshSystemDiagnostics: refreshSystemDiagnostics,
        getDataDir: getDataDir,
        setDataDir: setDataDir,
        pickFolder: pickFolder,
        setButtonLoading: setButtonLoading,
        hostAppId: hostAppId,
        isAfterEffects: hostAppId === "AEFT",
        showView: showView,
        openExternalUrl: openExternalUrl,
        safeGetStorage: safeGetStorage,
        safeSetStorage: safeSetStorage,
        normalizeFsPath: normalizeFsPath,
        setStatus: setStatus,
        t: t,
        getLang: function () { return currentLang; },
        onLangChange: function (fn) { langListeners.push(fn); }
    };

    langListeners.push(function () {
        window.requestAnimationFrame(syncTabIndicator);
    });

    applyPacingPreset(safeGetStorage(PRESET_CHOICE_KEY) || "reels", true);
    applyBgTheme(safeGetStorage(BG_STORAGE_KEY) || "default", true);
    applyAccent(safeGetStorage(ACCENT_STORAGE_KEY) || "classic", true);
    applyUiFont(safeGetStorage(FONT_STORAGE_KEY) || "default", true);
    applyUiScale(safeGetStorage(SCALE_STORAGE_KEY) || "1", true);
    applyLang(safeGetStorage(LANG_STORAGE_KEY) || "en", true);
    refreshGeminiUI();
    setTimeout(sweepStaleTempFiles, 1200);

    // After Effects: hide Silence Cutter tab and default to Captions / AI Studio
    if (hostAppId === "AEFT") {
        var razorTabBtn = document.getElementById("tabBtnRazor");
        if (razorTabBtn) { razorTabBtn.hidden = true; razorTabBtn.disabled = true; razorTabBtn.style.display = "none"; }
        if (runBtn) { runBtn.disabled = true; }
        document.body.classList.add("host-aeft");
        showView("tabCaptions");
    } else {
        showView("tabRazor");
    }
    refreshSequenceInfo();
})();
