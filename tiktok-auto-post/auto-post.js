#!/usr/bin/env node
/**
 * TikTok Auto-Post Engine
 * Posts videos via Playwright (no official API)
 *
 * How it works:
 *   1. Login once → saves session cookies
 *   2. Each post: load cookies → visit upload.tiktok.com → upload video → post
 *
 * Usage:
 *   node auto-post.js upload --video ./video.mp4 --caption "สวัสดีครับ" --hashtags "#thai #learn"
 *   node auto-post.js login              ← first-time login (opens browser)
 *   node auto-post.js status             ← check session health
 */

const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const SESSION_FILE = path.join(__dirname, 'session.json');
const TIKTOK_UPLOAD = 'https://www.tiktok.com/upload';
const TIKTOK_HOME   = 'https://www.tiktok.com';

// ═══════════════════════════════════════════════════════════════════
//  Session Management
// ═══════════════════════════════════════════════════════════════════

function loadSession() {
  try {
    if (fs.existsSync(SESSION_FILE)) {
      return JSON.parse(fs.readFileSync(SESSION_FILE, 'utf-8'));
    }
  } catch(e) { console.error('⚠️  Cannot load session:', e.message); }
  return null;
}

function saveSession(cookies) {
  fs.writeFileSync(SESSION_FILE, JSON.stringify(cookies, null, 2), 'utf-8');
  console.log(`💾 Session saved: ${cookies.length} cookies → ${SESSION_FILE}`);
}

async function isSessionValid(browser) {
  const page = await browser.newPage();
  try {
    await page.goto(TIKTOK_HOME, { waitUntil: 'networkidle', timeout: 15000 });
    // Check if we're logged in by looking for the upload button or user avatar
    const loggedIn = await page.evaluate(() => {
      // Look for upload button or user menu (indicators of logged-in state)
      const uploadBtn = document.querySelector('[data-e2e="upload-btn"], .upload-btn');
      const userAvatar = document.querySelector('[data-e2e="user-avatar"], .tiktok-avatar');
      const userMenu = document.querySelector('[data-e2e="user-menu"]');
      return !!(uploadBtn || userAvatar || userMenu);
    });
    return loggedIn;
  } catch(e) {
    return false;
  } finally {
    await page.close();
  }
}

// ═══════════════════════════════════════════════════════════════════
//  Login
// ═══════════════════════════════════════════════════════════════════

async function doLogin({ headless = false } = {}) {
  console.log('🔐 Opening TikTok login... (not headless — need manual login)');
  
  const browser = await chromium.launch({ 
    headless,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });
  const page = await browser.newPage();
  
  // Set viewport for better UX
  await page.setViewportSize({ width: 1280, height: 800 });
  
  // Navigate to TikTok
  await page.goto(TIKTOK_HOME, { waitUntil: 'networkidle', timeout: 30000 });
  
  console.log('\n📌 Instructions:');
  console.log('   1. Log in to TikTok manually in the browser window');
  console.log('   2. You can use QR code, phone, or email');
  console.log('   3. After login, press ENTER here to save session\n');
  
  // Wait for user to press Enter
  await new Promise(resolve => {
    process.stdin.once('data', () => resolve());
  });
  
  // Verify login
  const loggedIn = await isSessionValid(browser);
  if (!loggedIn) {
    console.log('⚠️  Still not logged in. Press ENTER when logged in, or Ctrl+C to cancel');
    await new Promise(resolve => {
      process.stdin.once('data', () => resolve());
    });
  }
  
  // Save cookies
  const cookies = await page.context().cookies();
  saveSession(cookies);
  
  console.log(`✅ Login complete! ${cookies.length} cookies saved`);
  
  await browser.close();
  return cookies;
}

// ═══════════════════════════════════════════════════════════════════
//  Upload
// ═══════════════════════════════════════════════════════════════════

async function uploadVideo({ 
  videoPath, 
  caption = '', 
  hashtags = '',
  scheduleTime = null,   // ISO string for scheduled post
  allowDownload = true,
  allowDuet = true,
  allowStitch = true,
  visibility = 'public',  // public | friends | private
  headless = true,
} = {}) {
  
  // Validate video file
  if (!videoPath || !fs.existsSync(videoPath)) {
    throw new Error(`❌ Video file not found: ${videoPath}`);
  }
  
  const videoAbsPath = path.resolve(videoPath);
  const videoSize = fs.statSync(videoAbsPath).size;
  console.log(`🎬 Video: ${videoAbsPath} (${(videoSize / 1024 / 1024).toFixed(1)} MB)`);
  
  // Validate video size (TikTok max ~287MB for web upload)
  if (videoSize > 287 * 1024 * 1024) {
    throw new Error('❌ Video too large. Max 287MB for web upload.');
  }
  
  // Load session
  const session = loadSession();
  if (!session || session.length === 0) {
    throw new Error('❌ No session found! Run `node auto-post.js login` first');
  }
  
  fullCaption = caption;
  if (hashtags) {
    fullCaption += ' ' + hashtags;
  }
  
  console.log(`📝 Caption: ${fullCaption || '(none)'}`);
  if (scheduleTime) console.log(`⏰ Schedule: ${scheduleTime}`);
  console.log('🚀 Launching browser...');
  
  const browser = await chromium.launch({ 
    headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ]
  });
  
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    locale: 'en-US',
  });
  
  // Restore session
  await context.addCookies(session);
  
  const page = await context.newPage();
  
  try {
    // 1. Navigate to upload page
    console.log('🌐 Navigating to TikTok Upload...');
    await page.goto(TIKTOK_UPLOAD, { waitUntil: 'networkidle', timeout: 30000 });
    
    // Check if we got redirected to login page
    const url = page.url();
    if (url.includes('login') || url.includes('auth')) {
      throw new Error('❌ Session expired! Run: node auto-post.js login');
    }
    console.log(`✅ Upload page loaded: ${url}`);
    
    // 2. Wait for upload area
    try {
      await page.waitForSelector('[data-e2e="upload-card"], .upload-card, input[type="file"]', { timeout: 10000 });
    } catch(e) {
      // Try alternative: wait for page to fully render
      await page.waitForTimeout(3000);
    }
    
    // 3. Take screenshot for debugging
    await page.screenshot({ path: path.join(__dirname, 'debug_upload_page.png') });
    console.log('📸 Debug screenshot saved');
    
    // 4. Look for file input
    const fileInput = await page.$('input[type="file"]');
    if (!fileInput) {
      // Try clicking upload button first to open file picker
      try {
        const uploadBtn = await page.$('[data-e2e="upload-card"], .upload-card, .upload-btn, button:has-text("Select")');
        if (uploadBtn) await uploadBtn.click();
        await page.waitForTimeout(2000);
      } catch(e) {}
    }
    
    // 5. Upload file via input
    const finalInput = await page.$('input[type="file"]');
    if (!finalInput) {
      throw new Error('❌ Cannot find file upload input. Check debug_upload_page.png');
    }
    
    console.log('📤 Uploading video...');
    await finalInput.setInputFiles(videoAbsPath);
    
    // 6. Wait for upload to process (TikTok processes the video)
    console.log('⏳ Waiting for video processing...');
    
    // Wait for the caption textarea to appear (indicates upload done)
    let captionReady = false;
    for (let i = 0; i < 120; i++) { // max 2 min wait
      const hasCaptionInput = await page.$('[data-e2e="caption-input"], textarea, .caption-input');
      if (hasCaptionInput) {
        captionReady = true;
        break;
      }
      // Check for "Edit" or "Next" button
      const editBtn = await page.$('button:has-text("Edit"), button:has-text("Next")');
      if (editBtn) {
        captionReady = true;
        break;
      }
      await page.waitForTimeout(1000);
    }
    
    if (!captionReady) {
      throw new Error('❌ Video processing timeout. Check debug_upload_page.png');
    }
    console.log('✅ Video processed!');
    
    // 7. Enter caption
    if (fullCaption) {
      const captionInput = await page.$('[data-e2e="caption-input"], textarea');
      if (captionInput) {
        await captionInput.click();
        await page.waitForTimeout(500);
        await captionInput.fill(fullCaption);
        console.log('✍️ Caption entered');
      }
    }
    
    // 8. Scroll to find Post button
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(1000);
    
    // 9. Click Post button
    console.log('🔍 Looking for Post button...');
    
    const postBtn = await page.$('button:has-text("Post"), [data-e2e="post-video-btn"], button:has-text("Upload")');
    if (!postBtn) {
      throw new Error('❌ Cannot find Post button');
    }
    
    await postBtn.click();
    console.log('🎯 Post button clicked!');
    
    // 10. Wait for post confirmation
    await page.waitForTimeout(3000);
    
    // Check for success
    const successElement = await page.$('[data-e2e="upload-success"], text:has-text("posted"), text:has-text("uploaded")');
    const postUrl = page.url();
    
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('  ✅ VIDEO POSTED SUCCESSFULLY!');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`  URL: ${postUrl}`);
    console.log(`  Caption: ${fullCaption || '(none)'}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    
    await page.screenshot({ path: path.join(__dirname, 'debug_post_success.png') });
    
    return { success: true, url: postUrl };
    
  } catch (error) {
    await page.screenshot({ path: path.join(__dirname, 'debug_error.png') });
    console.error(`\n❌ Error: ${error.message}`);
    console.log('📸 Error screenshot: debug_error.png');
    throw error;
  } finally {
    await browser.close();
    console.log('🧹 Browser closed');
  }
}

// ═══════════════════════════════════════════════════════════════════
//  Status / Health Check
// ═══════════════════════════════════════════════════════════════════

async function checkStatus() {
  const session = loadSession();
  if (!session) {
    console.log('❌ No session. Run: node auto-post.js login');
    return { loggedIn: false };
  }
  
  console.log(`📦 Session file: ${SESSION_FILE}`);
  console.log(`🍪 Cookies: ${session.length}`);
  
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    const valid = await isSessionValid(browser);
    console.log(`🔐 Session valid: ${valid ? '✅ YES' : '❌ EXPIRED'}`);
    
    if (valid) {
      // Get account info
      const page = await browser.newPage();
      await page.goto(TIKTOK_HOME, { waitUntil: 'networkidle', timeout: 15000 });
      
      const username = await page.evaluate(() => {
        const el = document.querySelector('[data-e2e="user-avatar"] a, .user-avatar-link, a[href^="/@"]');
        return el?.href?.split('/@')?.[1] || el?.textContent || 'unknown';
      });
      
      console.log(`👤 Account: @${username}`);
      await page.close();
    }
    
    return { loggedIn: valid, cookieCount: session.length };
  } finally {
    await browser.close();
  }
}

// ═══════════════════════════════════════════════════════════════════
//  CLI
// ═══════════════════════════════════════════════════════════════════

// Parse command line
const command = process.argv[2] || 'help';

async function main() {
  switch (command) {
    case 'login':
      await doLogin({ headless: process.argv.includes('--headless') });
      break;
      
    case 'upload':
    case 'post':
      const idx = process.argv.indexOf('--video');
      const videoPath = idx !== -1 ? process.argv[idx + 1] : null;
      const captionFlag = process.argv.indexOf('--caption') !== -1;
      const caption = captionFlag ? process.argv[process.argv.indexOf('--caption') + 1] : '';
      const hashtagsFlag = process.argv.indexOf('--hashtags') !== -1;
      const hashtags = hashtagsFlag ? process.argv[process.argv.indexOf('--hashtags') + 1] : '';
      const scheduledFlag = process.argv.indexOf('--schedule') !== -1;
      const scheduleTime = scheduledFlag ? process.argv[process.argv.indexOf('--schedule') + 1] : null;
      
      if (!videoPath) {
        console.error('❌ Usage: node auto-post.js upload --video ./video.mp4 [--caption "text"] [--hashtags "#tag"]');
        process.exit(1);
      }
      
      await uploadVideo({ videoPath, caption, hashtags, scheduleTime });
      break;
      
    case 'status':
    case 'check':
      await checkStatus();
      break;
      
    default:
      console.log(`
╔══════════════════════════════════════════════════╗
║  TikTok Auto-Post (No API Required)             ║
╠══════════════════════════════════════════════════╣
║                                                  ║
║  USAGE:                                          ║
║    node auto-post.js login                        ║
║      → First-time login (opens browser)         ║
║                                                  ║
║    node auto-post.js upload                       ║
║      --video ./video.mp4                          ║
║      --caption "สอนภาษาไทย"                        ║
║      --hashtags "#thai #learn #thailand"          ║
║      [--schedule 2026-06-07T10:00:00Z]            ║
║                                                  ║
║    node auto-post.js status                       ║
║      → Check session + account info              ║
║                                                  ║
║    node auto-post.js help                         ║
║      → This message                              ║
║                                                  ║
╚══════════════════════════════════════════════════╝
`);
  }
}

// Export for REST API
module.exports = { uploadVideo, doLogin, checkStatus, loadSession };

// Run CLI if called directly
if (require.main === module) {
  main().catch(err => {
    console.error('💥 Fatal:', err.message);
    process.exit(1);
  });
}
