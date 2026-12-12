"""Persistent hybrid TTS worker: crystal-clear Microsoft Neural voices primary, EQ'd Kokoro-82M offline fallback."""
import asyncio
import io
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[1]
TTS_DIR = ROOT / "data" / "tts"

EDGE_VOICES = {
    ("us", "m"): "en-US-AndrewNeural",
    ("us", "f"): "en-US-AvaNeural",
    ("uk", "m"): "en-GB-RyanNeural",
    ("uk", "f"): "en-GB-SoniaNeural",
    ("in", "m"): "en-IN-PrabhatNeural",
    ("in", "f"): "en-IN-NeerjaNeural",
    ("au", "m"): "en-AU-WilliamMultilingualNeural",
    ("au", "f"): "en-AU-NatashaNeural",
}

KOKORO_VOICES = {
    ("us", "f"): ("af_heart", "en-us", 0.95),
    ("us", "m"): ("am_fenrir", "en-us", 0.90),
    ("uk", "f"): ("bf_emma", "en-gb", 0.95),
    ("uk", "m"): ("bm_fable", "en-gb", 0.90),
}


def enhance_male_clarity(samples: np.ndarray, sample_rate: int) -> np.ndarray:
    """Cut low-end mud (<110 Hz) and add gentle 2.2-4.8 kHz articulation clarity for int8 male ONNX output."""
    audio = np.asarray(samples, dtype=np.float32)
    if audio.size < 64:
        return audio
    freqs = np.fft.rfftfreq(audio.size, d=1.0 / sample_rate)
    spectrum = np.fft.rfft(audio)
    hp = np.clip((freqs - 70.0) / 60.0, 0.25, 1.0)
    presence = 1.0 + 0.45 * np.exp(-0.5 * ((freqs - 3300.0) / 1100.0) ** 2)
    filtered = np.fft.irfft(spectrum * hp * presence, n=audio.size)
    return filtered.astype(np.float32)


def normalize_audio(samples: np.ndarray, sample_rate: int) -> np.ndarray:
    audio = np.asarray(samples, dtype=np.float32)
    if audio.ndim > 1:
        audio = audio.mean(axis=1)
    if audio.size == 0:
        return audio
    audio = audio - float(np.mean(audio))
    active = np.flatnonzero(np.abs(audio) > 0.008)
    if active.size:
        pad = int(sample_rate * 0.04)
        start = max(0, int(active[0]) - pad)
        end = min(audio.size, int(active[-1]) + pad + 1)
        audio = audio[start:end]
    voiced = audio[np.abs(audio) > 0.015]
    rms = float(np.sqrt(np.mean(voiced * voiced))) if voiced.size else float(np.sqrt(np.mean(audio * audio)))
    if rms > 1e-6:
        audio = audio * min(0.22 / rms, 12.0)
    peak = float(np.max(np.abs(audio)))
    if peak > 0.94:
        audio = audio * (0.94 / peak)
    return np.clip(audio, -0.98, 0.98)


async def synth_edge(text: str, voice: str) -> tuple[np.ndarray, int]:
    import edge_tts

    buf = bytearray()
    comm = edge_tts.Communicate(text, voice, rate="-4%")
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            buf.extend(chunk["data"])
    if not buf:
        raise RuntimeError("Empty audio from edge-tts")
    samples, sr = sf.read(io.BytesIO(buf), dtype="float32")
    return samples, sr


def main():
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    kokoro_instance = None

    def get_kokoro():
        nonlocal kokoro_instance
        if kokoro_instance is None:
            from kokoro_onnx import Kokoro

            model = TTS_DIR / "kokoro-v1.0.int8.onnx"
            voices = TTS_DIR / "voices-v1.0.bin"
            if not model.is_file() or not voices.is_file():
                raise RuntimeError("Offline Kokoro model not installed and online TTS unreachable")
            kokoro_instance = Kokoro(str(model), str(voices))
        return kokoro_instance

    print(json.dumps({"ready": True}), flush=True)

    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            text = str(req["text"]).strip()
            accent = str(req.get("accent", "us")).lower()
            gender = str(req.get("gender", "f")).lower()
            out = Path(req["out"])
            if not text:
                raise ValueError("Empty text")

            key = (accent, gender) if (accent, gender) in EDGE_VOICES else ("us", "f")
            samples = None
            engine = "edge-tts"
            voice = EDGE_VOICES[key]
            sample_rate = 24000
            if os.environ.get("VIGDICT_OFFLINE_TTS") != "1":
                try:
                    samples, sample_rate = loop.run_until_complete(
                        asyncio.wait_for(synth_edge(text, EDGE_VOICES[key]), timeout=20.0 if accent == "au" else 5.0)
                    )
                except Exception:
                    samples = None

            if samples is None:
                if key not in KOKORO_VOICES:
                    raise RuntimeError("This accent requires a connection for uncached audio")
                k = get_kokoro()
                voice, lang, speed = KOKORO_VOICES[key]
                engine = "kokoro-82m"
                samples, sample_rate = k.create(text, voice=voice, speed=speed, lang=lang)
                if gender == "m":
                    samples = enhance_male_clarity(samples, sample_rate)

            normalized = normalize_audio(samples, sample_rate)
            out.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp_name = tempfile.mkstemp(dir=out.parent, suffix=".wav")
            os.close(fd)
            tmp_path = Path(tmp_name)
            try:
                sf.write(str(tmp_path), normalized, sample_rate, format="WAV", subtype="PCM_16")
                tmp_path.replace(out)
                metadata = {"engine": engine, "voice": voice, "accent": key[0], "gender": key[1]}
                meta_path = out.with_suffix(".json")
                meta_tmp = tmp_path.with_suffix(".json")
                meta_tmp.write_text(json.dumps(metadata), encoding="utf-8")
                meta_tmp.replace(meta_path)
            finally:
                tmp_path.unlink(missing_ok=True)
            print(json.dumps({"ok": True, **metadata}), flush=True)
        except Exception as err:
            print(json.dumps({"ok": False, "error": str(err)}), flush=True)


if __name__ == "__main__":
    main()
