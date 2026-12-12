import asyncio
import io
import os
import wave
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from faster_whisper import WhisperModel

app = FastAPI(title="Self-hosted multilingual speech recognition")

MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
SAMPLE_RATE = 16000
CHUNK_SECONDS = 5

model = None

@app.on_event("startup")
def load_model():
    global model
    print(f"Loading faster-whisper model: {MODEL_SIZE} ({DEVICE}/{COMPUTE_TYPE})")
    model = WhisperModel(MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)

@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_SIZE, "engine": "faster-whisper"}

def transcribe_audio(audio: np.ndarray):
    # Whisper is multilingual. Leaving language unset enables automatic detection.
    segments, info = model.transcribe(
        audio,
        task="transcribe",
        language=None,
        beam_size=3,
        vad_filter=True,
        condition_on_previous_text=False
    )
    text = " ".join(segment.text.strip() for segment in segments).strip()
    return text, info.language or "unknown"

def make_wav(samples: np.ndarray) -> bytes:
    buffer = io.BytesIO()
    pcm = np.clip(samples, -1, 1)
    pcm16 = (pcm * 32767).astype(np.int16)
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SAMPLE_RATE)
        wav.writeframes(pcm16.tobytes())
    return buffer.getvalue()

@app.websocket("/ws/transcribe")
async def transcribe_socket(ws: WebSocket):
    await ws.accept()
    audio_parts = []
    total_samples = 0
    last_processed_samples = 0
    try:
        while True:
            message = await ws.receive()
            if message.get("text"):
                command = message["text"]
                if command == "stop":
                    if total_samples:
                        audio = np.concatenate(audio_parts).astype(np.float32)
                        text, language = await asyncio.to_thread(transcribe_audio, audio)
                        await ws.send_json({
                            "type": "final", "text": text, "language": language,
                            "duration": round(total_samples / SAMPLE_RATE, 2)
                        })
                    else:
                        await ws.send_json({"type": "final", "text": "", "language": "unknown", "duration": 0})
                    break
                continue

            raw = message.get("bytes")
            if not raw:
                continue
            samples = np.frombuffer(raw, dtype=np.float32).copy()
            audio_parts.append(samples)
            total_samples += len(samples)

            # Re-decode the growing recording every five seconds. The UI replaces
            # the previous partial, avoiding duplicate text from overlapping windows.
            if total_samples - last_processed_samples >= CHUNK_SECONDS * SAMPLE_RATE:
                audio = np.concatenate(audio_parts).astype(np.float32)
                text, language = await asyncio.to_thread(transcribe_audio, audio)
                await ws.send_json({
                    "type": "partial", "text": text, "language": language,
                    "duration": round(total_samples / SAMPLE_RATE, 2)
                })
                last_processed_samples = total_samples
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        try:
            await ws.send_json({"type": "error", "message": str(exc)})
        except Exception:
            pass
