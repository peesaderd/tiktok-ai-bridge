/**
 * Facebook Adapter — via facebook.com/upload or facebook.com/stories/create
 */
const SocialAdapter = require('./base');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const SESSIONS_DIR = path.join(__dirname, '../../sessions');

class FacebookAdapter extends SocialAdapter {
  constructor() {
    super('facebook');
    this.type = 'social';
    this.supportedContent = ['video', 'image', 'text'];
    this.loginUrl = 'https://www.facebook.com';
    this.color = '#1877f2';
    this.icon = '📘';
  }

  _sessionFile(name) {
    return path.join(SESSIONS_DIR, `facebook_${name}.json`);
  }

  _loadSession(name) {
    try {
      const f = this._sessionFile(name);
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf-8'));
    } catch(e) {}
    return null;
  }

  _saveSession(cookies, name) {
    const data = {
      name,
      saved_at: new Date().toISOString(),
      cookies,
    };
    fs.writeFileSync(this._sessionFile(name), JSON.stringify(data, null, 2));
  }

  async post({ contentPath, caption = '', sessionName = 'default', headless = true }) {
    const session = this._loadSession(sessionName);
    if (!session) return { success: false, error: 'No session' };

    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        locale: 'en-US',
      });
      await context.addCookies(session.cookies);

      const page = await context.newPage();

      if (contentPath) {
        // Use Creator Studio
        await page.goto('https://www.facebook.com/creatorstudio/', { waitUntil: 'networkidle', timeout: 30000 });
        
        // Check login
        if (page.url().includes('login')) {
          return { success: false, error: 'FB Session expired' };
        }

        await page.waitForTimeout(3000);

        // Click "Create Post" button
        const createBtn = await page.$('button:has-text("Create"), [aria-label="Create"], a:has-text("Create")');
        if (createBtn) await createBtn.click();
        await page.waitForTimeout(2000);

        // Upload video
        const fileInput = await page.$('input[type="file"]');
        if (fileInput) {
          await fileInput.setInputFiles(path.resolve(contentPath));
          await page.waitForTimeout(5000); // Wait for upload
        }

        // Caption
        if (caption) {
          const textArea = await page.$('[contenteditable="true"], textarea, [aria-label*="Write"], [aria-label*="Say"]');
          if (textArea) {
            await textArea.click();
            await textArea.fill(caption);
          }
        }

        await page.waitForTimeout(2000);

        // Post
        const postBtn = await page.$('button:has-text("Post"), button:has-text("Publish"), [aria-label="Post"]');
        if (postBtn) {
          await postBtn.click();
          await page.waitForTimeout(3000);
          return { success: true, url: page.url() };
        }
      }

      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async login({ name = 'default', headless = false } = {}) {
    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await page.goto('https://www.facebook.com', { waitUntil: 'networkidle' });

      console.log(`\n📘 Facebook login for "${name}"`);
      console.log('Login in the browser, then press ENTER here');
      await new Promise(r => process.stdin.once('data', () => r()));

      const cookies = await context.cookies();
      this._saveSession(cookies, name);
      console.log(`✅ Facebook session "${name}" saved`);
      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async checkSession(sessionName = 'default') {
    const session = this._loadSession(sessionName);
    if (!session) return { valid: false };
    const age = (Date.now() - new Date(session.saved_at).getTime());
    return { valid: age < 30 * 24 * 60 * 60 * 1000, age_hours: Math.round(age / 3600000) };
  }

  getSessions() {
    try {
      return fs.readdirSync(SESSIONS_DIR)
        .filter(f => f.startsWith('facebook_'))
        .map(f => {
          const data = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f)));
          const age = (Date.now() - new Date(data.saved_at).getTime()) / 3600000;
          return { name: data.name, cookies: data.cookies?.length || 0, age_hours: Math.round(age * 10) / 10 };
        });
    } catch(e) { return []; }
  }
}

module.exports = FacebookAdapter;
