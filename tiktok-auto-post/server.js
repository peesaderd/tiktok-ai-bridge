#!/usr/bin/env node
/**
 * TikTok Auto-Post — REST API Server
 * Business OS compatible Express.js module
 *
 * API:
 *   POST /api/auto-post/upload     Upload video
 *   POST /api/auto-post/login      Start login flow (returns QR URL)
 *   GET  /api/auto-post/status     Check session health
 *   POST /api/auto-post/batch      Batch upload multiple videos
 *   GET  /api/auto-post/health     Health check
 */

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const { uploadVideo, doLogin, checkStatus, loadSession } = require('./auto-post');

const app = express();
const PORT = process.env.PORT || 8192;
const UPLOAD_DIR = path.join(__dirname, 'uploads');

// Ensure uploads directory exists
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `upload_${Date.now()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 287 * 1024 * 1024 }, // 287MB max
  fileFilter: (req, file, cb) => {
    const videoTypes = ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm', 'video/x-matroska'];
    if (videoTypes.includes(file.mimetype) || path.extname(file.originalname).match(/\.(mp4|mov|avi|webm|mkv)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('❌ Only video files allowed (mp4, mov, avi, webm, mkv)'));
    }
  }
});

// Middleware
app.use(cors());
app.use(express.json());

// ═══════════════════════════════════════════════════════════════════
//  API Routes
// ═══════════════════════════════════════════════════════════════════

// ── Health ────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'tiktok-auto-post',
    version: '1.0.0',
    uploads_dir: UPLOAD_DIR,
    session_exists: fs.existsSync(path.join(__dirname, 'session.json')),
    api: [
      'POST /api/auto-post/upload',
      'POST /api/auto-post/login',
      'GET  /api/auto-post/status',
      'POST /api/auto-post/batch',
    ]
  });
});

// ── Upload Single Video ──────────────────────────────────────────
app.post('/upload', upload.single('video'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: '❌ No video file uploaded' });
    }

    const videoPath = req.file.path;
    const caption = req.body.caption || '';
    const hashtags = req.body.hashtags || '';
    const scheduleTime = req.body.schedule_time || null;

    console.log(`📥 Upload request: ${req.file.originalname} (${(req.file.size/1024/1024).toFixed(1)} MB)`);

    // Check session first
    const session = loadSession();
    if (!session) {
      return res.status(401).json({ 
        error: '❌ No session. Login first: POST /api/auto-post/login',
        need_login: true 
      });
    }

    // Upload (headless by default)
    const result = await uploadVideo({
      videoPath,
      caption,
      hashtags,
      scheduleTime,
      headless: req.query.show_browser !== 'true',
    });

    // Cleanup uploaded file
    try { fs.unlinkSync(videoPath); } catch(e) {}

    res.json({
      success: true,
      message: '✅ Video posted to TikTok!',
      caption,
      url: result.url,
    });

  } catch (error) {
    console.error('❌ Upload failed:', error.message);
    res.status(500).json({ 
      error: error.message,
      hint: 'Check debug screenshots in module directory'
    });
  }
});

// ── Batch Upload ─────────────────────────────────────────────────
app.post('/batch', upload.array('videos', 10), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: '❌ No video files uploaded' });
    }

    const captions = req.body.captions ? JSON.parse(req.body.captions) : [];
    const hashtags = req.body.hashtags ? JSON.parse(req.body.hashtags) : [];
    const schedule_times = req.body.schedule_times ? JSON.parse(req.body.schedule_times) : [];

    console.log(`📥 Batch upload: ${req.files.length} videos`);

    const results = [];
    for (let i = 0; i < req.files.length; i++) {
      const file = req.files[i];
      try {
        const result = await uploadVideo({
          videoPath: file.path,
          caption: captions[i] || '',
          hashtags: hashtags[i] || '',
          scheduleTime: schedule_times[i] || null,
        });
        results.push({ file: file.originalname, success: true, url: result.url });
      } catch (err) {
        results.push({ file: file.originalname, success: false, error: err.message });
      }
      // Cleanup
      try { fs.unlinkSync(file.path); } catch(e) {}
    }

    res.json({
      success: true,
      total: req.files.length,
      posted: results.filter(r => r.success).length,
      failed: results.filter(r => !r.success).length,
      results,
    });

  } catch (error) {
    console.error('❌ Batch upload failed:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// ── Login (remote) ───────────────────────────────────────────────
app.post('/login', async (req, res) => {
  try {
    // Start login in headless=false mode (will show VNC if needed)
    // For server use, we can provide a QR code URL for the user to scan
    console.log('🔐 Login requested');

    // Check if we can provide a QR-based login
    res.json({
      message: 'To log in to TikTok:',
      instructions: [
        'Option 1: SSH with X forwarding and run: node /opt/tiktok-ai-bridge/tiktok-auto-post/auto-post.js login',
        'Option 2: Open the TikTok upload page in your browser, login there, then extract cookies to session.json',
        'Option 3: Use VNC/RDP to get a graphical session, then POST again with force=true',
      ],
      session_file: '/opt/tiktok-ai-bridge/tiktok-auto-post/session.json',
      need_gui: true,
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── Status ────────────────────────────────────────────────────────
app.get('/status', async (req, res) => {
  try {
    const status = await checkStatus();
    res.json({
      ...status,
      session_file: path.join(__dirname, 'session.json'),
      hint: status.loggedIn 
        ? '✅ Ready to post! POST /api/auto-post/upload with video file'
        : '❌ Need login. POST /api/auto-post/login',
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ── Post from file on server ─────────────────────────────────────
app.post('/post-from-file', express.json(), async (req, res) => {
  try {
    const { video_path, caption, hashtags, schedule_time } = req.body;
    
    if (!video_path) {
      return res.status(400).json({ error: '❌ video_path required' });
    }
    
    const absPath = path.resolve(video_path);
    if (!fs.existsSync(absPath)) {
      return res.status(400).json({ error: `❌ File not found: ${absPath}` });
    }

    const result = await uploadVideo({
      videoPath: absPath,
      caption: caption || '',
      hashtags: hashtags || '',
      scheduleTime: schedule_time || null,
    });

    res.json({
      success: true,
      message: '✅ Video posted!',
      caption: caption,
      url: result.url,
    });

  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ═══════════════════════════════════════════════════════════════════
//  Start Server
// ═══════════════════════════════════════════════════════════════════

app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════╗
║  TikTok Auto-Post API                            ║
║  Port: ${PORT}                                       ║
║  No official API required — uses Playwright      ║
╠══════════════════════════════════════════════════╣
║  Endpoints:                                      ║
║                                                  ║
║  POST /upload          Upload video (multipart)  ║
║  POST /batch           Batch upload (multi-file) ║
║  POST /post-from-file  Post from server path     ║
║  POST /login           Start login flow          ║
║  GET  /status          Session + account status  ║
║  GET  /health          Service health            ║
║                                                  ║
╚══════════════════════════════════════════════════╝
  `);
});

module.exports = app;
