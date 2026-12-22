/*
 * Premiere Auto-Razor CEP Host ExtendScript (ES3)
 * ------------------------------------------------
 * Provides sequence inspection (In/Out points & unlocked track media slices)
 * and Razor Cuts (Cut Only or Cut & Ripple Delete Silences).
 */

var AutoRazorHost = (function () {
    var TICKS_PER_SECOND = 254016000000;

    function escapeJsonString(str) {
        var s = String(str);
        var out = "";
        var i, ch, code;
        for (i = 0; i < s.length; i++) {
            ch = s.charAt(i);
            if (ch === "\\") {
                out += "\\\\";
            } else if (ch === "\"") {
                out += "\\\"";
            } else if (ch === "\n") {
                out += "\\n";
            } else if (ch === "\r") {
                out += "\\r";
            } else if (ch === "\t") {
                out += "\\t";
            } else {
                code = s.charCodeAt(i);
                if (code < 32) {
                    out += " ";
                } else {
                    out += ch;
                }
            }
        }
        return "\"" + out + "\"";
    }

    function toJson(val) {
        if (val === null || typeof val === "undefined") {
            return "null";
        }
        var t = typeof val;
        if (t === "number") {
            return isFinite(val) ? String(val) : "0";
        }
        if (t === "boolean") {
            return val ? "true" : "false";
        }
        if (t === "string") {
            return escapeJsonString(val);
        }
        if (val instanceof Array) {
            var arrParts = [];
            var i;
            for (i = 0; i < val.length; i++) {
                arrParts.push(toJson(val[i]));
            }
            return "[" + arrParts.join(",") + "]";
        }
        if (t === "object") {
            var objParts = [];
            var k;
            for (k in val) {
                if (val.hasOwnProperty(k)) {
                    objParts.push(escapeJsonString(k) + ":" + toJson(val[k]));
                }
            }
            return "{" + objParts.join(",") + "}";
        }
        return "null";
    }

    function getTicksPerFrame(seq) {
        var tpf = Number(seq.timebase);
        if (tpf > 0) {
            return tpf;
        }
        try {
            var settings = seq.getSettings();
            if (settings && settings.videoFrameRate) {
                var fromSettings = Number(settings.videoFrameRate.ticks);
                if (fromSettings > 0) {
                    return fromSettings;
                }
            }
        } catch (e) {}
        return TICKS_PER_SECOND / 30;
    }

    function getSequenceEndSeconds(seq) {
        var seqEndTicks = Number(seq.end);
        if (seqEndTicks > 0) {
            return seqEndTicks / TICKS_PER_SECOND;
        }
        var maxEnd = 0;
        var i, j, track, endSec;
        for (i = 0; i < seq.videoTracks.numTracks; i++) {
            track = seq.videoTracks[i];
            for (j = 0; j < track.clips.numItems; j++) {
                endSec = Number(track.clips[j].end.seconds);
                if (endSec > maxEnd) {
                    maxEnd = endSec;
                }
            }
        }
        for (i = 0; i < seq.audioTracks.numTracks; i++) {
            track = seq.audioTracks[i];
            for (j = 0; j < track.clips.numItems; j++) {
                endSec = Number(track.clips[j].end.seconds);
                if (endSec > maxEnd) {
                    maxEnd = endSec;
                }
            }
        }
        return maxEnd;
    }

    function readSinglePoint(seq, asTimeMethod, strMethod) {
        var sec = -1;
        var rawDesc = "";

        try {
            if (typeof seq[asTimeMethod] === "function") {
                var tObj = seq[asTimeMethod]();
                if (tObj) {
                    var tSec = Number(tObj.seconds);
                    var tTicks = Number(tObj.ticks);
                    rawDesc = "time(sec=" + tObj.seconds + ",ticks=" + tObj.ticks + ")";
                    if (isFinite(tSec) && tSec >= 0 && (!isFinite(tTicks) || tTicks >= 0)) {
                        return { isSet: true, seconds: tSec, raw: rawDesc };
                    }
                    if (isFinite(tTicks) && tTicks >= 0) {
                        return { isSet: true, seconds: tTicks / TICKS_PER_SECOND, raw: rawDesc };
                    }
                }
            }
        } catch (e1) {
            rawDesc = "asTimeErr:" + e1.toString();
        }

        try {
            if (typeof seq[strMethod] === "function") {
                var sVal = seq[strMethod]();
                var nVal = Number(sVal);
                rawDesc += "|str(" + sVal + ")";
                if (isFinite(nVal) && nVal >= 0) {
                    return { isSet: true, seconds: nVal, raw: rawDesc };
                }
            }
        } catch (e2) {
            rawDesc += "|strErr:" + e2.toString();
        }

        return { isSet: false, seconds: sec, raw: rawDesc };
    }

    function readInOutPoints(seq, seqEndSec) {
        var inRes = readSinglePoint(seq, "getInPointAsTime", "getInPoint");
        var outRes = readSinglePoint(seq, "getOutPointAsTime", "getOutPoint");
        var hasIn = inRes.isSet;
        var hasOut = outRes.isSet;
        var inSec = inRes.seconds;
        var outSec = outRes.seconds;

        if (hasIn && hasOut && outSec > (inSec + 0.02)) {
            return {
                hasInOut: true,
                inPoint: inSec,
                outPoint: Math.min(outSec, seqEndSec > 0 ? seqEndSec : outSec),
                debug: "in=" + inRes.raw + "; out=" + outRes.raw
            };
        }
        if (hasIn && !hasOut && seqEndSec > (inSec + 0.02)) {
            return {
                hasInOut: true,
                inPoint: inSec,
                outPoint: seqEndSec,
                debug: "in=" + inRes.raw + "; out=" + outRes.raw
            };
        }
        if (!hasIn && hasOut && outSec > 0.02) {
            return {
                hasInOut: true,
                inPoint: 0,
                outPoint: Math.min(outSec, seqEndSec > 0 ? seqEndSec : outSec),
                debug: "in=" + inRes.raw + "; out=" + outRes.raw
            };
        }
        return {
            hasInOut: false,
            inPoint: -1,
            outPoint: -1,
            debug: "in=" + inRes.raw + "; out=" + outRes.raw
        };
    }

    function parseJsonInput(payloadJson) {
        if (typeof JSON !== "undefined" && typeof JSON.parse === "function") {
            return JSON.parse(payloadJson);
        }
        return eval("(" + payloadJson + ")");
    }

    function isTrackMutedSafe(track) {
        try {
            if (typeof track.isMuted === "function") {
                return Boolean(track.isMuted());
            }
        } catch (eMute) {}
        return false;
    }

    function isClipDisabledSafe(clip) {
        try {
            return Boolean(clip.disabled);
        } catch (eDis) {}
        return false;
    }

    function collectAudioTrackInfo(seq) {
        var list = [];
        var t, trk;
        for (t = 0; t < seq.audioTracks.numTracks; t++) {
            trk = seq.audioTracks[t];
            list.push({
                index: t,
                name: trk.name ? String(trk.name) : ("Audio " + (t + 1)),
                locked: Boolean(trk.isLocked()),
                muted: isTrackMutedSafe(trk),
                clipCount: trk.clips ? trk.clips.numItems : 0
            });
        }
        return list;
    }

    function collectSlicesFromTracks(tracks, rangeStart, rangeEnd, seenMap, outSlices, opts) {
        var t, c, track, clip, cStart, cEnd, ovStart, ovEnd, mediaPath, cIn, cOut, speed, absSpeed, isRev, srcStart, srcEnd, key;
        var nestedCount = 0;
        var onlyIdx = (opts && typeof opts.onlyTrackIndex === "number" && opts.onlyTrackIndex >= 0)
            ? opts.onlyTrackIndex
            : -1;
        var skipMuted = Boolean(opts && opts.skipMuted);

        for (t = 0; t < tracks.numTracks; t++) {
            if (onlyIdx >= 0 && t !== onlyIdx) {
                continue;
            }
            track = tracks[t];
            if (onlyIdx < 0) {
                if (track.isLocked()) {
                    continue;
                }
                if (skipMuted && isTrackMutedSafe(track)) {
                    continue;
                }
            }
            for (c = 0; c < track.clips.numItems; c++) {
                clip = track.clips[c];
                if (isClipDisabledSafe(clip)) {
                    continue;
                }
                cStart = Number(clip.start.seconds);
                cEnd = Number(clip.end.seconds);
                ovStart = Math.max(rangeStart, cStart);
                ovEnd = Math.min(rangeEnd, cEnd);

                if ((ovEnd - ovStart) < 0.04) {
                    continue;
                }

                mediaPath = "";
                if (clip.projectItem) {
                    try {
                        mediaPath = clip.projectItem.getMediaPath();
                    } catch (ePath) {
                        mediaPath = "";
                    }
                    if (!mediaPath) {
                        try {
                            if (typeof clip.projectItem.isSequence === "function" && clip.projectItem.isSequence()) {
                                nestedCount++;
                            }
                        } catch (eNest) {}
                    }
                }

                if (!mediaPath) {
                    continue;
                }

                cIn = Number(clip.inPoint.seconds);
                if (!(cIn >= 0)) {
                    cIn = 0;
                }
                cOut = Number(clip.outPoint.seconds);
                if (!(cOut > cIn)) {
                    cOut = cIn + (cEnd - cStart);
                }
                speed = 1.0;
                isRev = false;
                try {
                    if (typeof clip.getSpeed === "function") {
                        var sp = Number(clip.getSpeed());
                        if (isFinite(sp) && sp !== 0) {
                            speed = sp;
                            if (sp < 0) {
                                isRev = true;
                            }
                        }
                    }
                } catch (eSp) {}
                absSpeed = Math.abs(speed) || 1.0;

                if (isRev) {
                    var revA = cOut - (ovStart - cStart) * absSpeed;
                    var revB = cOut - (ovEnd - cStart) * absSpeed;
                    srcStart = Math.max(0, Math.min(revA, revB));
                    srcEnd = Math.max(srcStart, Math.max(revA, revB));
                } else {
                    srcStart = Math.max(0, cIn + (ovStart - cStart) * absSpeed);
                    srcEnd = srcStart + (ovEnd - ovStart) * absSpeed;
                }

                key = mediaPath + "|" + ovStart.toFixed(3) + "|" + ovEnd.toFixed(3) + "|" + srcStart.toFixed(3) + "|" + (isRev ? "R" : "F");
                if (!seenMap[key]) {
                    seenMap[key] = true;
                    outSlices.push({
                        mediaPath: mediaPath,
                        clipName: clip.name || "",
                        seqStart: Math.round(ovStart * 10000) / 10000,
                        seqEnd: Math.round(ovEnd * 10000) / 10000,
                        sourceStart: Math.round(srcStart * 10000) / 10000,
                        sourceEnd: Math.round(srcEnd * 10000) / 10000,
                        speed: absSpeed,
                        reversed: isRev
                    });
                }
            }
        }
        return nestedCount;
    }

    function inspectSequenceContext(scopeMode, audioTrackFilter) {
        if (isAE()) { return aeInspectContext(scopeMode); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({
                    ok: false,
                    error: "No active sequence open in Premiere Pro."
                });
            }

            var seq = app.project.activeSequence;
            var seqEndSec = getSequenceEndSeconds(seq);
            var io = readInOutPoints(seq, seqEndSec);

            var mode = scopeMode === "full" ? "full" : "inout";
            var rangeStart = 0;
            var rangeEnd = seqEndSec;
            var usedFallbackFull = false;

            if (mode === "inout") {
                if (io.hasInOut) {
                    rangeStart = io.inPoint;
                    rangeEnd = io.outPoint;
                } else {
                    usedFallbackFull = true;
                }
            }

            if (rangeEnd <= rangeStart) {
                return toJson({
                    ok: false,
                    error: "Active sequence has zero duration or invalid In/Out bounds."
                });
            }

            var audioTracksInfo = collectAudioTrackInfo(seq);
            var trackFilterIdx = -1;
            if (typeof audioTrackFilter === "number" && isFinite(audioTrackFilter) && audioTrackFilter >= 0 && audioTrackFilter < seq.audioTracks.numTracks) {
                trackFilterIdx = Math.floor(audioTrackFilter);
            } else if (typeof audioTrackFilter === "string" && audioTrackFilter !== "" && audioTrackFilter !== "all") {
                var parsedIdx = parseInt(audioTrackFilter, 10);
                if (!isNaN(parsedIdx) && parsedIdx >= 0 && parsedIdx < seq.audioTracks.numTracks) {
                    trackFilterIdx = parsedIdx;
                }
            }

            var seen = {};
            var slices = [];
            var nestedCount = collectSlicesFromTracks(seq.audioTracks, rangeStart, rangeEnd, seen, slices, {
                onlyTrackIndex: trackFilterIdx,
                skipMuted: trackFilterIdx < 0
            });
            if (slices.length === 0 && trackFilterIdx < 0) {
                nestedCount += collectSlicesFromTracks(seq.videoTracks, rangeStart, rangeEnd, seen, slices, {
                    onlyTrackIndex: -1,
                    skipMuted: false
                });
            }

            var warning = "";
            if (slices.length === 0) {
                if (trackFilterIdx >= 0) {
                    warning = "No active audio clips with media paths found on Audio " + (trackFilterIdx + 1) + " in this range.";
                } else {
                    warning = nestedCount > 0
                        ? "Only nested sequences found in range (no direct media file path on unlocked tracks)."
                        : "No clips with source media paths found on unlocked/unmuted tracks in this range.";
                }
            }

            var projDir = "";
            try {
                if (app.project.path) {
                    var pf = new File(app.project.path);
                    if (pf.parent && pf.parent.exists && !/^[cC]:/.test(pf.parent.fsName)) {
                        projDir = pf.parent.fsName;
                    }
                }
            } catch (eProj) {}

            return toJson({
                ok: true,
                projectDir: projDir,
                sequenceName: seq.name,
                sequenceDuration: Math.round(seqEndSec * 10000) / 10000,
                hasInOut: io.hasInOut,
                inPoint: io.hasInOut ? Math.round(io.inPoint * 10000) / 10000 : -1,
                outPoint: io.hasInOut ? Math.round(io.outPoint * 10000) / 10000 : -1,
                effectiveScope: (mode === "inout" && io.hasInOut) ? "inout" : "full",
                usedFallbackFull: usedFallbackFull,
                rangeStart: Math.round(rangeStart * 10000) / 10000,
                rangeEnd: Math.round(rangeEnd * 10000) / 10000,
                inOutDebug: io.debug || "",
                audioTracks: audioTracksInfo,
                selectedAudioTrack: trackFilterIdx >= 0 ? String(trackFilterIdx) : "all",
                slices: slices,
                warning: warning
            });
        } catch (err) {
            return toJson({
                ok: false,
                error: "ExtendScript inspect error: " + err.toString()
            });
        }
    }

    function inspectSelectionContext() {
        if (isAE()) { return toJson({ ok: false, error: "Not available in After Effects." }); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var seq = app.project.activeSequence;
            var s = 1e12, e = -1, found = false, audioIdx = [];
            var i, j, tr, clip, sel;
            for (i = 0; i < seq.audioTracks.numTracks; i++) {
                tr = seq.audioTracks[i];
                var hit = false;
                for (j = 0; j < tr.clips.numItems; j++) {
                    clip = tr.clips[j];
                    sel = false;
                    try { sel = clip.isSelected(); } catch (eSel) {}
                    if (sel) {
                        hit = true; found = true;
                        s = Math.min(s, Number(clip.start.seconds));
                        e = Math.max(e, Number(clip.end.seconds));
                    }
                }
                if (hit) { audioIdx.push(i); }
            }
            if (!found) {
                for (i = 0; i < seq.videoTracks.numTracks; i++) {
                    tr = seq.videoTracks[i];
                    for (j = 0; j < tr.clips.numItems; j++) {
                        clip = tr.clips[j];
                        sel = false;
                        try { sel = clip.isSelected(); } catch (eSelV) {}
                        if (sel) {
                            found = true;
                            s = Math.min(s, Number(clip.start.seconds));
                            e = Math.max(e, Number(clip.end.seconds));
                        }
                    }
                }
            }
            if (!found || !(e > s)) {
                return toJson({ ok: false, noSelection: true, error: "No clip selected on the timeline." });
            }
            var seen = {};
            var slices = [];
            if (audioIdx.length) {
                for (i = 0; i < audioIdx.length; i++) {
                    collectSlicesFromTracks(seq.audioTracks, s, e, seen, slices, { onlyTrackIndex: audioIdx[i], skipMuted: false });
                }
            } else {
                collectSlicesFromTracks(seq.audioTracks, s, e, seen, slices, { onlyTrackIndex: -1, skipMuted: true });
            }
            var projDir = "";
            try {
                if (app.project.path) {
                    var pf = new File(app.project.path);
                    if (pf.parent && pf.parent.exists && !/^[cC]:/.test(pf.parent.fsName)) { projDir = pf.parent.fsName; }
                }
            } catch (eProj2) {}
            return toJson({
                ok: true,
                fromSelection: true,
                projectDir: projDir,
                rangeStart: Math.round(s * 10000) / 10000,
                rangeEnd: Math.round(e * 10000) / 10000,
                slices: slices,
                warning: slices.length ? "" : "The selected clip has no audio media path."
            });
        } catch (err) {
            return toJson({ ok: false, error: "ExtendScript selection error: " + err.toString() });
        }
    }

    function formatTicks(ticksNumber) {
        return String(Math.round(ticksNumber));
    }

    function secondsToSnappedTicks(seconds, ticksPerFrame) {
        var rawTicks = seconds * TICKS_PER_SECOND;
        var frameCount = Math.round(rawTicks / ticksPerFrame);
        return frameCount * ticksPerFrame;
    }

    function buildUnlockedTrackCache(seq, qeSeq) {
        var unlocked = [];
        var i, track, qeTrack;
        for (i = 0; i < seq.videoTracks.numTracks; i++) {
            track = seq.videoTracks[i];
            if (!track.isLocked()) {
                qeTrack = null;
                try {
                    qeTrack = qeSeq.getVideoTrackAt(i);
                } catch (eV) {}
                unlocked.push({
                    isVideo: true,
                    index: i,
                    track: track,
                    qeTrack: qeTrack
                });
            }
        }
        for (i = 0; i < seq.audioTracks.numTracks; i++) {
            track = seq.audioTracks[i];
            if (!track.isLocked()) {
                qeTrack = null;
                try {
                    qeTrack = qeSeq.getAudioTrackAt(i);
                } catch (eA) {}
                unlocked.push({
                    isVideo: false,
                    index: i,
                    track: track,
                    qeTrack: qeTrack
                });
            }
        }
        return unlocked;
    }

    function trackHasClipSpanning(track, cutTicks, ticksPerFrame) {
        var clips = track.clips;
        var n = clips.numItems;
        if (n === 0) {
            return false;
        }
        var tolerance = ticksPerFrame ? Math.max(1, Math.round(ticksPerFrame * 0.25)) : 1;
        var i, clip, cStart, cEnd;
        // Fast binary search when track clips are large; direct scan for modest tracks guarantees safety even if unsorted.
        if (n > 80) {
            var lo = 0;
            var hi = n - 1;
            var mid;
            while (lo <= hi) {
                mid = (lo + hi) >> 1;
                clip = clips[mid];
                cStart = Number(clip.start.ticks);
                cEnd = Number(clip.end.ticks);
                if ((cStart + tolerance) < cutTicks && (cEnd - tolerance) > cutTicks) {
                    return true;
                }
                if (cStart >= cutTicks) {
                    hi = mid - 1;
                } else {
                    lo = mid + 1;
                }
            }
            return false;
        }
        for (i = 0; i < n; i++) {
            clip = clips[i];
            cStart = Number(clip.start.ticks);
            cEnd = Number(clip.end.ticks);
            if ((cStart + tolerance) < cutTicks && (cEnd - tolerance) > cutTicks) {
                return true;
            }
        }
        return false;
    }

    function isClipInsideSilenceSeconds(clipStartSec, clipEndSec, silenceRanges) {
        var toleranceSec = 0.03;
        if ((clipEndSec - clipStartSec) <= 0.01) {
            return false;
        }
        var k, range;
        for (k = 0; k < silenceRanges.length; k++) {
            range = silenceRanges[k];
            if (clipStartSec >= (range.start - toleranceSec) &&
                clipEndSec <= (range.end + toleranceSec)) {
                return true;
            }
        }
        return false;
    }

    function disableClipsInSilenceRanges(silenceRanges, unlockedTracks) {
        var disabledCount = 0;
        var t, c, clips, clip, cStart, cEnd;

        for (t = 0; t < unlockedTracks.length; t++) {
            clips = unlockedTracks[t].track.clips;
            for (c = 0; c < clips.numItems; c++) {
                clip = clips[c];
                cStart = Number(clip.start.seconds);
                cEnd = Number(clip.end.seconds);
                if (isClipInsideSilenceSeconds(cStart, cEnd, silenceRanges)) {
                    try {
                        clip.disabled = true;
                        disabledCount++;
                    } catch (e1) {}
                }
            }
        }
        return disabledCount;
    }

    function getClipNodeId(clip) {
        try {
            if (clip && clip.nodeId) { return String(clip.nodeId); }
        } catch (eNid) {}
        return "";
    }

    function waitForPlayheadAt(seq, qeSeq, targetTicks, halfFrameTicks) {
        var tries = 0;
        var posTicks, qeTicks;
        while (tries < 14) {
            try {
                posTicks = Number(seq.getPlayerPosition().ticks);
                qeTicks = (qeSeq && qeSeq.CTI && qeSeq.CTI.ticks !== undefined) ? Number(qeSeq.CTI.ticks) : posTicks;
                if (isFinite(posTicks) && Math.abs(posTicks - targetTicks) <= halfFrameTicks &&
                    (!isFinite(qeTicks) || Math.abs(qeTicks - targetTicks) <= halfFrameTicks)) {
                    return true;
                }
            } catch (eW) {}
            $.sleep(5);
            tries++;
        }
        return false;
    }

    // Timecode text for a position, computed without touching the playhead.
    function computedTimecode(seq, ticks) {
        var st = seq.getSettings(), t = new Time();
        t.ticks = formatTicks(ticks + (Number(seq.zeroPoint) || 0));
        return t.getFormatted(st.videoFrameRate, st.videoDisplayFormat);
    }

    // Moving the playhead redraws the monitor, Effect Controls and Lumetri. Check the computed
    // timecode against Premiere's own at the first and last cut; if both agree, skip the moves.
    function canRazorWithoutPlayhead(seq, qeSeq, ticksList, ticksPerFrame) {
        try {
            var probe = [ticksList[ticksList.length - 1], ticksList[0]], i;
            for (i = 0; i < probe.length; i++) {
                seq.setPlayerPosition(formatTicks(probe[i]));
                if (!waitForPlayheadAt(seq, qeSeq, probe[i], (ticksPerFrame || 8467200000) * 0.5)) { return false; }
                if (String(qeSeq.CTI.timecode) !== String(computedTimecode(seq, probe[i]))) { return false; }
            }
            return true;
        } catch (e) { return false; }
    }

    function razorAtTicks(cutTicks, unlockedTracks, seq, qeSeq, stats, ticksPerFrame, direct) {
        var anySpanning = false;
        var t;
        for (t = 0; t < unlockedTracks.length; t++) {
            if (trackHasClipSpanning(unlockedTracks[t].track, cutTicks, ticksPerFrame)) {
                anySpanning = true;
                break;
            }
        }
        if (!anySpanning) {
            return;
        }

        var tc;
        if (direct) {
            tc = computedTimecode(seq, cutTicks);
        } else {
            seq.setPlayerPosition(formatTicks(cutTicks));
            waitForPlayheadAt(seq, qeSeq, cutTicks, (ticksPerFrame || 8467200000) * 0.5);
            tc = qeSeq.CTI.timecode;
        }
        if (!tc) {
            return;
        }
        stats.razorPointsApplied++;

        for (t = 0; t < unlockedTracks.length; t++) {
            if (unlockedTracks[t].qeTrack && trackHasClipSpanning(unlockedTracks[t].track, cutTicks, ticksPerFrame)) {
                try {
                    unlockedTracks[t].qeTrack.razor(tc);
                    stats.trackCutsApplied++;
                } catch (eRz) {}
            }
        }
    }

    // ---- Keep A/V links: QE razors each track separately, which leaves the new pieces unlinked ----

    function linkedClipsOf(clip) {
        var out = [], col = clip.getLinkedItems(), i, n;
        if (!col) { return out; }
        n = (typeof col.numItems === "number") ? col.numItems : (Number(col.length) || 0);
        for (i = 0; i < n; i++) { if (col[i]) { out.push(col[i]); } }
        return out;
    }

    // Before cutting: which clips crossed by a cut are linked together. [[{track, start, end}, ...], ...]
    function snapshotLinkGroups(unlockedTracks, cutTicksList) {
        var byId = {}, order = [], groups = [], seen = {};
        var t, c, k, clip, id, s, e, hit, ids, group, linked;
        for (t = 0; t < unlockedTracks.length; t++) {
            for (c = 0; c < unlockedTracks[t].track.clips.numItems; c++) {
                clip = unlockedTracks[t].track.clips[c];
                id = getClipNodeId(clip);
                if (!id) { continue; }
                s = Number(clip.start.ticks);
                e = Number(clip.end.ticks);
                hit = false;
                for (k = 0; k < cutTicksList.length && !hit; k++) { hit = cutTicksList[k] > s && cutTicksList[k] < e; }
                byId[id] = { track: unlockedTracks[t].track, start: s, end: e, clip: clip };
                if (hit) { order.push(id); }
            }
        }
        for (k = 0; k < order.length; k++) {
            if (seen[order[k]]) { continue; }
            ids = [order[k]];
            try {
                linked = linkedClipsOf(byId[order[k]].clip);
                for (c = 0; c < linked.length; c++) { ids.push(getClipNodeId(linked[c])); }
            } catch (eLk) {}
            group = [];
            for (c = 0; c < ids.length; c++) {
                if (byId[ids[c]] && !seen[ids[c]]) {
                    seen[ids[c]] = true;
                    group.push({ track: byId[ids[c]].track, start: byId[ids[c]].start, end: byId[ids[c]].end });
                }
            }
            if (group.length > 1) { groups.push(group); }
        }
        return groups;
    }

    // After cutting, before anything moves: the node ids of the pieces that belong together.
    function collectPieceSets(groups, cutTicksList, halfFrameTicks) {
        var sets = [], g, m, c, k, p, s, e, slot, bySlot, key, pieces, cache = [];
        function piecesOf(track) {
            var i, list = [], clip;
            for (i = 0; i < cache.length; i++) { if (cache[i].track === track) { return cache[i].list; } }
            for (i = 0; i < track.clips.numItems; i++) {
                clip = track.clips[i];
                list.push({ s: Number(clip.start.ticks), e: Number(clip.end.ticks), id: getClipNodeId(clip) });
            }
            cache.push({ track: track, list: list });
            return list;
        }
        for (g = 0; g < groups.length; g++) {
            bySlot = {};
            for (m = 0; m < groups[g].length; m++) {
                pieces = piecesOf(groups[g][m].track);
                for (c = 0; c < pieces.length; c++) {
                    p = pieces[c];
                    s = p.s;
                    e = p.e;
                    if (s < groups[g][m].start - halfFrameTicks || e > groups[g][m].end + halfFrameTicks) { continue; }
                    if (!p.id) { continue; }
                    slot = 0;
                    for (k = 0; k < cutTicksList.length; k++) { if (cutTicksList[k] < (s + e) / 2) { slot++; } }
                    key = "s" + slot;
                    if (!bySlot[key]) { bySlot[key] = []; }
                    bySlot[key].push(p.id);
                }
            }
            for (key in bySlot) {
                if (bySlot.hasOwnProperty(key) && bySlot[key].length > 1) { sets.push(bySlot[key]); }
            }
        }
        return sets;
    }

    // Last step, once the pieces are in their final place. Returns how many sets could not be linked.
    function relinkPieceSets(seq, unlockedTracks, sets) {
        var byId = {}, failed = 0, t, c, i, clip, sel, clips;
        if (!sets.length) { return 0; }
        if (typeof seq.linkSelection !== "function") { return sets.length; }
        for (t = 0; t < unlockedTracks.length; t++) {
            for (c = 0; c < unlockedTracks[t].track.clips.numItems; c++) {
                clip = unlockedTracks[t].track.clips[c];
                byId[getClipNodeId(clip)] = clip;
            }
        }
        // linkSelection links everything selected, so start from an empty selection on every track.
        var all = [seq.videoTracks, seq.audioTracks];
        var chosen = null, repaint = false;
        try { chosen = seq.getSelection(); } catch (eGs) {}
        if (chosen) {
            for (c = chosen.length - 1; c >= 0; c--) { try { chosen[c].setSelected(false, false); } catch (eDs) {} }
        } else {
            for (i = 0; i < 2; i++) {
                for (t = 0; t < all[i].numTracks; t++) {
                    for (c = 0; c < all[i][t].clips.numItems; c++) {
                        clip = all[i][t].clips[c];
                        sel = false;
                        try { sel = clip.isSelected(); } catch (eIs) {}
                        if (sel) { clip.setSelected(false, false); }
                    }
                }
            }
        }
        function linkOnce(list) {
            var k;
            try {
                for (k = 0; k < list.length; k++) { list[k].setSelected(true, repaint && k === list.length - 1); }
                seq.linkSelection();
            } catch (eLink) {}
            for (k = 0; k < list.length; k++) {
                try { list[k].setSelected(false, repaint && k === list.length - 1); } catch (eUn) {}
            }
            return linksCover(list);
        }
        for (i = 0; i < sets.length; i++) {
            clips = [];
            for (c = 0; c < sets[i].length; c++) { if (byId[sets[i][c]]) { clips.push(byId[sets[i][c]]); } }
            if (clips.length < 2 || linksCover(clips)) { continue; }
            if (linkOnce(clips)) { continue; }
            // some builds only link what the interface knows is selected
            if (!repaint) { repaint = true; if (linkOnce(clips)) { continue; } repaint = false; }
            failed++;
        }
        return failed;
    }

    // Safety net: video and audio of the same file, same place and same source time belong together.
    function sameSourceSets(unlockedTracks, ticksPerFrame) {
        var map = {}, sets = [], t, c, clip, key, slot;
        for (t = 0; t < unlockedTracks.length; t++) {
            for (c = 0; c < unlockedTracks[t].track.clips.numItems; c++) {
                clip = unlockedTracks[t].track.clips[c];
                try {
                    if (!clip.projectItem || !clip.projectItem.nodeId || !getClipNodeId(clip)) { continue; }
                    key = clip.projectItem.nodeId + "|" + Math.round(Number(clip.start.ticks) / ticksPerFrame) +
                        "|" + Math.round(Number(clip.end.ticks) / ticksPerFrame) +
                        "|" + Math.round(Number(clip.inPoint.ticks) / ticksPerFrame);
                } catch (e) { continue; }
                slot = map[key] || (map[key] = { ids: [], v: false, a: false });
                slot.ids.push(getClipNodeId(clip));
                if (unlockedTracks[t].isVideo) { slot.v = true; } else { slot.a = true; }
            }
        }
        for (key in map) {
            if (map.hasOwnProperty(key) && map[key].v && map[key].a) { sets.push(map[key].ids); }
        }
        return sets;
    }

    function linksCover(clips) {
        try {
            var linked = linkedClipsOf(clips[0]), ids = {}, i;
            for (i = 0; i < linked.length; i++) { ids[getClipNodeId(linked[i])] = true; }
            for (i = 1; i < clips.length; i++) { if (!ids[getClipNodeId(clips[i])]) { return false; } }
            return true;
        } catch (e) { return false; }
    }

    function findClipByNodeId(track, nodeId, approxStartTicks, halfFrameTicks, hint) {
        var clips = track.clips;
        var i, clip, sTicks;
        if (nodeId && hint >= 0 && hint < clips.numItems && getClipNodeId(clips[hint]) === nodeId) { return clips[hint]; }
        for (i = clips.numItems - 1; i >= 0; i--) {
            clip = clips[i];
            if (nodeId && getClipNodeId(clip) === nodeId) {
                return clip;
            }
        }
        for (i = clips.numItems - 1; i >= 0; i--) {
            clip = clips[i];
            sTicks = Number(clip.start.ticks);
            if (Math.abs(sTicks - approxStartTicks) <= halfFrameTicks) {
                return clip;
            }
        }
        return null;
    }

    // Index of the last segment starting at or before "ticks" (segments are sorted), or -1.
    function lastSegAtOrBefore(segs, ticks) {
        var lo = 0, hi = segs.length - 1, mid, found = -1;
        while (lo <= hi) {
            mid = (lo + hi) >> 1;
            if (segs[mid].startTicks <= ticks) { found = mid; lo = mid + 1; } else { hi = mid - 1; }
        }
        return found;
    }

    // Removes every silent piece in ONE pass per track, then says which gaps are empty on all tracks.
    // Reading clip times is slow in Premiere, so never rescan the whole timeline per silent segment.
    function liftSilentClips(unlockedTracks, segs, halfFrameTicks) {
        var lifted = 0, hit = [], blocked = [], cleared = [], skipped = 0;
        var t, c, k, clips, clip, s, e, before;
        for (t = 0; t < unlockedTracks.length; t++) {
            clips = unlockedTracks[t].track.clips;
            for (c = clips.numItems - 1; c >= 0; c--) {
                if (c >= clips.numItems) { continue; }
                clip = clips[c];
                s = Number(clip.start.ticks);
                e = Number(clip.end.ticks);
                if ((e - s) <= halfFrameTicks * 0.2) { continue; }
                k = lastSegAtOrBefore(segs, s + halfFrameTicks);
                if (k < 0 || e > segs[k].endTicks + halfFrameTicks) { continue; }
                before = clips.numItems;
                try {
                    clip.remove(false, true);
                } catch (eRm1) {
                    try { clip.remove(0, 1); } catch (eRm2) {}
                }
                if (clips.numItems < before) {
                    lifted += before - clips.numItems;
                    hit[k] = true;
                }
            }
        }
        for (t = 0; t < unlockedTracks.length; t++) {
            clips = unlockedTracks[t].track.clips;
            for (c = 0; c < clips.numItems; c++) {
                clip = clips[c];
                s = Number(clip.start.ticks);
                e = Number(clip.end.ticks);
                k = lastSegAtOrBefore(segs, e - halfFrameTicks);
                while (k >= 0 && segs[k].endTicks > s + halfFrameTicks) {
                    if (segs[k].startTicks < e - halfFrameTicks) { blocked[k] = true; }
                    k--;
                }
            }
        }
        for (k = 0; k < segs.length; k++) {
            if (!hit[k]) { continue; }
            if (blocked[k]) { skipped++; } else { cleared.push(segs[k]); }
        }
        return { lifted: lifted, cleared: cleared, skipped: skipped };
    }

    function closeClearedGapsSyncSafe(unlockedTracks, clearedGaps, halfFrameTicks) {
        if (!clearedGaps || clearedGaps.length === 0) {
            return { moved: 0, unsupported: false, skippedGaps: 0 };
        }
        var gaps = clearedGaps.slice(0);
        gaps.sort(function (a, b) { return a.startTicks - b.startTicks; });
        var firstEnd = gaps[0].endTicks;

        // Collect all downstream clips across ALL unlocked tracks (keeps V2/A2 B-roll/SFX in sync with V1/A1!)
        var items = [];
        var t, c, clips, clip, cStart, nid, shiftTicks, g;
        for (t = 0; t < unlockedTracks.length; t++) {
            clips = unlockedTracks[t].track.clips;
            for (c = 0; c < clips.numItems; c++) {
                clip = clips[c];
                cStart = Number(clip.start.ticks);
                if (cStart < (firstEnd - halfFrameTicks)) {
                    continue;
                }
                shiftTicks = 0;
                for (g = 0; g < gaps.length; g++) {
                    if (gaps[g].endTicks <= (cStart + halfFrameTicks)) {
                        shiftTicks += (gaps[g].endTicks - gaps[g].startTicks);
                    }
                }
                if (shiftTicks <= 0) {
                    continue;
                }
                nid = getClipNodeId(clip);
                items.push({
                    track: unlockedTracks[t].track,
                    nodeId: nid,
                    index: c,
                    origStart: cStart,
                    targetStart: Math.max(0, cStart - shiftTicks),
                    shiftTicks: shiftTicks
                });
            }
        }

        // Process strictly left-to-right so every clip slides into already-vacated space
        items.sort(function (a, b) { return a.origStart - b.origStart; });

        var moved = 0;
        var unsupported = false;
        var i, it, liveClip, curStart, actualDelta, moveTime, res;
        for (i = 0; i < items.length; i++) {
            it = items[i];
            liveClip = findClipByNodeId(it.track, it.nodeId, it.origStart, halfFrameTicks, it.index);
            if (!liveClip) {
                continue;
            }
            curStart = Number(liveClip.start.ticks);
            // Already shifted automatically (e.g. linked audio/video partner)
            if (Math.abs(curStart - it.targetStart) <= halfFrameTicks) {
                continue;
            }
            if (Math.abs(curStart - it.origStart) > halfFrameTicks) {
                continue;
            }
            if (typeof liveClip.move !== "function") {
                unsupported = true;
                break;
            }
            actualDelta = it.targetStart - curStart;
            if (actualDelta >= 0) {
                continue;
            }
            try {
                moveTime = new Time();
                moveTime.ticks = formatTicks(actualDelta);
                res = liveClip.move(moveTime);
                if (Math.abs(Number(liveClip.start.ticks) - it.targetStart) <= halfFrameTicks || res === 0) {
                    moved++;
                } else {
                    // Some builds expect seconds or negative shift only after frame snapping
                    moveTime = new Time();
                    moveTime.seconds = actualDelta / TICKS_PER_SECOND;
                    liveClip.move(moveTime);
                    if (Math.abs(Number(liveClip.start.ticks) - it.targetStart) <= halfFrameTicks) {
                        moved++;
                    }
                }
            } catch (eMove) {
                unsupported = true;
                break;
            }
        }
        return { moved: moved, unsupported: unsupported, skippedGaps: 0 };
    }

    function applyAutoRazorCuts(payloadJson) {
        if (isAE()) { return toJson({ ok: false, error: "Silence Cutter is not available in After Effects." }); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({ ok: false, error: "No active sequence found." });
            }

            var payload = parseJsonInput(payloadJson);
            var segments = payload.segments || [];
            var rangeStart = Number(payload.rangeStart || 0);
            var rangeEnd = Number(payload.rangeEnd || 0);
            var cutMode = payload.cutMode === "ripple" ? "ripple" : "cut_only";
            var disableSilentClips = Boolean(payload.disableSilentClips);

            if (segments.length === 0) {
                return toJson({
                    ok: true,
                    sequenceName: app.project.activeSequence.name,
                    razorPointsApplied: 0,
                    trackCutsApplied: 0,
                    clipsRemoved: 0,
                    disabledClips: 0,
                    gapsClosed: 0,
                    gapsSkipped: 0,
                    rippleWarning: ""
                });
            }

            app.enableQE();
            var seq = app.project.activeSequence;
            var qeSeq = qe.project.getActiveSequence();
            if (!qeSeq) {
                return toJson({ ok: false, error: "Could not access QE active sequence." });
            }

            var unlockedTracks = buildUnlockedTrackCache(seq, qeSeq);
            var ticksPerFrame = getTicksPerFrame(seq);
            var halfFrameTicks = ticksPerFrame * 0.5;
            var seqEndSec = getSequenceEndSeconds(seq);
            var seqEndTicks = seqEndSec * TICKS_PER_SECOND;
            var originalPos = seq.getPlayerPosition();

            var minAllowedTicks = secondsToSnappedTicks(Math.max(0, rangeStart), ticksPerFrame);
            var maxAllowedTicks = rangeEnd > 0
                ? Math.min(seqEndTicks, secondsToSnappedTicks(rangeEnd, ticksPerFrame))
                : seqEndTicks;

            var stats = {
                razorPointsApplied: 0,
                trackCutsApplied: 0
            };
            var clipsRemoved = 0;
            var disabledClips = 0;
            var gapsClosed = 0;
            var gapsSkipped = 0;
            var rippleWarning = "";
            var i, seg, sTicks, eTicks;
            var frameSec = ticksPerFrame / TICKS_PER_SECOND;

            // Normalize, clamp, and merge frame-touching/overlapping segments for clean undo & ripple safety
            var rawSegs = [];
            var clampMax = rangeEnd > 0 ? Math.min(seqEndSec, rangeEnd) : seqEndSec;
            var clampMin = Math.max(0, rangeStart);
            var ns, ne;
            for (i = 0; i < segments.length; i++) {
                ns = Math.max(clampMin, Number(segments[i].start));
                ne = Math.min(clampMax, Number(segments[i].end));
                if (isFinite(ns) && isFinite(ne) && (ne - ns) >= (frameSec * 0.75)) {
                    rawSegs.push({ start: ns, end: ne });
                }
            }
            rawSegs.sort(function (a, b) { return a.start - b.start; });
            var cleanSegments = [];
            for (i = 0; i < rawSegs.length; i++) {
                if (cleanSegments.length > 0 && rawSegs[i].start <= (cleanSegments[cleanSegments.length - 1].end + frameSec * 0.5)) {
                    if (rawSegs[i].end > cleanSegments[cleanSegments.length - 1].end) {
                        cleanSegments[cleanSegments.length - 1].end = rawSegs[i].end;
                    }
                } else {
                    cleanSegments.push({ start: rawSegs[i].start, end: rawSegs[i].end });
                }
            }

            // Build deduplicated razor points & snapped tick segments
            var rawPoints = [];
            var silenceSecRanges = [];
            var tickSegs = [];
            for (i = 0; i < cleanSegments.length; i++) {
                seg = cleanSegments[i];
                sTicks = secondsToSnappedTicks(seg.start, ticksPerFrame);
                // Speech starts at seg.end: snap to the frame that contains it, never past the first letter.
                eTicks = Math.floor(((seg.end + 0.0005) * TICKS_PER_SECOND) / ticksPerFrame) * ticksPerFrame;
                if (eTicks <= sTicks) {
                    continue;
                }
                tickSegs.push({ startTicks: sTicks, endTicks: eTicks, startSec: seg.start, endSec: seg.end });
                if (sTicks > 0 && sTicks < seqEndTicks && sTicks >= (minAllowedTicks - halfFrameTicks) && sTicks <= (maxAllowedTicks + halfFrameTicks)) {
                    rawPoints.push(sTicks);
                }
                if (eTicks > 0 && eTicks < seqEndTicks && eTicks >= (minAllowedTicks - halfFrameTicks) && eTicks <= (maxAllowedTicks + halfFrameTicks)) {
                    rawPoints.push(eTicks);
                }
                silenceSecRanges.push({
                    start: Number(seg.start),
                    end: Number(seg.end)
                });
            }

            rawPoints.sort(function (a, b) { return a - b; });
            var cutTicksList = [];
            for (i = 0; i < rawPoints.length; i++) {
                if (cutTicksList.length === 0 || Math.abs(rawPoints[i] - cutTicksList[cutTicksList.length - 1]) >= halfFrameTicks) {
                    cutTicksList.push(rawPoints[i]);
                }
            }

            var linkGroups = [], pieceSets = [], linkFailed = 0;
            try { linkGroups = snapshotLinkGroups(unlockedTracks, cutTicksList); } catch (eSnap) {}

            try {
                // Step 1: Apply ALL verified razor cuts cleanly BEFORE any removals or shifts
                var direct = cutTicksList.length > 2 && canRazorWithoutPlayhead(seq, qeSeq, cutTicksList, ticksPerFrame);
                for (i = 0; i < cutTicksList.length; i++) {
                    razorAtTicks(cutTicksList[i], unlockedTracks, seq, qeSeq, stats, ticksPerFrame, direct);
                }
                try { pieceSets = collectPieceSets(linkGroups, cutTicksList, halfFrameTicks); } catch (eSets) {}

                if (cutMode === "ripple") {
                    // Step 2A: Lift all silent clips cleanly across unlocked tracks (no premature ripple!)
                    var liftRes = liftSilentClips(unlockedTracks, tickSegs, halfFrameTicks);
                    var clearedGaps = liftRes.cleared;
                    clipsRemoved += liftRes.lifted;
                    gapsSkipped += liftRes.skipped;

                    // Step 2B: Single-pass left-to-right gap close across ALL unlocked tracks (keeps A/V & B-roll in sync!)
                    if (clearedGaps.length > 0) {
                        var closeRes = closeClearedGapsSyncSafe(unlockedTracks, clearedGaps, halfFrameTicks);
                        gapsClosed = closeRes.unsupported ? 0 : clearedGaps.length;
                        if (closeRes.unsupported) {
                            rippleWarning = "Clips were removed safely, but this Premiere version does not support TrackItem.move() for automatic gap closing.";
                        }
                    }
                    if (gapsSkipped > 0 && !rippleWarning) {
                        rippleWarning = gapsSkipped + " segment(s) left lifted to avoid overlapping uncut clips on unlocked tracks.";
                    }
                } else if (disableSilentClips) {
                    disabledClips = disableClipsInSilenceRanges(silenceSecRanges, unlockedTracks);
                }
                try { pieceSets = pieceSets.concat(sameSourceSets(unlockedTracks, ticksPerFrame)); } catch (eSame) {}
                try { linkFailed = relinkPieceSets(seq, unlockedTracks, pieceSets); } catch (eRelink) { linkFailed = pieceSets.length; }
                if (linkFailed > 0) {
                    rippleWarning += (rippleWarning ? " " : "") + linkFailed + " piece(s) could not be re-linked (video/audio).";
                }
            } finally {
                if (originalPos && originalPos.ticks) {
                    try {
                        seq.setPlayerPosition(originalPos.ticks);
                    } catch (eRestore) {}
                }
            }

            return toJson({
                ok: true,
                sequenceName: seq.name,
                razorPointsApplied: stats.razorPointsApplied,
                trackCutsApplied: stats.trackCutsApplied,
                clipsRemoved: clipsRemoved,
                disabledClips: disabledClips,
                gapsClosed: gapsClosed,
                gapsSkipped: gapsSkipped,
                rippleWarning: rippleWarning
            });
        } catch (err) {
            return toJson({
                ok: false,
                error: "ExtendScript razor error: " + err.toString()
            });
        }
    }

    // ================================================================
    // Host detection + After Effects branch (ES3 only: no let/const/arrows/template literals)
    // ================================================================

    // ================================================================

    function isAE() {
        try {
            if (typeof BridgeTalk !== "undefined" && BridgeTalk.appName) {
                return String(BridgeTalk.appName).toLowerCase().indexOf("aftereffects") === 0;
            }
        } catch (eBt) {}
        try {
            return (typeof CompItem !== "undefined" && typeof app.project.activeSequence === "undefined");
        } catch (eAe) {}
        return false;
    }

    function getHostInfo() {
        try {
            var ver = "";
            try { ver = app.version ? String(app.version) : ""; } catch (eVer) {}
            if (isAE()) {
                var ai = app.project ? app.project.activeItem : null;
                var hasComp = Boolean(ai && (ai instanceof CompItem));
                return toJson({ ok: true, host: "AEFT", appVersion: ver, hasTarget: hasComp, targetName: hasComp ? ai.name : "" });
            }
            var seq = app.project ? app.project.activeSequence : null;
            return toJson({ ok: true, host: "PPRO", appVersion: ver, hasTarget: Boolean(seq), targetName: seq ? seq.name : "" });
        } catch (err) {
            return toJson({ ok: false, error: err.toString() });
        }
    }

    function aeActiveComp() {
        var item = app.project ? app.project.activeItem : null;
        if (item && (item instanceof CompItem)) {
            return item;
        }
        return null;
    }

    function aeGetProjectDir() {
        try {
            var comp = aeActiveComp();
            if (!comp) {
                return toJson({ ok: false, error: "No active composition open in After Effects." });
            }
            var dir = "";
            var onC = false;
            if (app.project && app.project.file && app.project.file.parent && app.project.file.parent.exists) {
                var rawDir = app.project.file.parent.fsName;
                if (/^[cC]:/.test(rawDir)) {
                    onC = true;
                } else {
                    dir = rawDir;
                }
            }
            return toJson({ ok: true, projectDir: dir, isOnCDrive: onC, sequenceName: comp.name });
        } catch (err) {
            return toJson({ ok: false, error: "Project path error: " + err.toString() });
        }
    }

    function aeInspectContext(scopeMode) {
        try {
            var comp = aeActiveComp();
            if (!comp) {
                return toJson({ ok: false, error: "No active composition open in After Effects." });
            }
            var rangeStart = 0;
            var rangeEnd = Number(comp.duration);
            var hasInOut = false;
            if (scopeMode !== "full") {
                var ws = Number(comp.workAreaStart);
                var we = ws + Number(comp.workAreaDuration);
                if (we > ws && (ws > 0.001 || we < rangeEnd - 0.001)) {
                    rangeStart = ws;
                    rangeEnd = we;
                    hasInOut = true;
                }
            }
            var slices = [];
            var skipped = [];
            var i, layer, src, mp, ovStart, ovEnd, speed, srcStart, srcEnd, st;
            for (i = 1; i <= comp.numLayers; i++) {
                layer = comp.layer(i);
                try {
                    if (!layer.hasAudio) { skipped.push(i + ":no-audio"); continue; }
                    if (layer.audioEnabled === false) { skipped.push(i + ":audio-off"); continue; }
                    src = layer.source;
                    if (!src || !src.mainSource || !(src.mainSource instanceof FileSource) || !src.mainSource.file) { skipped.push(i + ":not-file"); continue; }
                    mp = src.mainSource.file.fsName;
                } catch (eLy) {
                    skipped.push(i + ":error");
                    continue;
                }
                ovStart = Math.max(rangeStart, Number(layer.inPoint));
                ovEnd = Math.min(rangeEnd, Number(layer.outPoint));
                if ((ovEnd - ovStart) < 0.04) { skipped.push(i + ":out-of-range"); continue; }
                st = Number(layer.stretch);
                speed = (st > 0) ? (100 / st) : 1;
                srcStart = Math.max(0, (ovStart - Number(layer.startTime)) * speed);
                srcEnd = srcStart + (ovEnd - ovStart) * speed;
                slices.push({
                    mediaPath: mp,
                    clipName: layer.name,
                    seqStart: Math.round(ovStart * 10000) / 10000,
                    seqEnd: Math.round(ovEnd * 10000) / 10000,
                    sourceStart: Math.round(srcStart * 10000) / 10000,
                    sourceEnd: Math.round(srcEnd * 10000) / 10000,
                    speed: speed
                });
            }
            var projDir = "";
            try {
                if (app.project.file && !/^[cC]:/.test(app.project.file.parent.fsName)) {
                    projDir = app.project.file.parent.fsName;
                }
            } catch (eP) {}
            return toJson({
                ok: true,
                projectDir: projDir,
                sequenceName: comp.name,
                sequenceDuration: Math.round(Number(comp.duration) * 10000) / 10000,
                hasInOut: hasInOut,
                inPoint: hasInOut ? Math.round(rangeStart * 10000) / 10000 : -1,
                outPoint: hasInOut ? Math.round(rangeEnd * 10000) / 10000 : -1,
                effectiveScope: hasInOut ? "inout" : "full",
                usedFallbackFull: (scopeMode !== "full" && !hasInOut),
                rangeStart: Math.round(rangeStart * 10000) / 10000,
                rangeEnd: Math.round(rangeEnd * 10000) / 10000,
                inOutDebug: "AEFT work area",
                slices: slices,
                skipped: skipped,
                warning: slices.length ? "" : "No audio layers with source files found in this composition range."
            });
        } catch (err) {
            return toJson({ ok: false, error: "After Effects inspect error: " + err.toString() });
        }
    }

    function parseSrtTimeSec(ts) {
        var m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(String(ts || ""));
        if (!m) { return 0; }
        var msStr = String(m[4] + "00").substring(0, 3);
        return parseInt(m[1], 10) * 3600 +
            parseInt(m[2], 10) * 60 +
            parseInt(m[3], 10) +
            parseInt(msStr, 10) / 1000;
    }

    function parseSrtContent(rawText) {
        var text = String(rawText || "");
        if (text.length > 0 && text.charCodeAt(0) === 65279) {
            text = text.substring(1);
        }
        var blocks = text.split(/\r?\n\r?\n+/);
        var cues = [];
        var i, j, lines, ln, timeLine, parts, arrow;
        for (i = 0; i < blocks.length; i++) {
            lines = blocks[i].split(/\r?\n/);
            timeLine = "";
            parts = [];
            for (j = 0; j < lines.length; j++) {
                ln = String(lines[j] || "").replace(/^\s+|\s+$/g, "");
                if (!ln) { continue; }
                if (!timeLine && ln.indexOf("-->") !== -1) {
                    timeLine = ln;
                    continue;
                }
                if (!timeLine && /^\d+$/.test(ln)) {
                    continue;
                }
                parts.push(ln);
            }
            if (timeLine && parts.length > 0) {
                arrow = timeLine.split("-->");
                cues.push({
                    startSec: parseSrtTimeSec(arrow[0]),
                    endSec: parseSrtTimeSec(arrow[1]),
                    text: parts.join("\r")
                });
            }
        }
        return cues;
    }

    function aeDropCaptionsToComp(srtPath, startOffsetSec) {
        try {
            var comp = aeActiveComp();
            if (!comp) {
                return toJson({ ok: false, error: "No active composition open in After Effects." });
            }
            var f = new File(srtPath);
            if (!f.exists) {
                return toJson({ ok: false, error: "SRT file not found: " + srtPath });
            }
            f.encoding = "UTF-8";
            if (!f.open("r")) {
                return toJson({ ok: false, error: "Could not read SRT file: " + srtPath });
            }
            var content = f.read();
            f.close();

            var cues = parseSrtContent(content);
            if (!cues.length) {
                return toJson({ ok: false, error: "No valid caption cues found in SRT." });
            }

            var offset = Math.max(0, Number(startOffsetSec) || 0);
            var minStart = cues[0].startSec + offset;
            var maxEnd = cues[cues.length - 1].endSec + offset;
            var frameDur = Number(comp.frameDuration) || 0.04;
            var fontSize = Math.max(36, Math.round(comp.height * 0.052));
            var strokeW = Math.max(2, Math.round(fontSize * 0.07));
            var posX = comp.width * 0.5;
            var posY = comp.height * 0.82;

            app.beginUndoGroup("MVP Drop Captions");
            try {
                var li, existingLayer;
                for (li = comp.numLayers; li >= 1; li--) {
                    existingLayer = comp.layer(li);
                    if (existingLayer && (existingLayer instanceof TextLayer) &&
                        String(existingLayer.comment || "").indexOf("MVP_Caption") !== -1) {
                        if (Number(existingLayer.outPoint) > minStart + 0.01 &&
                            Number(existingLayer.inPoint) < maxEnd - 0.01) {
                            try { existingLayer.remove(); } catch (eRmOld) {}
                        }
                    }
                }

                var idx, cue, inSec, outSec, layer, tdProp, td;
                for (idx = cues.length - 1; idx >= 0; idx--) {
                    cue = cues[idx];
                    inSec = Math.max(0, cue.startSec + offset);
                    outSec = Math.max(inSec + frameDur, cue.endSec + offset);
                    if (inSec >= Number(comp.duration)) { continue; }
                    if (outSec > Number(comp.duration)) { outSec = Number(comp.duration); }

                    layer = comp.layers.addText(cue.text);
                    layer.comment = "MVP_Caption";
                    layer.name = "[CL " + (idx + 1) + "] " + cue.text.replace(/\r|\n/g, " ").substring(0, 26);

                    try {
                        tdProp = layer.property("ADBE Text Properties").property("ADBE Text Document");
                        td = tdProp.value;
                        td.fontSize = fontSize;
                        td.applyFill = true;
                        td.fillColor = [1, 1, 1];
                        td.applyStroke = true;
                        td.strokeColor = [0.06, 0.06, 0.08];
                        td.strokeWidth = strokeW;
                        td.strokeOverFill = false;
                        if (typeof ParagraphJustification !== "undefined") {
                            td.justification = ParagraphJustification.CENTER_JUSTIFY;
                        }
                        td.text = cue.text;
                        tdProp.setValue(td);
                    } catch (eTd) {}

                    try {
                        layer.property("ADBE Transform Group").property("ADBE Position").setValue([posX, posY]);
                    } catch (ePos) {}

                    layer.startTime = inSec;
                    layer.inPoint = inSec;
                    layer.outPoint = outSec;
                    layer.moveToBeginning();
                }
            } finally {
                app.endUndoGroup();
            }
            return toJson({ ok: true, sequenceName: comp.name, count: cues.length });
        } catch (err) {
            return toJson({ ok: false, error: "After Effects caption layer error: " + err.toString() });
        }
    }

    // ================================================================
    // Animation & Custom Bezier Keyframe Engine (Premiere Pro + After Effects)
    // ================================================================

    function evalCubicBezier(xTarget, x1, y1, x2, y2) {
        if (xTarget <= 0) { return 0; }
        if (xTarget >= 1) { return 1; }
        var cx = 3.0 * x1;
        var bx = 3.0 * (x2 - x1) - cx;
        var ax = 1.0 - cx - bx;
        var cy = 3.0 * y1;
        var by = 3.0 * (y2 - y1) - cy;
        var ay = 1.0 - cy - by;
        var s = xTarget;
        var iter, xs, dx;
        for (iter = 0; iter < 6; iter++) {
            xs = ((ax * s + bx) * s + cx) * s - xTarget;
            if (Math.abs(xs) < 0.0005) { break; }
            dx = (3.0 * ax * s + 2.0 * bx) * s + cx;
            if (Math.abs(dx) < 0.00001) { break; }
            s = s - xs / dx;
            if (s < 0) { s = 0; } else if (s > 1) { s = 1; }
        }
        return ((ay * s + by) * s + cy) * s;
    }

    function setAnimatorPropSafe(animProps, matchName, val2d, val3d) {
        var p = animProps.addProperty(matchName);
        if (!p) { return; }
        try {
            var cur = p.value;
            if (cur instanceof Array && cur.length === 3 && val3d) {
                p.setValue(val3d);
            } else {
                p.setValue(val2d);
            }
        } catch (eSet) {
            try { p.setValue(val2d); } catch (eSet2) {}
        }
    }

    function applyAeKeyEase(prop, keyIdx, infIn, infOut) {
        try {
            var eIn = new KeyframeEase(0, Math.max(5, Math.min(99, infIn)));
            var eOut = new KeyframeEase(0, Math.max(5, Math.min(99, infOut)));
            var pvt = prop.propertyValueType;
            if (typeof PropertyValueType !== "undefined") {
                if (pvt === PropertyValueType.ThreeD) {
                    prop.setTemporalEaseAtKey(keyIdx, [eIn, eIn, eIn], [eOut, eOut, eOut]);
                    return;
                }
                if (pvt === PropertyValueType.TwoD) {
                    prop.setTemporalEaseAtKey(keyIdx, [eIn, eIn], [eOut, eOut]);
                    return;
                }
            }
            prop.setTemporalEaseAtKey(keyIdx, [eIn], [eOut]);
        } catch (eEase) {}
    }

    function aeClearKeysInSpan(prop, minT, maxT) {
        if (!prop || !prop.numKeys) { return; }
        var k, kt;
        for (k = prop.numKeys; k >= 1; k--) {
            kt = Number(prop.keyTime(k));
            if (kt >= minT - 0.005 && kt <= maxT + 0.005) {
                try { prop.removeKey(k); } catch (eRk) {}
            }
        }
    }

    function aeSlideOffset(dir, dist) {
        if (dir === "down") { return [0, -dist]; }
        if (dir === "left") { return [dist, 0]; }
        if (dir === "right") { return [-dist, 0]; }
        return [0, dist];
    }

    function aeRefreshMarkers(layer, enableIn, tIn, enableOut, tOut) {
        var markerProp = layer.property("ADBE Marker");
        if (!markerProp) { return; }
        var mk, mv;
        for (mk = markerProp.numKeys; mk >= 1; mk--) {
            try {
                mv = markerProp.keyValue(mk);
                if (mv && (mv.comment === "IN" || mv.comment === "OUT")) {
                    markerProp.removeKey(mk);
                }
            } catch (eMk) {}
        }
        if (enableIn) {
            try { markerProp.setValueAtTime(tIn, new MarkerValue("IN")); } catch (eInM) {}
        }
        if (enableOut) {
            try { markerProp.setValueAtTime(tOut, new MarkerValue("OUT")); } catch (eOutM) {}
        }
    }

    function aeLayerHasArabic(layer) {
        try {
            var tp = layer.property("ADBE Text Properties");
            if (!tp) { return false; }
            var td = tp.property("ADBE Text Document").value;
            var s = td && td.text ? String(td.text) : "";
            return /[\u0600-\u06FF]/.test(s);
        } catch (eAr) {
            return false;
        }
    }

    function aeCenterLayerAnchor(layer, sampleTime) {
        if (!(layer instanceof TextLayer) || typeof layer.sourceRectAtTime !== "function") {
            return;
        }
        try {
            var rect = layer.sourceRectAtTime(sampleTime, false);
            if (!rect || !(rect.width > 0) || !(rect.height > 0)) { return; }
            var trGrp = layer.property("ADBE Transform Group");
            var ancProp = trGrp.property("ADBE Anchor Point");
            var posProp = trGrp.property("ADBE Position");
            if (ancProp.numKeys > 0) { return; }
            var curAnc = ancProp.value;
            var curPos = posProp.valueAtTime(sampleTime, false);
            var targetAncX = rect.left + rect.width * 0.5;
            var targetAncY = rect.top + rect.height * 0.5;
            var dx = targetAncX - curAnc[0];
            var dy = targetAncY - curAnc[1];
            if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) { return; }
            var is3dA = (curAnc instanceof Array && curAnc.length === 3);
            var is3dP = (curPos instanceof Array && curPos.length === 3);
            ancProp.setValue(is3dA ? [targetAncX, targetAncY, curAnc[2]] : [targetAncX, targetAncY]);
            var nextPos = is3dP ? [curPos[0] + dx, curPos[1] + dy, curPos[2]] : [curPos[0] + dx, curPos[1] + dy];
            if (posProp.numKeys > 0) {
                posProp.setValueAtTime(sampleTime, nextPos);
            } else {
                posProp.setValue(nextPos);
            }
        } catch (eAnc) {}
    }

    function aeApplyLayerKeyframes(layer, cfg, comp) {
        var trGrp = layer.property("ADBE Transform Group");
        if (!trGrp) { return false; }

        // Clean any prior MVP animators so whole-layer keyframes never double-apply
        try {
            var tp = layer.property("ADBE Text Properties");
            if (tp) {
                var anms = tp.property("ADBE Text Animators");
                var ai;
                for (ai = anms.numProperties; ai >= 1; ai--) {
                    if (anms.property(ai).name.indexOf("MVP ") === 0) {
                        anms.property(ai).remove();
                    }
                }
            }
        } catch (eCleanTxt) {}

        try {
            var oldFx = layer.property("ADBE Effect Parade");
            for (var fx = oldFx.numProperties; fx >= 1; fx--) {
                if (oldFx.property(fx).name.indexOf("MVP Strength") === 0) { oldFx.property(fx).remove(); }
            }
        } catch (eOldFx) {}

        var inPt = Number(layer.inPoint);
        var outPt = Number(layer.outPoint);
        var span = Math.max(0.10, outPt - inPt);
        var inDur = Math.min(cfg.inDuration, span * 0.48);
        var outDur = Math.min(cfg.outDuration, span * 0.48);
        var tIn = inPt + inDur;
        var tOut = outPt - outDur;
        if (cfg.enableIn && cfg.enableOut && tOut <= tIn + 0.02) {
            tIn = inPt + span * 0.40;
            tOut = outPt - span * 0.40;
        }
        var midT = (inPt + outPt) * 0.5;

        aeCenterLayerAnchor(layer, midT);

        var scaleProp = trGrp.property("ADBE Scale");
        var posProp = trGrp.property("ADBE Position");
        var opProp = trGrp.property("ADBE Opacity");

        var baseScale = scaleProp.valueAtTime(midT, false);
        var basePos = posProp.valueAtTime(midT, false);
        var baseOp = num(opProp.valueAtTime(midT, false), 100);

        aeClearKeysInSpan(scaleProp, inPt, outPt);
        aeClearKeysInSpan(posProp, inPt, outPt);
        aeClearKeysInSpan(opProp, inPt, outPt);
        try { scaleProp.setValue(baseScale); } catch (eBs) {}
        try { posProp.setValue(basePos); } catch (eBp) {}
        try { opProp.setValue(baseOp); } catch (eBo) {}

        var infOut = cfg.infOut;
        var infIn = cfg.infIn;
        var startOpVal = Math.max(0, Math.min(100, cfg.startOpacity));
        var startScaleRatio = cfg.preset === "slide" ? 1 : Math.max(0, cfg.startScale) / 100.0;
        var peakRatio = cfg.preset === "pop" ? Math.max(1.12, Number(cfg.bezier[1]) || 1.15) : Math.max(1.0, Number(cfg.bezier[1]) || 1.0);
        var slideDist = cfg.travelPx > 0 ? cfg.travelPx : Math.max(28, Math.round(comp.height * 0.055));
        var dxy = aeSlideOffset(cfg.direction, slideDist);
        var is3dScale = (baseScale instanceof Array && baseScale.length === 3);
        var is3dPos = (basePos instanceof Array && basePos.length === 3);

        var initScale = is3dScale
            ? [baseScale[0] * startScaleRatio, baseScale[1] * startScaleRatio, baseScale[2]]
            : [baseScale[0] * startScaleRatio, baseScale[1] * startScaleRatio];

        if (cfg.preset === "pop") {
            var peakScale = is3dScale
                ? [baseScale[0] * peakRatio, baseScale[1] * peakRatio, baseScale[2]]
                : [baseScale[0] * peakRatio, baseScale[1] * peakRatio];
            if (cfg.enableIn) {
                scaleProp.setValueAtTime(inPt, initScale);
                scaleProp.setValueAtTime(inPt + inDur * 0.62, peakScale);
                scaleProp.setValueAtTime(tIn, baseScale);
                opProp.setValueAtTime(inPt, startOpVal);
                opProp.setValueAtTime(tIn, baseOp);
            }
            if (cfg.enableOut) {
                scaleProp.setValueAtTime(tOut, baseScale);
                scaleProp.setValueAtTime(outPt, initScale);
                opProp.setValueAtTime(tOut, baseOp);
                opProp.setValueAtTime(outPt, startOpVal);
            }
        } else if (cfg.preset === "slide") {
            var offPos = is3dPos
                ? [basePos[0] + dxy[0], basePos[1] + dxy[1], basePos[2]]
                : [basePos[0] + dxy[0], basePos[1] + dxy[1]];
            var exitPos = is3dPos
                ? [basePos[0] - dxy[0], basePos[1] - dxy[1], basePos[2]]
                : [basePos[0] - dxy[0], basePos[1] - dxy[1]];
            if (cfg.enableIn) {
                posProp.setValueAtTime(inPt, offPos);
                posProp.setValueAtTime(tIn, basePos);
                opProp.setValueAtTime(inPt, startOpVal);
                opProp.setValueAtTime(tIn, baseOp);
                if (Math.abs(startScaleRatio - 1.0) > 0.01) {
                    scaleProp.setValueAtTime(inPt, initScale);
                    scaleProp.setValueAtTime(tIn, baseScale);
                }
            }
            if (cfg.enableOut) {
                posProp.setValueAtTime(tOut, basePos);
                posProp.setValueAtTime(outPt, exitPos);
                opProp.setValueAtTime(tOut, baseOp);
                opProp.setValueAtTime(outPt, startOpVal);
            }
        } else if (cfg.preset === "blur") {
            var fxParade = layer.property("ADBE Effect Parade");
            var blurFx = null;
            if (fxParade) {
                var fi;
                for (fi = 1; fi <= fxParade.numProperties; fi++) {
                    if (fxParade.property(fi).name === "MVP Blur") {
                        blurFx = fxParade.property(fi);
                        break;
                    }
                }
                if (!blurFx) {
                    try {
                        blurFx = fxParade.addProperty("ADBE Gaussian Blur 2");
                        if (blurFx) { blurFx.name = "MVP Blur"; }
                    } catch (eAddBlur) {}
                }
            }
            var blurProp = blurFx ? blurFx.property(1) : null;
            var bStrength = cfg.blurAmount > 0 ? cfg.blurAmount : 32;
            if (blurProp) {
                aeClearKeysInSpan(blurProp, inPt, outPt);
                if (cfg.enableIn) {
                    blurProp.setValueAtTime(inPt, bStrength);
                    blurProp.setValueAtTime(tIn, 0);
                }
                if (cfg.enableOut) {
                    blurProp.setValueAtTime(tOut, 0);
                    blurProp.setValueAtTime(outPt, bStrength);
                }
                var bk;
                for (bk = 1; bk <= blurProp.numKeys; bk++) {
                    applyAeKeyEase(blurProp, bk, infIn, infOut);
                }
            }
            if (cfg.enableIn) {
                opProp.setValueAtTime(inPt, startOpVal);
                opProp.setValueAtTime(tIn, baseOp);
                if (Math.abs(startScaleRatio - 1.0) > 0.01) {
                    scaleProp.setValueAtTime(inPt, initScale);
                    scaleProp.setValueAtTime(tIn, baseScale);
                }
            }
            if (cfg.enableOut) {
                opProp.setValueAtTime(tOut, baseOp);
                opProp.setValueAtTime(outPt, startOpVal);
            }
        } else {
            if (cfg.enableIn) {
                opProp.setValueAtTime(inPt, startOpVal);
                opProp.setValueAtTime(tIn, baseOp);
            }
            if (cfg.enableOut) {
                opProp.setValueAtTime(tOut, baseOp);
                opProp.setValueAtTime(outPt, startOpVal);
            }
        }

        var ki;
        for (ki = 1; ki <= scaleProp.numKeys; ki++) { applyAeKeyEase(scaleProp, ki, infIn, infOut); }
        for (ki = 1; ki <= posProp.numKeys; ki++) { applyAeKeyEase(posProp, ki, infIn, infOut); }
        for (ki = 1; ki <= opProp.numKeys; ki++) { applyAeKeyEase(opProp, ki, infIn, infOut); }

        aeRefreshMarkers(layer, cfg.enableIn, tIn, cfg.enableOut, tOut);
        return true;
    }

    // Removes whatever a previous MVP preset left on the layer, so a new choice replaces it
    function aeRemovePreviousAnimation(layer) {
        var i, hadMarkers = false;
        var anms = layer.property("ADBE Text Properties").property("ADBE Text Animators");
        for (i = anms.numProperties; i >= 1; i--) {
            if (anms.property(i).name.indexOf("MVP ") === 0) { anms.property(i).remove(); }
        }
        var fx = layer.property("ADBE Effect Parade");
        for (i = fx.numProperties; i >= 1; i--) {
            if (fx.property(i).name.indexOf("MVP ") === 0) { fx.property(i).remove(); }
        }
        var mp = layer.property("ADBE Marker");
        for (i = mp.numKeys; i >= 1; i--) {
            var c = mp.keyValue(i).comment;
            if (c === "IN" || c === "OUT") { hadMarkers = true; mp.removeKey(i); }
        }
        if (hadMarkers) {
            // older MVP versions keyed the layer transform directly
            var tr = layer.property("ADBE Transform Group");
            var names = ["ADBE Scale", "ADBE Position", "ADBE Opacity"];
            var mid = (Number(layer.inPoint) + Number(layer.outPoint)) / 2;
            for (i = 0; i < names.length; i++) {
                var p = tr.property(names[i]);
                if (p && p.numKeys) {
                    var rest = p.valueAtTime(mid, false);
                    aeClearKeysInSpan(p, Number(layer.inPoint), Number(layer.outPoint));
                    if (!p.numKeys) { p.setValue(rest); }
                }
            }
        }
    }

    // Expression Selector source: amount = how far each unit still is from its resting state
    function aeAmountExpression(cfg, o) {
        var c = o.curve;
        return [
            "function bz(p,a,b,c,d){if(p<=0)return 0;if(p>=1)return 1;var l=0,h=1,t=p;",
            "for(var i=0;i<22;i++){t=(l+h)/2;if(3*(1-t)*(1-t)*t*a+3*(1-t)*t*t*c+t*t*t<p)l=t;else h=t;}",
            "return 3*(1-t)*(1-t)*t*b+3*(1-t)*t*t*d+t*t*t;}",
            "function mk(n,d){var m=thisLayer.marker;for(var i=1;i<=m.numKeys;i++){if(m.key(i).comment==n)return m.key(i).time;}return d;}",
            "var n=Math.max(1,textTotal), idx=textIndex-1;",
            "var k=" + Math.max(0.1, cfg.stagger / 100) + ";",
            o.isOutro
                ? "var s=mk('OUT',outPoint-" + o.dur + "); var total=Math.max(0.05,outPoint-s); var el=total*(1-bz((time-s)/total,0.42,0,1,1));"
                : "var total=Math.max(0.05,mk('IN',inPoint+" + o.dur + ")-inPoint); var el=time-inPoint;",
            "var each=n>1?total/(1+(n-1)*k):total;",
            "var p=Math.max(0,Math.min(1,(el-idx*each*k)/each));",
            o.step
                ? "el>=(idx+1)*total/n-0.001?0:100;"
                : "100*(1-bz(p" + (o.speed ? "/" + o.speed : "") + "," + (o.isOutro ? "0.25,0.25,0.75,0.75" : c.join(",")) + "));"
        ].join("\n");
    }

    function aeAddMVPAnimator(layer, cfg, name, basedOn, propsList, o) {
        function animators() { return layer.property("ADBE Text Properties").property("ADBE Text Animators"); }
        var anim = animators().addProperty("ADBE Text Animator");
        anim.name = name;
        var i;
        for (i = 0; i < propsList.length; i++) {
            setAnimatorPropSafe(animators().property(name).property("ADBE Text Animator Properties"),
                propsList[i][0], propsList[i][1], propsList[i][2]);
        }
        var sel = animators().property(name).property("ADBE Text Selectors").addProperty("ADBE Text Expressible Selector");
        try { sel.property("ADBE Text Range Type2").setValue(basedOn); } catch (eBased) {}
        sel = animators().property(name).property("ADBE Text Selectors").property(1);
        sel.property("ADBE Text Expressible Amount").expression = aeAmountExpression(cfg, o);
    }

    function aeApplyTextAnimatorKeyframes(layer, cfg, comp) {
        if (!layer.property("ADBE Text Properties")) { return false; }
        var by = cfg.animateBy;
        // Joined Arabic letters must not move or scale one by one
        if (by === "char" && cfg.preset !== "type" && aeLayerHasArabic(layer)) { by = "word"; }
        var whole = by === "line";
        var basedOn = by === "char" ? 1 : (by === "word" ? 3 : 4);

        aeRemovePreviousAnimation(layer);

        var more = layer.property("ADBE Text Properties").property("ADBE Text More Options");
        if (more) {
            try { more.property("ADBE Text Anchor Point Option").setValue(by === "line" ? 3 : (whole ? 4 : (by === "char" ? 1 : 2))); } catch (eAo) {}
            try { more.property("ADBE Text Anchor Point Align").setValue([0, -50]); } catch (eAa) {}
        }

        var inPt = Number(layer.inPoint);
        var outPt = Number(layer.outPoint);
        var span = Math.max(0.10, outPt - inPt);
        var share = (cfg.enableIn && cfg.enableOut) ? 0.48 : 0.95;
        var inDur = Math.min(cfg.inDuration, span * share);
        var outDur = Math.min(cfg.outDuration, span * share);

        var fontSize = 60;
        try { fontSize = Number(layer.property("ADBE Text Properties").property("ADBE Text Document").value.fontSize) || 60; } catch (eFs) {}
        var dist = cfg.travelPx > 0 ? cfg.travelPx : Math.round(fontSize * 0.45);
        var xy = aeSlideOffset(cfg.direction, dist);

        function build(isOutro) {
            var tag = isOutro ? "OUT" : "IN";
            var dur = isOutro ? outDur : inDur;
            function opts(curve, extra) {
                var o = { curve: curve, dur: dur, isOutro: isOutro };
                if (extra) { for (var k in extra) { o[k] = extra[k]; } }
                return o;
            }
            var unit = whole ? 4 : basedOn;
            var fade = [["ADBE Text Opacity", 0, null]];
            if (cfg.preset === "type") {
                aeAddMVPAnimator(layer, cfg, "MVP " + tag, unit, fade, opts(cfg.bezier, { step: true }));
            } else if (cfg.preset === "pop") {
                aeAddMVPAnimator(layer, cfg, "MVP " + tag, unit,
                    [["ADBE Text Scale 3D", [15, 15], [15, 15, 100]]], opts(cfg.bezier));
                aeAddMVPAnimator(layer, cfg, "MVP " + tag + " Fade", unit, fade, opts([0, 0, 0.58, 1], { speed: 0.75 }));
            } else if (cfg.preset === "blur") {
                aeAddMVPAnimator(layer, cfg, "MVP " + tag, unit,
                    [["ADBE Text Scale 3D", [108, 108], [108, 108, 100]]], opts(cfg.bezier));
                aeAddMVPAnimator(layer, cfg, "MVP " + tag + " Blur", unit,
                    [["ADBE Text Blur", [cfg.blurAmount, cfg.blurAmount], null]], opts([0, 0, 0.58, 1]));
                aeAddMVPAnimator(layer, cfg, "MVP " + tag + " Fade", unit, fade, opts([0, 0, 0.58, 1], { speed: 0.75 }));
            } else {
                var sx = isOutro ? -xy[0] : xy[0], sy = isOutro ? -xy[1] : xy[1];
                aeAddMVPAnimator(layer, cfg, "MVP " + tag, unit,
                    [["ADBE Text Position 3D", [sx, sy], [sx, sy, 0]]], opts(cfg.bezier));
                aeAddMVPAnimator(layer, cfg, "MVP " + tag + " Fade", unit, fade, opts([0.33, 0, 0.67, 1]));
            }
        }

        if (cfg.enableIn) { build(false); }
        if (cfg.enableOut) { build(true); }
        aeRefreshMarkers(layer, cfg.enableIn, inPt + inDur, cfg.enableOut, outPt - outDur);
        return true;
    }

    // ---- Premiere Pro Real Editable Motion + Opacity (0% -> 100%) + Word-by-Word Reveal ----

    function pprFindProp(clip, compMatchName, propDisplayOrIndex) {
        if (!clip || !clip.components) { return null; }
        var i, j, comp, prop;
        for (i = 0; i < clip.components.numItems; i++) {
            comp = clip.components[i];
            if (!comp) { continue; }
            if (comp.matchName === compMatchName || comp.displayName === compMatchName) {
                for (j = 0; j < comp.properties.numItems; j++) {
                    prop = comp.properties[j];
                    if (prop && (prop.displayName === propDisplayOrIndex || j === propDisplayOrIndex)) {
                        return prop;
                    }
                }
            }
        }
        return null;
    }

    function pprSetKeySafe(prop, timeSec, val, interpType) {
        if (!prop) { return; }
        try {
            prop.addKey(timeSec);
            prop.setValueAtKey(timeSec, val, true);
            var mode = typeof interpType === "number" ? interpType : 5;
            try { prop.setInterpolationTypeAtKey(timeSec, mode, true); } catch (eInterp) {}
        } catch (eKey) {}
    }

    function pprResetTimeVarying(prop, restVal) {
        if (!prop) { return; }
        try {
            if (prop.isTimeVarying()) {
                prop.setTimeVarying(false);
            }
            if (typeof restVal !== "undefined" && restVal !== null) {
                prop.setValue(restVal, true);
            }
            prop.setTimeVarying(true);
        } catch (eTv) {}
    }

    function pprTryWordByWordTextKeys(clip, t0, inDur, wordDelaySec) {
        if (!clip || !clip.components) { return false; }
        var appliedAny = false;
        var i, j, comp, prop, rawVal;
        for (i = 0; i < clip.components.numItems; i++) {
            comp = clip.components[i];
            if (!comp) { continue; }
            if (comp.matchName === "AE.ADBE Text" || comp.displayName === "Text") {
                for (j = 0; j < comp.properties.numItems; j++) {
                    prop = comp.properties[j];
                    if (prop && (prop.displayName === "Source Text" || j === 0)) {
                        try {
                            rawVal = prop.getValue();
                            if (typeof rawVal === "string" && rawVal.length > 0 && rawVal.charAt(0) !== "{") {
                                var words = rawVal.replace(/^\s+|\s+$/g, "").split(/\s+/);
                                if (words.length > 1) {
                                    pprResetTimeVarying(prop, rawVal);
                                    var step = wordDelaySec > 0 ? wordDelaySec : Math.max(0.04, inDur / words.length);
                                    var w, built = "";
                                    for (w = 0; w < words.length; w++) {
                                        built = w === 0 ? words[0] : (built + " " + words[w]);
                                        pprSetKeySafe(prop, t0 + w * step, built, 4);
                                    }
                                    appliedAny = true;
                                }
                            }
                        } catch (eTxtKey) {}
                    }
                }
            }
        }
        return appliedAny;
    }

    function pprRestValue(prop, midSec, fallback) {
        if (!prop) { return fallback; }
        try {
            var v = prop.isTimeVarying() ? prop.getValueAtTime(midSec) : prop.getValue();
            if (v !== null && typeof v !== "undefined") { return v; }
        } catch (eRest) {}
        return fallback;
    }

    function pprFindBlur(clip) {
        return pprFindProp(clip, "AE.ADBE Gaussian Blur 2", 0) || pprFindProp(clip, "Gaussian Blur", 0);
    }

    // Adds Gaussian Blur through QE when the clip does not have it yet
    function pprEnsureBlur(clip) {
        var found = pprFindBlur(clip);
        if (found) { return found; }
        try {
            app.enableQE();
            var seq = app.project.activeSequence;
            var qeSeq = qe.project.getActiveSequence();
            var fx = qe.project.getVideoEffectByName("Gaussian Blur");
            var t, c, k, item;
            for (t = 0; t < seq.videoTracks.numTracks; t++) {
                for (c = 0; c < seq.videoTracks[t].clips.numItems; c++) {
                    if (seq.videoTracks[t].clips[c].nodeId !== clip.nodeId) { continue; }
                    var qeTrack = qeSeq.getVideoTrackAt(t);
                    for (k = 0; k < qeTrack.numItems; k++) {
                        item = qeTrack.getItemAt(k);
                        if (item && item.type !== "Empty" && Math.abs(Number(item.start.secs) - Number(clip.start.seconds)) < 0.02) {
                            item.addVideoEffect(fx);
                            return pprFindBlur(clip);
                        }
                    }
                }
            }
        } catch (eFx) {}
        return null;
    }

    // Mirrors the panel's live preview: same curves and timing, one linear key per frame
    function pprApplyClipKeyframes(clip, cfg, seqWidth, seqHeight, frameSec) {
        var scaleProp = pprFindProp(clip, "AE.ADBE Motion", "Scale") || pprFindProp(clip, "Motion", 1);
        var posProp = pprFindProp(clip, "AE.ADBE Motion", "Position") || pprFindProp(clip, "Motion", 0);
        var opProp = pprFindProp(clip, "AE.ADBE Opacity", "Opacity") || pprFindProp(clip, "Opacity", 0);
        if (!scaleProp && !opProp) { return false; }

        var span = Number(clip.end.seconds) - Number(clip.start.seconds);
        if (!(span > 0.08)) { return false; }
        var t0 = Math.max(0, Number(clip.inPoint.seconds) || 0);
        var t1 = t0 + span;
        var mid = t0 + span * 0.5;
        var inDur = Math.min(cfg.inDuration, span * 0.48);
        var outDur = Math.min(cfg.outDuration, span * 0.48);

        var baseScale = Number(pprRestValue(scaleProp, mid, 100)) || 100;
        var pv = pprRestValue(posProp, mid, [0.5, 0.5]);
        var basePos = [Number(pv[0]), Number(pv[1])];
        var baseOp = num(pprRestValue(opProp, mid, 100), 100);
        var blurProp = cfg.preset === "blur" ? pprEnsureBlur(clip) : pprFindBlur(clip);

        var startOp = Math.max(0, Math.min(100, cfg.startOpacity));
        var px = cfg.travelPx >= 0 ? cfg.travelPx : 64;
        var dx = 0, dy = 0;
        if (cfg.preset === "slide") {
            if (cfg.direction === "left") { dx = px / seqWidth; }
            else if (cfg.direction === "right") { dx = -px / seqWidth; }
            else if (cfg.direction === "down") { dy = -px / seqHeight; }
            else { dy = px / seqHeight; }
        }
        if (cfg.preset === "type") {
            var tx = px * 0.4;
            if (cfg.direction === "left") { dx = tx / seqWidth; }
            else if (cfg.direction === "right") { dx = -tx / seqWidth; }
            else if (cfg.direction === "down") { dy = -tx / seqHeight; }
            else { dy = tx / seqHeight; }
        }
        var startSc = 1;
        if (cfg.preset === "pop") { startSc = Math.max(0, cfg.startScale) / 100; }
        else if (cfg.preset === "blur") { startSc = cfg.startScale > 0 && cfg.startScale !== 100 ? cfg.startScale / 100 : 1.08; }
        var blurMax = cfg.preset === "blur" ? (cfg.blurAmount > 0 ? cfg.blurAmount : 32) : 0;

        var bz = cfg.bezier;
        var moveCurve = (cfg.preset === "pop" && bz[1] <= 1.05) ? [0.34, 1.45, 0.64, 1] : bz;
        function ease(u, k) { return evalCubicBezier(u, k[0], k[1], k[2], k[3]); }

        if (scaleProp) { pprResetTimeVarying(scaleProp, baseScale); }
        if (posProp) { pprResetTimeVarying(posProp, basePos); }
        if (opProp) { pprResetTimeVarying(opProp, baseOp); }
        if (blurProp) { pprResetTimeVarying(blurProp, 0); }

        // away: 0 = resting, 1 = fully at the start/exit state
        function writeKey(t, away, opAway, blurAway) {
            if (opProp) { pprSetKeySafe(opProp, t, baseOp + (startOp - baseOp) * Math.max(0, Math.min(1, opAway)), 0); }
            if (scaleProp && startSc !== 1) { pprSetKeySafe(scaleProp, t, Math.max(0, baseScale * (1 + (startSc - 1) * away)), 0); }
            if (posProp && (dx || dy)) { pprSetKeySafe(posProp, t, [basePos[0] + dx * away, basePos[1] + dy * away], 0); }
            if (blurProp && blurMax) { pprSetKeySafe(blurProp, t, blurMax * Math.max(0, Math.min(1, blurAway)), 0); }
        }

        var i, n, u;
        if (cfg.enableIn) {
            n = Math.max(2, Math.round(inDur / frameSec));
            for (i = 0; i <= n; i++) {
                u = i / n;
                writeKey(t0 + inDur * u,
                    1 - ease(u, moveCurve),
                    1 - ease(Math.min(1, u / 0.75), [0, 0, 0.58, 1]),
                    1 - ease(u, [0, 0, 0.58, 1]));
            }
        }
        if (cfg.enableOut) {
            n = Math.max(2, Math.round(outDur / frameSec));
            for (i = 0; i <= n; i++) {
                u = i / n;
                var e = ease(u, [0.42, 0, 1, 1]);
                writeKey(t1 - outDur + outDur * u, e, e, e);
            }
        }
        return cfg.preset !== "blur" || Boolean(blurProp);
    }

    function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

    function applyTextAnimation(payloadJson) {
        try {
            var opts = parseJsonInput(payloadJson);
            var bz = (opts.bezier && opts.bezier.length === 4)
                ? [num(opts.bezier[0], 0.22), num(opts.bezier[1], 1.0), num(opts.bezier[2], 0.36), num(opts.bezier[3], 1.0)]
                : [0.22, 1.0, 0.36, 1.0];
            var defInfOut = Math.max(10, Math.min(95, Math.round((1.0 - bz[0]) * 85 + 10)));
            var defInfIn = Math.max(10, Math.min(95, Math.round((1.0 - bz[2]) * 90 + 15)));
            var presetStr = String(opts.preset || "pop");
            var defStartScale = presetStr === "pop" ? 0 : (presetStr === "blur" ? 108 : 100);

            var cfg = {
                target: String(opts.target || "selected"),
                animateBy: String(opts.animateBy || "word"),
                preset: presetStr,
                direction: String(opts.direction || "up"),
                enableIn: opts.enableIn !== false,
                enableOut: Boolean(opts.enableOut),
                inDuration: Math.max(0.08, Math.min(4.0, Number(opts.inDuration || opts.duration) || 0.45)),
                outDuration: Math.max(0.08, Math.min(4.0, Number(opts.outDuration) || 0.35)),
                stagger: Math.max(0, Math.min(90, num(opts.stagger, 40))),
                startOpacity: typeof opts.startOpacity === "number" ? opts.startOpacity : 0,
                travelPx: typeof opts.travelPx === "number" ? opts.travelPx : 64,
                startScale: typeof opts.startScale === "number" ? opts.startScale : defStartScale,
                blurAmount: typeof opts.blurAmount === "number" ? opts.blurAmount : 32,
                wordDelay: Math.max(0.02, Math.min(0.60, Number(opts.wordDelay) || 0.08)),
                infOut: typeof opts.infOut === "number" ? Math.max(10, Math.min(95, opts.infOut)) : defInfOut,
                infIn: typeof opts.infIn === "number" ? Math.max(10, Math.min(95, opts.infIn)) : defInfIn,
                bezier: bz
            };

            if (!cfg.enableIn && !cfg.enableOut) {
                return toJson({ ok: false, error: "Enable IN, OUT, or both before applying." });
            }

            if (isAE()) {
                var comp = aeActiveComp();
                if (!comp) {
                    return toJson({ ok: false, error: "No active composition open in After Effects." });
                }
                var targets = [];
                var i, lyr;
                if (cfg.target === "selected") {
                    var sel = comp.selectedLayers;
                    for (i = 0; sel && i < sel.length; i++) {
                        targets.push(sel[i]);
                    }
                    if (!targets.length) {
                        return toJson({ ok: false, error: "Select at least one layer in the active composition." });
                    }
                } else {
                    for (i = 1; i <= comp.numLayers; i++) {
                        lyr = comp.layer(i);
                        if ((lyr instanceof TextLayer) && String(lyr.comment || "").indexOf("MVP_Caption") !== -1) {
                            targets.push(lyr);
                        }
                    }
                    if (!targets.length) {
                        for (i = 1; i <= comp.numLayers; i++) {
                            lyr = comp.layer(i);
                            if (lyr instanceof TextLayer) { targets.push(lyr); }
                        }
                    }
                    if (!targets.length) {
                        return toJson({ ok: false, error: "No text layers found in the active composition." });
                    }
                }

                var applied = 0;
                app.beginUndoGroup("MVP Animation");
                try {
                    for (i = 0; i < targets.length; i++) {
                        lyr = targets[i];
                        var useWholeLayer = !(lyr instanceof TextLayer);
                        if (useWholeLayer) {
                            if (aeApplyLayerKeyframes(lyr, cfg, comp)) { applied++; }
                        } else {
                            if (aeApplyTextAnimatorKeyframes(lyr, cfg, comp)) { applied++; }
                        }
                    }
                } finally {
                    app.endUndoGroup();
                }
                return toJson({ ok: true, count: applied, compName: comp.name, host: "AEFT" });
            }

            // Premiere Pro branch
            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var seqW = Number(seq.frameSizeHorizontal) || 1920;
            var seqH = Number(seq.frameSizeVertical) || 1080;
            var pprTargets = [];
            var c, t, trk;
            if (cfg.target === "selected") {
                var rawSel = seq.getSelection();
                for (c = 0; rawSel && c < rawSel.length; c++) {
                    if (rawSel[c].mediaType !== "Audio") {
                        pprTargets.push(rawSel[c]);
                    }
                }
                if (!pprTargets.length) {
                    return toJson({ ok: false, error: "Select at least one video or graphic clip on the Premiere timeline." });
                }
            } else {
                for (t = seq.videoTracks.numTracks - 1; t >= 0; t--) {
                    trk = seq.videoTracks[t];
                    if (trk && !trk.isLocked() && trk.clips.numItems > 0) {
                        for (c = 0; c < trk.clips.numItems; c++) {
                            pprTargets.push(trk.clips[c]);
                        }
                        break;
                    }
                }
                if (!pprTargets.length) {
                    return toJson({ ok: false, error: "No clips found on unlocked video tracks." });
                }
            }

            var frameSec = (Number(seq.timebase) || 8467200000) / 254016000000;
            var pprApplied = 0;
            for (c = 0; c < pprTargets.length; c++) {
                if (pprApplyClipKeyframes(pprTargets[c], cfg, seqW, seqH, frameSec)) {
                    pprApplied++;
                }
            }
            return toJson({ ok: true, count: pprApplied, compName: seq.name, host: "PPRO" });
        } catch (err) {
            return toJson({ ok: false, error: "Animation error: " + err.toString() });
        }
    }

    // ================================================================
    // Native Folder Picker & Creator Sound FX Insertion (PPRO + AEFT)
    // ================================================================

    function pickFolderDialog(promptText) {
        try {
            var chosen = Folder.selectDialog(promptText || "Select Folder");
            if (!chosen) {
                return toJson({ ok: false, cancelled: true });
            }
            return toJson({ ok: true, path: chosen.fsName });
        } catch (err) {
            return toJson({ ok: false, error: err.toString() });
        }
    }

    /* ---------- Clients tab: put a client's asset on the timeline ---------- */
    /* file paths behind whatever is selected in the Project panel or on the timeline */
    // Color mattes, adjustment layers and the like have no file: wrap one in a temporary sequence,
    // export that as a tiny project, then delete the sequence.
    function pprKitFromItem(item, outPath) {
        var prev = app.project.activeSequence, seq = null, ok = false, i, has = 0;
        try {
            seq = app.project.createNewSequenceFromClips("MVP " + item.name, [item], app.project.rootItem);
            if (seq) {
                for (i = 0; i < seq.videoTracks.numTracks; i++) { has += seq.videoTracks[i].clips.numItems; }
                for (i = 0; i < seq.audioTracks.numTracks; i++) { has += seq.audioTracks[i].clips.numItems; }
                if (has) {
                    seq.exportAsProject(outPath);
                    ok = new File(outPath).exists;
                    // a picture of the item for the Clients tile (QE adds ".png" itself)
                    try {
                        app.enableQE();
                        var q = qe.project.getActiveSequence();
                        q.exportFramePNG(q.CTI.timecode, new File(outPath.replace(/\.prproj$/i, "")).fsName);
                    } catch (eShot) {}
                }
            }
        } catch (e) {}
        try { if (seq) { app.project.deleteSequence(seq); } } catch (eDel) {}
        try { if (prev) { app.project.openSequence(prev.sequenceID); } } catch (eOpen) {}
        return ok;
    }

    function brandPick(from, kitDir) {
        try {
            if (!app.project) { return toJson({ ok: false, error: "No project open." }); }
            var items = [], paths = [], skipped = 0, i, sel;
            if (isAE()) {
                if (from === "timeline") {
                    var comp = aeActiveComp();
                    sel = comp ? comp.selectedLayers : [];
                    for (i = 0; i < sel.length; i++) { items.push(sel[i].source || null); }
                } else {
                    sel = app.project.selection;
                    for (i = 0; i < sel.length; i++) { items.push(sel[i]); }
                }
            } else if (from === "timeline") {
                var seq = app.project.activeSequence;
                sel = seq ? seq.getSelection() : [];
                for (i = 0; sel && i < sel.length; i++) { items.push(sel[i].projectItem || null); }
            } else {
                sel = null;
                if (typeof app.getCurrentProjectViewSelection === "function") { sel = app.getCurrentProjectViewSelection(); }
                if (!sel || !sel.length) {
                    var views = app.getProjectViewIDs ? app.getProjectViewIDs() : [];
                    for (i = 0; views && i < views.length && (!sel || !sel.length); i++) { sel = app.getProjectViewSelection(views[i]); }
                }
                for (i = 0; sel && i < sel.length; i++) { items.push(sel[i]); }
            }
            var seen = {}, p, kits = [], failed = [], out;
            for (i = 0; i < items.length; i++) {
                p = "";
                try {
                    p = isAE() ? items[i].mainSource.file.fsName : String(items[i].getMediaPath() || "");
                } catch (eP) {}
                if (p) {
                    if (!seen[p]) { seen[p] = true; paths.push(p); }
                } else if (!isAE() && from === "project" && kitDir && items[i] && items[i].type === 1) {
                    out = kitDir + "/kit " + new Date().getTime() + " " + i + ".prproj";
                    if (pprKitFromItem(items[i], out)) { kits.push({ name: items[i].name, path: out, nodeId: String(items[i].nodeId), project: String(app.project.path) }); }
                    else { failed.push(items[i].name); }
                } else { skipped++; }
            }
            return toJson({ ok: true, paths: paths, skipped: skipped, kits: kits, failed: failed });
        } catch (err) {
            return toJson({ ok: false, error: "Could not read the selection: " + err.toString() });
        }
    }

    function brandSaveKit(outPath) {
        try {
            if (isAE()) { return toJson({ ok: false, error: "Premiere only." }); }
            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) { return toJson({ ok: false, error: "Open the sequence you want to pin first." }); }
            if (typeof seq.exportAsProject !== "function") { return toJson({ ok: false, error: "This Premiere version cannot export a sequence." }); }
            seq.exportAsProject(outPath);
            return toJson({ ok: new File(outPath).exists, name: seq.name });
        } catch (err) {
            return toJson({ ok: false, error: "Could not save the sequence: " + err.toString() });
        }
    }

    function pprFreeTrack(seq, kind, fromSec, durSec) {
        var tracks = kind === "video" ? seq.videoTracks : seq.audioTracks;
        var i, top = -1;
        for (i = 0; i < tracks.numTracks; i++) {
            if (!pprTrackFreeAt(tracks[i], fromSec, fromSec + durSec)) { top = i; }
        }
        // video goes above whatever is showing; audio takes any free track
        for (i = kind === "video" ? top + 1 : 0; i < tracks.numTracks; i++) {
            if (!tracks[i].isLocked() && pprTrackFreeAt(tracks[i], fromSec, fromSec + durSec)) { return i; }
        }
        var count = tracks.numTracks;
        try {
            app.enableQE();
            var q = qe.project.getActiveSequence();
            if (kind === "video") { q.addTracks(1, count, 0); }
            else { q.addTracks(0, 0, 1, 1, count); }
        } catch (e) {}
        return tracks.numTracks > count ? count : -1;
    }

    // every item under a bin, sequences included
    function pprAllItems(bin, out) {
        for (var i = 0; i < bin.children.numItems; i++) {
            var c = bin.children[i];
            if (!c) { continue; }
            if (c.type === 2) { pprAllItems(c, out); } else { out.push(c); }
        }
        return out;
    }

    function pprIsSequence(item) {
        try { return item.isSequence(); } catch (e) { return false; }
    }

    // a pinned matte / adjustment layer travels inside a small project: bring it in once, then use the item itself
    function pprPlaceKit(seq, posSec, f, bin, binName, itemName, nodeId) {
        var want = String(itemName || "").replace(/\.prproj$/i, ""), item = null, i, list;
        // the item itself if it is still in this project: nothing to import
        list = pprAllItems(app.project.rootItem, []);
        for (i = 0; nodeId && i < list.length && !item; i++) {
            if (String(list[i].nodeId) === nodeId && list[i].name === want) { item = list[i]; }
        }
        // pins made before ids were stored: go by name
        if (!nodeId) {
            for (i = 0; i < list.length && !item; i++) {
                if (list[i].name === want && !pprIsSequence(list[i])) { item = list[i]; }
            }
        }
        list = pprAllItems(bin, []);
        for (i = 0; i < list.length && !item; i++) {
            if (list[i].name === want && !pprIsSequence(list[i])) { item = list[i]; }
        }
        if (!item) {
            var seen = {};
            list = pprAllItems(app.project.rootItem, []);
            for (i = 0; i < list.length; i++) { seen[list[i].nodeId] = true; }
            app.project.importFiles([f.fsName], true, bin, false);
            try { app.project.activeSequence = seq; } catch (eAct) {}
            list = pprAllItems(app.project.rootItem, []);
            for (i = 0; i < list.length; i++) {
                if (seen[list[i].nodeId]) { continue; }
                // the carrier sequence is not wanted in the user's project
                if (pprIsSequence(list[i])) {
                    try {
                        for (var s = app.project.sequences.numSequences - 1; s >= 0; s--) {
                            var cand = app.project.sequences[s];
                            if (cand.projectItem && cand.projectItem.nodeId === list[i].nodeId) { app.project.deleteSequence(cand); }
                        }
                    } catch (eDelSeq) {}
                    continue;
                }
                if (!item || list[i].name === want) { item = list[i]; }
            }
            try { app.project.activeSequence = seq; } catch (eAct2) {}
        }
        if (!item) { return toJson({ ok: false, error: "Nothing placeable inside this pin. Unpin it and drag it again." }); }
        var v = pprFreeTrack(seq, "video", posSec, 10);
        var a = pprFreeTrack(seq, "audio", posSec, 10);
        if (v < 0 || a < 0) { return toJson({ ok: false, error: "No free track at the playhead." }); }
        var had = seq.videoTracks[v].clips.numItems + seq.audioTracks[a].clips.numItems;
        seq.overwriteClip(item, posSec, v, a);
        if (seq.videoTracks[v].clips.numItems + seq.audioTracks[a].clips.numItems <= had) {
            return toJson({ ok: false, error: "Premiere did not place the item." });
        }
        return toJson({ ok: true });
    }

    function brandInsert(filePath, clientName, itemName, nodeId) {
        try {
            var f = new File(filePath);
            if (!f.exists) { return toJson({ ok: false, error: "File not found: " + filePath }); }
            var name = f.fsName.toLowerCase();
            var binName = "MVP_" + clientName;
            if (isAE()) {
                var comp = aeActiveComp();
                if (/\.ffx$/.test(name)) {
                    if (!comp || !comp.selectedLayers.length) { return toJson({ ok: false, error: "Select the text layer first." }); }
                    app.beginUndoGroup("MVP Client Style");
                    var sel = comp.selectedLayers, k;
                    for (k = 0; k < sel.length; k++) { sel[k].applyPreset(f); }
                    app.endUndoGroup();
                    return toJson({ ok: true });
                }
                app.beginUndoGroup("MVP Client Asset");
                try {
                    var footage = app.project.importFile(new ImportOptions(f));
                    footage.parentFolder = aeFindOrCreateFolderByName(binName);
                    if (comp && !/\.aep$/.test(name)) {
                        comp.layers.add(footage).startTime = comp.time;
                        return toJson({ ok: true });
                    }
                    return toJson({ ok: true, imported: true, bin: binName });
                } finally {
                    app.endUndoGroup();
                }
            }
            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) { return toJson({ ok: false, error: "No active sequence open in Premiere Pro." }); }
            var posSec = Number(seq.getPlayerPosition().seconds);
            var v, a;
            if (/\.mogrt$/.test(name)) {
                v = pprFreeTrack(seq, "video", posSec, 10);
                a = pprFreeTrack(seq, "audio", posSec, 10);
                if (v < 0 || a < 0) { return toJson({ ok: false, error: "No free track at the playhead." }); }
                var mgt = seq.importMGT(f.fsName, seq.getPlayerPosition().ticks, v, a);
                return toJson(mgt ? { ok: true } : { ok: false, error: "Premiere could not add the template." });
            }
            var bin = pprFindOrCreateBinByName(binName);
            if (/\.prproj$/.test(name)) { return pprPlaceKit(seq, posSec, f, bin, binName, itemName, nodeId); }
            var norm = normalizeWinPath(f.fsName);
            var item = findProjectItemByMediaPath(bin, norm, "");
            if (!item) {
                if (!app.project.importFiles([f.fsName], true, bin, false)) { return toJson({ ok: false, error: "Premiere could not import this file." }); }
                item = findProjectItemByMediaPath(bin, norm, f.name);
            }
            if (/\.(wav|mp3|ogg|flac|m4a|aac|aiff?)$/.test(name)) { return insertAudioAsset(f.fsName, 0); }
            if (!/\.(png|jpe?g|psd|ai|tiff?|gif|webp|mp4|mov|mxf|avi|webm)$/.test(name) || !item) {
                return toJson({ ok: true, imported: true, bin: binName });
            }
            var dur = Math.max(10, pprAudioItemDuration(item, 0));
            v = pprFreeTrack(seq, "video", posSec, dur);
            a = pprFreeTrack(seq, "audio", posSec, dur);
            if (v < 0 || a < 0) { return toJson({ ok: false, error: "No free track at the playhead." }); }
            seq.overwriteClip(item, posSec, v, a);
            if (!pprFindClipAt(seq.videoTracks[v], posSec, norm)) { return toJson({ ok: false, error: "Premiere did not place the file." }); }
            return toJson({ ok: true });
        } catch (err) {
            return toJson({ ok: false, error: "Client asset error: " + err.toString() });
        }
    }

    function pprFindOrCreateBinByName(binName) {
        var root = app.project.rootItem;
        var i, child;
        for (i = 0; i < root.children.numItems; i++) {
            child = root.children[i];
            if (child && child.type === 2 && child.name === binName) {
                return child;
            }
        }
        return root.createBin(binName);
    }

    function aeFindOrCreateFolderByName(folderName) {
        var i, it;
        for (i = 1; i <= app.project.numItems; i++) {
            it = app.project.item(i);
            if ((it instanceof FolderItem) && it.name === folderName && it.parentFolder === app.project.rootFolder) {
                return it;
            }
        }
        return app.project.items.addFolder(folderName);
    }

    function insertAudioAsset(audioPath, fallbackDurSec, gainDb) {
        try {
            var f = new File(audioPath);
            if (!f.exists) {
                return toJson({ ok: false, error: "Audio file not found: " + audioPath });
            }
            var sfxBinName = "MVP_SFX";

            if (isAE()) {
                var comp = aeActiveComp();
                if (!comp) {
                    return toJson({ ok: false, error: "No active composition open in After Effects." });
                }
                app.beginUndoGroup("MVP Insert SFX");
                try {
                    var targetNormAe = normalizeWinPath(f.fsName);
                    var existingFootage = null;
                    var ii, projIt;
                    for (ii = 1; ii <= app.project.numItems; ii++) {
                        projIt = app.project.item(ii);
                        try {
                            if ((projIt instanceof FootageItem) && projIt.mainSource && projIt.mainSource.file &&
                                normalizeWinPath(projIt.mainSource.file.fsName) === targetNormAe) {
                                existingFootage = projIt;
                                break;
                            }
                        } catch (eFi) {}
                    }
                    if (!existingFootage) {
                        existingFootage = app.project.importFile(new ImportOptions(f));
                        existingFootage.parentFolder = aeFindOrCreateFolderByName(sfxBinName);
                    }
                    var sfxLayer = comp.layers.add(existingFootage);
                    sfxLayer.startTime = comp.time;
                    var aeSet = aeSetGain(sfxLayer, gainDb);
                    return toJson({ ok: true, host: "AEFT", layer: sfxLayer.index, gainFailed: !aeSet });
                } finally {
                    app.endUndoGroup();
                }
            }

            // Premiere Pro: insert at the playhead. If the spot is taken, use the lane below it.
            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var got = pprGetAudioItem(f);
            if (got.error) { return toJson({ ok: false, error: got.error }); }
            var item = got.item;

            var posSec = Number(seq.getPlayerPosition().seconds);
            var itemDur = pprAudioItemDuration(item, fallbackDurSec);
            if (!(itemDur > 0)) { itemDur = 30; } // length unknown: ask for plenty of room rather than overwrite

            var addedTrack = false;
            var chosenIdx = pprPickAudioLane(seq, posSec, posSec + itemDur);
            if (chosenIdx < 0) {
                var prevCount = seq.audioTracks.numTracks;
                try {
                    app.enableQE();
                    var qeSeq = qe.project.getActiveSequence();
                    if (qeSeq && typeof qeSeq.addTracks === "function") {
                        qeSeq.addTracks(0, 0, 1, 1, prevCount);
                    }
                } catch (eAddTrk) {}
                if (seq.audioTracks.numTracks > prevCount) {
                    chosenIdx = pprPickAudioLane(seq, posSec, posSec + itemDur);
                    addedTrack = chosenIdx >= 0;
                }
            }
            if (chosenIdx < 0) {
                return toJson({
                    ok: false,
                    error: "No free audio track at the playhead. Add or unlock an empty audio track."
                });
            }
            seq.audioTracks[chosenIdx].overwriteClip(item, posSec);
            var placed = pprFindClipAt(seq.audioTracks[chosenIdx], posSec, normalizeWinPath(f.fsName));
            if (!placed) {
                return toJson({ ok: false, error: "Premiere did not place the sound on A" + (chosenIdx + 1) + ". Check that the track type matches the file." });
            }
            return toJson({ ok: true, host: "PPRO", track: chosenIdx + 1, addedTrack: addedTrack, gainFailed: !pprSetGain(placed, gainDb) });
        } catch (err) {
            return toJson({ ok: false, error: "Audio insert error: " + err.toString() });
        }
    }

    // Clip volume in dB. Premiere stores it as an amplitude where 1.0 is +15 dB. 0 or nothing leaves the clip alone.
    function pprSetGain(clip, gainDb) {
        var db = Number(gainDb) || 0;
        if (!db) { return true; }
        try {
            var comps = clip.components, vol = null, i;
            for (i = 0; i < comps.numItems; i++) { if (comps[i].displayName === "Volume") { vol = comps[i]; break; } }
            if (!vol) { vol = comps[0]; }
            var props = vol.properties, level = null;
            for (i = 0; i < props.numItems; i++) { if (props[i].displayName === "Level") { level = props[i]; break; } }
            if (!level) { level = props[1]; }
            level.setValue(Math.pow(10, (Math.min(db, 15) - 15) / 20), true);
            return true;
        } catch (e) { return false; }
    }

    function aeSetGain(layer, gainDb) {
        var db = Number(gainDb) || 0;
        if (!db) { return true; }
        try {
            layer.property("ADBE Audio Group").property("ADBE Audio Levels").setValue([db, db]);
            return true;
        } catch (e) { return false; }
    }

    var SFX_FILE_RE = /\.(wav|mp3|ogg|flac|m4a|aac|aiff?)$/i;

    function pprGetAudioItem(f) {
        var bin = pprFindOrCreateBinByName("MVP_SFX");
        var targetNorm = normalizeWinPath(f.fsName);
        var item = findProjectItemByMediaPath(bin, targetNorm, "") ||
            findProjectItemByMediaPath(app.project.rootItem, targetNorm, "");
        if (!item) {
            if (!app.project.importFiles([f.fsName], true, bin, false)) {
                return { error: "Premiere could not import the audio file." };
            }
            item = findProjectItemByMediaPath(bin, targetNorm, f.name) ||
                findProjectItemByMediaPath(app.project.rootItem, targetNorm, f.name);
        }
        return item ? { item: item } : { error: "Imported audio item could not be located in project." };
    }

    // Longest of what Premiere and the panel report, 0 when neither knows.
    function pprAudioItemDuration(item, panelDurSec) {
        var d = 0;
        try {
            var inS = Number(item.getInPoint().seconds) || 0;
            var outS = Number(item.getOutPoint().seconds);
            if (isFinite(outS) && outS - inS > 0.01 && outS < 36000) { d = outS - inS; }
        } catch (eDur) {}
        var p = Number(panelDurSec);
        if (isFinite(p) && p > d) { d = p; }
        return d;
    }

    // First lane if the spot is empty, otherwise the first free lane BELOW the clip already there.
    function pprPickAudioLane(seq, startSec, endSec) {
        var n = seq.audioTracks.numTracks, i, top = -1;
        for (i = 0; i < n; i++) {
            if (!pprTrackFreeAt(seq.audioTracks[i], startSec, endSec)) { top = i; break; }
        }
        for (i = top + 1; i < n; i++) {
            if (!seq.audioTracks[i].isLocked() && pprTrackFreeAt(seq.audioTracks[i], startSec, endSec)) { return i; }
        }
        for (i = 0; i < top; i++) {
            if (!seq.audioTracks[i].isLocked()) { return i; }
        }
        return -1;
    }

    function pprClipPath(clip) {
        try { return String(clip.projectItem.getMediaPath() || ""); } catch (e) { return ""; }
    }

    function pprFindClipAt(track, startSec, targetNorm) {
        for (var c = 0; c < track.clips.numItems; c++) {
            if (Math.abs(Number(track.clips[c].start.seconds) - startSec) < 0.06 &&
                normalizeWinPath(pprClipPath(track.clips[c])) === targetNorm) { return track.clips[c]; }
        }
        return null;
    }

    function pprSelectedAudio(seq) {
        var out = [], t, c, clip, sel;
        for (t = 0; t < seq.audioTracks.numTracks; t++) {
            for (c = 0; c < seq.audioTracks[t].clips.numItems; c++) {
                clip = seq.audioTracks[t].clips[c];
                sel = false;
                try { sel = clip.isSelected(); } catch (eS) {}
                if (sel) { out.push({ clip: clip, trackIdx: t }); }
            }
        }
        return out;
    }

    function aeSelectedSound() {
        var comp = aeActiveComp();
        if (!comp || comp.selectedLayers.length !== 1) { return null; }
        var L = comp.selectedLayers[0];
        return (L.source && L.source.hasAudio && !L.source.hasVideo) ? L : null;
    }

    // What the "Replace" button would act on. Only standalone audio files count, never camera audio.
    function getSelectedSound() {
        try {
            if (isAE()) {
                var L = aeSelectedSound();
                return toJson({ ok: true, sel: L ? { id: "L" + L.index, name: L.name, track: L.index } : null });
            }
            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) { return toJson({ ok: true, sel: null }); }
            var hits = pprSelectedAudio(seq);
            if (hits.length !== 1) { return toJson({ ok: true, sel: null, count: hits.length }); }
            if (!SFX_FILE_RE.test(pprClipPath(hits[0].clip))) { return toJson({ ok: true, sel: null, notSound: true }); }
            return toJson({ ok: true, sel: {
                id: String(hits[0].clip.nodeId), name: String(hits[0].clip.name), track: hits[0].trackIdx + 1
            } });
        } catch (err) {
            return toJson({ ok: false, error: err.toString() });
        }
    }

    function replaceSelectedSound(audioPath, panelDurSec, expectedId, gainDb) {
        try {
            var f = new File(audioPath);
            if (!f.exists) { return toJson({ ok: false, error: "Audio file not found: " + audioPath }); }

            if (isAE()) {
                var L = aeSelectedSound();
                if (!L || ("L" + L.index) !== expectedId) { return toJson({ ok: false, stale: true, error: "Select the sound layer again." }); }
                app.beginUndoGroup("MVP Replace SFX");
                try {
                    var foot = app.project.importFile(new ImportOptions(f));
                    foot.parentFolder = aeFindOrCreateFolderByName("MVP_SFX");
                    L.replaceSource(foot, false);
                    aeSetGain(L, gainDb);
                    return toJson({ ok: true, host: "AEFT", track: L.index, id: "L" + L.index, name: L.name });
                } finally {
                    app.endUndoGroup();
                }
            }

            var seq = app.project ? app.project.activeSequence : null;
            if (!seq) { return toJson({ ok: false, error: "No active sequence open in Premiere Pro." }); }
            var hits = pprSelectedAudio(seq);
            if (hits.length !== 1 || String(hits[0].clip.nodeId) !== expectedId || !SFX_FILE_RE.test(pprClipPath(hits[0].clip))) {
                return toJson({ ok: false, stale: true, error: "Select one sound on the timeline again." });
            }
            var track = seq.audioTracks[hits[0].trackIdx];
            if (track.isLocked()) { return toJson({ ok: false, error: "Track A" + (hits[0].trackIdx + 1) + " is locked." }); }

            // Everything that can fail happens before the old clip is touched.
            var got = pprGetAudioItem(f);
            if (got.error) { return toJson({ ok: false, error: got.error }); }
            var item = got.item;
            var old = hits[0].clip;
            var startSec = Number(old.start.seconds);
            var nextSec = 1e12, c, cs;
            for (c = 0; c < track.clips.numItems; c++) {
                cs = Number(track.clips[c].start.seconds);
                if (cs > startSec + 0.001 && cs < nextSec) { nextSec = cs; }
            }
            var room = nextSec - startSec;
            var dur = pprAudioItemDuration(item, panelDurSec);
            if (!(dur > 0) && nextSec < 1e12) { dur = 1e6; }
            var inSec = 0, outSec = 0, trimmed = false;
            if (dur > room + 0.001) {
                // Too long for the gap: shorten it so the next clip on the lane is not eaten.
                try {
                    inSec = Number(item.getInPoint().seconds) || 0;
                    outSec = Number(item.getOutPoint().seconds);
                    item.setOutPoint(inSec + room, 4);
                    trimmed = Math.abs(Number(item.getOutPoint().seconds) - (inSec + room)) < 0.05;
                } catch (eTrim) {}
                if (!trimmed) {
                    try { item.setOutPoint(outSec, 4); } catch (eBack) {}
                    return toJson({ ok: false, error: "The new sound is longer than the space before the next clip on A" + (hits[0].trackIdx + 1) + "." });
                }
            }
            var fresh = null, swapError = "";
            // remembered so the old sound can go back if the new one is refused
            var oldSource = old.projectItem, oldIn = Number(old.inPoint.seconds), oldOut = Number(old.outPoint.seconds);
            var oldPath = normalizeWinPath(pprClipPath(old));
            try {
                old.remove(false, false);
                track.overwriteClip(item, startSec);
                fresh = pprFindClipAt(track, startSec, normalizeWinPath(f.fsName));
            } catch (eSwap) {
                swapError = String(eSwap);
            } finally {
                if (trimmed) { try { item.setOutPoint(outSec, 4); } catch (eRest) {} }
            }
            if (!fresh) {
                var back = false;
                try {
                    if (!pprFindClipAt(track, startSec, oldPath)) {
                        var keepIn = Number(oldSource.getInPoint().seconds), keepOut = Number(oldSource.getOutPoint().seconds);
                        oldSource.setInPoint(oldIn, 4);
                        oldSource.setOutPoint(oldOut, 4);
                        track.overwriteClip(oldSource, startSec);
                        oldSource.setInPoint(keepIn, 4);
                        oldSource.setOutPoint(keepOut, 4);
                    }
                    back = !!pprFindClipAt(track, startSec, oldPath);
                } catch (eBackClip) {}
                var undoKey = $.os.indexOf("Windows") === 0 ? "Ctrl+Z" : "Cmd+Z";
                return toJson({ ok: false, error: "The swap failed. " + (back ? "The old sound was put back; " : "") +
                    "press " + undoKey + " in Premiere to restore it fully." + (swapError ? " " + swapError : "") });
            }
            pprSetGain(fresh, gainDb);
            try { fresh.setSelected(true, true); } catch (eSelNew) {}
            return toJson({
                ok: true, host: "PPRO", track: hits[0].trackIdx + 1, trimmed: trimmed,
                id: String(fresh.nodeId), name: String(fresh.name)
            });
        } catch (err) {
            return toJson({ ok: false, error: "Replace error: " + err.toString() });
        }
    }

    function aeSeek(sec) {
        try {
            var comp = aeActiveComp();
            if (!comp) {
                return toJson({ ok: false, error: "No active composition open in After Effects." });
            }
            comp.time = Math.max(0, Math.min(Number(sec) || 0, Number(comp.duration)));
            return toJson({ ok: true });
        } catch (err) {
            return toJson({ ok: false, error: "Seek error: " + err.toString() });
        }
    }

    // Helper kept for SFX track collision check
    function pprTrackFreeAt(track, startSec, endSec) {
        var c, clip;
        for (c = 0; c < track.clips.numItems; c++) {
            clip = track.clips[c];
            if (Number(clip.end.seconds) > startSec + 0.001 && Number(clip.start.seconds) < endSec - 0.001) {
                return false;
            }
        }
        return true;
    }

    // ---- Auto-Captions helpers (independent of the razor logic) ----

    function getProjectDir() {
        if (isAE()) { return aeGetProjectDir(); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var projDir = "";
            var onC = false;
            if (app.project.path) {
                var f = new File(app.project.path);
                if (f.parent && f.parent.exists) {
                    var dir = f.parent.fsName;
                    if (/^[cC]:/.test(dir)) {
                        onC = true;
                    } else {
                        projDir = dir;
                    }
                }
            }
            return toJson({
                ok: true,
                projectDir: projDir,
                isOnCDrive: onC,
                sequenceName: app.project.activeSequence ? app.project.activeSequence.name : "sequence"
            });
        } catch (err) {
            return toJson({ ok: false, error: "Project path error: " + err.toString() });
        }
    }

    function normalizeWinPath(p) {
        return String(p || "").replace(/\//g, "\\").toLowerCase();
    }

    function findProjectItemByMediaPath(folderItem, targetNorm, fallbackName) {
        if (!folderItem || !folderItem.children) {
            return null;
        }
        var i, child, mp;
        for (i = folderItem.children.numItems - 1; i >= 0; i--) {
            child = folderItem.children[i];
            if (!child) { continue; }
            try {
                if (typeof child.getMediaPath === "function") {
                    mp = child.getMediaPath();
                    if (mp && normalizeWinPath(mp) === targetNorm) {
                        return child;
                    }
                }
            } catch (eMp) {}
            if (child.type === 2 && child.children && child.children.numItems > 0) {
                var sub = findProjectItemByMediaPath(child, targetNorm, fallbackName);
                if (sub) { return sub; }
            }
        }
        if (fallbackName) {
            for (i = folderItem.children.numItems - 1; i >= 0; i--) {
                child = folderItem.children[i];
                if (child && child.name === fallbackName) {
                    return child;
                }
            }
        }
        return null;
    }

    function importCaptionFile(srtPath) {
        if (isAE()) { return toJson({ ok: true }); }
        try {
            var f = new File(srtPath);
            if (!f.exists) {
                return toJson({ ok: false, error: "SRT file not found: " + srtPath });
            }
            var bin = null;
            try {
                bin = app.project.getInsertionBin();
            } catch (eBin) {}
            var targetBin = bin ? bin : app.project.rootItem;
            var imported = app.project.importFiles([f.fsName], true, targetBin, false);
            return toJson({ ok: Boolean(imported), error: imported ? "" : "Premiere could not import the SRT." });
        } catch (err) {
            return toJson({ ok: false, error: "Import error: " + err.toString() });
        }
    }

    function dropCaptionsToTimeline(srtPath, startOffsetSec, haveTrack) {
        if (isAE()) { return aeDropCaptionsToComp(srtPath, startOffsetSec); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var f = new File(srtPath);
            if (!f.exists) {
                return toJson({ ok: false, error: "SRT file not found: " + srtPath });
            }
            var seq = app.project.activeSequence;
            if (typeof seq.createCaptionTrack !== "function") {
                return toJson({ ok: false, error: "This Premiere Pro version does not support createCaptionTrack()." });
            }

            var bin = null;
            try {
                bin = app.project.getInsertionBin();
            } catch (eBin) {}
            var targetBin = bin ? bin : app.project.rootItem;
            var targetNorm = normalizeWinPath(f.fsName);

            var capItem = findProjectItemByMediaPath(targetBin, targetNorm, "") ||
                findProjectItemByMediaPath(app.project.rootItem, targetNorm, "");

            if (capItem) {
                try {
                    if (typeof capItem.refreshMedia === "function") {
                        capItem.refreshMedia();
                    }
                } catch (eRef) {}
            } else {
                var okImp = app.project.importFiles([f.fsName], true, targetBin, false);
                if (!okImp) {
                    return toJson({ ok: false, error: "Premiere could not import the SRT file." });
                }
                capItem = findProjectItemByMediaPath(targetBin, targetNorm, f.name) ||
                    findProjectItemByMediaPath(app.project.rootItem, targetNorm, f.name);
            }

            if (!capItem) {
                return toJson({ ok: false, error: "Imported SRT item could not be located in project bin." });
            }

            var offset = Math.max(0, Number(startOffsetSec) || 0);
            // Scripting cannot add into an existing caption track, so do not create a second one: import only.
            var seqId = String(seq.sequenceID), k;
            for (k = 0; haveTrack && k < haveTrack.length; k++) {
                if (haveTrack[k] === seqId) { return toJson({ ok: true, importedOnly: true, sequenceName: seq.name, sequenceId: seqId, file: f.name }); }
            }
            var created = false;
            if (typeof Sequence !== "undefined" && typeof Sequence.CAPTION_FORMAT_SUBTITLE !== "undefined") {
                created = Boolean(seq.createCaptionTrack(capItem, offset, Sequence.CAPTION_FORMAT_SUBTITLE));
            } else {
                created = Boolean(seq.createCaptionTrack(capItem, offset));
            }

            if (!created) {
                return toJson({ ok: false, error: "Premiere could not place captions on the sequence caption track." });
            }
            return toJson({ ok: true, sequenceName: seq.name, sequenceId: seqId });
        } catch (err) {
            return toJson({ ok: false, error: "Drop to timeline error: " + err.toString() });
        }
    }

    function seekToSeconds(sec) {
        if (isAE()) { return aeSeek(sec); }
        try {
            if (!app.project || !app.project.activeSequence) {
                return toJson({ ok: false, error: "No active sequence open in Premiere Pro." });
            }
            var seq = app.project.activeSequence;
            var tpf = getTicksPerFrame(seq);
            var snappedTicks = secondsToSnappedTicks(Math.max(0, Number(sec) || 0), tpf);
            seq.setPlayerPosition(formatTicks(snappedTicks));
            return toJson({ ok: true });
        } catch (err) {
            return toJson({ ok: false, error: "Seek error: " + err.toString() });
        }
    }

    // ---- Undo support for the panel ----
    function readUndoIndex() {
        if (isAE()) { return -1; }
        try {
            app.enableQE();
            var v = qe.project.undoStackIndex;
            if (typeof v === "function") { v = qe.project.undoStackIndex(); }
            v = Number(v);
            return isNaN(v) ? -1 : v;
        } catch (e) { return -1; }
    }

    function undoIndex() {
        return toJson({ ok: true, index: readUndoIndex() });
    }

    function tracked(fn) {
        var before = readUndoIndex();
        var out = String(fn());
        var after = readUndoIndex();
        if (out.charAt(0) !== "{" || out === "{}") { return out; }
        return '{"_u":[' + before + "," + after + "]," + out.substring(1);
    }

    function undoRange(before, after, force) {
        try {
            if (isAE()) {
                app.executeCommand(16);
                return toJson({ ok: true });
            }
            var cur = readUndoIndex();
            if (cur < 0 || before < 0) { return toJson({ ok: false, error: "Undo is not available in this version." }); }
            if (cur !== after && !force) { return toJson({ ok: false, needConfirm: true }); }
            var guard = 0;
            while (cur > before && guard < 5000) {
                qe.project.undo();
                var next = readUndoIndex();
                if (next >= cur) { break; }
                cur = next;
                guard++;
            }
            return toJson({ ok: cur <= before });
        } catch (err) {
            return toJson({ ok: false, error: err.toString() });
        }
    }

    return {
        tracked: tracked,
        brandInsert: brandInsert,
        brandPick: brandPick,
        brandSaveKit: brandSaveKit,
        undoIndex: undoIndex,
        undoRange: undoRange,
        inspectSequenceContext: inspectSequenceContext,
        inspectSelectionContext: inspectSelectionContext,
        seekToSeconds: seekToSeconds,
        applyAutoRazorCuts: applyAutoRazorCuts,
        getProjectDir: getProjectDir,
        importCaptionFile: importCaptionFile,
        dropCaptionsToTimeline: dropCaptionsToTimeline,
        getHostInfo: getHostInfo,
        applyTextAnimation: applyTextAnimation,
        pickFolderDialog: pickFolderDialog,
        insertAudioAsset: insertAudioAsset,
        getSelectedSound: getSelectedSound,
        replaceSelectedSound: replaceSelectedSound
    };
})();
