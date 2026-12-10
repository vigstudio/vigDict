# /// script
# requires-python = ">=3.11"
# ///
"""Install the local TTS runtime (Edge Neural TTS + optional offline Kokoro-82M ONNX fallback)."""
import argparse
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TTS_DIR = ROOT / "data" / "tts"
VENV_DIR = TTS_DIR / ".venv"
RELEASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
FILES = {
    "kokoro-v1.0.int8.onnx": 92_361_271,
    "voices-v1.0.bin": 28_214_398,
}


def download(name: str):
    dest = TTS_DIR / name
    if dest.is_file() and dest.stat().st_size > 1_000_000:
        print(f"Already installed: {name} ({dest.stat().st_size / 1_048_576:.1f} MB)", flush=True)
        return
    url = f"{RELEASE}/{name}"
    print(f"Downloading {name}...", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "vigDict/0.1"})
    with tempfile.NamedTemporaryFile(dir=TTS_DIR, delete=False) as tmp:
        tmp_path = Path(tmp.name)
        try:
            with urllib.request.urlopen(req, timeout=180) as response:
                shutil.copyfileobj(response, tmp, length=1024 * 1024)
            tmp.close()
            if tmp_path.stat().st_size < 1_000_000:
                raise ValueError(f"Incomplete download for {name}")
            tmp_path.replace(dest)
        finally:
            tmp.close()
            tmp_path.unlink(missing_ok=True)
    print(f"Installed {name} ({dest.stat().st_size / 1_048_576:.1f} MB)", flush=True)


def install_runtime(api_only: bool):
    uv = shutil.which("uv")
    if not uv:
        raise RuntimeError("uv is required to install the local TTS runtime.")
    python_exe = VENV_DIR / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    if not python_exe.is_file():
        print("Creating local TTS virtual environment...", flush=True)
        subprocess.run([uv, "venv", str(VENV_DIR), "--python", "3.12"], check=True)
    pkgs = ["edge-tts>=7,<8", "soundfile>=0.12,<1", "numpy>=2,<3"]
    if not api_only:
        pkgs.extend(["kokoro-onnx>=0.4,<1", "espeakng-loader>=0.2,<1"])
    print("Installing TTS runtime packages...", flush=True)
    subprocess.run([uv, "pip", "install", "--python", str(python_exe), *pkgs], check=True)
    print(f"TTS runtime ready at {python_exe}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--api-only",
        action="store_true",
        help="Lightweight VPS mode: install Edge Neural TTS without downloading the 115 MB offline ONNX model.",
    )
    args = parser.parse_args()
    TTS_DIR.mkdir(parents=True, exist_ok=True)
    if not args.api_only:
        for name in FILES:
            download(name)
    install_runtime(args.api_only)


if __name__ == "__main__":
    main()
