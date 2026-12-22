"""
Auto-Captions engine: faster-whisper (Egyptian Arabic) -> short-line SRT.

  python caption_engine.py --request-file <json>

Request JSON: slices, rangeStart, rangeEnd, model, maxWords, projectDir, outputName.
Prints one JSON line to stdout. The temp WAV and the SRT are written inside the
Premiere project directory (never on C:); the temp WAV is always deleted.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import math
import os
import re
import subprocess
import sys
import threading
import time
import uuid
import wave
import inspect
from pathlib import Path
from typing import Any, Dict, List, Sequence, Tuple

from audio_analyzer import find_ffmpeg

LANGUAGE = "ar"
INITIAL_PROMPT = (
    "أهلاً بيكم النهاردة هنتكلم باللهجة المصرية عن المونتاج والـ Video Editing "
    "والـ AI والـ B-Roll والـ Premiere Pro والـ Cheat Meal والـ Content Creation"
)
ALLOWED_MODELS = ("large-v3-turbo", "large-v3", "small")
ALLOWED_LANGUAGES = ("ar", "en", "auto")
DEFAULT_MODEL = "large-v3-turbo"
DEFAULT_MAX_WORDS: int | str = "auto"
WAV_SAMPLE_RATE = 16000
SOURCE_SPAN_MERGE_GAP_SEC = 30.0

# Editable post-transcription map: Arabic transliterations -> English script
ENGLISH_TERM_MAP: Dict[str, str] = {
    "تشيت ميل": "Cheat Meal",
    "بي رول": "B-Roll",
    "سوشيال ميديا": "Social Media",
    "بريمير برو": "Premiere Pro",
    "افتر افكتس": "After Effects",
    "أفتر إفكتس": "After Effects",
    "تايم لاين": "Timeline",
    "فريم ريت": "Frame Rate",
    "كي فريم": "Keyframe",
    "كونتنت": "Content",
    "ترند": "Trend",
    "بلوجين": "Plugin",
    "برومبت": "Prompt",
    "سكريبت": "Script",
    "رياكشن": "Reaction",
    "ثامبنيل": "Thumbnail",
    "ايديت": "Edit",
    "إيديت": "Edit",
    "ريندر": "Render",
    "دايت": "Diet",
    "كارديو": "Cardio",
    "كالوريز": "Calories",
    "بروتين": "Protein",
    "براند": "Brand",
    "تارجت": "Target",
    "شورتس": "Shorts",
    "ريلز": "Reels",
    "بودكاست": "Podcast",
}

# Keeps the dot/comma/colon inside numbers (2.5, 1,000, 3:30) and the apostrophe inside English words (don't).
_STRIP_PUNCT_RE = re.compile(r"""(?:[،؛!?؟"“”‘…]|[.,:](?!\d)|(?<!\d)[.,:]|['’](?![A-Za-z])|(?<![A-Za-z])['’])+""")
_LATIN_WORD_RE = re.compile(r"[A-Za-z][A-Za-z0-9]*(?:['’][A-Za-z]+)*")
_SORTED_TERM_KEYS: List[Tuple[Tuple[str, ...], List[str]]] = sorted(
    [(tuple(k.split()), v.split()) for k, v in ENGLISH_TERM_MAP.items() if k.strip() and v.strip()],
    key=lambda item: len(item[0]),
    reverse=True,
)
_DLL_HANDLES: List[Any] = []


_STAGE = {"name": "starting"}


def log(msg: str) -> None:
    """Flushed progress line on stderr (read live by the CEP panel)."""
    _STAGE["name"] = msg
    print(f"PROGRESS: {msg}", file=sys.stderr, flush=True)


def _start_heartbeat(interval: float = 10.0) -> threading.Event:
    """Emit a periodic line so long silent steps (model download/load) never look hung."""
    stop = threading.Event()

    def _beat() -> None:
        while not stop.wait(interval):
            print(f"PROGRESS: still working - {_STAGE['name']}", file=sys.stderr, flush=True)

    threading.Thread(target=_beat, daemon=True).start()
    return stop


def resolve_ffmpeg() -> Path:
    """find_ffmpeg() plus common Windows locations; names every place checked on failure."""
    found = find_ffmpeg()
    if found:
        return found
    local = os.environ.get("LOCALAPPDATA", "")
    candidates = [
        os.environ.get("FFMPEG_PATH", ""),
        r"C:\ffmpeg\bin\ffmpeg.exe",
        r"C:\Program Files\ffmpeg\bin\ffmpeg.exe",
        r"C:\ProgramData\chocolatey\bin\ffmpeg.exe",
        os.path.join(local, "Microsoft", "WinGet", "Links", "ffmpeg.exe"),
        os.path.join(os.path.expanduser("~"), "scoop", "shims", "ffmpeg.exe"),
    ]
    for cand in candidates:
        if cand and Path(cand).is_file():
            return Path(cand)
    raise FileNotFoundError(
        "ffmpeg.exe not found. Run setup_ffmpeg.ps1 or set FFMPEG_PATH. Checked: bin/, PATH, "
        + ", ".join(c for c in candidates if c)
    )


def ensure_faster_whisper() -> None:
    try:
        import faster_whisper  # noqa: F401
    except ImportError as exc:
        raise RuntimeError(
            f"Python module 'faster_whisper' is missing for {sys.executable} "
            f"(run: \"{sys.executable}\" -m pip install faster-whisper)."
        ) from exc


def ensure_not_c_drive(directory: Path) -> Path:
    """Return the resolved directory, or raise if it is missing or on C:."""
    if not str(directory):
        raise ValueError("Save the Premiere project first (no project directory found).")
    resolved = Path(directory).resolve()
    if os.name == "nt" and resolved.drive.upper() == "C:":
        raise ValueError(f"Project directory is on C: ({resolved}). Move the project to another drive.")
    if not resolved.is_dir():
        raise FileNotFoundError(f"Project directory not found: {resolved}")
    return resolved


def _register_cuda_dll_dirs() -> bool:
    """Locate cuBLAS runtime DLLs (CUDA toolkit, site-packages, or Premiere dir) and check loadability."""
    if os.name != "nt":
        return True

    def _can_load_cublas() -> bool:
        for dll_name in ("cublas64_12.dll", "cublas64_11.dll"):
            try:
                ctypes.WinDLL(dll_name)
                return True
            except OSError:
                continue
        return False

    if _can_load_cublas():
        return True

    candidate_dirs: List[Path] = []
    cuda_path = os.environ.get("CUDA_PATH", "")
    if cuda_path:
        candidate_dirs.append(Path(cuda_path) / "bin")

    # Python site-packages nvidia/*/bin if present
    site_nvidia = Path(sys.prefix) / "Lib" / "site-packages" / "nvidia"
    if site_nvidia.is_dir():
        for sub in ("cublas", "cudnn", "cuda_runtime"):
            b = site_nvidia / sub / "bin"
            if b.is_dir():
                candidate_dirs.append(b)

    # Common CUDA Toolkit & Adobe Premiere Pro GPU runtime locations across drives
    for toolkit_root in (Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA"),):
        if toolkit_root.is_dir():
            for vdir in sorted(toolkit_root.iterdir(), reverse=True):
                if (vdir / "bin").is_dir():
                    candidate_dirs.append(vdir / "bin")

    for fixed in (
        Path(r"D:\Apps\Apps\Program Files"),
        Path(r"C:\Program Files\Adobe"),
        Path(r"D:\Program Files\Adobe"),
    ):
        try:
            if fixed.is_dir():
                if (fixed / "cublas64_12.dll").is_file():
                    candidate_dirs.append(fixed)
                else:
                    for sub in fixed.iterdir():
                        if sub.is_dir() and "Premiere" in sub.name and (sub / "cublas64_12.dll").is_file():
                            candidate_dirs.append(sub)
        except OSError:
            continue

    added_any = False
    cur_path = os.environ.get("PATH", "")
    for d in candidate_dirs:
        try:
            if d.is_dir():
                d_str = str(d)
                if d_str.lower() not in cur_path.lower():
                    cur_path = d_str + os.pathsep + cur_path
                if hasattr(os, "add_dll_directory"):
                    _DLL_HANDLES.append(os.add_dll_directory(d_str))
                added_any = True
        except OSError:
            continue
    if added_any:
        os.environ["PATH"] = cur_path

    return _can_load_cublas()


def select_whisper_backend() -> Tuple[str, str, int]:
    """Auto-detect GPU via ctranslate2; return (device, compute_type, beam_size=3)."""
    try:
        import ctranslate2

        cuda_count = ctranslate2.get_cuda_device_count()
    except Exception:
        cuda_count = 0

    if cuda_count > 0 and _register_cuda_dll_dirs():
        return "cuda", "float16", 3
    return "cpu", "int8", 3


def resolve_non_c_dir(preferred: str, slices: Sequence[Dict[str, Any]], subfolder: str) -> Path:
    """Resolve a writable directory off C: on Windows (or CutLine support dir on macOS)."""
    candidates: List[Path] = []
    if preferred:
        candidates.append(Path(preferred))
    for sl in slices:
        mp = sl.get("mediaPath")
        if mp:
            candidates.append(Path(str(mp)).parent / subfolder if subfolder else Path(str(mp)).parent)
    if os.name == "nt":
        for code in range(ord("D"), ord("Z") + 1):
            dp = Path(f"{chr(code)}:\\")
            if dp.is_dir():
                candidates.append(dp / "CutLine_Data" / (subfolder or "captions"))
    else:
        candidates.append(Path.home() / "Library" / "Application Support" / "CutLine" / (subfolder or "captions"))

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
        fallback_local = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "CutLine" / (subfolder or "captions")
        fallback_local.mkdir(parents=True, exist_ok=True)
        return fallback_local
    raise FileNotFoundError("No writable storage directory found.")


def export_temp_wav(
    slices: Sequence[Dict[str, Any]],
    range_start: float,
    range_end: float,
    out_wav: Path,
    ffmpeg: Path,
) -> int:
    """
    Render a 16 kHz mono WAV aligned to [range_start, range_end] from timeline slices.
    Groups slices by source media file and merges nearby spans so multiple cuts from
    the same video only invoke a single audio-only (-vn -sn -dn) FFmpeg decode.
    Returns the number of FFmpeg decode passes executed.
    """
    import numpy as np

    if not slices:
        raise ValueError("No media slices to transcribe.")

    total_dur = max(0.0, range_end - range_start)
    total_samples = max(1, int(round(total_dur * WAV_SAMPLE_RATE)))
    mix_buf = np.zeros(total_samples, dtype=np.int32)

    by_media: Dict[str, List[Dict[str, float]]] = {}
    for sl in slices:
        src_start = max(0.0, float(sl["sourceStart"]))
        src_end = float(sl["sourceEnd"])
        seq_start = float(sl["seqStart"])
        seq_end = float(sl["seqEnd"])
        if src_end <= src_start or seq_end <= seq_start:
            continue
        media_key = str(Path(str(sl["mediaPath"])))
        by_media.setdefault(media_key, []).append({
            "src_start": src_start,
            "src_end": src_end,
            "seq_start": seq_start,
            "seq_end": seq_end,
            "speed": float(sl.get("speed", 1.0)) or 1.0,
            "reversed": bool(sl.get("reversed")),
        })

    if not by_media:
        raise ValueError("No valid media slices to transcribe.")

    flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    ffmpeg_calls = 0

    for media_path, items in by_media.items():
        items.sort(key=lambda x: x["src_start"])
        spans: List[Tuple[float, float, List[Dict[str, float]]]] = []
        for it in items:
            if spans and (it["src_start"] - spans[-1][1]) <= SOURCE_SPAN_MERGE_GAP_SEC:
                prev_s, prev_e, prev_list = spans[-1]
                prev_list.append(it)
                spans[-1] = (prev_s, max(prev_e, it["src_end"]), prev_list)
            else:
                spans.append((it["src_start"], it["src_end"], [it]))

        for span_start, span_end, span_items in spans:
            cmd = [
                str(ffmpeg),
                "-v",
                "error",
                "-threads",
                "2",
            ]
            if span_start > 0.0:
                cmd += ["-ss", f"{span_start:.6f}"]
            cmd += [
                "-to",
                f"{span_end:.6f}",
                "-i",
                media_path,
                "-vn",
                "-sn",
                "-dn",
                # keep the file's own timestamps: audio that starts late or has gaps is padded, not shifted
                "-af",
                "aresample=async=1:first_pts=0",
                "-ac",
                "1",
                "-ar",
                str(WAV_SAMPLE_RATE),
                "-f",
                "s16le",
                "-acodec",
                "pcm_s16le",
                "pipe:1",
            ]
            proc = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
                creationflags=flags,
            )
            ffmpeg_calls += 1
            if proc.returncode != 0:
                err_txt = proc.stderr.decode("utf-8", errors="replace").strip()
                raise RuntimeError(f"FFmpeg WAV export failed: {err_txt[-300:]}")

            usable = len(proc.stdout) - (len(proc.stdout) % 2)
            span_pcm = np.frombuffer(proc.stdout[:usable], dtype=np.int16)
            if span_pcm.size == 0:
                continue

            for it in span_items:
                s_idx = max(0, int(round((it["src_start"] - span_start) * WAV_SAMPLE_RATE)))
                e_idx = min(span_pcm.size, int(round((it["src_end"] - span_start) * WAV_SAMPLE_RATE)))
                if e_idx <= s_idx:
                    continue
                seg = span_pcm[s_idx:e_idx]
                if it["reversed"]:
                    seg = seg[::-1]
                target_len = max(1, int(round((it["seq_end"] - it["seq_start"]) * WAV_SAMPLE_RATE)))
                speed = it["speed"]
                if abs(speed - 1.0) > 1e-3 and seg.size > 1:
                    x_old = np.linspace(0.0, 1.0, num=seg.size, endpoint=False)
                    x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
                    seg = np.interp(x_new, x_old, seg.astype(np.float32)).astype(np.int16)
                elif seg.size > target_len:
                    seg = seg[:target_len]

                lead = int(round((range_start - it["seq_start"]) * WAV_SAMPLE_RATE))
                if lead > 0:  # the clip starts before the range
                    seg = seg[lead:]
                dst_start = max(0, int(round((it["seq_start"] - range_start) * WAV_SAMPLE_RATE)))
                if dst_start >= total_samples:
                    continue
                n_copy = min(seg.size, total_samples - dst_start)
                if n_copy > 0:
                    mix_buf[dst_start : dst_start + n_copy] += seg[:n_copy]

    pcm_out = np.clip(mix_buf, -32768, 32767).astype(np.int16)
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(WAV_SAMPLE_RATE)
        wf.writeframes(pcm_out.tobytes())

    return ffmpeg_calls


def clean_caption_text(text: str) -> str:
    """Strip punctuation, capitalize first letter of English/Latin words, and normalize spaces."""
    stripped = _STRIP_PUNCT_RE.sub(" ", text or "")
    capped = _LATIN_WORD_RE.sub(
        lambda m: m.group(0) if any(c.isupper() for c in m.group(0)[1:]) else m.group(0)[0].upper() + m.group(0)[1:],
        stripped)
    return " ".join(capped.split())


_EOS_PUNCT_RE = re.compile(r"[.!؟?۔…]+[\"'”’)\]]*\s*$")
_COMMA_PUNCT_RE = re.compile(r"[,،;؛:]+[\"'”’)\]]*\s*$")
_DANGLING_END_WORDS = frozenset({
    "في", "من", "على", "علي", "عن", "مع", "إلى", "الى", "إن", "ان", "أن",
    "لو", "عشان", "علشان", "اللي", "يا", "و", "أو", "او", "مش", "ما", "لم", "لن",
    "كل", "أي", "اي", "غير", "بدون", "زي", "قبل", "بعد", "بين", "تحت", "فوق",
    "لما", "لأن", "لان", "كأن", "ولا", "بس",
    "the", "a", "an", "to", "in", "on", "at", "of", "for", "with", "from", "by",
    "and", "or", "but", "if", "that", "this", "these", "those", "my", "your", "our", "their", "his", "her", "its",
})


def normalize_word_tokens(raw_words: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Clean raw word tokens, preserve sentence/clause boundary markers, and map English terms."""
    cleaned: List[Dict[str, Any]] = []
    for w in raw_words:
        raw_str = str(w.get("text", "")).strip()
        is_eos = bool(_EOS_PUNCT_RE.search(raw_str)) or bool(w.get("eos"))
        is_comma = (not is_eos) and (bool(_COMMA_PUNCT_RE.search(raw_str)) or bool(w.get("comma")))
        txt = _STRIP_PUNCT_RE.sub(" ", raw_str)
        txt = " ".join(txt.split())
        if txt:
            cleaned.append({
                "start": float(w["start"]),
                "end": float(w["end"]),
                "text": txt,
                "eos": is_eos,
                "comma": is_comma,
            })

    out: List[Dict[str, Any]] = []
    i = 0
    n = len(cleaned)
    while i < n:
        matched = False
        for key_tuple, repl_words in _SORTED_TERM_KEYS:
            k_len = len(key_tuple)
            if i + k_len > n:
                continue
            first_tok = cleaned[i]["text"]
            prefix = ""
            first_cmp = first_tok
            if first_tok.startswith("الـ") and len(first_tok) > 3:
                prefix = "الـ "
                first_cmp = first_tok[3:].strip()
            seq_cmp = (first_cmp,) + tuple(cleaned[i + j]["text"] for j in range(1, k_len))
            if seq_cmp == key_tuple:
                span_start = cleaned[i]["start"]
                span_end = max(span_start, cleaned[i + k_len - 1]["end"])
                last_eos = bool(cleaned[i + k_len - 1].get("eos"))
                last_comma = bool(cleaned[i + k_len - 1].get("comma"))
                m_len = len(repl_words)
                dur = (span_end - span_start) / max(1, m_len)
                for idx, rw in enumerate(repl_words):
                    txt_out = (prefix + rw) if idx == 0 and prefix else rw
                    is_last = idx == (m_len - 1)
                    out.append({
                        "start": span_start + idx * dur,
                        "end": span_start + (idx + 1) * dur,
                        "text": clean_caption_text(txt_out),
                        "eos": last_eos if is_last else False,
                        "comma": last_comma if is_last else False,
                    })
                i += k_len
                matched = True
                break
        if not matched:
            tok_clean = clean_caption_text(cleaned[i]["text"])
            if tok_clean:
                out.append({
                    "start": cleaned[i]["start"],
                    "end": cleaned[i]["end"],
                    "text": tok_clean,
                    "eos": bool(cleaned[i].get("eos")),
                    "comma": bool(cleaned[i].get("comma")),
                })
            i += 1
    return out


def parse_max_words(raw_val: Any) -> int | None:
    """Return integer word limit, or None when 'auto' line segmentation is selected."""
    if raw_val is None:
        return None
    s = str(raw_val).strip().lower()
    if s in ("", "auto", "0", "تلقائي"):
        return None
    return max(1, int(s))


def group_words_strict(words: Sequence[Dict[str, Any]], target_words: int) -> List[Dict[str, Any]]:
    """
    Strict mode: enforce exact `target_words` per line in sequential chunks even mid-sentence.
    Only the final trailing line may contain fewer words when total words is not divisible.
    """
    step = max(1, int(target_words))
    blocks: List[Dict[str, Any]] = []
    n = len(words)
    for pos in range(0, n, step):
        part = words[pos : pos + step]
        blocks.append({
            "start": part[0]["start"],
            "end": part[-1]["end"],
            "text": clean_caption_text(" ".join(w["text"] for w in part)),
        })
    return blocks


def group_words(words: Sequence[Dict[str, Any]], max_words: int) -> List[Dict[str, Any]]:
    """Balanced helper for intra-clause splitting up to `max_words`."""
    max_words = max(1, int(max_words))
    blocks: List[Dict[str, Any]] = []
    n = len(words)
    if n == 0:
        return blocks
    chunks = math.ceil(n / max_words)
    base, extra = divmod(n, chunks)
    pos = 0
    for c in range(chunks):
        size = base + (1 if c < extra else 0)
        part = words[pos : pos + size]
        pos += size
        blocks.append({
            "start": part[0]["start"],
            "end": part[-1]["end"],
            "text": clean_caption_text(" ".join(w["text"] for w in part)),
        })
    return blocks


def _partition_sentence_smart(sent: Sequence[Dict[str, Any]], target: int) -> List[Dict[str, Any]]:
    """
    Split a single sentence/utterance into lines of target ± 1 words, respecting pauses,
    commas, and avoiding dangling prepositions/conjunctions at the end of a line.
    """
    m = len(sent)
    if m == 0:
        return []
    if target <= 1:
        return group_words_strict(sent, 1)

    min_w = max(1, target - 1)
    max_w = target + 1
    if m <= max_w:
        # Entire standalone thought fits within target + 1 words!
        return [{
            "start": sent[0]["start"],
            "end": sent[-1]["end"],
            "text": clean_caption_text(" ".join(w["text"] for w in sent)),
        }]

    # Dynamic programming over word indices 0..m
    inf = 1e9
    dp: List[float] = [inf] * (m + 1)
    nxt: List[int] = [-1] * (m + 1)
    dp[m] = 0.0

    for i in range(m - 1, -1, -1):
        rem = m - i
        if rem < min_w:
            # Allow short trailing piece only if forced by large target (e.g. 6 words with target=4 -> 3+3 is preferred)
            cand_sizes = [rem]
        else:
            cand_sizes = [sz for sz in range(min_w, max_w + 1) if i + sz <= m]

        for sz in cand_sizes:
            j = i + sz
            if dp[j] >= inf * 0.5:
                continue
            cost = abs(sz - target) * 1.15
            char_len = sum(len(w["text"]) for w in sent[i:j]) + max(0, sz - 1)
            if char_len > 36:
                cost += (char_len - 36) * 0.25
            if j < m:
                last_tok = sent[j - 1]["text"].strip().lower()
                if last_tok in _DANGLING_END_WORDS or last_tok.startswith("الـ"):
                    cost += 4.5
                gap = max(0.0, float(sent[j]["start"]) - float(sent[j - 1]["end"]))
                if sent[j - 1].get("comma"):
                    cost -= 2.2
                if gap >= 0.25:
                    cost -= 2.0
                elif gap >= 0.12:
                    cost -= 0.9
            total_cost = cost + dp[j]
            if total_cost < dp[i]:
                dp[i] = total_cost
                nxt[i] = j

    if nxt[0] == -1:
        return group_words(sent, target)

    blocks: List[Dict[str, Any]] = []
    cur = 0
    while cur < m:
        end_idx = nxt[cur]
        if end_idx <= cur:
            end_idx = min(m, cur + target)
        part = sent[cur:end_idx]
        blocks.append({
            "start": part[0]["start"],
            "end": part[-1]["end"],
            "text": clean_caption_text(" ".join(w["text"] for w in part)),
        })
        cur = end_idx
    return blocks


def group_words_smart(words: Sequence[Dict[str, Any]], max_words: int | None) -> List[Dict[str, Any]]:
    """
    Smart / Flexible segmentation:
    1) Hard-splits at sentence boundaries (`eos`) and clear speech pauses (`>= 0.42s`) so a line
       NEVER pulls the start of a new sentence into the end of the previous sentence.
    2) Within each sentence/utterance, groups words with ±1 flexibility around `target`
       (default 3 when `auto` is chosen), keeping phrases intact and timestamps exact.
    """
    n = len(words)
    if n == 0:
        return []
    target = 3 if max_words is None else max(1, int(max_words))
    if target == 1:
        return group_words_strict(words, 1)

    sentences: List[List[Dict[str, Any]]] = [[words[0]]]
    for i in range(1, n):
        prev_w = words[i - 1]
        cur_w = words[i]
        gap = max(0.0, float(cur_w["start"]) - float(prev_w["end"]))
        if prev_w.get("eos") or gap >= 0.42 or (prev_w.get("comma") and gap >= 0.22 and len(sentences[-1]) >= max(2, target - 1)):
            sentences.append([cur_w])
        else:
            sentences[-1].append(cur_w)

    out_blocks: List[Dict[str, Any]] = []
    for sent in sentences:
        out_blocks.extend(_partition_sentence_smart(sent, target))
    return out_blocks


def group_words_auto(words: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Alias for Smart phrase-aware segmentation with auto target (3 ± 1 words)."""
    return group_words_smart(words, None)


def _ts(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def build_srt(blocks: Sequence[Dict[str, Any]], offset: float = 0.0) -> str:
    out: List[str] = []
    for i, b in enumerate(blocks, 1):
        end = max(b["end"], b["start"] + 0.05)
        out.append(f"{i}\n{_ts(b['start'] + offset)} --> {_ts(end + offset)}\n{b['text']}\n")
    return "\n".join(out)


def _load_whisper_model(model_name: str, device: str, compute_type: str) -> Tuple[Any, bool]:
    """Load WhisperModel trying local_files_only=True first to avoid online HF checks."""
    from faster_whisper import WhisperModel

    extra: Dict[str, Any] = {}
    if device == "cpu":
        extra["cpu_threads"] = min(6, max(2, (os.cpu_count() or 4) // 2))  # leave cores free for Premiere

    try:
        return (
            WhisperModel(model_name, device=device, compute_type=compute_type, local_files_only=True, **extra),
            True,
        )
    except Exception:
        log(f"model '{model_name}' not fully cached locally; downloading from HuggingFace...")
        return (
            WhisperModel(model_name, device=device, compute_type=compute_type, local_files_only=False, **extra),
            False,
        )


def align_to_waveform(blocks: List[Dict[str, Any]], wav: Path) -> int:
    """Move caption edges onto where the voice really starts and stops. Returns edges moved."""
    import numpy as np

    with wave.open(str(wav), "rb") as wf:
        rate = wf.getframerate()
        pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype=np.int16).astype(np.float32)
    hop = max(1, rate // 100)  # 10 ms
    n = pcm.size // hop
    if n < 10:
        return 0
    rms = np.sqrt(np.mean(pcm[: n * hop].reshape(n, hop) ** 2, axis=1))
    floor, loud = np.percentile(rms, 10), np.percentile(rms, 95)
    if loud < 100 or loud < floor * 3:  # no clear gap between voice and background: leave as is
        return 0
    voiced = rms > floor + (loud - floor) * 0.12

    def near(i: int, step: int, want: bool, limit: int):
        for k in range(limit + 1):
            j = i + k * step
            if 0 <= j < n and bool(voiced[j]) == want:
                return j
        return None

    moved = 0
    prev_end = 0.0
    for k, b in enumerate(blocks):
        start, end = float(b["start"]), float(b["end"])
        nxt = float(blocks[k + 1]["start"]) if k + 1 < len(blocks) else n / 100.0
        new_start, new_end = start, end
        i = min(n - 1, int(round(start * 100)))
        if not voiced[i]:  # shows before the voice: wait for it (up to 0.4 s)
            j = near(i, 1, True, 40)
            if j is not None:
                new_start = j / 100.0
        else:  # shows mid-word: go back to the onset (up to 0.25 s)
            j = near(i, -1, False, 25)
            if j is not None:
                new_start = (j + 1) / 100.0
        i = min(n - 1, max(0, int(round(end * 100)) - 1))
        if not voiced[i]:  # stays after the voice stopped
            j = near(i, -1, True, 60)
            if j is not None:
                new_end = (j + 1) / 100.0 + 0.08
        else:  # cut off while still speaking
            j = near(i, 1, False, 30)
            if j is not None:
                new_end = j / 100.0 + 0.08
        new_start = max(new_start, prev_end)
        new_end = min(new_end, max(nxt, end))
        if new_end - new_start < 0.2:
            new_start, new_end = max(start, prev_end), end
        moved += (abs(new_start - start) > 0.02) + (abs(new_end - end) > 0.02)
        new_end = max(new_end, new_start)
        b["start"], b["end"] = round(new_start, 3), round(new_end, 3)
        prev_end = b["end"]
    return int(moved)


def transcribe_to_blocks(
    wav: Path,
    model_name: str,
    max_words: int | str | None,
    line_mode: str = "smart",
    language: str = LANGUAGE,
    scribe_key: str = "",
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    if scribe_key:
        return transcribe_with_scribe(wav, scribe_key, max_words, line_mode, language)
    ensure_faster_whisper()
    device, compute_type, beam_size = select_whisper_backend()
    parsed_max_words = parse_max_words(max_words)
    is_strict = str(line_mode or "smart").strip().lower() == "strict"

    def _run_on(dev: str, ctype: str, beam: int) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], float, float, bool]:
        log(f"loading model {model_name} on {dev} ({ctype})...")
        t_load0 = time.perf_counter()
        model, used_local_cache = _load_whisper_model(model_name, dev, ctype)
        load_sec = time.perf_counter() - t_load0
        cache_tag = "cached" if used_local_cache else "downloaded"
        log(f"[stage b] model loaded in {load_sec:.2f}s on {dev} ({ctype}, {cache_tag})")

        t_tr0 = time.perf_counter()
        # initial_prompt only reaches the first 30 s window; hotwords are repeated on every window.
        extra: Dict[str, Any] = {}
        if "hotwords" in inspect.signature(model.transcribe).parameters:
            extra["hotwords"] = " ".join(dict.fromkeys(ENGLISH_TERM_MAP.values())) + " AI Video Editing"
        segments, _info = model.transcribe(
            str(wav),
            language=None if language == "auto" else language,
            word_timestamps=True,
            vad_filter=True,
            beam_size=beam,
            condition_on_previous_text=False,
            initial_prompt=INITIAL_PROMPT if language == "ar" else None,
            **extra,
        )
        all_words: List[Dict[str, Any]] = []
        for seg in segments:
            raw_words = [
                {"start": w.start, "end": w.end, "text": w.word.strip()}
                for w in (seg.words or [])
                if w.word and w.word.strip()
            ]
            if raw_words and seg.text:
                seg_tail = seg.text.strip()
                if _EOS_PUNCT_RE.search(seg_tail):
                    raw_words[-1]["eos"] = True
                elif _COMMA_PUNCT_RE.search(seg_tail):
                    raw_words[-1]["comma"] = True
            words = normalize_word_tokens(raw_words)
            all_words.extend(words)
            log(f"transcribed up to {seg.end:.1f}s ({len(all_words)} words)")

        if is_strict:
            strict_n = parsed_max_words if parsed_max_words is not None else 3
            out_blocks = group_words_strict(all_words, strict_n)
        else:
            out_blocks = group_words_smart(all_words, parsed_max_words)

        tr_sec = time.perf_counter() - t_tr0
        log(f"[stage c] whisper transcription done in {tr_sec:.2f}s on {dev} ({ctype}, beam={beam})")
        return out_blocks, all_words, load_sec, tr_sec, used_local_cache

    try:
        blocks, words_raw, load_sec, tr_sec, used_local = _run_on(device, compute_type, beam_size)
    except (RuntimeError, ValueError, OSError) as exc:
        if device == "cuda":
            try:
                log(f"CUDA float16 fallback ({exc}); trying cuda (int8, beam=3)...")
                device, compute_type, beam_size = "cuda", "int8", 3
                blocks, words_raw, load_sec, tr_sec, used_local = _run_on(device, compute_type, beam_size)
            except Exception as exc2:
                log(f"CUDA fallback ({exc2}); falling back to cpu (int8, beam=3)...")
                device, compute_type, beam_size = "cpu", "int8", 3
                blocks, words_raw, load_sec, tr_sec, used_local = _run_on(device, compute_type, beam_size)
        elif beam_size > 1:
            log(f"CPU retry ({exc}); falling back to cpu (int8, beam=1)...")
            device, compute_type, beam_size = "cpu", "int8", 1
            blocks, words_raw, load_sec, tr_sec, used_local = _run_on(device, compute_type, beam_size)
        else:
            raise

    meta = {
        "device": device,
        "computeType": compute_type,
        "beamSize": beam_size,
        "cachedLocally": used_local,
        "modelLoadSec": round(load_sec, 3),
        "transcribeSec": round(tr_sec, 3),
        "words": words_raw,
    }
    return blocks, meta


def transcribe_with_scribe(wav: Path, key: str, max_words: int | str | None, line_mode: str, language: str) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Optional cloud transcription (ElevenLabs Scribe) with the user's own key."""
    import urllib.error
    import urllib.request

    log("uploading audio to ElevenLabs Scribe...")
    t0 = time.perf_counter()
    boundary = "mvp" + uuid.uuid4().hex
    fields = {"model_id": "scribe_v2", "timestamps_granularity": "word", "tag_audio_events": "false"}
    if language != "auto":
        fields["language_code"] = language
    body = b"".join(
        f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode() for k, v in fields.items()
    )
    body += f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n'.encode()
    body += wav.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    request = urllib.request.Request(
        "https://api.elevenlabs.io/v1/speech-to-text",
        data=body,
        headers={"xi-api-key": key, "Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    try:
        with urllib.request.urlopen(request, timeout=600) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"SCRIBE_HTTP_{exc.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise RuntimeError(f"SCRIBE_NETWORK: {exc}") from None
    raw = [
        {"start": float(w["start"]), "end": float(w["end"]), "text": w["text"].strip()}
        for w in data.get("words", [])
        if w.get("type", "word") == "word" and str(w.get("text", "")).strip()
    ]
    for w in raw:
        if _EOS_PUNCT_RE.search(w["text"]):
            w["eos"] = True
        elif _COMMA_PUNCT_RE.search(w["text"]):
            w["comma"] = True
    words = normalize_word_tokens(raw)
    parsed = parse_max_words(max_words)
    if str(line_mode).lower() == "strict":
        blocks = group_words_strict(words, parsed if parsed is not None else 3)
    else:
        blocks = group_words_smart(words, parsed)
    return blocks, {
        "device": "scribe", "computeType": "cloud", "beamSize": 0, "cachedLocally": True,
        "modelLoadSec": 0.0, "transcribeSec": round(time.perf_counter() - t0, 3), "words": words,
    }


def _yield_to_premiere() -> None:
    """Run below normal priority (ffmpeg children inherit it) so editing stays responsive."""
    try:
        if os.name == "nt":
            k32 = ctypes.windll.kernel32
            k32.GetCurrentProcess.restype = ctypes.c_void_p
            k32.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
            k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL
        else:
            os.nice(10)
    except (OSError, AttributeError):
        pass


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    _yield_to_premiere()
    t_total0 = time.perf_counter()
    model_name = req.get("model") if req.get("model") in ALLOWED_MODELS else DEFAULT_MODEL
    max_words = parse_max_words(req.get("maxWords", DEFAULT_MAX_WORDS))
    line_mode = "strict" if str(req.get("lineMode") or "smart").strip().lower() == "strict" else "smart"
    range_start = float(req.get("rangeStart", 0.0))
    range_end = float(req.get("rangeEnd", 0.0))
    if range_end <= range_start:
        raise ValueError(f"Invalid range: {range_start:.2f}s -> {range_end:.2f}s.")

    raw_slices = req.get("slices") or []
    raw_proj = str(req.get("projectDir") or "").strip()
    raw_out_dir = str(req.get("outputDir") or "").strip()
    output_dir = resolve_non_c_dir(raw_proj or raw_out_dir, raw_slices, "captions")
    temp_dir = resolve_non_c_dir(str(req.get("tempDir") or ""), raw_slices, "tmp")

    ffmpeg = resolve_ffmpeg()
    scribe_key = str(req.get("scribeKey") or "").strip()
    language = req.get("language") if req.get("language") in ALLOWED_LANGUAGES else LANGUAGE
    if not scribe_key:
        ensure_faster_whisper()

    safe_name = re.sub(r'[\\/:*?"<>|]+', "_", str(req.get("outputName") or "captions")).strip() or "captions"
    srt_path = output_dir / f"{safe_name}_captions.srt"
    if req.get("tempWavPath"):
        cand_wav = Path(str(req["tempWavPath"]))
        if os.name == "nt" and cand_wav.resolve().drive.upper() == "C:":
            wav_path = temp_dir / f"_autocaptions_tmp_{uuid.uuid4().hex[:8]}.wav"
        else:
            cand_wav.parent.mkdir(parents=True, exist_ok=True)
            wav_path = cand_wav
    else:
        wav_path = temp_dir / f"_autocaptions_tmp_{uuid.uuid4().hex[:8]}.wav"
    beat = _start_heartbeat()
    try:
        log(f"exporting temp WAV ({len(raw_slices)} slice(s))...")
        t_wav0 = time.perf_counter()
        ffmpeg_calls = export_temp_wav(raw_slices, range_start, range_end, wav_path, ffmpeg)
        audio_export_sec = time.perf_counter() - t_wav0
        log(f"[stage a] audio slicing/mixdown done in {audio_export_sec:.2f}s ({len(raw_slices)} slices -> {ffmpeg_calls} FFmpeg pass(es))")

        blocks, meta = transcribe_to_blocks(wav_path, model_name, max_words, line_mode=line_mode, language=language, scribe_key=scribe_key)
        if blocks:
            try:
                moved = align_to_waveform(blocks, wav_path)
                align_to_waveform(meta.get("words") or [], wav_path)  # the panel regroups lines from these
                log(f"waveform alignment moved {moved} caption edge(s)")
            except Exception as exc:  # noqa: BLE001 - timing polish must never fail the run
                log(f"waveform alignment skipped: {exc}")
        review_audio = str(req.get("reviewAudioPath") or "")
        if review_audio:
            # small mp3 so the AI reviewer can listen; failure only disables listening
            try:
                subprocess.run([str(ffmpeg), "-y", "-loglevel", "error", "-i", str(wav_path), "-ac", "1", "-b:a", "32k", review_audio], check=True, timeout=300,
                               creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
            except (OSError, subprocess.SubprocessError) as exc:
                log(f"review audio skipped: {exc}")
    finally:
        beat.set()
        try:
            wav_path.unlink()
        except OSError:
            pass

    total_sec = time.perf_counter() - t_total0
    log(
        f"timing summary: audio={audio_export_sec:.2f}s | load={meta['modelLoadSec']:.2f}s | "
        f"transcribe={meta['transcribeSec']:.2f}s | total={total_sec:.2f}s | "
        f"device={meta['device']} ({meta['computeType']}, beam={meta['beamSize']})"
    )

    if not blocks:
        raise RuntimeError("No speech detected in the selected range.")
    srt_text = build_srt(blocks, offset=range_start)
    srt_path.write_text(srt_text, encoding="utf-8")
    log(f"SRT written: {srt_path}")
    offset_words = [
        {
            "start": round(float(w["start"]) + range_start, 3),
            "end": round(float(w["end"]) + range_start, 3),
            "text": w["text"],
            "eos": bool(w.get("eos")),
            "comma": bool(w.get("comma")),
        }
        for w in (meta.get("words") or [])
    ]
    return {
        "ok": True,
        "srt": srt_text,
        "srtPath": str(srt_path),
        "captionCount": len(blocks),
        "lineMode": line_mode,
        "words": offset_words,
        "device": meta["device"],
        "computeType": meta["computeType"],
        "timings": {
            "audioExportSec": round(audio_export_sec, 3),
            "modelLoadSec": meta["modelLoadSec"],
            "transcribeSec": meta["transcribeSec"],
            "totalSec": round(total_sec, 3),
        },
    }


def main(argv: List[str] | None = None) -> int:
    for stream in (sys.stdin, sys.stdout, sys.stderr):  # Windows pipes default to a legacy code page
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError, OSError):
            pass
    parser = argparse.ArgumentParser(description="Auto-Captions engine.")
    parser.add_argument("--request-file", required=True)
    args = parser.parse_args(argv)
    try:
        req = json.loads(Path(args.request_file).read_text(encoding="utf-8-sig"))
        print(json.dumps(handle_request(req)))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
