#!/usr/bin/env python3
"""Create an external SRT from final narration using the local Faster-Whisper cache."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


MODEL_ID = "deepdml/faster-whisper-large-v3-turbo-ct2"
MODEL_CACHE_NAME = "models--deepdml--faster-whisper-large-v3-turbo-ct2"
LANGUAGE_ALIASES = {
    "english": "en",
    "chinese": "zh",
    "mandarin": "zh",
    "japanese": "ja",
    "korean": "ko",
}
LATIN_TOKEN = re.compile(r"[^\W_]+(?:['’][^\W_]+)*", re.UNICODE)
CJK_CHAR = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]")
SENTENCE_ENDINGS = frozenset(".!?;:。！？；：，,、")


@dataclass(frozen=True)
class Cue:
    start: float
    end: float
    text: str


def normalize_language(value: str) -> str:
    language = value.strip().casefold()
    if not language:
        raise ValueError("Language must be provided (for example: zh or en).")
    return LANGUAGE_ALIASES.get(language, language)


def load_source_text(path: Path) -> str:
    if not path.is_file():
        raise FileNotFoundError(f"Source text file does not exist: {path}")

    content = path.read_text(encoding="utf-8-sig").strip()
    if path.suffix.casefold() == ".json":
        try:
            payload = json.loads(content)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Source JSON is invalid: {exc}") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("text"), str):
            raise ValueError("VoiceStudio JSON must have a top-level string field named 'text'.")
        content = payload["text"].strip()

    if not content:
        raise ValueError(f"Source text is empty: {path}")
    return content


def comparison_tokens(text: str, language: str) -> list[str]:
    language = normalize_language(language)
    if language in {"zh", "ja", "ko"} or CJK_CHAR.search(text):
        return re.findall(
            r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]|[^\W_]+(?:['’][^\W_]+)*",
            text.casefold(),
            flags=re.UNICODE,
        )
    return LATIN_TOKEN.findall(text.casefold())


def edit_distance(left: list[str], right: list[str]) -> int:
    """Levenshtein distance with O(len(right)) memory."""
    if len(left) < len(right):
        left, right = right, left
    previous = list(range(len(right) + 1))
    for i, left_item in enumerate(left, start=1):
        current = [i]
        for j, right_item in enumerate(right, start=1):
            current.append(
                min(
                    current[j - 1] + 1,
                    previous[j] + 1,
                    previous[j - 1] + (left_item != right_item),
                )
            )
        previous = current
    return previous[-1]


def compare_text(source_text: str, transcript: str, language: str) -> dict[str, Any]:
    source_tokens = comparison_tokens(source_text, language)
    transcript_tokens = comparison_tokens(transcript, language)
    distance = edit_distance(source_tokens, transcript_tokens)
    return {
        "metric": "character_error_rate" if normalize_language(language) in {"zh", "ja", "ko"} else "word_error_rate",
        "source_units": len(source_tokens),
        "transcript_units": len(transcript_tokens),
        "edit_distance": distance,
        "error_rate": round(distance / max(1, len(source_tokens)), 4),
        "matches": distance == 0,
    }


def format_srt_time(seconds: float) -> str:
    if not math.isfinite(seconds):
        raise ValueError("Subtitle timestamp must be finite.")
    milliseconds = max(0, round(seconds * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{whole_seconds:02d},{millis:03d}"


def _visible_length(text: str) -> int:
    return sum(not character.isspace() for character in text)


def wrap_caption(text: str, line_width: int, language: str) -> str:
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    if line_width < 1:
        raise ValueError("Line width must be a positive integer.")

    is_cjk = normalize_language(language) in {"zh", "ja", "ko"} or bool(CJK_CHAR.search(text))
    pieces = list(text) if is_cjk else text.split(" ")
    lines: list[str] = []
    current = ""

    for piece in pieces:
        separator = "" if is_cjk or not current else " "
        candidate = f"{current}{separator}{piece}"
        if current and len(candidate) > line_width:
            lines.append(current)
            current = piece
        else:
            current = candidate
        while len(current) > line_width:
            lines.append(current[:line_width])
            current = current[line_width:]

    if current:
        lines.append(current)
    return "\n".join(lines)


def _valid_time(value: Any, fallback: float) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return fallback
    return result if math.isfinite(result) else fallback


def build_cues(
    segments: Iterable[dict[str, Any]],
    audio_duration: float,
    language: str,
    line_width: int,
    max_cue_seconds: float,
) -> tuple[list[Cue], list[int], int]:
    if not math.isfinite(audio_duration) or audio_duration <= 0:
        raise ValueError("Transcribed audio duration must be greater than zero.")
    if line_width < 1 or not math.isfinite(max_cue_seconds) or max_cue_seconds <= 0:
        raise ValueError("Subtitle line width and cue duration must be positive.")

    cues: list[Cue] = []
    fallback_segments: list[int] = []
    invalid_words = 0
    current_words: list[dict[str, Any]] = []
    current_start = 0.0
    current_end = 0.0
    current_length = 0
    max_cue_chars = line_width * 2

    def flush() -> None:
        nonlocal current_words, current_start, current_end, current_length
        if not current_words:
            return
        raw_text = "".join(str(item["text"]) for item in current_words).strip()
        start = max(0.0, min(current_start, audio_duration))
        end = max(start, min(current_end, audio_duration))
        wrapped = wrap_caption(raw_text, line_width, language)
        if wrapped and end > start:
            cues.append(Cue(start=start, end=end, text=wrapped))
        current_words = []
        current_start = 0.0
        current_end = 0.0
        current_length = 0

    for segment_index, segment in enumerate(segments):
        words = segment.get("words") or []
        if not words:
            flush()
            text = str(segment.get("text", "")).strip()
            start = max(0.0, min(_valid_time(segment.get("start"), 0.0), audio_duration))
            end = max(0.0, min(_valid_time(segment.get("end"), start), audio_duration))
            wrapped = wrap_caption(text, line_width, language)
            if wrapped and end > start:
                cues.append(Cue(start=start, end=end, text=wrapped))
                fallback_segments.append(segment_index)
            continue

        for word in words:
            word_text = str(word.get("word", ""))
            if not word_text.strip():
                continue
            start = max(0.0, min(_valid_time(word.get("start"), 0.0), audio_duration))
            end = max(0.0, min(_valid_time(word.get("end"), start), audio_duration))
            if end <= start:
                invalid_words += 1
                continue

            word_length = _visible_length(word_text)
            would_exceed_chars = current_words and current_length + word_length > max_cue_chars
            would_exceed_time = current_words and end - current_start > max_cue_seconds
            if would_exceed_chars or would_exceed_time:
                flush()

            if not current_words:
                current_start = start
            current_words.append({"text": word_text, "start": start, "end": end})
            current_end = max(current_end, end)
            current_length += word_length

            clean_word = word_text.rstrip()
            if clean_word and clean_word[-1] in SENTENCE_ENDINGS and current_end - current_start >= 0.8:
                flush()

    flush()
    cues.sort(key=lambda cue: (cue.start, cue.end))

    non_overlapping: list[Cue] = []
    previous_end = 0.0
    for cue in cues:
        start = max(cue.start, previous_end)
        end = min(cue.end, audio_duration)
        if end <= start:
            continue
        non_overlapping.append(Cue(start=start, end=end, text=cue.text))
        previous_end = end

    if not non_overlapping:
        raise ValueError("Transcription did not produce any usable subtitle cues.")
    return non_overlapping, fallback_segments, invalid_words


def render_srt(cues: Iterable[Cue]) -> str:
    blocks = []
    for index, cue in enumerate(cues, start=1):
        blocks.append(
            f"{index}\n{format_srt_time(cue.start)} --> {format_srt_time(cue.end)}\n{cue.text}"
        )
    return "\n\n".join(blocks) + "\n"


def load_timed_text_cues(path: Path, language: str, line_width: int) -> tuple[list[Cue], dict[str, Any]]:
    if not path.is_file():
        raise FileNotFoundError(f"Timed cue manifest does not exist: {path}")
    try:
        payload = json.loads(path.read_text(encoding="utf-8-sig"))
    except json.JSONDecodeError as exc:
        raise ValueError(f"Timed cue manifest is invalid JSON: {exc}") from exc

    if not isinstance(payload, dict) or not isinstance(payload.get("cues"), list):
        raise ValueError("Timed cue manifest must contain a top-level 'cues' array.")
    duration = _valid_time(payload.get("duration_seconds"), -1.0)
    if duration <= 0:
        raise ValueError("Timed cue manifest must include a positive 'duration_seconds'.")

    raw_cues = []
    for index, item in enumerate(payload["cues"]):
        if not isinstance(item, dict):
            raise ValueError(f"Timed cue {index + 1} must be an object.")
        start = _valid_time(item.get("start"), float("nan"))
        end = _valid_time(item.get("end"), float("nan"))
        text = str(item.get("text", "")).strip()
        if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
            raise ValueError(f"Timed cue {index + 1} has invalid start/end times.")
        if end > duration:
            raise ValueError(f"Timed cue {index + 1} ends after the declared video duration.")
        if not text:
            raise ValueError(f"Timed cue {index + 1} has no text.")
        raw_cues.append((start, end, text))

    if not raw_cues:
        raise ValueError("Timed cue manifest contains no subtitle cues.")

    raw_cues.sort(key=lambda item: (item[0], item[1]))
    cues: list[Cue] = []
    previous_end = 0.0
    for index, (start, end, text) in enumerate(raw_cues, start=1):
        if start < previous_end:
            raise ValueError(
                f"Timed cue {index} overlaps an earlier cue; combine simultaneously visible text in one cue."
            )
        cues.append(Cue(start, end, wrap_caption(text, line_width, language)))
        previous_end = end

    summary = {
        "duration_seconds": round(duration, 3),
        "cue_count": len(cues),
        "source_manifest_path": str(path.resolve()),
    }
    return cues, summary


def discover_local_model() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA")
    if not local_app_data:
        raise RuntimeError("LOCALAPPDATA is not set; pass --model-path to a local Faster-Whisper model directory.")
    snapshots = Path(local_app_data) / "OmniVoice" / "hf_cache" / MODEL_CACHE_NAME / "snapshots"
    candidates = [
        candidate
        for candidate in snapshots.iterdir()
        if candidate.is_dir() and (candidate / "model.bin").is_file()
    ] if snapshots.is_dir() else []
    if not candidates:
        raise FileNotFoundError(
            f"The cached local model {MODEL_ID} was not found under {snapshots}. "
            "No model download was attempted. Install/cache it separately or pass --model-path."
        )
    return max(candidates, key=lambda path: path.stat().st_mtime)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_utf8_atomic(path: Path, content: str, overwrite: bool) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and not overwrite:
        raise FileExistsError(f"Refusing to overwrite existing file: {path} (use --overwrite to replace it).")
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    try:
        with temporary.open("w", encoding="utf-8", newline="\n") as file:
            file.write(content)
        if path.exists() and not overwrite:
            raise FileExistsError(f"Refusing to overwrite existing file: {path}.")
        temporary.replace(path)
    finally:
        if temporary.exists():
            temporary.unlink()


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Transcribe final narration locally and write a time-aligned external SRT."
    )
    parser.add_argument("--audio", type=Path, help="Final VoiceStudio narration audio file.")
    parser.add_argument(
        "--source-text-file",
        type=Path,
        help="Exact text sent to TTS (.txt/.md) or a VoiceStudio parameter JSON with a top-level 'text' field.",
    )
    parser.add_argument(
        "--timed-cues-file",
        type=Path,
        help="No-voice route: JSON with duration_seconds and timed cues containing start, end, and visible text.",
    )
    parser.add_argument("--language", required=True, help="Spoken language code or name, such as zh or English.")
    parser.add_argument("--output-srt", required=True, type=Path, help="Destination SRT path.")
    parser.add_argument("--report-json", required=True, type=Path, help="Internal transcript and comparison report path.")
    parser.add_argument("--model-path", type=Path, help="Optional local Faster-Whisper model directory.")
    parser.add_argument("--device", choices=("cpu", "cuda"), default="cpu")
    parser.add_argument("--compute-type", default="int8", help="CTranslate2 compute type; default: int8.")
    parser.add_argument("--chars-per-line", type=int, help="Override line width; defaults to 20 CJK or 42 Latin characters.")
    parser.add_argument("--max-cue-seconds", type=float, default=6.5)
    parser.add_argument("--overwrite", action="store_true", help="Replace existing output files.")
    return parser.parse_args(argv)


def transcribe(args: argparse.Namespace) -> dict[str, Any]:
    if args.timed_cues_file:
        if args.audio or args.source_text_file:
            raise ValueError("Use either --timed-cues-file or the narration audio/text inputs, not both.")
        return create_timed_text_srt(args)
    if not args.audio or not args.source_text_file:
        raise ValueError("Narration mode requires both --audio and --source-text-file.")

    audio_path = args.audio.expanduser().resolve()
    source_path = args.source_text_file.expanduser().resolve()
    srt_path = args.output_srt.expanduser().resolve()
    report_path = args.report_json.expanduser().resolve()
    language = normalize_language(args.language)

    for path, label in ((audio_path, "Audio"), (source_path, "Source text")):
        if not path.is_file():
            raise FileNotFoundError(f"{label} file does not exist: {path}")
    if srt_path == report_path:
        raise ValueError("SRT and JSON report must use different paths.")
    if not args.overwrite and (srt_path.exists() or report_path.exists()):
        raise FileExistsError("An output file already exists; use a new path or pass --overwrite.")

    source_text = load_source_text(source_path)
    model_path = args.model_path.expanduser().resolve() if args.model_path else discover_local_model()
    if not model_path.is_dir() or not (model_path / "model.bin").is_file():
        raise FileNotFoundError(f"Local Faster-Whisper model directory is invalid: {model_path}")

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise RuntimeError(
            "faster-whisper is not installed in this Python environment. "
            "Run this tool with VoiceStudio's project Python environment."
        ) from exc

    model = WhisperModel(str(model_path), device=args.device, compute_type=args.compute_type)
    segment_iter, info = model.transcribe(
        str(audio_path),
        language=language,
        beam_size=5,
        word_timestamps=True,
        vad_filter=False,
        condition_on_previous_text=True,
    )

    segments: list[dict[str, Any]] = []
    transcript_parts: list[str] = []
    low_confidence_words = 0
    word_count = 0
    has_word_timestamps = False

    for segment in segment_iter:
        segment_text = str(segment.text).strip()
        transcript_parts.append(segment_text)
        words = []
        for word in segment.words or []:
            has_word_timestamps = True
            word_count += 1
            probability = float(word.probability) if word.probability is not None else None
            if probability is not None and probability < 0.55:
                low_confidence_words += 1
            words.append(
                {
                    "word": str(word.word),
                    "start": round(float(word.start), 3),
                    "end": round(float(word.end), 3),
                    "probability": round(probability, 4) if probability is not None else None,
                }
            )
        segments.append(
            {
                "start": round(float(segment.start), 3),
                "end": round(float(segment.end), 3),
                "text": segment_text,
                "words": words,
            }
        )

    transcript = " ".join(part for part in transcript_parts if part).strip()
    if not transcript or not segments:
        raise RuntimeError("No speech was recognized; no SRT or report was written.")

    cjk = language in {"zh", "ja", "ko"} or bool(CJK_CHAR.search(source_text))
    line_width = args.chars_per_line if args.chars_per_line is not None else (20 if cjk else 42)
    audio_duration = float(info.duration)
    cues, fallback_segments, invalid_words = build_cues(
        segments,
        audio_duration,
        language,
        line_width,
        args.max_cue_seconds,
    )
    source_comparison = compare_text(source_text, transcript, language)
    needs_review = (
        not source_comparison["matches"]
        or low_confidence_words > 0
        or bool(fallback_segments)
        or invalid_words > 0
    )

    report = {
        "record_type": "local_voiceover_srt_generation",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "engine": "faster-whisper",
        "model_id": MODEL_ID,
        "model_path": str(model_path),
        "device": args.device,
        "compute_type": args.compute_type,
        "language": language,
        "audio_path": str(audio_path),
        "audio_sha256": sha256_file(audio_path),
        "audio_duration_seconds": round(audio_duration, 3),
        "source_text_path": str(source_path),
        "source_text_sha256": hashlib.sha256(source_text.encode("utf-8")).hexdigest(),
        "source_comparison": source_comparison,
        "transcript": transcript,
        "subtitle_cues": len(cues),
        "word_timestamps_available": has_word_timestamps,
        "word_count": word_count,
        "low_confidence_words_below_0_55": low_confidence_words,
        "segments_using_segment_level_timing": fallback_segments,
        "invalid_word_timestamps_skipped": invalid_words,
        "needs_review": needs_review,
        "segments": segments,
        "note": "ASR and timing evidence only; it does not establish human listening approval.",
    }

    srt_content = render_srt(cues)
    report_content = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    write_utf8_atomic(srt_path, srt_content, args.overwrite)
    try:
        write_utf8_atomic(report_path, report_content, args.overwrite)
    except Exception:
        if srt_path.exists() and not args.overwrite:
            srt_path.unlink()
        raise

    return {
        "status": "completed",
        "srt_path": str(srt_path),
        "report_path": str(report_path),
        "language": language,
        "audio_duration_seconds": round(audio_duration, 3),
        "subtitle_cues": len(cues),
        "source_comparison": source_comparison,
        "low_confidence_words": low_confidence_words,
        "needs_review": needs_review,
    }


def create_timed_text_srt(args: argparse.Namespace) -> dict[str, Any]:
    manifest_path = args.timed_cues_file.expanduser().resolve()
    srt_path = args.output_srt.expanduser().resolve()
    report_path = args.report_json.expanduser().resolve()
    language = normalize_language(args.language)
    if srt_path == report_path:
        raise ValueError("SRT and JSON report must use different paths.")
    if not args.overwrite and (srt_path.exists() or report_path.exists()):
        raise FileExistsError("An output file already exists; use a new path or pass --overwrite.")
    cjk = language in {"zh", "ja", "ko"}
    line_width = args.chars_per_line if args.chars_per_line is not None else (20 if cjk else 42)
    cues, summary = load_timed_text_cues(manifest_path, language, line_width)
    report = {
        "record_type": "silent_video_timed_text_srt_generation",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "language": language,
        **summary,
        "needs_review": True,
        "note": "Cue text and timing are taken from the actual visible text schedule; inspect against the rendered preview.",
    }
    srt_content = render_srt(cues)
    report_content = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    write_utf8_atomic(srt_path, srt_content, args.overwrite)
    try:
        write_utf8_atomic(report_path, report_content, args.overwrite)
    except Exception:
        if srt_path.exists() and not args.overwrite:
            srt_path.unlink()
        raise
    return {
        "status": "completed",
        "srt_path": str(srt_path),
        "report_path": str(report_path),
        "language": language,
        "duration_seconds": summary["duration_seconds"],
        "subtitle_cues": len(cues),
        "needs_review": True,
    }


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        summary = transcribe(args)
    except Exception as exc:  # CLI boundary: return concise, actionable diagnostics.
        safe_error = f"voice_to_srt: {exc}".encode("ascii", "backslashreplace").decode("ascii")
        print(safe_error, file=sys.stderr)
        return 1
    print(json.dumps(summary, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
