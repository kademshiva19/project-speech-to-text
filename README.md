# VoxNote — Real-time Multilingual Speech-to-Text

A full-stack assignment implementation using Node.js, PostgreSQL and a self-hosted Faster-Whisper speech recognition service.

## Features
- Microphone capture in the browser.
- Audio is resampled to 16 kHz mono and sent over a WebSocket.
- A self-hosted multilingual Faster-Whisper model re-decodes the growing audio window about every five seconds and sends an updated transcript preview.
- Automatic language detection; Hindi, English and multilingual speech are supported by the multilingual Whisper models.
- Save, list, search, edit and delete transcription records in PostgreSQL.

> Engineering note: Faster-Whisper is a batch inference engine, not a native incremental streaming recognizer. This project implements a near-real-time rolling-window approach: it re-transcribes the accumulated recording and replaces the UI preview. Latency depends on hardware and model size. Code-switching accuracy varies by speaker/audio quality and should be tested with sample recordings.

## Architecture
Browser (getUserMedia + WebSocket) → Python FastAPI + Faster-Whisper → partial/final text → Node.js Express REST API → PostgreSQL.

## Requirements
- Node.js 18+
- Python 3.10+
- Docker Desktop (for PostgreSQL) or a local PostgreSQL 14+ server
- Microphone and a modern browser (localhost is treated as a secure context)
- Internet connection on first model start to download model weights

## Run locally

### 1. Start PostgreSQL
From the project root:
```bash
docker compose up -d postgres
```
If you do not use Docker, create a PostgreSQL database named `speech_app` and update `backend/.env`.

### 2. Start the Python speech service
Open a terminal:
```bash
cd speech-service
python -m venv .venv
# Windows:
.venv\\Scripts\\activate
# macOS/Linux:
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```
The first startup downloads the selected model. Default is `small` on CPU with INT8 quantization. For better accuracy (and much more RAM/compute), set `WHISPER_MODEL=medium` or `large-v3`. For a supported NVIDIA setup, configure `WHISPER_DEVICE=cuda` and an appropriate compute type.

### 3. Start the Node.js backend
In another terminal:
```bash
cd backend
# Windows PowerShell: copy .env.example .env
# macOS/Linux: cp .env.example .env
npm install
npm start
```
The API creates the `transcriptions` table automatically on startup.

### 4. Open the application
Visit **http://localhost:3000**. Allow microphone permission. Click Start recording, speak, then click Stop. Review the final transcript and click Save transcript.

## API endpoints
| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | API/database health |
| GET | `/api/transcriptions?search=` | List/search records |
| POST | `/api/transcriptions` | Create record |
| PUT | `/api/transcriptions/:id` | Update title and text |
| DELETE | `/api/transcriptions/:id` | Delete record |
| GET | `http://localhost:8001/health` | Speech service health |
| WS | `ws://localhost:8001/ws/transcribe` | Audio streaming session |

### Example create request
```json
{
  "title": "Hindi English practice",
  "content": "आज weather बहुत अच्छा है",
  "language": "hi",
  "duration_seconds": 8.4
}
```

## Suggested assignment demo
1. Start both services and show the dashboard status.
2. Record: "Hello, मेरा नाम शिवा है. आज we are testing speech to text."
3. Show the live rolling transcript preview and final result.
4. Save it and show the history list.
5. Edit the title/text, search for a phrase, and delete a record.

## Known limitations / improvements
- This is a near-real-time demo, not word-by-word streaming. Rolling-window inference can revise earlier words and costs more compute as the recording grows.
- The demo uses the browser ScriptProcessorNode for compactness. Production code should use AudioWorklet, add authentication, rate limits, upload/session limits, and secure WebSockets (WSS).
- For more robust low-latency streaming, evaluate WhisperLive or a native streaming ASR engine.
- Audio is processed in memory and is not persisted; only transcription text and metadata are stored.
- The UI assumes the frontend and Node API share the same origin, and the speech service is on port 8001. For deployment, configure the WebSocket URL and CORS/security settings.
- This assignment starter has not been executed against your machine's microphone, GPU or database; run the steps above and test the environment.

## References
- Faster-Whisper (MIT): https://github.com/SYSTRAN/faster-whisper
- Faster-Whisper usage and multilingual language detection: https://github.com/SYSTRAN/faster-whisper#usage
