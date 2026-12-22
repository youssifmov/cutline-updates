"""
Lightweight JSON bridge between the Premiere Pro CEP panel and audio_analyzer.py.

Invoked directly on-demand by the CEP panel's Node.js process:
  python cep_bridge.py --check
  python cep_bridge.py --request-file <path-to-json>
  python cep_bridge.py   (reads JSON payload from stdin)
"""

from __future__ import annotations

import argparse
from difflib import SequenceMatcher
import json
import os
from pathlib import Path
import re
import sys
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple
import uuid

from audio_analyzer import (
    measure_levels,
    timeline_envelope,
    BACKGROUND_REL_DB,
    CLEAR_GAP_DB,
    DEFAULT_MIN_SILENCE_SEC,
    DEFAULT_MIN_SPEECH_SEC,
    DEFAULT_PADDING_SEC,
    DEFAULT_THRESHOLD_DB,
    MIN_CUT_SEGMENT_SEC,
    SilenceSegment,
    TimelineClipSlice,
    analyze_timeline_slices,
    collect_cut_timestamps,
    enforce_min_clip_duration,
    find_ffmpeg,
)

_NORM_STRIP_RE = re.compile(r"[\u064B-\u065F\u0670\u0640.,،؛!?؟:\"'“”‘’…\-_()/\\]+")
_ALEF_RE = re.compile(r"[أإآٱ]")

_HESITATION_WORDS = frozenset({
    "امم", "اممم", "اهه", "اههه", "ايهه", "ممم", "همم",
    "uh", "uhh", "um", "umm", "erm", "hmm", "er",
})
_EMPHATIC_KEEP_WORDS = frozenset({
    "جدا", "اوي", "قوي", "خالص", "كتير", "لا", "اه", "ايوه", "صح",
    "طبعا", "فعلا", "تمام", "كمان", "يلا", "عاش",
    "very", "so", "really", "yes", "no", "ok", "okay",
})
_STARTER_WORDS = frozenset({
    "انا", "احنا", "انت", "هو", "هي", "هم", "في", "من", "علي", "عن", "مع",
    "يعني", "بس", "لو", "عشان", "اللي", "ده", "دي", "كل", "اي", "ما", "مش",
    "و", "او", "ان", "لما", "ازاي", "ليه",
    "the", "i", "we", "you", "it", "is", "in", "on", "to", "for", "and", "but", "if", "that", "this", "a", "an",
})
_SHORT_PREPOSITIONS = frozenset({
    "في", "من", "عن", "مع", "كل", "ده", "دي", "لو", "ان", "ما", "لا", "هو", "هي", "و", "او", "بي", "لي",
    "in", "on", "to", "at", "by", "or", "an", "as", "is", "it", "be", "we", "he", "so", "no",
})
_RETAKE_INTERJECTIONS = frozenset({
    "ثانيه", "استني", "استنا", "معلش", "سوري", "عيد", "تاني", "غلط",
    "wait", "sorry", "oops", "hold", "again",
})


def _progress(msg: str) -> None:
    print(f"PROGRESS: {msg}", file=sys.stderr, flush=True)


def _norm_token(text: str) -> str:
    s = _NORM_STRIP_RE.sub("", (text or "").strip().lower())
    s = _ALEF_RE.sub("ا", s)
    s = s.replace("ة", "ه").replace("ى", "ي")
    return s.strip()


def resolve_non_c_temp_dir(project_dir: str, raw_slices: Sequence[Dict[str, Any]]) -> Path:
    """Choose a writable directory off C: for temporary WAV/analysis files."""
    candidates: List[Path] = []
    if project_dir:
        candidates.append(Path(project_dir))
    for sl in raw_slices:
        mp = sl.get("mediaPath")
        if mp:
            candidates.append(Path(str(mp)).parent)
    if os.name == "nt":
        for code in range(ord("D"), ord("Z") + 1):
            dp = Path(f"{chr(code)}:\\")
            if dp.is_dir():
                candidates.append(dp / "CutLine_Data" / "tmp")
                candidates.append(dp / ".autorazor_tmp")
    else:
        candidates.append(Path.home() / "Library" / "Application Support" / "CutLine" / "tmp")

    for cand in candidates:
        try:
            resolved = cand.resolve()
            if os.name == "nt" and resolved.drive.upper() == "C:":
                continue
            resolved.mkdir(parents=True, exist_ok=True)
            if resolved.is_dir():
                return resolved
        except OSError:
            continue

    if os.name == "nt":
        fallback_local = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "CutLine" / "tmp"
        fallback_local.mkdir(parents=True, exist_ok=True)
        return fallback_local

    raise RuntimeError("Could not locate a writable temporary directory for audio analysis.")


def _subtract_protected_spans(
    intervals: Sequence[Tuple[float, float, bool]],
    protected: Sequence[Tuple[float, float]],
    min_dur: float = MIN_CUT_SEGMENT_SEC,
) -> List[Tuple[float, float, bool]]:
    """Subtract protected speech intervals from candidate cut intervals."""
    out: List[Tuple[float, float, bool]] = []
    for s, e, is_sem in intervals:
        pieces: List[Tuple[float, float]] = [(s, e)]
        for ps, pe in protected:
            next_pieces: List[Tuple[float, float]] = []
            for cs, ce in pieces:
                if pe <= cs or ps >= ce:
                    next_pieces.append((cs, ce))
                else:
                    if ps > cs:
                        next_pieces.append((cs, ps))
                    if pe < ce:
                        next_pieces.append((pe, ce))
            pieces = next_pieces
            if not pieces:
                break
        for cs, ce in pieces:
            if (ce - cs) >= min_dur:
                out.append((cs, ce, is_sem))
    return out


def _is_retake_pair(toks_a: Sequence[str], toks_b: Sequence[str]) -> bool:
    """Return True when clause A is a clear false start restarted by clause B."""
    la, lb = len(toks_a), len(toks_b)
    if la < 2 or la > 18 or lb < 2:
        return False
    if la > 4 and lb < max(2, int(la * 0.6)):
        return False
    # Exact 2-word start match only counts as retake if clause A looks truncated or highly similar
    # (prevents deleting intentional parallel emphasis like "أنا بحب ده، أنا بحب كل...").
    head_b = toks_b[: min(lb, la + 2)]
    ratio = SequenceMatcher(None, toks_a, head_b).ratio()
    if toks_a[:2] == toks_b[:2] and (la <= 3 or ratio >= 0.55):
        if toks_a[0] not in _EMPHATIC_KEEP_WORDS:
            return True
    if toks_a[0] == toks_b[0] and ratio >= 0.68:
        return True
    if la <= 6 and ratio >= 0.78:
        return True
    return False


def refine_cuts_with_words(
    acoustic_segments: Sequence[SilenceSegment],
    words: Sequence[Dict[str, Any]],
    range_start: float,
    range_end: float,
    pre_padding: float,
    post_padding: float,
    min_clip_duration: float = 0.0,
    trim_stutters: bool = False,
    remove_retakes: bool = False,
) -> Tuple[List[SilenceSegment], Dict[str, int]]:
    """
    Snap silence cuts outside transcribed words so cuts never split words, and
    optionally excise immediate stutters/hesitations and consecutive phrase retakes.
    """
    clean_words = []
    for w in words:
        ws = max(range_start, float(w["start"]))
        we = min(range_end, float(w["end"]))
        nt = _norm_token(str(w.get("text", "")))
        if we > ws and nt:
            clean_words.append({"start": ws, "end": we, "text": str(w["text"]).strip(), "norm": nt})

    if not clean_words:
        segs = (
            enforce_min_clip_duration(acoustic_segments, range_start, range_end, min_clip_duration)
            if min_clip_duration > 0.0
            else list(acoustic_segments)
        )
        return segs, {"wordsCount": 0, "stuttersRemoved": 0, "retakesRemoved": 0}

    removed_reasons: Dict[int, str] = {}
    retake_clauses_count = 0
    stutter_events_count = 0

    # 1. Consecutive Retakes / False Starts
    if remove_retakes and len(clean_words) >= 4:
        clauses: List[List[int]] = [[0]]
        for idx in range(1, len(clean_words)):
            gap = clean_words[idx]["start"] - clean_words[idx - 1]["end"]
            if gap >= 0.28:
                clauses.append([idx])
            else:
                clauses[-1].append(idx)

        c_i = 0
        while c_i < len(clauses) - 1:
            cur_c = clauses[c_i]
            nxt_c = clauses[c_i + 1]
            gap_ab = clean_words[nxt_c[0]]["start"] - clean_words[cur_c[-1]]["end"]
            toks_a = [clean_words[k]["norm"] for k in cur_c]
            toks_b = [clean_words[k]["norm"] for k in nxt_c]

            if gap_ab <= 8.0 and _is_retake_pair(toks_a, toks_b):
                for k in cur_c:
                    removed_reasons[k] = "retake"
                retake_clauses_count += 1
                c_i += 1
                continue

            # Handle brief retake interjection between false start and clean take (e.g. "... لا ثانية ...")
            if (
                c_i + 2 < len(clauses)
                and len(nxt_c) <= 2
                and all(t in _RETAKE_INTERJECTIONS for t in toks_b)
            ):
                third_c = clauses[c_i + 2]
                gap_ac = clean_words[third_c[0]]["start"] - clean_words[cur_c[-1]]["end"]
                toks_c = [clean_words[k]["norm"] for k in third_c]
                if gap_ac <= 9.0 and _is_retake_pair(toks_a, toks_c):
                    for k in cur_c + nxt_c:
                        removed_reasons[k] = "retake"
                    retake_clauses_count += 1
                    c_i += 2
                    continue

            c_i += 1

    # 2. Immediate Stutters & Bounded Filler Hesitations
    if trim_stutters:
        rem = [i for i in range(len(clean_words)) if i not in removed_reasons]
        p = 0
        while p < len(rem):
            wi = rem[p]
            tok = clean_words[wi]["norm"]
            gap_prev = (
                clean_words[wi]["start"] - clean_words[rem[p - 1]]["end"]
                if p > 0
                else (clean_words[wi]["start"] - range_start)
            )
            gap_next = (
                clean_words[rem[p + 1]]["start"] - clean_words[wi]["end"]
                if p + 1 < len(rem)
                else (range_end - clean_words[wi]["end"])
            )

            # Standalone vocalized hesitation ("uh", "um", "اممم")
            if tok in _HESITATION_WORDS and (gap_prev >= 0.10 or gap_next >= 0.10):
                removed_reasons[wi] = "stutter"
                stutter_events_count += 1
                p += 1
                continue

            # Immediate 2-word bigram stutter (e.g. "أنا عايز ... أنا عايز")
            if p + 3 < len(rem):
                w1, w2, w3, w4 = rem[p], rem[p + 1], rem[p + 2], rem[p + 3]
                pair1 = (clean_words[w1]["norm"], clean_words[w2]["norm"])
                pair2 = (clean_words[w3]["norm"], clean_words[w4]["norm"])
                gap_mid = clean_words[w3]["start"] - clean_words[w2]["end"]
                if pair1 == pair2 and gap_mid <= 1.5 and pair1[0] not in _EMPHATIC_KEEP_WORDS:
                    removed_reasons[w1] = "stutter"
                    removed_reasons[w2] = "stutter"
                    stutter_events_count += 1
                    p += 2
                    continue

            # Immediate single-word stutter or truncated false-prefix
            if p + 1 < len(rem):
                wn = rem[p + 1]
                tok_n = clean_words[wn]["norm"]
                gap_1 = clean_words[wn]["start"] - clean_words[wi]["end"]
                if tok == tok_n and tok not in _EMPHATIC_KEEP_WORDS and gap_1 <= 1.5:
                    if gap_1 >= 0.06 or tok in _STARTER_WORDS:
                        removed_reasons[wi] = "stutter"
                        stutter_events_count += 1
                        p += 1
                        continue
                if (
                    tok.isascii()  # in Arabic a longer word often starts with a whole shorter one
                    and 2 <= len(tok) <= 5
                    and tok not in _SHORT_PREPOSITIONS
                    and tok not in _EMPHATIC_KEEP_WORDS
                    and len(tok_n) >= len(tok) + 2
                    and tok_n.startswith(tok)
                    and 0.04 <= gap_1 <= 1.0
                ):
                    removed_reasons[wi] = "stutter"
                    stutter_events_count += 1
                    p += 1
                    continue

            p += 1

    kept_indices = [i for i in range(len(clean_words)) if i not in removed_reasons]
    if not kept_indices:
        return list(acoustic_segments), {"wordsCount": len(clean_words), "stuttersRemoved": 0, "retakesRemoved": 0}

    # 3. Build protected intervals around every kept word
    raw_prot: List[Tuple[float, float]] = []
    for ki in kept_indices:
        ps = max(range_start, clean_words[ki]["start"] - pre_padding)
        pe = min(range_end, clean_words[ki]["end"] + post_padding)
        if pe > ps:
            raw_prot.append((ps, pe))
    raw_prot.sort(key=lambda x: x[0])
    protected_spans: List[Tuple[float, float]] = []
    for ps, pe in raw_prot:
        if protected_spans and ps <= protected_spans[-1][1]:
            protected_spans[-1] = (protected_spans[-1][0], max(protected_spans[-1][1], pe))
        else:
            protected_spans.append((ps, pe))

    # Snap acoustic silences strictly outside kept words
    candidate_cuts: List[Tuple[float, float, bool]] = [
        (seg.start, seg.end, False) for seg in acoustic_segments
    ]
    snapped_cuts = _subtract_protected_spans(candidate_cuts, protected_spans)

    # 4. Build cut spans for contiguous removed stutter/retake runs
    removed_sorted = sorted(removed_reasons.keys())
    if removed_sorted:
        runs: List[Tuple[int, int]] = []
        r0 = r1 = removed_sorted[0]
        for idx in removed_sorted[1:]:
            if idx == r1 + 1:
                r1 = idx
            else:
                runs.append((r0, r1))
                r0 = r1 = idx
        runs.append((r0, r1))

        sem_candidates: List[Tuple[float, float, bool]] = []
        for rs, re_idx in runs:
            prev_kept = max((k for k in kept_indices if k < rs), default=None)
            next_kept = min((k for k in kept_indices if k > re_idx), default=None)
            c_start = (
                min(range_end, clean_words[prev_kept]["end"] + post_padding)
                if prev_kept is not None
                else (range_start if (clean_words[rs]["start"] - range_start) < 0.35 else max(range_start, clean_words[rs]["start"] - 0.02))
            )
            c_end = (
                max(range_start, clean_words[next_kept]["start"] - pre_padding)
                if next_kept is not None
                else min(range_end, clean_words[re_idx]["end"] + 0.02)
            )
            if (c_end - c_start) >= MIN_CUT_SEGMENT_SEC:
                sem_candidates.append((c_start, c_end, True))
        snapped_cuts.extend(_subtract_protected_spans(sem_candidates, protected_spans))

    # Merge overlapping/adjacent cuts, preserving `is_semantic` flag
    snapped_cuts.sort(key=lambda x: x[0])
    merged_tuples: List[Tuple[float, float, bool]] = []
    for cs, ce, is_sem in snapped_cuts:
        if merged_tuples and cs <= (merged_tuples[-1][1] + 0.02):
            ps, pe, psem = merged_tuples[-1]
            merged_tuples[-1] = (ps, max(pe, ce), psem or is_sem)
        else:
            merged_tuples.append((cs, ce, is_sem))

    # Apply min_clip_duration only to non-semantic acoustic pauses
    if min_clip_duration > 0.0 and merged_tuples:
        while merged_tuples:
            drop_idx: Optional[int] = None
            lead_dur = merged_tuples[0][0] - range_start
            if 0.02 < lead_dur < min_clip_duration and not merged_tuples[0][2] and (merged_tuples[0][1] - merged_tuples[0][0]) < 1.5:
                drop_idx = 0
            if drop_idx is None:
                for i in range(len(merged_tuples) - 1):
                    kept_d = merged_tuples[i + 1][0] - merged_tuples[i][1]
                    if kept_d < min_clip_duration:
                        cands = [
                            c for c in (i, i + 1)
                            if not merged_tuples[c][2] and (merged_tuples[c][1] - merged_tuples[c][0]) < 1.5
                        ]
                        if cands:
                            drop_idx = min(cands, key=lambda c: merged_tuples[c][1] - merged_tuples[c][0])
                            break
            if drop_idx is None:
                trail_dur = range_end - merged_tuples[-1][1]
                if 0.02 < trail_dur < min_clip_duration and not merged_tuples[-1][2] and (merged_tuples[-1][1] - merged_tuples[-1][0]) < 1.5:
                    drop_idx = len(merged_tuples) - 1
            if drop_idx is None:
                break
            merged_tuples.pop(drop_idx)

    final_segs = [
        SilenceSegment(
            index=idx,
            start=round(cs, 4),
            end=round(ce, 4),
            raw_start=round(cs, 4),
            raw_end=round(ce, 4),
        )
        for idx, (cs, ce, _sem) in enumerate(merged_tuples, 1)
    ]
    return final_segs, {
        "wordsCount": len(clean_words),
        "stuttersRemoved": stutter_events_count,
        "retakesRemoved": retake_clauses_count,
    }


def _transcribe_words_for_smart_cut(
    raw_slices: Sequence[Dict[str, Any]],
    range_start: float,
    range_end: float,
    project_dir: str,
    model_name: str,
    temp_wav_override: str = "",
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Export non-C: temp WAV, run cached faster-whisper word_timestamps, and clean up in finally."""
    import caption_engine as ce

    ce.ensure_faster_whisper()
    ffmpeg = ce.resolve_ffmpeg()
    temp_dir = resolve_non_c_temp_dir(project_dir, raw_slices)
    if temp_wav_override:
        cand_wav = Path(temp_wav_override)
        cand_wav.parent.mkdir(parents=True, exist_ok=True)  # C: is fine on a single-drive PC
        wav_path = cand_wav
    else:
        wav_path = temp_dir / f"_autorazor_smart_{uuid.uuid4().hex[:8]}.wav"
    model_id = model_name if model_name in ce.ALLOWED_MODELS else ce.DEFAULT_MODEL
    beat = ce._start_heartbeat()
    try:
        _progress(f"Smart Cut: exporting temp WAV to {temp_dir.drive or temp_dir.name}...")
        ce.export_temp_wav(raw_slices, range_start, range_end, wav_path, ffmpeg)

        dev, ctype, beam = ce.select_whisper_backend()

        def _run_whisper(d: str, ct: str, bm: int) -> Tuple[List[Dict[str, Any]], float, bool]:
            _progress(f"Smart Cut: loading {model_id} on {d} ({ct})...")
            t0 = time.perf_counter()
            model, used_local = ce._load_whisper_model(model_id, d, ct)
            segs, _info = model.transcribe(
                str(wav_path),
                language=ce.LANGUAGE,
                word_timestamps=True,
                vad_filter=True,
                beam_size=bm,
                initial_prompt=ce.INITIAL_PROMPT,
            )
            words_tl: List[Dict[str, Any]] = []
            for s in segs:
                for w in (s.words or []):
                    if w.word and w.word.strip():
                        words_tl.append({
                            "start": range_start + float(w.start),
                            "end": range_start + float(w.end),
                            "text": w.word.strip(),
                        })
                _progress(f"Smart Cut: analyzed speech up to {s.end:.1f}s ({len(words_tl)} words)")
            return words_tl, round(time.perf_counter() - t0, 3), used_local

        try:
            words_out, w_sec, cached = _run_whisper(dev, ctype, beam)
        except (RuntimeError, ValueError) as exc:
            if dev == "cuda":
                _progress(f"Smart Cut: CUDA fallback to CPU int8 ({exc})...")
                dev, ctype, beam = "cpu", "int8", 3
                words_out, w_sec, cached = _run_whisper(dev, ctype, beam)
            else:
                raise

        return words_out, {
            "device": dev,
            "computeType": ctype,
            "cachedLocally": cached,
            "whisperSec": w_sec,
        }
    finally:
        beat.set()
        try:
            wav_path.unlink()
        except OSError:
            pass


def handle_check() -> Dict[str, Any]:
    """Report Python, FFmpeg, faster-whisper, and GPU/CPU compute readiness for CEP diagnostics."""
    import importlib.util

    ffmpeg_exe = None
    try:
        import caption_engine as ce

        try:
            ffmpeg_exe = ce.resolve_ffmpeg()
        except Exception:
            ffmpeg_exe = find_ffmpeg()
        whisper_ready = importlib.util.find_spec("faster_whisper") is not None
        dev, ctype, beam = ce.select_whisper_backend()
    except Exception:
        ffmpeg_exe = find_ffmpeg()
        whisper_ready = importlib.util.find_spec("faster_whisper") is not None
        dev, ctype, beam = "cpu", "int8", 3

    return {
        "ok": True,
        "pythonVersion": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "pythonExecutable": sys.executable,
        "ffmpegReady": ffmpeg_exe is not None,
        "ffmpegPath": str(ffmpeg_exe) if ffmpeg_exe else "",
        "whisperReady": whisper_ready,
        "device": dev,
        "computeType": ctype,
        "beamSize": beam,
    }


def handle_analyze(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Run In/Out-aware timeline slice analysis from a JSON payload."""
    raw_slices = payload.get("slices") or []
    if not raw_slices:
        return {
            "ok": False,
            "error": "No media clips with valid file paths were found in the selected timeline range.",
        }

    range_start = float(payload.get("rangeStart", 0.0))
    range_end = float(payload.get("rangeEnd", 0.0))
    threshold_db = float(payload.get("thresholdDb", DEFAULT_THRESHOLD_DB))
    min_silence = float(payload.get("minSilenceDuration", DEFAULT_MIN_SILENCE_SEC))
    min_speech = float(payload.get("minSpeechDuration", DEFAULT_MIN_SPEECH_SEC))
    padding = float(payload.get("padding", DEFAULT_PADDING_SEC))
    pre_padding = float(payload.get("prePadding", padding))
    post_padding = float(payload.get("postPadding", padding))
    min_clip = max(0.0, float(payload.get("minClipDuration", 0.0)))
    bg_rel = max(0.0, float(payload.get("ignoreBackgroundDb", BACKGROUND_REL_DB)))
    _ign = payload.get("ignoreBelowDb")
    manual_db = float(_ign) if _ign is not None else None
    _voice = payload.get("voiceDb")
    manual_rejected = False
    # Safety net: without a clear level difference (< CLEAR_GAP_DB) never cut inside waves by level.
    if manual_db is not None and _voice is not None and (float(_voice) - manual_db) < CLEAR_GAP_DB:
        manual_db = None
        manual_rejected = True
    smart_cut = bool(payload.get("smartCut", False))
    trim_stutters = bool(payload.get("trimStutters", False))
    remove_retakes = bool(payload.get("removeRetakes", False))
    smart_model = str(payload.get("smartModel") or "large-v3-turbo")
    project_dir = str(payload.get("projectDir") or "")

    slices: List[TimelineClipSlice] = []
    for item in raw_slices:
        slices.append(
            TimelineClipSlice(
                media_path=str(item["mediaPath"]),
                seq_start=float(item["seqStart"]),
                seq_end=float(item["seqEnd"]),
                source_start=float(item["sourceStart"]),
                source_end=float(item["sourceEnd"]),
                speed=float(item.get("speed", 1.0)),
                reversed=bool(item.get("reversed", False)),
            )
        )

    ffmpeg_exe = find_ffmpeg()
    if ffmpeg_exe is None:
        try:
            import caption_engine as ce

            ffmpeg_exe = ce.resolve_ffmpeg()
        except Exception:
            ffmpeg_exe = None
    result = analyze_timeline_slices(
        slices=slices,
        range_start=range_start,
        range_end=range_end,
        threshold_db=threshold_db,
        min_silence_duration=min_silence,
        padding=padding,
        ffmpeg_path=ffmpeg_exe,
        min_speech_duration=min_speech,
        pre_padding=pre_padding,
        post_padding=post_padding,
        min_clip_duration=0.0 if smart_cut else min_clip,
        background_rel_db=bg_rel,
        manual_threshold_db=manual_db,
        voice_db=float(_voice) if (_voice is not None and payload.get("voiceSampled")) else None,
    )

    final_segments = result.silence_segments
    smart_info: Optional[Dict[str, Any]] = None

    if smart_cut:
        words_tl, w_meta = _transcribe_words_for_smart_cut(
            raw_slices=raw_slices,
            range_start=range_start,
            range_end=range_end,
            project_dir=project_dir,
            model_name=smart_model,
            temp_wav_override=str(payload.get("tempWavPath") or ""),
        )
        final_segments, sem_counts = refine_cuts_with_words(
            acoustic_segments=result.silence_segments,
            words=words_tl,
            range_start=range_start,
            range_end=range_end,
            pre_padding=pre_padding,
            post_padding=post_padding,
            min_clip_duration=min_clip,
            trim_stutters=trim_stutters,
            remove_retakes=remove_retakes,
        )
        smart_info = {**w_meta, **sem_counts}

    silence_dur = round(sum(seg.duration for seg in final_segments), 4)
    kept_dur = round(max(0.0, result.total_duration - silence_dur), 4)
    cut_ts = collect_cut_timestamps(final_segments, total_duration=range_end)

    resp: Dict[str, Any] = {
        "ok": True,
        "manualLevelRejected": manual_rejected,
        "usedFfmpeg": result.used_ffmpeg,
        "ffmpegPath": str(ffmpeg_exe) if ffmpeg_exe else "",
        "totalDuration": result.total_duration,
        "keptDuration": kept_dur,
        "silenceDuration": silence_dur,
        "silenceSegments": [
            {
                "index": seg.index,
                "start": seg.start,
                "end": seg.end,
                "duration": round(seg.duration, 4),
            }
            for seg in final_segments
        ],
        "cutTimestamps": cut_ts,
    }
    if smart_info is not None:
        resp["smartInfo"] = smart_info
    if payload.get("wantEnvelope"):
        try:
            resp["envelope"] = timeline_envelope(slices, range_start, range_end, ffmpeg_path=ffmpeg_exe,
                points=int(min(12000, max(480, (range_end - range_start) * 40))))
        except Exception:
            resp["envelope"] = []
    return resp


def handle_measure(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Measure loudness of the In/Out range for the Level Meter."""
    raw_slices = payload.get("slices") or []
    if not raw_slices:
        return {"ok": False, "error": "No audio clips found in the selected range."}
    slices = [
        TimelineClipSlice(
            media_path=str(i["mediaPath"]),
            seq_start=float(i["seqStart"]),
            seq_end=float(i["seqEnd"]),
            source_start=float(i["sourceStart"]),
            source_end=float(i["sourceEnd"]),
            speed=float(i.get("speed", 1.0)),
            reversed=bool(i.get("reversed", False)),
        )
        for i in raw_slices
    ]
    ffmpeg_exe = find_ffmpeg()
    if ffmpeg_exe is None:
        try:
            import caption_engine as ce
            ffmpeg_exe = ce.resolve_ffmpeg()
        except Exception:
            ffmpeg_exe = None
    out = measure_levels(slices, ffmpeg_path=ffmpeg_exe)
    out["ok"] = True
    return out


def main(argv: List[str] | None = None) -> int:
    for stream in (sys.stdin, sys.stdout, sys.stderr):  # Windows pipes default to a legacy code page
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError, OSError):
            pass
    parser = argparse.ArgumentParser(description="CEP JSON bridge for Premiere Auto-Razor.")
    parser.add_argument("--check", action="store_true", help="Check Python & FFmpeg readiness.")
    parser.add_argument("--request-file", help="Path to JSON request payload.")
    args = parser.parse_args(argv)

    try:
        if args.check:
            print(json.dumps(handle_check()))
            return 0

        if args.request_file:
            raw_text = Path(args.request_file).read_text(encoding="utf-8-sig")
        else:
            raw_text = sys.stdin.read()

        payload = json.loads(raw_text)
        response = handle_measure(payload) if payload.get("action") == "measure" else handle_analyze(payload)
        print(json.dumps(response))
        return 0 if response.get("ok") else 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
