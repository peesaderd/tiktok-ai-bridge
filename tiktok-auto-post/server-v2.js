#!/usr/bin/env node
/**
 * TikTok Bulk Poster — REST API Server
 * 
 * จัดการระบบโพสต์ TikTok แบบ API
 * รองรับหลาย session, batch queue, schedule
 */

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const { uploadVideo, batchUpload, doLogin, listSessions, loadSession } = require('./poster');

const app = express();
const PORT = process.env.PORT || 8193;
const ROOT = __dirname;
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const SESSIONS_DIR = path.join(ROOT, 'sessions');
const QUEUE_FILE = path.join(ROOT, 'post_queue.json');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `${Date.now()}_${file.originalname}`);
  }
});
const upload = multer({ 
  storage,
  limits: { fileSize: 287 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('video/') || /\.(mp4|mov|avi|webm|mkv)$/i.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Only video files'));
    }
  }
});

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(ROOT, 'public')));

// ═══ Health ═══
app.get('/health', (req, res) => {
  const sessions = listSessions();
  res.json({
    status: 'ok',
    service: 'tiktok-bulk-poster',
    version: '2.0.0',
    sessions: sessions.length,
    sessions_list: sessions,
    api: [
      'POST /api/tiktok/upload     Upload video (multipart)',
      'POST /api/tiktok/batch      Batch upload',
      'POST /api/tiktok/from-url   Post from URL',
      'GET  /api/tiktok/sessions   List sessions',
      'POST /api/tiktok/login      Start login flow',
      'GET  /api/tiktok/logs       Get post logs',
    ],
  });
});

// ═══ List Sessions ═══
app.get('/sessions', (req, res) => {
  res.json({ sessions: listSessions() });
});

// ═══ Upload Single ═══
app.post('/upload', upload.single('video'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No video' });
    
    const result = await uploadVideo({
      videoPath: req.file.path,
      caption: req.body.caption || req.body.title || '',
      sessionName: req.body.account || 'default',
      headless: true,
    });
    
    // Cleanup
    try { fs.unlinkSync(req.file.path); } catch(e) {}
    
    if (result.success) {
      res.json({ success: true, message: '✅ โพสต์ TikTok สำเร็จ!' });
    } else {
      res.json({ success: false, error: result.error, message: '❌ โพสต์ไม่สำเร็จ' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══ Upload from URL (video hosted on server) ═══
app.post('/from-url', express.json(), async (req, res) => {
  try {
    const { video_path, caption, account } = req.body;
    if (!video_path) return res.status(400).json({ error: 'video_path required' });
    
    const absPath = path.resolve(video_path);
    if (!fs.existsSync(absPath)) return res.status(400).json({ error: 'File not found' });
    
    const result = await uploadVideo({
      videoPath: absPath,
      caption: caption || '',
      sessionName: account || 'default',
    });
    
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══ Batch Upload ═══
app.post('/batch', upload.array('videos', 50), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No videos' });
    }
    
    const account = req.body.account || 'default';
    const captions = req.body.captions ? JSON.parse(req.body.captions) : {};
    
    res.json({
      status: 'processing',
      total: req.files.length,
      message: `📦 Processing ${req.files.length} videos with account "${account}"...`,
      // Process async - return immediately
    });
    
    // Process in background
    setImmediate(async () => {
      for (const file of req.files) {
        try {
          await uploadVideo({
            videoPath: file.path,
            caption: captions[file.originalname] || '',
            sessionName: account,
          });
        } catch(e) {
          console.error(`Failed: ${file.originalname}`, e.message);
        }
        try { fs.unlinkSync(file.path); } catch(e) {}
        await new Promise(r => setTimeout(r, 5000 + Math.random() * 3000));
      }
    });
    
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══ Login (generate instructions) ═══
app.post('/login', async (req, res) => {
  const { name } = req.body || {};
  const sessionName = name || 'default';
  
  res.json({
    message: 'Login from this server requires browser GUI.',
    instructions: [
      `SSH with X11: node ${ROOT}/poster.js login --name ${sessionName}`,
      `Or: curl -X POST http://localhost:${PORT}/login-remote -d '{"name":"${sessionName}"}'`,
    ],
  });
});

// ═══ Logs ═══
app.get('/logs', (req, res) => {
  const logDir = path.join(ROOT, 'logs');
  if (!fs.existsSync(logDir)) return res.json({ logs: [] });
  
  const today = `post_${new Date().toISOString().split('T')[0]}.csv`;
  const logFile = path.join(logDir, today);
  
  if (!fs.existsSync(logFile)) return res.json({ logs: [] });
  
  const content = fs.readFileSync(logFile, 'utf-8');
  const lines = content.trim().split('\n').slice(1).reverse().slice(0, 100);
  const entries = lines.map(line => {
    const [time, video, status, cap] = line.split('","').map(s => s.replace(/^"|"$/g, ''));
    return { time, video, status, caption: cap };
  });
  
  res.json({ logs: entries, total: lines.length });
});

// ═══ Static HTML Dashboard ═══
app.get('/', (req, res) => {
  res.send(`
<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<title>TikTok Bulk Poster</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family:-apple-system,sans-serif; background:#111; color:#eee; padding:20px; }
  h1 { color:#ff0050; margin-bottom:8px; }
  .sub { color:#888; margin-bottom:24px; }
  
  .card { background:#1a1a1a; border-radius:12px; padding:20px; margin-bottom:16px; border:1px solid #333; }
  .card h2 { font-size:16px; margin-bottom:12px; color:#fff; }
  
  .row { display:flex; gap:12px; margin-bottom:12px; flex-wrap:wrap; }
  .btn { padding:10px 20px; border:none; border-radius:8px; font-size:14px; font-weight:600; cursor:pointer; transition:.2s; }
  .btn-primary { background:#ff0050; color:#fff; }
  .btn-primary:hover { background:#ff3370; }
  .btn-secondary { background:#333; color:#eee; }
  .btn-secondary:hover { background:#444; }
  .btn-success { background:#00c853; color:#fff; }
  .btn-danger { background:#ff1744; color:#fff; }
  
  input, select { padding:10px 14px; border-radius:8px; border:1px solid #333; background:#222; color:#eee; font-size:14px; }
  input[type="file"] { padding:8px; }
  
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { padding:8px 12px; text-align:left; border-bottom:1px solid #222; }
  th { color:#888; font-weight:600; }
  .status-ok { color:#00c853; }
  .status-fail { color:#ff1744; }
  .badge { display:inline-block; padding:2px 8px; border-radius:4px; font-size:11px; font-weight:600; }
  .badge-ok { background:#00c85333; color:#00c853; }
  .badge-expired { background:#ff174433; color:#ff1744; }
  
  #log-area { max-height:400px; overflow-y:auto; font-family:monospace; font-size:12px; }
  #log-area div { padding:4px 0; border-bottom:1px solid #1a1a1a; }
</style>
</head>
<body>

<h1>🎬 TikTok Bulk Poster</h1>
<p class="sub">"ของเราก็ทำได้ — วันละ 100 คลิป"</p>

<div class="row">
  <div class="card" style="flex:1">
    <h2>📦 Sessions</h2>
    <div id="session-list">Loading...</div>
  </div>
  
  <div class="card" style="flex:1">
    <h2>📊 Today's Stats</h2>
    <div id="today-stats">Loading...</div>
  </div>
</div>

<div class="card">
  <h2>📤 Upload Video</h2>
  <div class="row">
    <input type="file" id="video-file" accept="video/*" style="flex:1">
    <input type="text" id="upload-caption" placeholder="Caption / hashtags..." style="flex:2">
    <select id="upload-account">
      <option value="default">default</option>
    </select>
    <button class="btn btn-primary" onclick="uploadVideo()">🚀 โพสต์</button>
  </div>
  <div id="upload-status" style="margin-top:8px;font-size:13px;color:#888;"></div>
</div>

<div class="card">
  <h2>📦 Batch Upload (folder)</h2>
  <div class="row">
    <input type="text" id="batch-dir" placeholder="/path/to/videos/" style="flex:2" value="/opt/tiktok-ai-bridge/videos/">
    <input type="number" id="batch-max" placeholder="Max" style="width:80px" value="50">
    <select id="batch-account">
      <option value="default">default</option>
    </select>
    <button class="btn btn-success" onclick="batchUpload()">📦 Batch</button>
  </div>
  <div id="batch-status" style="margin-top:8px;font-size:13px;color:#888;"></div>
</div>

<div class="card">
  <h2>📋 Post Log (วันนี้)</h2>
  <div id="log-area"><div style="color:#555;">Loading...</div></div>
  <div style="margin-top:8px;">
    <button class="btn btn-secondary btn-sm" onclick="location.reload()">🔄 Refresh</button>
  </div>
</div>

<script>
const API = '';
let sessions = [];

function $(id) { return document.getElementById(id); }

async function loadSessions() {
  try {
    const resp = await fetch('/sessions');
    const data = await resp.json();
    sessions = data.sessions;
    
    const list = sessions.length === 0 ? '<span style="color:#888;">No sessions. Login first.</span>' :
      '<table><tr><th>Account</th><th>Cookies</th><th>Age</th><th>Status</th></tr>' +
      sessions.map(s => \`<tr>
        <td>\${s.name}</td>
        <td>\${s.cookies}</td>
        <td>\${s.age_hours}h</td>
        <td><span class="badge \${s.age_hours > 720 ? 'badge-expired' : 'badge-ok'}">\${s.age_hours > 720 ? '⚠️' : '✅'}</span></td>
      </tr>\`).join('') + '</table>';
    
    $('session-list').innerHTML = list;
    
    // Update selects
    const opts = sessions.map(s => \`<option value="\${s.name}">\${s.name}</option>\`).join('');
    $('upload-account').innerHTML = opts || '<option value="default">default</option>';
    $('batch-account').innerHTML = opts || '<option value="default">default</option>';
  } catch(e) {
    $('session-list').innerHTML = '<span style="color:#ff1744;">Cannot connect to API</span>';
  }
}

async function loadLogs() {
  try {
    const resp = await fetch('/logs');
    const data = await resp.json();
    
    $('today-stats').innerHTML = \`
      <div style="font-size:32px;font-weight:700;color:#ff0050;">\${data.total}</div>
      <div style="font-size:13px;color:#888;">clips posted today</div>
    \`;
    
    if (data.logs.length === 0) {
      $('log-area').innerHTML = '<div style="color:#555;">No posts today</div>';
      return;
    }
    
    $('log-area').innerHTML = data.logs.slice(0, 50).map(l => 
      \`<div><span style="color:#888;">\${l.time}</span> \${l.status === 'posted' ? '✅' : '❌'} \${l.video} <span style="color:#555;">\${(l.caption || '').slice(0, 40)}</span></div>\`
    ).join('');
  } catch(e) {}
}

async function uploadVideo() {
  const file = $('video-file').files[0];
  if (!file) { $('upload-status').textContent = '❌ Select a video file'; return; }
  
  const form = new FormData();
  form.append('video', file);
  form.append('caption', $('upload-caption').value);
  form.append('account', $('upload-account').value);
  
  $('upload-status').textContent = '⏳ Uploading...';
  
  try {
    const resp = await fetch('/upload', { method: 'POST', body: form });
    const data = await resp.json();
    $('upload-status').textContent = data.success ? '✅ ' + data.message : '❌ ' + (data.error || data.message);
    $('video-file').value = '';
    setTimeout(loadLogs, 2000);
  } catch(e) {
    $('upload-status').textContent = '❌ ' + e.message;
  }
}

async function batchUpload() {
  const dir = $('batch-dir').value;
  const max = parseInt($('batch-max').value) || 0;
  const account = $('batch-account').value;
  
  $('batch-status').textContent = \`⏳ Processing max \${max} videos from \${dir}...\`;
  
  try {
    const resp = await fetch('/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir, max, account }),
    });
    const data = await resp.json();
    $('batch-status').textContent = data.message;
    setTimeout(loadLogs, 3000);
  } catch(e) {
    $('batch-status').textContent = '❌ ' + e.message;
  }
}

loadSessions();
loadLogs();
setInterval(loadLogs, 10000);
</script>
</body>
</html>
  `);
});

app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════╗
║  TikTok Bulk Poster API                          ║
║  🎬 "ของเราก็ทำได้"                              ║
╠══════════════════════════════════════════════════╣
║  Dashboard:  http://localhost:${PORT}             ║
║  API:        http://localhost:${PORT}/upload      ║
║  Sessions:   http://localhost:${PORT}/sessions    ║
║  Logs:       http://localhost:${PORT}/logs        ║
╚══════════════════════════════════════════════════╝
  `);
});
