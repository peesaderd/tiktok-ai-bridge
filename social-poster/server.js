#!/usr/bin/env node
/**
 * Social Poster — Unified Multi-Platform Poster API
 *
 * โพสต์ไป TikTok + Facebook + IG + Twitter + Shopee + Lazada
 * ผ่าน API เดียว!
 */

const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const Engine = require('./engine');

const app = express();
const PORT = process.env.PORT || 8194;
const ROOT = __dirname;
const UPLOAD_DIR = path.join(ROOT, 'uploads');
const PUBLIC_DIR = path.join(ROOT, 'public');
const LOG_DIR = path.join(ROOT, 'logs');

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });

// ── Multer ──
const storage = multer.diskStorage({
  destination: (r, f, cb) => cb(null, UPLOAD_DIR),
  filename: (r, f, cb) => cb(null, `${Date.now()}_${f.originalname}`),
});
const upload = multer({ 
  storage,
  limits: { fileSize: 500 * 1024 * 1024 },
  fileFilter: (r, f, cb) => {
    if (f.mimetype.startsWith('video/') || f.mimetype.startsWith('image/') || /\.(mp4|mov|avi|jpg|png|webp)$/i.test(f.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type'));
    }
  }
});

app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.static(PUBLIC_DIR));
app.use(express.static(ROOT));

// ═══ Logging middleware ═══
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const line = `[${new Date().toISOString()}] ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now()-start}ms\n`;
    fs.appendFileSync(path.join(LOG_DIR, 'api.log'), line);
  });
  next();
});

// ═══ Health ═══
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'social-poster',
    version: '3.0.0',
    platforms: Engine.listAdapters().map(a => `${a.icon} ${a.name}`),
  });
});

// ═══ List Platforms ═══
app.get('/platforms', (req, res) => {
  res.json({ platforms: Engine.listAdapters() });
});

// ═══ Sessions ═══
app.get('/sessions', (req, res) => {
  const platforms = Engine.listAdapters();
  const all = {};
  platforms.forEach(p => {
    const sessions = Engine.getSessions(p.name);
    if (sessions.length > 0) all[p.name] = sessions;
  });
  res.json({ sessions: all });
});

// ═══ Post to Platform(s) ═══
app.post('/post', upload.fields([
  { name: 'media', maxCount: 10 },
  { name: 'images', maxCount: 10 },
]), async (req, res) => {
  try {
    const platforms = req.body.platforms ? (Array.isArray(req.body.platforms) ? req.body.platforms : JSON.parse(req.body.platforms)) : ['tiktok'];
    const caption = req.body.caption || req.body.title || '';
    const sessionName = req.body.account || 'default';
    const scheduleTime = req.body.schedule_time || null;

    // Handle media files
    let contentPath = null;
    const files = req.files?.media || req.files?.images || [];
    if (files.length > 0) contentPath = files[0].path;

    // Handle product data (Shopee/Lazada)
    let product = null;
    if (req.body.product) {
      try { product = typeof req.body.product === 'string' ? JSON.parse(req.body.product) : req.body.product; } catch(e) {}
      if (product && files.length > 0) product.images = files.map(f => f.path);
    }

    // Log
    const logEntry = {
      time: new Date().toISOString(),
      platforms,
      caption: caption.slice(0, 100),
      files: files.length,
      schedule: scheduleTime,
    };
    fs.appendFileSync(path.join(LOG_DIR, 'posts.jsonl'), JSON.stringify(logEntry) + '\n');

    // If scheduled, save to queue
    if (scheduleTime) {
      const queueFile = path.join(ROOT, 'queue.json');
      let queue = [];
      try { if (fs.existsSync(queueFile)) queue = JSON.parse(fs.readFileSync(queueFile)); } catch(e) {}
      queue.push({ platforms, caption, contentPath, sessionName, product, scheduleTime, createdAt: new Date().toISOString() });
      fs.writeFileSync(queueFile, JSON.stringify(queue, null, 2));
      return res.json({ success: true, message: `📅 Scheduled for ${scheduleTime}`, queue_id: queue.length - 1 });
    }

    // Execute now
    res.json({ 
      success: true, 
      message: `🚀 Posting to ${platforms.length} platform(s)...`,
      platforms,
    });

    // Fire and forget (non-blocking)
    setImmediate(async () => {
      try {
        const result = await Engine.post({ platforms, contentPath, caption, product, sessionName });
        console.log('✅ Post complete:', JSON.stringify(result.stats));
      } catch(e) {
        console.error('❌ Post error:', e.message);
      } finally {
        // Cleanup uploaded files after 5 min
        setTimeout(() => {
          files.forEach(f => { try { fs.unlinkSync(f.path); } catch(e) {} });
        }, 300000);
      }
    });

  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══ Post from URL ═══
app.post('/from-url', express.json(), async (req, res) => {
  try {
    const { platforms, video_path, caption, product, account } = req.body;
    const result = await Engine.post({
      platforms: platforms || ['tiktok'],
      contentPath: video_path,
      caption: caption || '',
      product,
      sessionName: account || 'default',
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═══ Login ═══
app.post('/login', express.json(), async (req, res) => {
  const { platform, name } = req.body;
  if (!platform) return res.status(400).json({ error: 'platform required' });

  try {
    const adapter = Engine.getAdapter(platform);
    res.json({
      message: `🔐 Login to ${platform}`,
      instructions: [
        `Run on server: node ${ROOT}/cli.js login --platform ${platform} --name ${name || 'default'}`,
        `Login URL: ${adapter.loginUrl}`,
      ],
    });
  } catch(e) {
    res.status(400).json({ error: e.message });
  }
});

// ═══ Queue ═══
app.get('/queue', (req, res) => {
  const qf = path.join(ROOT, 'queue.json');
  try {
    if (fs.existsSync(qf)) {
      const content = fs.readFileSync(qf, 'utf-8');
      if (content.trim()) {
        return res.json({ queue: JSON.parse(content) });
      }
    }
  } catch(e) {
    console.error('Error reading queue file:', e);
  }
  res.json({ queue: [] });
});

// ═══ Logs ═══
app.get('/logs', (req, res) => {
  const lf = path.join(LOG_DIR, 'posts.jsonl');
  if (!fs.existsSync(lf)) return res.json({ posts: [] });
  try {
    const lines = fs.readFileSync(lf, 'utf-8').trim().split('\n').reverse().slice(0, 100);
    const posts = lines.map(l => { try { return JSON.parse(l); } catch(e) { return null; } }).filter(Boolean);
    res.json({ posts });
  } catch(e) {
    console.error('Error reading logs:', e);
    res.json({ posts: [] });
  }
});

// ═══ CLI tool ═══
const CLI_PATH = path.join(ROOT, 'cli.js');

// ═══ Dashboard ═══
function renderPlatformButtons(platforms) {
  const social = platforms.filter(p => p.type === 'social');
  const commerce = platforms.filter(p => p.type === 'commerce');

  function btnHTML(list) {
    return list.map(p => {
      const name = p.name.charAt(0).toUpperCase() + p.name.slice(1);
      return '<div class="platform-btn mb-1" data-platform="' + p.name + '" onclick="togglePlatform(\'' + p.name + '\', this)">' +
        '<span>' + p.icon + '</span>' +
        '<span style="flex:1;font-size:13px;font-weight:500">' + name + '</span>' +
        '<div class="w-4 h-4 rounded border border-white/20 flex items-center justify-center" id="chk-' + p.name + '">' +
        '<svg class="hidden w-3 h-3 text-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">' +
        '<path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"/></svg></div></div>';
    }).join('');
  }

  return (social.length ? '<div class="mb-4"><p class="text-xs text-white/30 mb-2 uppercase tracking-wider">Social</p>' + btnHTML(social) + '</div>' : '') +
    (commerce.length ? '<div><p class="text-xs text-white/30 mb-2 uppercase tracking-wider">E-Commerce</p>' + btnHTML(commerce) + '</div>' : '');
}

app.get('/', (req, res) => {
  const platforms = Engine.listAdapters();
  const social = platforms.filter(p => p.type === 'social');
  const commerce = platforms.filter(p => p.type === 'commerce');
  const platformBtns = renderPlatformButtons(platforms);

  res.send(`<!DOCTYPE html>
<html lang="th">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Social Commerce Poster</title>
<script src="https://cdn.tailwindcss.com"></script>
<script>tailwind.config={theme:{extend:{colors:{accent:'#ff0050'}}}}</script>
<style>
  body { font-family: 'Inter', -apple-system, sans-serif; background: #0a0a0a; color: #eee; }
  .glass { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.06); backdrop-filter: blur(12px); }
  .card { @apply glass rounded-2xl p-6; }
  .btn { @apply px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200 inline-flex items-center gap-2; }
  .btn-primary { @apply bg-accent text-white hover:brightness-110; }
  .btn-ghost { @apply bg-white/5 text-white hover:bg-white/10; }
  input, textarea, select { @apply bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm text-white w-full; outline: none; }
  input:focus, textarea:focus, select:focus { @apply border-accent/50 ring-1 ring-accent/20; }
  .platform-btn { @apply flex items-center gap-3 px-4 py-3 rounded-xl cursor-pointer transition-all border border-white/5; }
  .platform-btn:hover { @apply border-white/20 bg-white/5; }
  .platform-btn.active { @apply border-accent/50 bg-accent/10; }
  ::-webkit-scrollbar { width: 6px; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb { background: #333; border-radius: 3px; }
</style>
</head>
<body class="min-h-screen">
<div class="max-w-6xl mx-auto p-6">
  <!-- Header -->
  <div class="flex items-center justify-between mb-8">
    <div>
      <h1 class="text-2xl font-bold text-white">🚀 Social Commerce Poster</h1>
      <p class="text-sm mt-1 text-white/40">Post to all platforms at once. No API keys needed.</p>
    </div>
    <div class="flex gap-3">
      <span id="status-badge" class="text-xs bg-green-500/20 text-green-400 px-3 py-1.5 rounded-full font-medium">● Online</span>
    </div>
  </div>

  <!-- Stats -->
  <div class="grid grid-cols-4 gap-4 mb-8">
    <div class="card"><div class="text-3xl font-bold text-white" id="stat-platforms">${platforms.length}</div><div class="text-xs text-white/40 mt-1">Platforms</div></div>
    <div class="card"><div class="text-3xl font-bold text-white" id="stat-social">${social.length}</div><div class="text-xs text-white/40 mt-1">Social</div></div>
    <div class="card"><div class="text-3xl font-bold text-white" id="stat-commerce">${commerce.length}</div><div class="text-xs text-white/40 mt-1">Commerce</div></div>
    <div class="card"><div class="text-3xl font-bold text-white" id="stat-today">0</div><div class="text-xs text-white/40 mt-1">Posted Today</div></div>
  </div>

  <!-- Main Form -->
  <div class="grid grid-cols-3 gap-6">
    <!-- Left: Platform Selection -->
    <div class="col-span-1">
      <div class="card">
        <h2 class="text-sm font-semibold text-white/80 mb-4">📍 Platform(s)</h2>

        ${platformBtns}
      </div>
    </div>

    <!-- Right: Content Form -->
    <div class="col-span-2">
      <div class="card mb-4">
        <h2 class="text-sm font-semibold text-white/80 mb-4">📝 Content</h2>

        <!-- Tabs -->
        <div class="flex gap-1 mb-4 bg-white/5 rounded-xl p-1">
          <button class="flex-1 py-2 text-sm font-medium rounded-lg bg-accent text-white" onclick="switchTab('social', this)">📹 Social Post</button>
          <button class="flex-1 py-2 text-sm font-medium text-white/60 hover:text-white rounded-lg" onclick="switchTab('product', this)">📦 Product Listing</button>
        </div>

        <!-- Social Tab -->
        <div id="tab-social">
          <div class="mb-4">
            <div class="border-2 border-dashed border-white/10 rounded-2xl p-8 text-center cursor-pointer hover:border-accent/40 transition-all"
                 onclick="document.getElementById('media-input').click()" id="drop-zone">
              <div class="text-3xl mb-2">📤</div>
              <p class="text-sm text-white/60">Drop video/image or click to upload</p>
              <p class="text-xs text-white/20 mt-1">MP4, MOV, JPG, PNG — max 500MB</p>
              <input type="file" id="media-input" accept="video/*,image/*" class="hidden" onchange="handleMedia(this)">
            </div>
            <div id="file-info" class="hidden mt-2 text-xs text-white/40"></div>
          </div>

          <div class="mb-4">
            <label class="text-xs text-white/40 mb-1.5 block">Caption / Description</label>
            <textarea id="caption" rows="3" placeholder="เขียน caption ที่นี่... #hashtags"></textarea>
          </div>

          <div class="grid grid-cols-3 gap-3 mb-4">
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Account</label>
              <select id="account"><option value="default">default</option></select>
            </div>
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Schedule</label>
              <input type="datetime-local" id="schedule-time">
            </div>
            <div class="flex items-end">
              <p class="text-xs text-white/20">Leave empty = post now</p>
            </div>
          </div>
        </div>

        <!-- Product Tab -->
        <div id="tab-product" class="hidden">
          <div class="grid grid-cols-2 gap-3 mb-4">
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Product Name</label>
              <input id="prod-name" placeholder="ชื่อสินค้า">
            </div>
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Price (THB)</label>
              <input id="prod-price" type="number" placeholder="299">
            </div>
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Stock</label>
              <input id="prod-stock" type="number" placeholder="100" value="10">
            </div>
            <div>
              <label class="text-xs text-white/40 mb-1.5 block">Category</label>
              <select id="prod-category"><option value="">General</option></select>
            </div>
          </div>
          <div class="mb-4">
            <label class="text-xs text-white/40 mb-1.5 block">Description</label>
            <textarea id="prod-desc" rows="3" placeholder="คำอธิบายสินค้า..."></textarea>
          </div>
          <div class="mb-4">
            <label class="text-xs text-white/40 mb-1.5 block">Product Images</label>
            <input type="file" id="prod-images" accept="image/*" multiple onchange="handleProdImages(this)">
            <div id="prod-img-info" class="mt-1 text-xs text-white/30"></div>
          </div>
        </div>

        <button class="btn btn-primary w-full justify-center text-base py-3" onclick="postToAll()">
          🚀 Post to All Selected Platforms
        </button>
        <div id="post-status" class="mt-3 text-sm text-center"></div>
      </div>

      <!-- Recent Logs -->
      <div class="card">
        <div class="flex justify-between items-center mb-4">
          <h2 class="text-sm font-semibold text-white/80">📋 Recent Posts</h2>
          <button class="text-xs text-white/30 hover:text-white" onclick="loadLogs()">🔄</button>
        </div>
        <div id="log-list" class="space-y-2 max-h-60 overflow-y-auto">
          <div class="text-xs text-white/20 text-center py-8">Loading...</div>
        </div>
      </div>
    </div>
  </div>
</div>

<script>
// ─── State ───
const selected = new Set();
let mediaFile = null;
let prodImageFiles = [];

function togglePlatform(name, el) {
  if (selected.has(name)) {
    selected.delete(name);
    el.classList.remove('active');
    document.getElementById('chk-' + name).querySelector('svg').classList.add('hidden');
  } else {
    selected.add(name);
    el.classList.add('active');
    document.getElementById('chk-' + name).querySelector('svg').classList.remove('hidden');
  }
}

function switchTab(tab, btn) {
  document.querySelectorAll('[id^="tab-"]').forEach(t => t.classList.add('hidden'));
  document.querySelectorAll('#tab-social + div button').forEach(b => {
    b.classList.remove('bg-accent', 'text-white');
    b.classList.add('text-white/60');
  });
  btn.classList.add('bg-accent', 'text-white');
  btn.classList.remove('text-white/60');
  document.getElementById('tab-' + tab).classList.remove('hidden');
}

function handleMedia(input) {
  if (input.files.length > 0) {
    mediaFile = input.files[0];
    document.getElementById('file-info').textContent = \`📎 \${mediaFile.name} (\${(mediaFile.size/1024/1024).toFixed(1)} MB)\`;
    document.getElementById('file-info').classList.remove('hidden');
    document.getElementById('drop-zone').querySelector('p').textContent = '✅ ' + mediaFile.name;
  }
}

function handleProdImages(input) {
  prodImageFiles = Array.from(input.files);
  document.getElementById('prod-img-info').textContent = \`\${prodImageFiles.length} image(s) selected\`;
}

async function postToAll() {
  if (selected.size === 0) { setStatus('❌ Select at least one platform', 'text-red-400'); return; }

  const tab = document.querySelector('#tab-social').classList.contains('hidden') ? 'product' : 'social';
  setStatus('⏳ Posting...', 'text-yellow-400');

  const form = new FormData();
  form.append('platforms', JSON.stringify(Array.from(selected)));

  if (tab === 'social') {
    if (mediaFile) form.append('media', mediaFile);
    form.append('caption', document.getElementById('caption').value);
  } else {
    const product = {
      name: document.getElementById('prod-name').value,
      price: parseFloat(document.getElementById('prod-price').value) || 0,
      stock: parseInt(document.getElementById('prod-stock').value) || 1,
      description: document.getElementById('prod-desc').value,
    };
    form.append('product', JSON.stringify(product));
    prodImageFiles.forEach(f => form.append('images', f));
  }

  form.append('account', document.getElementById('account').value);

  const schedule = document.getElementById('schedule-time').value;
  if (schedule) form.append('schedule_time', new Date(schedule).toISOString());

  try {
    const resp = await fetch('/post', { method: 'POST', body: form });
    const data = await resp.json();
    setStatus(data.message, data.success ? 'text-green-400' : 'text-red-400');
    setTimeout(loadLogs, 2000);
  } catch(e) {
    setStatus('❌ ' + e.message, 'text-red-400');
  }
}

function setStatus(msg, cls) {
  const el = document.getElementById('post-status');
  el.textContent = msg;
  el.className = 'mt-3 text-sm text-center ' + (cls || '');
}

async function loadLogs() {
  try {
    const resp = await fetch('/logs');
    const data = await resp.json();
    const list = document.getElementById('log-list');

    if (data.posts.length === 0) {
      list.innerHTML = '<div class="text-xs text-white/20 text-center py-8">No posts yet</div>';
      document.getElementById('stat-today').textContent = '0';
      return;
    }

    const today = new Date().toISOString().split('T')[0];
    const todayCount = data.posts.filter(p => p.time?.startsWith(today)).length;
    document.getElementById('stat-today').textContent = todayCount;

    list.innerHTML = data.posts.slice(0, 30).map(p =>
      \`<div class="flex items-center gap-3 text-xs py-1.5">
        <span class="text-white/30">\${new Date(p.time).toLocaleTimeString('th-TH', {hour:'2-digit',minute:'2-digit'})}</span>
        <span class="flex gap-1">\${(p.platforms || []).map(pl => {
          const icons = {tiktok:'🎵',facebook:'📘',instagram:'📷',twitter:'🐦',shopee:'🛍️',lazada:'📦'};
          return icons[pl] || '🌐';
        }).join('')}</span>
        <span class="text-white/50 truncate flex-1">\${p.caption || '(no caption)'}</span>
      </div>\`
    ).join('');

  } catch(e) {
    console.log('Log load error:', e);
  }
}

// Init
loadLogs();
setInterval(loadLogs, 10000);
</script>
</body>
</html>`);
});

// ═══ Start ──
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════╗
║  🚀 Social Commerce Poster                       ║
║  Version 3.0 — Business OS Module                ║
╠══════════════════════════════════════════════════╣
║  Dashboard:  http://localhost:${PORT}             ║
║  API:        POST /post                           ║
║  Platforms:  ${Engine.listAdapters().length}                     ║
╚══════════════════════════════════════════════════╝
  `);
});
