const API = "/api";
const WS_URL = `${location.protocol === "https:" ? "wss" : "ws"}://${location.hostname}:8001/ws/transcribe`;
const $ = id => document.getElementById(id);
let socket, audioContext, processor, source, stream;
let recording = false, startedAt = 0, timerInterval, finalLanguage = "Auto-detected", editId = null;
let transcriptFinal = "";

async function api(path, options = {}) {
  const response = await fetch(API + path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
function message(text, error = false) {
  $("message").textContent = text;
  $("message").style.color = error ? "#bd4b40" : "#167b5a";
}
function formatTime(seconds) {
  const s = Math.floor(seconds || 0);
  return `${String(Math.floor(s/60)).padStart(2,"0")}:${String(s%60).padStart(2,"0")}`;
}
async function checkServices() {
  try {
    await api("/health");
    const r = await fetch("http://localhost:8001/health");
    if (!r.ok) throw new Error();
    $("serviceStatus").textContent = "All services online";
    $("serviceStatus").previousElementSibling.style.background = "#28a36f";
  } catch {
    $("serviceStatus").textContent = "Backend or AI service offline";
  }
}
function downsample(input, inputRate, outputRate) {
  if (inputRate === outputRate) return input;
  const ratio = inputRate / outputRate;
  const length = Math.round(input.length / ratio);
  const result = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const pos = i * ratio, left = Math.floor(pos), right = Math.min(left + 1, input.length - 1);
    result[i] = input[left] + (input[right] - input[left]) * (pos - left);
  }
  return result;
}
function setRecordingUI(active) {
  recording = active;
  $("startBtn").disabled = active;
  $("stopBtn").disabled = !active;
  $("micOrb").classList.toggle("recording", active);
  $("recordingState").textContent = active ? "● RECORDING" : "● READY";
  $("recordingState").style.color = active ? "#c04f44" : "#718079";
  $("recorderTitle").textContent = active ? "Listening to your voice…" : "Ready when you are";
  $("recorderHint").textContent = active ? "Keep speaking. Your transcript preview refreshes as audio is processed." : "Allow microphone access and start speaking.";
}
async function startRecording() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    socket = new WebSocket(WS_URL);
    socket.binaryType = "arraybuffer";
    socket.onmessage = event => {
      const data = JSON.parse(event.data);
      if (data.type === "error") return message(data.message, true);
      if (data.type === "partial" || data.type === "final") {
        $("transcript").value = data.text || "";
        transcriptFinal = data.text || "";
        finalLanguage = data.language || "Auto-detected";
        $("languageTag").textContent = `Language: ${finalLanguage}`;
        if (data.type === "final") message("Transcription complete. Review it and save to your history.");
      }
    };
    socket.onerror = () => message("Could not connect to the speech service. Check that Python service is running.", true);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = reject;
      setTimeout(() => reject(new Error("Speech service connection timed out")), 7000);
    });
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    source = audioContext.createMediaStreamSource(stream);
    // ScriptProcessor is used here for a compact assignment demo. Audio is resampled to 16 kHz.
    processor = audioContext.createScriptProcessor(4096, 1, 1);
    let pending = [];
    let pendingSamples = 0;
    processor.onaudioprocess = event => {
      if (!recording || socket.readyState !== WebSocket.OPEN) return;
      const input = event.inputBuffer.getChannelData(0);
      const sampled = downsample(input, audioContext.sampleRate, 16000);
      pending.push(sampled);
      pendingSamples += sampled.length;
      if (pendingSamples >= 16000) {
        const merged = new Float32Array(pendingSamples);
        let offset = 0;
        pending.forEach(part => { merged.set(part, offset); offset += part.length; });
        socket.send(merged.buffer);
        pending = []; pendingSamples = 0;
      }
    };
    source.connect(processor);
    processor.connect(audioContext.destination);
    startedAt = Date.now();
    timerInterval = setInterval(() => $("timer").textContent = formatTime((Date.now()-startedAt)/1000), 250);
    transcriptFinal = "";
    $("transcript").value = "";
    message("Recording started. Speak naturally in Hindi, English, or a mixture.");
    setRecordingUI(true);
  } catch (err) {
    message(err.message || "Microphone permission or speech service connection failed.", true);
    if (stream) stream.getTracks().forEach(t => t.stop());
  }
}
async function stopRecording() {
  if (!recording) return;
  setRecordingUI(false);
  clearInterval(timerInterval);
  const duration = (Date.now() - startedAt) / 1000;
  $("timer").textContent = formatTime(duration);
  if (processor) { processor.disconnect(); processor.onaudioprocess = null; }
  if (source) source.disconnect();
  if (audioContext) await audioContext.close();
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send("stop");
    message("Finalizing your transcription…");
    setTimeout(() => { if (socket.readyState === WebSocket.OPEN) socket.close(); }, 12000);
  }
  window.lastDuration = duration;
}
async function saveTranscript() {
  const content = $("transcript").value.trim();
  if (!content) return message("There is no transcript to save yet.", true);
  try {
    await api("/transcriptions", { method: "POST", body: JSON.stringify({
      title: $("transcriptTitle").value.trim() || "Voice note " + new Date().toLocaleString(),
      content, language: finalLanguage, duration_seconds: window.lastDuration || 0
    })});
    $("transcriptTitle").value = "";
    message("Transcript saved successfully.");
    await loadHistory();
  } catch (e) { message(e.message, true); }
}
async function loadHistory() {
  try {
    const rows = await api("/transcriptions?search=" + encodeURIComponent($("searchInput").value));
    $("historyList").innerHTML = "";
    $("emptyState").hidden = rows.length > 0;
    rows.forEach(row => {
      const card = document.createElement("article");
      card.className = "history-card";
      const icon = document.createElement("div"); icon.className = "doc-icon"; icon.textContent = "▤";
      const info = document.createElement("div"); info.className = "history-info";
      const title = document.createElement("strong"); title.textContent = row.title;
      const preview = document.createElement("p"); preview.textContent = row.content;
      const meta = document.createElement("div"); meta.className = "meta";
      meta.textContent = `${row.language || "Auto"} · ${formatTime(Number(row.duration_seconds))} · ${new Date(row.created_at).toLocaleString()}`;
      info.append(title, preview, meta);
      const actions = document.createElement("div"); actions.className = "card-actions";
      const edit = document.createElement("button"); edit.className = "icon-btn"; edit.textContent = "Edit";
      edit.addEventListener("click", () => openEdit(row));
      const del = document.createElement("button"); del.className = "icon-btn"; del.textContent = "Delete";
      del.addEventListener("click", () => deleteTranscript(row.id));
      const view = document.createElement("button"); view.className = "icon-btn"; view.textContent = "Open";
      view.addEventListener("click", () => {
        $("transcriptTitle").value = row.title;
        $("transcript").value = row.content;
        finalLanguage = row.language || "Auto-detected";
        $("languageTag").textContent = `Language: ${finalLanguage}`;
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
      actions.append(view, edit, del);
      card.append(icon, info, actions);
      $("historyList").append(card);
    });
  } catch (e) { message(e.message, true); }
}
function openEdit(row) {
  editId = row.id;
  $("editTitle").value = row.title;
  $("editContent").value = row.content;
  $("editModal").hidden = false;
}
function closeEdit() { $("editModal").hidden = true; editId = null; }
async function updateTranscript() {
  try {
    await api(`/transcriptions/${editId}`, { method: "PUT", body: JSON.stringify({
      title: $("editTitle").value, content: $("editContent").value
    })});
    closeEdit(); message("Transcription updated."); await loadHistory();
  } catch (e) { message(e.message, true); }
}
async function deleteTranscript(id) {
  if (!confirm("Delete this transcription permanently?")) return;
  try { await api(`/transcriptions/${id}`, { method: "DELETE" }); message("Transcription deleted."); await loadHistory(); }
  catch (e) { message(e.message, true); }
}
$("startBtn").addEventListener("click", startRecording);
$("stopBtn").addEventListener("click", stopRecording);
$("saveBtn").addEventListener("click", saveTranscript);
$("clearBtn").addEventListener("click", () => { $("transcript").value = ""; $("transcriptTitle").value = ""; transcriptFinal = ""; message("Editor cleared."); });
$("searchInput").addEventListener("input", loadHistory);
$("closeModal").addEventListener("click", closeEdit);
$("cancelEdit").addEventListener("click", closeEdit);
$("updateBtn").addEventListener("click", updateTranscript);
checkServices(); loadHistory();
