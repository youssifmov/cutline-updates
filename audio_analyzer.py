"""
Audio waveform analyzer for non-destructive silence detection.

Analyzes audio amplitude (RMS / dBFS) strictly using volume thresholds:
- Rule 1 (High Waves = Keep): Loud speech or repeated high-amplitude waveforms
  are always preserved intact (no transcription or AI deduplication).
- Rule 2 (Low Waves = Silence/Pause): Segments below `threshold_db` lasting at
  least `min_silence_duration` seconds are marked as silence segments, padded
  inward by `padding` seconds around speech boundaries so words are never clipped.
"""

from __future__ import annotations

import array
from dataclasses import dataclass
import math
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Iterable, List, Optional, Sequence
import wave

DEFAULT_SAMPLE_RATE = 8000
DEFAULT_WINDOW_MS = 10.0
DEFAULT_THRESHOLD_DB = -35.0
DEFAULT_MIN_SILENCE_SEC = 0.40
DEFAULT_MIN_SPEECH_SEC = 0.30
DEFAULT_PADDING_SEC = 0.08
MIN_CUT_SEGMENT_SEC = 0.04
# Adaptive speech detector (replaces the fixed-dB silencedetect pass)
ADAPTIVE_SAMPLE_RATE = 16000
ADAPTIVE_HOP_SEC = 0.010
ADAPTIVE_WIN_SEC = 0.025
UI_REFERENCE_THRESHOLD_DB = -33.0   # slider value that means "no bias"
MAX_BLIP_SEC = 0.06                 # shorter AND quiet bursts are noise; anything else is a word
START_LEAD_SEC = 0.15               # the cut lands up to this far before the wave rises...
                                    # ...but never past the middle of the quiet in front of it
WAVE_REACH_SEC = 0.45               # how far a wave may extend past its loud core, each side
WAVE_BRIDGE_SEC = 0.12              # a dip this short is still the same wave
WAVE_SYLLABLE_SEC = 0.35            # across a dip, only a short burst (one syllable) is joined
SPEECH_RELEASE_SEC = 0.09           # extend speech later (word tails / trailing vowels)
BACKGROUND_EDGE_DB = 12.0           # a phrase stuck to the start/end of yours is dropped when this much quieter
QUIET_MARGIN_DB = 3.0               # manual mode: a speech stretch whose level barely clears the ignore line is noise, drop it whole
CLEAR_GAP_DB = 6.0                  # minimum voice-vs-ignore level difference before level-based cutting is allowed
BACKGROUND_REL_DB = 8.0             # speech stretches this much quieter than the main voice = prompter/background (0 = off)
SILENCE_FLOOR_DB = -120.0
_SILENCEDETECT_MIN_RAW_SEC = 0.02

_RE_SILENCE_START = re.compile(r"silence_start:\s*([-+]?\d*\.?\d+)")
_RE_SILENCE_END = re.compile(r"silence_end:\s*([-+]?\d*\.?\d+)")
_RE_FFMPEG_TIME = re.compile(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)")


class FFmpegNotFoundError(FileNotFoundError):
    """Raised when FFmpeg is required to decode a media file but cannot be found."""


@dataclass(frozen=True)
class SilenceSegment:
    """Represents a padded silent / low-wave segment in seconds."""

    index: int
    start: float
    end: float
    raw_start: float
    raw_end: float

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


@dataclass(frozen=True)
class AnalysisResult:
    """Summary and detected silence segments for an analyzed media file."""

    source_path: str
    sample_rate: int
    total_duration: float
    threshold_db: float
    min_silence_duration: float
    padding: float
    silence_segments: List[SilenceSegment]
    cut_timestamps: List[float]
    used_ffmpeg: bool
    min_speech_duration: float = DEFAULT_MIN_SPEECH_SEC

    @property
    def silence_duration(self) -> float:
        return sum(seg.duration for seg in self.silence_segments)

    @property
    def kept_duration(self) -> float:
        return max(0.0, self.total_duration - self.silence_duration)


def find_ffmpeg(project_root: Optional[Path] = None) -> Optional[Path]:
    """Locate ffmpeg binary in project-local directories, macOS Homebrew paths, or PATH."""
    root = project_root or Path(__file__).resolve().parent
    local_candidates = [
        root / "bin" / "ffmpeg.exe",
        root / "ffmpeg" / "bin" / "ffmpeg.exe",
        root / "ffmpeg.exe",
        root / "bin" / "ffmpeg",
        root / "ffmpeg" / "bin" / "ffmpeg",
        Path("/opt/homebrew/bin/ffmpeg"),
        Path("/usr/local/bin/ffmpeg"),
    ]
    for candidate in local_candidates:
        if candidate.is_file():
            return candidate

    system_ffmpeg = shutil.which("ffmpeg")
    if system_ffmpeg:
        return Path(system_ffmpeg)

    return None


def _build_ffmpeg_seek_args(
    input_path: Path,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
) -> List[str]:
    """Build fast input-side seeking arguments (-ss / -to before -i)."""
    args: List[str] = []
    start = max(0.0, float(source_start))
    if start > 0.0:
        args.extend(["-ss", f"{start:.6f}"])
    if source_duration is not None:
        end_pos = start + max(0.0, float(source_duration))
        args.extend(["-to", f"{end_pos:.6f}"])
    args.extend(["-i", str(input_path)])
    return args


def _decode_with_ffmpeg(
    input_path: Path,
    ffmpeg_path: Path,
    target_sample_rate: int,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
) -> array.array:
    """Decode an audio/video file (or time slice) to 16-bit signed mono PCM using FFmpeg."""
    cmd = [
        str(ffmpeg_path),
        "-v",
        "error",
        "-threads",
        "2",
    ]
    cmd.extend(_build_ffmpeg_seek_args(input_path, source_start, source_duration))
    cmd.extend([
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        str(target_sample_rate),
        "-f",
        "s16le",
        "-acodec",
        "pcm_s16le",
        "pipe:1",
    ])
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        creationflags=creationflags,
    )
    if proc.returncode != 0:
        err_msg = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"FFmpeg failed to decode '{input_path.name}': {err_msg or 'unknown error'}")

    pcm = array.array("h")
    usable_bytes = len(proc.stdout) - (len(proc.stdout) % 2)
    pcm.frombytes(proc.stdout[:usable_bytes])
    return pcm


def _analyze_with_ffmpeg_silencedetect(
    input_path: Path,
    ffmpeg_path: Path,
    target_sample_rate: int = DEFAULT_SAMPLE_RATE,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
) -> tuple[List[tuple[float, float]], float]:
    """
    Detect raw silence intervals using FFmpeg's native C-speed silencedetect
    filter at lightweight 8kHz mono with fast input-side seeking.
    """
    min_raw = _SILENCEDETECT_MIN_RAW_SEC
    cmd = [
        str(ffmpeg_path),
        "-hide_banner",
        "-v",
        "info",
    ]
    cmd.extend(_build_ffmpeg_seek_args(input_path, source_start, source_duration))
    cmd.extend([
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        str(target_sample_rate),
        "-af",
        f"silencedetect=noise={threshold_db:.2f}dB:d={min_raw:.3f}",
        "-f",
        "null",
        "-",
    ])
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        creationflags=creationflags,
    )
    stderr_text = proc.stderr.decode("utf-8", errors="replace")
    if proc.returncode != 0:
        err_lines = [ln.strip() for ln in stderr_text.splitlines() if ln.strip()]
        err_msg = err_lines[-1] if err_lines else "unknown error"
        raise RuntimeError(f"FFmpeg failed to analyze '{input_path.name}': {err_msg}")

    raw_runs: List[tuple[float, float]] = []
    open_start: Optional[float] = None
    parsed_duration = 0.0

    for line in stderr_text.splitlines():
        if "silencedetect" in line:
            m_start = _RE_SILENCE_START.search(line)
            if m_start:
                open_start = round(max(0.0, float(m_start.group(1))), 3)
                continue
            m_end = _RE_SILENCE_END.search(line)
            if m_end:
                end_val = round(max(0.0, float(m_end.group(1))), 3)
                start_val = open_start if open_start is not None else 0.0
                if end_val > start_val:
                    raw_runs.append((start_val, end_val))
                open_start = None
                continue

        m_time = _RE_FFMPEG_TIME.search(line)
        if m_time:
            hh = int(m_time.group(1))
            mm = int(m_time.group(2))
            ss = float(m_time.group(3))
            t_sec = hh * 3600.0 + mm * 60.0 + ss
            if t_sec > parsed_duration:
                parsed_duration = t_sec

    if parsed_duration > 0.0:
        total_duration = (
            min(parsed_duration, float(source_duration))
            if source_duration is not None
            else parsed_duration
        )
    else:
        total_duration = max(0.0, float(source_duration)) if source_duration is not None else 0.0

    if open_start is not None and total_duration > open_start:
        raw_runs.append((open_start, total_duration))

    return raw_runs, total_duration


def _decode_wav_stdlib(
    input_path: Path,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
) -> tuple[array.array, int]:
    """Fallback decoder for uncompressed 16-bit PCM WAV files without FFmpeg."""
    with wave.open(str(input_path), "rb") as wf:
        channels = wf.getnchannels()
        sample_width = wf.getsampwidth()
        sample_rate = wf.getframerate()
        n_frames = wf.getnframes()

        if sample_width != 2:
            raise FFmpegNotFoundError(
                f"FFmpeg is required to decode {sample_width * 8}-bit WAV files. "
                "Only 16-bit PCM WAV files can be read without FFmpeg."
            )

        start_frame = min(n_frames, max(0, int(round(max(0.0, source_start) * sample_rate))))
        wf.setpos(start_frame)
        remaining = max(0, n_frames - start_frame)
        if source_duration is not None:
            frames_to_read = min(remaining, max(0, int(round(max(0.0, source_duration) * sample_rate))))
        else:
            frames_to_read = remaining

        raw = wf.readframes(frames_to_read)

    pcm = array.array("h")
    pcm.frombytes(raw)

    if channels == 1:
        return pcm, sample_rate

    # Downmix multi-channel 16-bit PCM to mono by averaging channels per frame.
    mono = array.array("h")
    total_samples = len(pcm) - (len(pcm) % channels)
    for idx in range(0, total_samples, channels):
        acc = 0
        for ch in range(channels):
            acc += pcm[idx + ch]
        mono.append(int(acc / channels))
    return mono, sample_rate


def extract_pcm_samples(
    input_path: Path,
    target_sample_rate: int = DEFAULT_SAMPLE_RATE,
    ffmpeg_path: Optional[Path] = None,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
) -> tuple[array.array, int, bool]:
    """
    Extract mono 16-bit signed PCM samples from an audio or video file (or slice).

    Returns (samples, sample_rate, used_ffmpeg).
    """
    path = Path(input_path)
    if not path.is_file():
        raise FileNotFoundError(f"Media file not found: {path}")

    resolved_ffmpeg = ffmpeg_path or find_ffmpeg()
    if resolved_ffmpeg is not None:
        pcm = _decode_with_ffmpeg(
            path,
            resolved_ffmpeg,
            target_sample_rate,
            source_start=source_start,
            source_duration=source_duration,
        )
        return pcm, target_sample_rate, True

    if path.suffix.lower() == ".wav":
        pcm, wav_sr = _decode_wav_stdlib(
            path,
            source_start=source_start,
            source_duration=source_duration,
        )
        return pcm, wav_sr, False

    raise FFmpegNotFoundError(
        "FFmpeg was not found in the project 'bin/' folder or system PATH. "
        "Run setup_ffmpeg.ps1 (or install FFmpeg) to decode video and compressed audio files."
    )


def compute_window_rms_db(
    samples: Sequence[int] | array.array,
    sample_rate: int,
    window_ms: float = DEFAULT_WINDOW_MS,
) -> tuple[List[float], float]:
    """
    Compute dBFS level for each fixed-length time window across PCM samples.

    Returns (window_db_values, window_duration_seconds).
    """
    if sample_rate <= 0:
        raise ValueError("sample_rate must be positive")
    if window_ms <= 0:
        raise ValueError("window_ms must be positive")

    window_samples = max(1, int(round(sample_rate * (window_ms / 1000.0))))
    window_sec = window_samples / float(sample_rate)
    db_values: List[float] = []

    total = len(samples)
    for start in range(0, total, window_samples):
        chunk = samples[start : start + window_samples]
        n = len(chunk)
        if n == 0:
            continue
        sum_sq = 0
        for s in chunk:
            sum_sq += s * s
        rms = math.sqrt(sum_sq / n)
        if rms <= 0.0:
            db_values.append(SILENCE_FLOOR_DB)
        else:
            db = 20.0 * math.log10(rms / 32768.0)
            db_values.append(max(SILENCE_FLOOR_DB, db))

    return db_values, window_sec


def enforce_min_clip_duration(
    segments: Sequence[SilenceSegment],
    range_start: float,
    range_end: float,
    min_clip_duration: float,
    max_bridgeable_pause: float = 1.5,
) -> List[SilenceSegment]:
    """
    Prevent choppy micro-clips shorter than `min_clip_duration` by dropping the
    shorter adjacent acoustic pause so the micro-clip merges with its neighbor.
    """
    if min_clip_duration <= 0.0 or not segments:
        return list(segments)

    work = list(segments)
    while work:
        drop_idx: Optional[int] = None
        # Check leading kept clip (only bridge if leading pause itself is modest)
        lead_dur = work[0].start - range_start
        if 0.02 < lead_dur < min_clip_duration and work[0].duration < max_bridgeable_pause:
            drop_idx = 0

        # Check interior kept clips between consecutive cuts
        if drop_idx is None:
            for i in range(len(work) - 1):
                kept_dur = work[i + 1].start - work[i].end
                if kept_dur < min_clip_duration:
                    left_d = work[i].duration
                    right_d = work[i + 1].duration
                    cand = i if left_d <= right_d else (i + 1)
                    if work[cand].duration < max_bridgeable_pause:
                        drop_idx = cand
                        break

        # Check trailing kept clip
        if drop_idx is None:
            trail_dur = range_end - work[-1].end
            if 0.02 < trail_dur < min_clip_duration and work[-1].duration < max_bridgeable_pause:
                drop_idx = len(work) - 1

        if drop_idx is None:
            break
        work.pop(drop_idx)

    return [
        SilenceSegment(
            index=idx,
            start=seg.start,
            end=seg.end,
            raw_start=seg.raw_start,
            raw_end=seg.raw_end,
        )
        for idx, seg in enumerate(work, 1)
    ]


try:  # numpy ships with faster-whisper, so it is almost always present
    import numpy as _np
except Exception:  # pragma: no cover
    _np = None


def _frame_db_numpy(pcm, sample_rate: int):
    """Short-time RMS in dBFS (25 ms window, 10 ms hop). Returns (db ndarray, hop_sec)."""
    x = _np.frombuffer(pcm, dtype=_np.int16).astype(_np.float32) / 32768.0
    hop = max(1, int(round(sample_rate * ADAPTIVE_HOP_SEC)))
    win = max(hop, int(round(sample_rate * ADAPTIVE_WIN_SEC)))
    if x.size < win:
        return _np.full(1, SILENCE_FLOOR_DB, dtype=_np.float32), hop / float(sample_rate)
    csum = _np.concatenate(([0.0], _np.cumsum(x.astype(_np.float64) ** 2)))
    starts = _np.arange(0, x.size - win + 1, hop)
    energy = (csum[starts + win] - csum[starts]) / win
    db = 10.0 * _np.log10(_np.maximum(energy, 1e-12))
    return _np.maximum(db, SILENCE_FLOOR_DB).astype(_np.float32), hop / float(sample_rate)


def adaptive_threshold_db(db, fallback_db: float, bias_db: float = 0.0) -> float:
    """
    Derive the speech/pause boundary from the recording itself:
    noise floor (10th percentile) and speech level (95th percentile).
    The user's slider only biases the result; a flat recording falls back to the slider value.
    """
    noise = float(_np.percentile(db, 10))
    speech = float(_np.percentile(db, 95))
    if (speech - noise) < 12.0:
        return float(fallback_db)
    thr = noise + 0.30 * (speech - noise)
    thr = min(thr, speech - 20.0)
    thr = max(thr, noise + 6.0)
    return float(thr + bias_db)


def _wave_edge(db, core: int, step: int, floor: float, hop: float) -> int:
    """
    Walk outward from a speech core (step -1 = towards its start, +1 = towards its end) and return
    the last frame that still belongs to the same wave. Short dips are crossed only when a single
    syllable sits behind them, so a longer neighbouring voice (prompter) is not pulled in. If sound
    never drops to the floor within reach, the quietest valley is used instead.
    """
    n = int(db.size)
    reach = int(round(WAVE_REACH_SEC / hop))
    bridge = int(round(WAVE_BRIDGE_SEC / hop))
    syllable = int(round(WAVE_SYLLABLE_SEC / hop))
    inside = lambda k: 0 <= k < n and abs(k - core) <= reach

    # The smoothed core can start a few frames early: step back onto the wave itself.
    k = core
    while abs(k - core) < 7 and 0 <= k - step < n and db[k] < floor:
        k -= step
    edge = k
    while True:
        while inside(edge + step) and db[edge + step] >= floor:
            edge += step
        if not inside(edge + step):
            if not 0 <= edge + step < n or db[edge + step] < floor:
                return edge
            lo, hi = sorted((k, edge))
            return lo + int(_np.argmin(db[lo:hi + 1]))
        q = edge + step
        while 0 <= q < n and db[q] < floor and abs(q - edge) <= bridge:
            q += step
        if not (0 <= q < n) or db[q] < floor:
            return edge
        r = q
        while 0 <= r < n and db[r] >= floor and abs(r - q) <= syllable:
            r += step
        if abs(r - q) > syllable or abs(r - q) < 2 or not inside(r - step):
            return edge
        edge = r - step


def _trim_background_ends(group, level_of, limit_db: float):
    """
    A prompter often talks right up to the main voice, so both land in one stretch. Peel phrases off
    the ends when they are longer than a syllable and far quieter; quiet words inside are untouched.
    """
    phrases: List[List[List[float]]] = []
    for seg in group:
        if phrases and seg[0] - phrases[-1][-1][1] < 0.02:
            phrases[-1].append(seg)
        else:
            phrases.append([seg])

    def background_len(items):
        k, best = 0, 0
        while k < len(items) - 1 and level_of(items[k]) < limit_db:
            k += 1
            span = max(items[k - 1][-1][1], items[0][-1][1]) - min(items[0][0][0], items[k - 1][0][0])
            if span > WAVE_SYLLABLE_SEC:
                best = k
        return best

    phrases = phrases[background_len(phrases):]
    tail = background_len(phrases[::-1])
    if tail:
        phrases = phrases[:-tail]
    return [seg for ph in phrases for seg in ph]


def detect_pauses_adaptive(
    pcm,
    sample_rate: int,
    threshold_db: float,
    min_blip_sec: float = MAX_BLIP_SEC,
    min_gap_sec: float = 0.4,
    background_rel_db: float = BACKGROUND_REL_DB,
    manual_threshold_db: Optional[float] = None,
    voice_db: Optional[float] = None,
) -> tuple[List[tuple[float, float]], float, float]:
    """
    Speech-first pause detection. Speech is found with hysteresis, short loud
    words are always kept, speech edges are extended (attack/release) and pauses
    are simply the gaps between speech. Returns (pause_runs, total_duration, thr_used).
    """
    db, hop = _frame_db_numpy(pcm, sample_rate)
    n = int(db.size)
    total = len(pcm) / float(sample_rate) if sample_rate > 0 else 0.0
    # Bridge tiny intra-word dips (30 ms) before deciding speech vs pause.
    k = 3
    padded = _np.pad(db, (k, k), mode="edge")
    smooth = _np.max(_np.lib.stride_tricks.sliding_window_view(padded, 2 * k + 1), axis=1)

    if manual_threshold_db is not None:
        # User-defined absolute level ("ignore everything quieter than this"): no auto logic.
        thr = float(manual_threshold_db)
        background_rel_db = 0.0
    else:
        bias = float(threshold_db) - UI_REFERENCE_THRESHOLD_DB
        thr = adaptive_threshold_db(smooth, fallback_db=threshold_db, bias_db=bias)
    hi = thr + 2.0 if manual_threshold_db is not None else thr + 4.0

    active = False
    runs: List[List[int]] = []
    start_idx = 0
    for i in range(n):
        v = smooth[i]
        if not active and v >= hi:
            active = True
            start_idx = i
        elif active and v < thr:
            active = False
            runs.append([start_idx, i])
    if active:
        runs.append([start_idx, n])

    speech: List[tuple[float, float]] = []
    for a, b in runs:
        dur = (b - a) * hop
        peak = float(db[a:b].max()) if b > a else SILENCE_FLOOR_DB
        if dur < min_blip_sec and peak < (thr + 8.0):
            continue  # click/pop, not a word
        speech.append((a * hop, min(total, b * hop)))

    dropped: List[tuple[float, float]] = []  # prompter pieces; kept speech must not grow back into them
    merged: List[List[float]] = []
    for s0, s1 in speech:
        if merged and s0 <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], s1)
        else:
            merged.append([s0, s1])

    # Background-voice gate: group speech into stretches (separated by real pauses) and
    # drop stretches that are clearly quieter than the main voice (prompter / bleed).
    if (background_rel_db > 0.0 or manual_threshold_db is not None) and merged:
        stretches: List[List[List[float]]] = []
        for seg in merged:
            if stretches and (seg[0] - stretches[-1][-1][1]) < max(0.05, min_gap_sec):
                stretches[-1].append(seg)
            else:
                stretches.append([seg])

        def _stretch_db(group):
            a = int(group[0][0] / hop)
            b = max(a + 1, int(group[-1][1] / hop))
            frames = db[a:b]
            frames = frames[frames >= thr]
            return float(_np.percentile(frames, 90)) if frames.size >= 5 else SILENCE_FLOOR_DB

        levels = [_stretch_db(g) for g in stretches]
        spans = [(g[-1][1] - g[0][0]) for g in stretches]
        # main-voice reference: level reached by the loudest stretches that make up most of the speech
        order = sorted(range(len(levels)), key=lambda i: -levels[i])
        acc, total_sp, ref = 0.0, sum(spans), levels[order[0]]
        for i in order:
            acc += spans[i]
            ref = levels[i]
            if acc >= 0.3 * total_sp:
                break
        if manual_threshold_db is not None:
            # Quiet region = one piece: stretches that only just clear the user's ignore line go entirely.
            keep = [g for g, lv in zip(stretches, levels) if lv >= thr + QUIET_MARGIN_DB]
        else:
            keep = [g for g, lv in zip(stretches, levels) if lv >= ref - background_rel_db]
        if manual_threshold_db is None:
            keep = [_trim_background_ends(g, _stretch_db, ref - BACKGROUND_EDGE_DB) for g in keep]
        elif voice_db is not None:
            # Sampled voice: anything far quieter than it is the prompter, alone or stuck to a sentence.
            limit = float(voice_db) - BACKGROUND_EDGE_DB
            keep = [_trim_background_ends(g, _stretch_db, limit) for g in keep if _stretch_db(g) >= limit]
        kept = {id(seg) for g in keep for seg in g}
        dropped = [(seg[0], seg[1]) for seg in merged if id(seg) not in kept]
        merged = [seg for g in keep for seg in g]

    # The threshold only finds the loud core. A wave is one block, so grow each core to where it
    # really rises from / falls back to the noise floor before turning the gaps into cuts.
    if merged:
        floor = min(thr - 2.0, float(_np.percentile(db, 10)) + 6.0)
        grown: List[List[float]] = []
        for s0, s1 in merged:
            a0 = _wave_edge(db, int(round(s0 / hop)), -1, floor, hop)
            b0 = _wave_edge(db, min(n - 1, int(round(s1 / hop)) - 1), 1, floor, hop) + 1
            q = a0
            while q > 0 and (a0 - q) * hop < 2.0 * START_LEAD_SEC and db[q - 1] < floor:
                q -= 1
            g0 = (a0 - (a0 - q) / 2.0) * hop
            g1 = min(total, max(s1 + SPEECH_RELEASE_SEC, b0 * hop + 0.02))
            g0 = max([g0] + [e for _, e in dropped if e <= s0 + 1e-6])
            g1 = min([g1] + [b for b, _ in dropped if b >= s1 - 1e-6])
            if grown and g0 <= grown[-1][1]:
                grown[-1][1] = max(grown[-1][1], g1)
            else:
                grown.append([g0, g1])
        merged = grown

    pauses: List[tuple[float, float]] = []
    cursor = 0.0
    for s0, s1 in merged:
        if s0 - cursor > 1e-3:
            pauses.append((round(cursor, 3), round(s0, 3)))
        cursor = max(cursor, s1)
    if total - cursor > 1e-3:
        pauses.append((round(cursor, 3), round(total, 3)))
    if not merged and total > 0.0:
        pauses = [(0.0, round(total, 3))]
    return pauses, round(total, 4), thr


def _merge_and_pad_silence_runs(
    raw_runs: Sequence[tuple[float, float]],
    total_duration: float,
    min_silence_duration: float = DEFAULT_MIN_SILENCE_SEC,
    min_speech_duration: float = DEFAULT_MIN_SPEECH_SEC,
    padding: float = DEFAULT_PADDING_SEC,
    min_cut_duration: float = MIN_CUT_SEGMENT_SEC,
    pre_padding: Optional[float] = None,
    post_padding: Optional[float] = None,
) -> List[SilenceSegment]:
    """
    Absorb brief non-silent micro-blips shorter than `min_speech_duration`
    between silence runs, filter by `min_silence_duration`, and pad inward.
    `post_padding` protects trailing speech before silence starts (`raw_start + post_pad`);
    `pre_padding` protects breath/attack before next speech starts (`raw_end - pre_pad`).
    """
    pre_pad = padding if pre_padding is None else float(pre_padding)
    post_pad = padding if post_padding is None else float(post_padding)
    if min_silence_duration < 0:
        raise ValueError("min_silence_duration must be non-negative")
    if min_speech_duration < 0:
        raise ValueError("min_speech_duration must be non-negative")
    if padding < 0 or pre_pad < 0 or post_pad < 0:
        raise ValueError("padding must be non-negative")

    clamped_runs: List[tuple[float, float]] = []
    for s, e in raw_runs:
        cs = max(0.0, min(float(s), total_duration))
        ce = max(0.0, min(float(e), total_duration))
        if ce > cs:
            clamped_runs.append((cs, ce))
    clamped_runs.sort(key=lambda pair: pair[0])

    # Merge adjacent silence blocks separated by micro-blips < min_speech_duration
    merged_runs: List[tuple[float, float]] = []
    for s, e in clamped_runs:
        if merged_runs and (s - merged_runs[-1][1]) < min_speech_duration:
            prev_s, prev_e = merged_runs[-1]
            merged_runs[-1] = (prev_s, max(prev_e, e))
        else:
            merged_runs.append((s, e))

    segments: List[SilenceSegment] = []
    for raw_start, raw_end in merged_runs:
        if (raw_end - raw_start) < min_silence_duration:
            continue

        # Only pad away from actual speech edges (not at t=0 or t=total_duration).
        padded_start = raw_start + post_pad if raw_start > 1e-6 else 0.0
        padded_end = raw_end - pre_pad if raw_end < (total_duration - 1e-6) else total_duration

        padded_start = max(0.0, min(padded_start, total_duration))
        padded_end = max(0.0, min(padded_end, total_duration))

        if (padded_end - padded_start) >= min_cut_duration:
            segments.append(
                SilenceSegment(
                    index=len(segments) + 1,
                    start=round(padded_start, 4),
                    end=round(padded_end, 4),
                    raw_start=round(raw_start, 4),
                    raw_end=round(raw_end, 4),
                )
            )

    return segments


def detect_silence_segments(
    db_values: Sequence[float],
    window_sec: float,
    total_duration: float,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    min_silence_duration: float = DEFAULT_MIN_SILENCE_SEC,
    padding: float = DEFAULT_PADDING_SEC,
    min_cut_duration: float = MIN_CUT_SEGMENT_SEC,
    min_speech_duration: float = DEFAULT_MIN_SPEECH_SEC,
    pre_padding: Optional[float] = None,
    post_padding: Optional[float] = None,
) -> List[SilenceSegment]:
    """
    Identify contiguous low-wave (below `threshold_db`) segments, absorb brief
    non-silent blips shorter than `min_speech_duration`, and pad inward from
    speech boundaries so speech attacks/tails are never clipped.
    """
    if min_silence_duration < 0:
        raise ValueError("min_silence_duration must be non-negative")
    if min_speech_duration < 0:
        raise ValueError("min_speech_duration must be non-negative")
    if padding < 0:
        raise ValueError("padding must be non-negative")

    raw_runs: List[tuple[float, float]] = []
    in_silence = False
    run_start_idx = 0

    for idx, db in enumerate(db_values):
        is_silent = db < threshold_db
        if is_silent and not in_silence:
            in_silence = True
            run_start_idx = idx
        elif not is_silent and in_silence:
            in_silence = False
            raw_start = run_start_idx * window_sec
            raw_end = min(total_duration, idx * window_sec)
            if raw_end > raw_start:
                raw_runs.append((raw_start, raw_end))

    if in_silence:
        raw_start = run_start_idx * window_sec
        raw_end = total_duration
        if raw_end > raw_start:
            raw_runs.append((raw_start, raw_end))

    return _merge_and_pad_silence_runs(
        raw_runs=raw_runs,
        total_duration=total_duration,
        min_silence_duration=min_silence_duration,
        min_speech_duration=min_speech_duration,
        padding=padding,
        min_cut_duration=min_cut_duration,
        pre_padding=pre_padding,
        post_padding=post_padding,
    )


def collect_cut_timestamps(
    segments: Iterable[SilenceSegment],
    total_duration: float,
    boundary_epsilon: float = 0.01,
) -> List[float]:
    """
    Collect sorted unique Razor Cut timestamps (excluding timeline start/end).
    """
    cuts: List[float] = []
    for seg in segments:
        if seg.start > boundary_epsilon:
            cuts.append(round(seg.start, 4))
        if seg.end < (total_duration - boundary_epsilon):
            cuts.append(round(seg.end, 4))

    deduped: List[float] = []
    for ts in sorted(cuts):
        if not deduped or (ts - deduped[-1]) > 1e-3:
            deduped.append(ts)
    return deduped


@dataclass(frozen=True)
class TimelineClipSlice:
    """Maps an overlapping sequence clip segment to its underlying source media range."""

    media_path: str
    seq_start: float
    seq_end: float
    source_start: float
    source_end: float
    speed: float = 1.0
    reversed: bool = False


def analyze_audio_file(
    input_path: str | Path,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    min_silence_duration: float = DEFAULT_MIN_SILENCE_SEC,
    padding: float = DEFAULT_PADDING_SEC,
    window_ms: float = DEFAULT_WINDOW_MS,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
    ffmpeg_path: Optional[Path] = None,
    source_start: float = 0.0,
    source_duration: Optional[float] = None,
    min_speech_duration: float = DEFAULT_MIN_SPEECH_SEC,
    pre_padding: Optional[float] = None,
    post_padding: Optional[float] = None,
    min_clip_duration: float = 0.0,
    background_rel_db: float = BACKGROUND_REL_DB,
    manual_threshold_db: Optional[float] = None,
    voice_db: Optional[float] = None,
) -> AnalysisResult:
    """Run waveform amplitude analysis on a video/audio file or source time slice."""
    path = Path(input_path)
    if not path.is_file():
        raise FileNotFoundError(f"Media file not found: {path}")

    resolved_ffmpeg = ffmpeg_path or find_ffmpeg()
    if _np is not None and (resolved_ffmpeg is not None or path.suffix.lower() == ".wav"):
        # Adaptive speech-first detector (default path)
        pcm16, actual_sr, used_ffmpeg = extract_pcm_samples(
            path,
            target_sample_rate=ADAPTIVE_SAMPLE_RATE,
            ffmpeg_path=resolved_ffmpeg,
            source_start=source_start,
            source_duration=source_duration,
        )
        raw_runs, total_duration, _thr_used = detect_pauses_adaptive(
            pcm16,
            actual_sr,
            threshold_db=threshold_db,
            min_blip_sec=min(MAX_BLIP_SEC, min_speech_duration) if min_speech_duration > 0 else MAX_BLIP_SEC,
            min_gap_sec=min_silence_duration,
            background_rel_db=background_rel_db,
            manual_threshold_db=manual_threshold_db,
            voice_db=voice_db,
        )
        # min_speech_duration=0: never swallow short words into silence.
        segments = _merge_and_pad_silence_runs(
            raw_runs=raw_runs,
            total_duration=total_duration,
            min_silence_duration=max(0.05, min_silence_duration - START_LEAD_SEC),
            min_speech_duration=0.0,
            padding=padding,
            pre_padding=pre_padding,
            post_padding=post_padding,
        )
    elif resolved_ffmpeg is not None:
        raw_runs, total_duration = _analyze_with_ffmpeg_silencedetect(
            input_path=path,
            ffmpeg_path=resolved_ffmpeg,
            target_sample_rate=sample_rate,
            threshold_db=threshold_db,
            source_start=source_start,
            source_duration=source_duration,
        )
        segments = _merge_and_pad_silence_runs(
            raw_runs=raw_runs,
            total_duration=total_duration,
            min_silence_duration=min_silence_duration,
            min_speech_duration=min(min_speech_duration, 0.08),
            padding=padding,
            pre_padding=pre_padding,
            post_padding=post_padding,
        )
        actual_sr = sample_rate
        used_ffmpeg = True
    else:
        pcm, actual_sr, used_ffmpeg = extract_pcm_samples(
            path,
            target_sample_rate=sample_rate,
            ffmpeg_path=None,
            source_start=source_start,
            source_duration=source_duration,
        )
        total_duration = len(pcm) / float(actual_sr) if actual_sr > 0 else 0.0
        db_values, window_sec = compute_window_rms_db(pcm, actual_sr, window_ms=window_ms)
        segments = detect_silence_segments(
            db_values=db_values,
            window_sec=window_sec,
            total_duration=total_duration,
            threshold_db=threshold_db,
            min_silence_duration=min_silence_duration,
            padding=padding,
            min_speech_duration=min_speech_duration,
            pre_padding=pre_padding,
            post_padding=post_padding,
        )

    if min_clip_duration > 0.0:
        segments = enforce_min_clip_duration(segments, 0.0, total_duration, min_clip_duration)
    cuts = collect_cut_timestamps(segments, total_duration=total_duration)

    return AnalysisResult(
        source_path=str(path),
        sample_rate=actual_sr,
        total_duration=round(total_duration, 4),
        threshold_db=threshold_db,
        min_silence_duration=min_silence_duration,
        padding=padding,
        silence_segments=segments,
        cut_timestamps=cuts,
        used_ffmpeg=used_ffmpeg,
        min_speech_duration=min_speech_duration,
    )


def _subtract_intervals(base, holes):
    """Parts of the `base` intervals that no `holes` interval covers."""
    merged: List[List[float]] = []
    for a, b in sorted(base):
        if merged and a <= merged[-1][1] + 1e-6:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    cuts = sorted(holes)
    out: List[tuple[float, float]] = []
    for a, b in merged:
        cur = a
        for h0, h1 in cuts:
            if h1 <= cur or h0 >= b:
                continue
            if h0 - cur >= MIN_CUT_SEGMENT_SEC:
                out.append((cur, h0))
            cur = max(cur, h1)
        if b - cur >= MIN_CUT_SEGMENT_SEC:
            out.append((cur, b))
    return out


def analyze_timeline_slices(
    slices: Sequence[TimelineClipSlice],
    range_start: float,
    range_end: float,
    threshold_db: float = DEFAULT_THRESHOLD_DB,
    min_silence_duration: float = DEFAULT_MIN_SILENCE_SEC,
    padding: float = DEFAULT_PADDING_SEC,
    window_ms: float = DEFAULT_WINDOW_MS,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
    ffmpeg_path: Optional[Path] = None,
    min_speech_duration: float = DEFAULT_MIN_SPEECH_SEC,
    pre_padding: Optional[float] = None,
    post_padding: Optional[float] = None,
    min_clip_duration: float = 0.0,
    background_rel_db: float = BACKGROUND_REL_DB,
    manual_threshold_db: Optional[float] = None,
    voice_db: Optional[float] = None,
) -> AnalysisResult:
    """
    Analyze one or more timeline clip slices overlapping [range_start, range_end]
    and return silence segments mapped back into sequence timeline seconds.
    """
    mapped_intervals: List[tuple[float, float]] = []
    covered: List[tuple[float, float]] = []  # where any analyzed clip exists
    voiced: List[tuple[float, float]] = []   # where any analyzed clip has speech
    used_ffmpeg_any = False
    first_media = slices[0].media_path if slices else ""

    for sl in slices:
        src_dur = max(0.0, sl.source_end - sl.source_start)
        if src_dur < MIN_CUT_SEGMENT_SEC or (sl.seq_end - sl.seq_start) < MIN_CUT_SEGMENT_SEC:
            continue

        speed = abs(sl.speed) if sl.speed != 0 else 1.0
        src_pre_pad = None if pre_padding is None else (pre_padding * speed)
        src_post_pad = None if post_padding is None else (post_padding * speed)
        if sl.reversed:  # the start of the source is the end on the timeline
            src_pre_pad, src_post_pad = src_post_pad, src_pre_pad
        res = analyze_audio_file(
            input_path=sl.media_path,
            threshold_db=threshold_db,
            min_silence_duration=min_silence_duration * speed,
            padding=padding * speed,
            window_ms=window_ms,
            sample_rate=sample_rate,
            ffmpeg_path=ffmpeg_path,
            source_start=sl.source_start,
            source_duration=src_dur,
            min_speech_duration=min_speech_duration * speed,
            pre_padding=src_pre_pad,
            post_padding=src_post_pad,
            background_rel_db=background_rel_db,
            manual_threshold_db=manual_threshold_db,
            voice_db=voice_db,
        )
        used_ffmpeg_any = used_ffmpeg_any or res.used_ffmpeg

        clip_start = max(range_start, sl.seq_start)
        clip_end = min(range_end, sl.seq_end)
        clip_silence: List[tuple[float, float]] = []
        for seg in res.silence_segments:
            if sl.reversed:
                tl_start = max(sl.seq_start, min(sl.seq_end, sl.seq_start + ((src_dur - seg.end) / speed)))
                tl_end = max(sl.seq_start, min(sl.seq_end, sl.seq_start + ((src_dur - seg.start) / speed)))
            else:
                tl_start = max(sl.seq_start, min(sl.seq_end, sl.seq_start + (seg.start / speed)))
                tl_end = max(sl.seq_start, min(sl.seq_end, sl.seq_start + (seg.end / speed)))
            tl_start = max(range_start, tl_start)
            tl_end = min(range_end, tl_end)
            if (tl_end - tl_start) >= MIN_CUT_SEGMENT_SEC:
                clip_silence.append((tl_start, tl_end))
        if clip_end > clip_start:
            covered.append((clip_start, clip_end))
            voiced.extend(_subtract_intervals([(clip_start, clip_end)], clip_silence))

    # A moment is a pause only when NO track has speech there (stacked tracks: one silent
    # or unused track must not cut the voice on another).
    mapped_intervals = _subtract_intervals(covered, voiced)

    # Merge adjacent/overlapping timeline intervals (e.g. across clip boundaries).
    mapped_intervals.sort(key=lambda pair: pair[0])
    merged: List[SilenceSegment] = []
    for s_val, e_val in mapped_intervals:
        if merged and s_val <= (merged[-1].end + 0.02):
            prev = merged[-1]
            new_end = max(prev.end, round(e_val, 4))
            merged[-1] = SilenceSegment(
                index=prev.index,
                start=prev.start,
                end=new_end,
                raw_start=prev.raw_start,
                raw_end=new_end,
            )
        else:
            s_r = round(s_val, 4)
            e_r = round(e_val, 4)
            merged.append(
                SilenceSegment(
                    index=len(merged) + 1,
                    start=s_r,
                    end=e_r,
                    raw_start=s_r,
                    raw_end=e_r,
                )
            )

    if min_clip_duration > 0.0:
        merged = enforce_min_clip_duration(merged, range_start, range_end, min_clip_duration)

    total_span = max(0.0, range_end - range_start)
    cuts: List[float] = []
    for seg in merged:
        if seg.start > (range_start + 0.01) and seg.start < (range_end - 0.01):
            cuts.append(seg.start)
        if seg.end > (range_start + 0.01) and seg.end < (range_end - 0.01):
            cuts.append(seg.end)
    deduped_cuts: List[float] = []
    for ts in sorted(cuts):
        if not deduped_cuts or (ts - deduped_cuts[-1]) > 1e-3:
            deduped_cuts.append(ts)

    return AnalysisResult(
        source_path=first_media,
        sample_rate=sample_rate,
        total_duration=round(total_span, 4),
        threshold_db=threshold_db,
        min_silence_duration=min_silence_duration,
        padding=padding,
        silence_segments=merged,
        cut_timestamps=deduped_cuts,
        used_ffmpeg=used_ffmpeg_any,
        min_speech_duration=min_speech_duration,
    )


def measure_levels(
    slices: Sequence[TimelineClipSlice],
    ffmpeg_path: Optional[Path] = None,
    points: int = 240,
) -> dict:
    """
    Measure the loudness profile of a timeline range for the Level Meter UI.
    Returns the voice level (p90 of speech frames), noise floor, peak, the automatic
    threshold and a downsampled dB envelope (max per bucket) for drawing.
    """
    if _np is None:
        raise RuntimeError("numpy is required for level measurement.")
    frames = []
    hop_sec = ADAPTIVE_HOP_SEC
    for sl in sorted(slices, key=lambda z: z.seq_start):
        src_dur = max(0.0, sl.source_end - sl.source_start)
        if src_dur < MIN_CUT_SEGMENT_SEC:
            continue
        pcm, sr, _ = extract_pcm_samples(
            Path(sl.media_path),
            target_sample_rate=ADAPTIVE_SAMPLE_RATE,
            ffmpeg_path=ffmpeg_path,
            source_start=sl.source_start,
            source_duration=src_dur,
        )
        db, hop_sec = _frame_db_numpy(pcm, sr)
        frames.append(db)
    if not frames:
        raise RuntimeError("No audio found in the selected range.")
    db = _np.concatenate(frames)
    noise = float(_np.percentile(db, 10))
    auto_thr = adaptive_threshold_db(db, fallback_db=UI_REFERENCE_THRESHOLD_DB)
    active = db[db >= auto_thr]
    voice = float(_np.percentile(active, 90)) if active.size >= 5 else float(_np.percentile(db, 90))
    peak = float(db.max())
    n = int(db.size)
    pts = max(8, min(points, n))
    edges = _np.linspace(0, n, pts + 1).astype(int)
    env = [round(float(db[edges[i]:max(edges[i] + 1, edges[i + 1])].max()), 1) for i in range(pts)]
    return {
        "voiceDb": round(voice, 1),
        "noiseDb": round(noise, 1),
        "peakDb": round(peak, 1),
        "autoDb": round(auto_thr, 1),
        "loudDb": round(float(_np.percentile(db, 95)), 1),
        "speechLowDb": round(float(_np.percentile(active, 10)) if active.size >= 5 else auto_thr, 1),
        "durationSec": round(n * hop_sec, 2),
        "envelope": env,
    }


def timeline_envelope(
    slices: Sequence[TimelineClipSlice],
    range_start: float,
    range_end: float,
    ffmpeg_path: Optional[Path] = None,
    points: int = 480,
) -> List[float]:
    """Loudness envelope (dB, max per bucket) of the analyzed range on SEQUENCE time, for the cut preview."""
    if _np is None or range_end <= range_start:
        return []
    span = range_end - range_start
    pts = max(16, int(points))
    env = _np.full(pts, SILENCE_FLOOR_DB, dtype=_np.float32)
    for sl in slices:
        src_dur = max(0.0, sl.source_end - sl.source_start)
        if src_dur < MIN_CUT_SEGMENT_SEC:
            continue
        speed = abs(sl.speed) if sl.speed else 1.0
        pcm, sr, _ = extract_pcm_samples(
            Path(sl.media_path),
            target_sample_rate=ADAPTIVE_SAMPLE_RATE,
            ffmpeg_path=ffmpeg_path,
            source_start=sl.source_start,
            source_duration=src_dur,
        )
        db, hop = _frame_db_numpy(pcm, sr)
        t_rel = (_np.arange(db.size) * hop) / speed
        if sl.reversed:
            t_rel = (src_dur / speed) - t_rel
        t_seq = sl.seq_start + t_rel
        idx = ((t_seq - range_start) / span * pts).astype(int)
        ok = (idx >= 0) & (idx < pts) & (t_seq <= sl.seq_end + 0.05)
        if not ok.any():
            continue
        _np.maximum.at(env, idx[ok], db[ok])
    return [round(float(v), 1) for v in env]


def generate_synthetic_test_wav(
    output_path: str | Path,
    sample_rate: int = DEFAULT_SAMPLE_RATE,
) -> tuple[Path, List[tuple[float, float]]]:
    """
    Generate a deterministic synthetic 16-bit mono WAV for testing:
      0.00 - 1.00s : Loud 440Hz tone (-10 dBFS)  [KEEP]
      1.00 - 2.00s : Silence (-75 dBFS)         [CUT: 1.08 - 1.92s w/ 0.08s pad]
      2.00 - 3.00s : Repeated loud 440Hz tone   [KEEP - Rule 1]
      3.00 - 3.15s : Short 0.15s pause          [KEEP - shorter than 0.40s]
      3.15 - 4.00s : Loud 880Hz tone (-12 dBFS) [KEEP]
      4.00 - 5.20s : Silence (-75 dBFS)         [CUT: 4.08 - 5.12s w/ 0.08s pad]
      5.20 - 6.00s : Loud 440Hz tone (-10 dBFS) [KEEP]

    Returns (output_path, expected_padded_silence_ranges).
    """
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    timeline = [
        (1.00, 440.0, 0.316),   # ~ -10 dBFS speech 1
        (1.00, 440.0, 0.00018), # ~ -75 dBFS silence 1 (1.00 - 2.00s)
        (1.00, 440.0, 0.316),   # ~ -10 dBFS repeated speech (Rule 1: must keep!)
        (0.15, 440.0, 0.00018), # ~ -75 dBFS short breath (0.15s < 0.40s: must keep!)
        (0.85, 880.0, 0.251),   # ~ -12 dBFS speech 2
        (1.20, 440.0, 0.00018), # ~ -75 dBFS silence 2 (4.00 - 5.20s)
        (0.80, 440.0, 0.316),   # ~ -10 dBFS speech 3
    ]

    samples = array.array("h")
    phase = 0.0
    for dur, freq, amp in timeline:
        n_samples = int(round(dur * sample_rate))
        phase_step = 2.0 * math.pi * freq / sample_rate
        for _ in range(n_samples):
            val = int(max(-32767, min(32767, round(amp * 32767.0 * math.sin(phase)))))
            samples.append(val)
            phase += phase_step

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(samples.tobytes())

    expected_silences = [
        (1.08, 1.92),
        (4.08, 5.12),
    ]
    return path, expected_silences
