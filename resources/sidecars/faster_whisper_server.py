import argparse
import os
import sys
import tempfile
import threading
import traceback
import wave
from typing import Dict, Optional, Tuple

import numpy as np
import uvicorn
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse, PlainTextResponse


def _register_windows_cuda_dlls() -> None:
    if sys.platform != "win32" or not hasattr(os, "add_dll_directory"):
        return
    for site_dir in sys.path:
        nvidia_root = os.path.join(site_dir, "nvidia")
        if not os.path.isdir(nvidia_root):
            continue
        for entry in os.listdir(nvidia_root):
            bin_dir = os.path.join(nvidia_root, entry, "bin")
            if os.path.isdir(bin_dir):
                try:
                    os.add_dll_directory(bin_dir)
                except OSError:
                    pass


def _patch_pyav_compatibility() -> None:
    """Fix PyAV >=14/16 compatibility where `metadata_errors` was removed from `av.open`."""
    try:
        import av

        orig_open = av.open

        def compat_open(*args, **kwargs):
            try:
                return orig_open(*args, **kwargs)
            except TypeError as exc:
                if "metadata_errors" in str(exc) and "metadata_errors" in kwargs:
                    kwargs.pop("metadata_errors", None)
                    return orig_open(*args, **kwargs)
                raise

        av.open = compat_open  # type: ignore[assignment]
        print("[faster-whisper] Applied PyAV compatibility shim for av.open.", flush=True)
    except Exception:
        pass


_register_windows_cuda_dlls()
_patch_pyav_compatibility()

from faster_whisper import WhisperModel  # noqa: E402

app = FastAPI(title="AI Avatar Studio - Faster-Whisper Local STT")

_model_lock = threading.Lock()
_models: Dict[Tuple[str, str, str], WhisperModel] = {}
_default_device = "cpu"
_default_compute_type = "int8"


def _load_wav_as_16k_float32(file_path: str) -> Optional[np.ndarray]:
    """Fast stdlib WAV decoder for 16-bit PCM WAV files, avoiding PyAV overhead."""
    try:
        with wave.open(file_path, "rb") as wf:
            channels = wf.getnchannels()
            sampwidth = wf.getsampwidth()
            sample_rate = wf.getframerate()
            frames = wf.readframes(wf.getnframes())
        if sampwidth != 2 or len(frames) == 0:
            return None
        pcm = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
        if channels > 1:
            pcm = pcm.reshape(-1, channels).mean(axis=1)
        if sample_rate != 16000 and len(pcm) > 1:
            target_len = int(round(len(pcm) * 16000 / sample_rate))
            if target_len <= 0:
                return np.zeros(0, dtype=np.float32)
            x_old = np.linspace(0.0, 1.0, num=len(pcm), endpoint=False)
            x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
            pcm = np.interp(x_new, x_old, pcm).astype(np.float32)
        return pcm
    except Exception:
        return None


def get_model(model_name: str) -> WhisperModel:
    key = (model_name, _default_device, _default_compute_type)
    with _model_lock:
        if key not in _models:
            print(
                f"[faster-whisper] Loading model '{model_name}' "
                f"(device={_default_device}, compute_type={_default_compute_type})...",
                flush=True,
            )
            _models[key] = WhisperModel(
                model_name,
                device=_default_device,
                compute_type=_default_compute_type,
            )
            print(f"[faster-whisper] Model '{model_name}' ready.", flush=True)
        return _models[key]


@app.get("/health")
def health():
    return {
        "status": "ok",
        "device": _default_device,
        "compute_type": _default_compute_type,
        "loaded_models": [k[0] for k in _models.keys()],
    }


@app.post("/v1/audio/transcriptions")
async def transcribe_audio(
    file: UploadFile = File(...),
    model: str = Form("large-v3-turbo"),
    language: Optional[str] = Form(None),
    response_format: str = Form("json"),
):
    suffix = os.path.splitext(file.filename or "speech.wav")[1] or ".wav"
    tmp_path = ""
    try:
        data = await file.read()
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(data)
            tmp_path = tmp.name

        whisper = get_model(model.strip() or "large-v3-turbo")
        lang = language.strip() if language and language.strip() else None

        audio_input: object = tmp_path
        if suffix.lower() == ".wav":
            decoded = _load_wav_as_16k_float32(tmp_path)
            if decoded is not None:
                if len(decoded) == 0:
                    return PlainTextResponse("") if response_format == "text" else JSONResponse({"text": ""})
                audio_input = decoded

        segments, _info = whisper.transcribe(
            audio_input,  # type: ignore[arg-type]
            language=lang,
            vad_filter=True,
            beam_size=5,
        )
        text = "".join(seg.text for seg in segments).strip()

        if response_format == "text":
            return PlainTextResponse(text)
        return JSONResponse({"text": text})
    except Exception as exc:
        traceback.print_exc()
        return JSONResponse(
            {"error": {"message": f"{type(exc).__name__}: {exc}"}},
            status_code=500,
        )
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def main():
    global _default_device, _default_compute_type
    parser = argparse.ArgumentParser(description="Bundled Faster-Whisper OpenAI-compatible STT Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--device", default="cpu", choices=["cpu", "cuda", "auto"])
    parser.add_argument("--compute-type", default=None)
    args = parser.parse_args()

    _default_device = args.device
    if args.compute_type:
        _default_compute_type = args.compute_type
    else:
        _default_compute_type = "float16" if args.device == "cuda" else "int8"

    print(
        f"[faster-whisper] Starting server on http://{args.host}:{args.port} "
        f"(device={_default_device}, compute_type={_default_compute_type})",
        flush=True,
    )
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    main()
