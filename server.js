require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const { pool, initDb } = require("./db");

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "../frontend")));

app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch (e) {
    res.status(503).json({ status: "error", message: "Database unavailable" });
  }
});

app.get("/api/transcriptions", async (req, res) => {
  try {
    const q = (req.query.search || "").trim();
    const result = await pool.query(
      `SELECT * FROM transcriptions
       WHERE title ILIKE $1 OR content ILIKE $1
       ORDER BY created_at DESC`,
      [`%${q}%`]
    );
    res.json(result.rows);
  } catch (e) {
    res.status(500).json({ error: "Could not load transcription history" });
  }
});

app.post("/api/transcriptions", async (req, res) => {
  const { title, content, language, duration_seconds } = req.body;
  if (!content || !content.trim()) return res.status(400).json({ error: "Transcription text is required" });
  try {
    const result = await pool.query(
      `INSERT INTO transcriptions (title, content, language, duration_seconds)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [(title || "Untitled transcription").trim(), content.trim(),
       language || "Auto-detected", Number(duration_seconds) || 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ error: "Could not save transcription" });
  }
});

app.put("/api/transcriptions/:id", async (req, res) => {
  const { title, content } = req.body;
  if (!title?.trim() || !content?.trim()) return res.status(400).json({ error: "Title and text are required" });
  try {
    const result = await pool.query(
      `UPDATE transcriptions SET title=$1, content=$2, updated_at=NOW()
       WHERE id=$3 RETURNING *`,
      [title.trim(), content.trim(), req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Transcription not found" });
    res.json(result.rows[0]);
  } catch (e) {
    res.status(500).json({ error: "Could not update transcription" });
  }
});

app.delete("/api/transcriptions/:id", async (req, res) => {
  try {
    const result = await pool.query("DELETE FROM transcriptions WHERE id=$1 RETURNING id", [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: "Transcription not found" });
    res.json({ message: "Deleted", id: result.rows[0].id });
  } catch (e) {
    res.status(500).json({ error: "Could not delete transcription" });
  }
});

const port = process.env.PORT || 3000;
initDb().then(() => app.listen(port, () => console.log(`App running at http://localhost:${port}`)))
  .catch(err => { console.error("Database initialization failed:", err); process.exit(1); });
