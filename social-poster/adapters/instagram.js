/**
 * Instagram Adapter — via instagram.com
 */
const SocialAdapter = require('./base');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const SESSIONS_DIR = path.join(__dirname, '../../sessions');

class InstagramAdapter extends SocialAdapter {
  constructor() {
    super('instagram');
    this.type = 'social';
    this.supportedContent = ['video', 'image'];
    this.loginUrl = 'https://www.instagram.com';
    this.color = '#e4405f';
    this.icon = '📷';
  }

  _sessionFile(name) { return path.join(SESSIONS_DIR, `instagram_${name}.json`); }

  _loadSession(name) {
    try {
      const f = this._sessionFile(name);
      if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf-8'));
    } catch(e) {}
    return null;
  }

  _saveSession(cookies, name) {
    fs.writeFileSync(this._sessionFile(name), JSON.stringify({
      name, saved_at: new Date().toISOString(), cookies
    }, null, 2));
  }

  async post({ contentPath, caption = '', sessionName = 'default', headless = true }) {
    const session = this._loadSession(sessionName);
    if (!session) return { success: false, error: 'No session' };

    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({
        viewport: { width: 1366, height: 768 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      });
      await context.addCookies(session.cookies);

      const page = await context.newPage();

      // Go to Instagram
      await page.goto('https://www.instagram.com', { waitUntil: 'networkidle', timeout: 30000 });
      if (page.url().includes('login')) return { success: false, error: 'Session expired' };

      await page.waitForTimeout(2000);

      // Click create (+) button
      const createBtn = await page.$('[aria-label="New post"], svg[aria-label="New post"], a[href*="/create"]');
      if (createBtn) await createBtn.click();
      await page.waitForTimeout(2000);

      // File input
      const fileInput = await page.$('input[type="file"]');
      if (fileInput) {
        await fileInput.setInputFiles(path.resolve(contentPath));
        await page.waitForTimeout(3000);
      }

      // Click Next/Next
      for (let i = 0; i < 3; i++) {
        const nextBtn = await page.$('button:has-text("Next"), div[role="button"]:has-text("Next")');
        if (nextBtn) { await nextBtn.click(); await page.waitForTimeout(1000); }
      }

      // Caption
      if (caption) {
        const captionArea = await page.$('[aria-label*="Write"], textarea, [contenteditable="true"]');
        if (captionArea) {
          await captionArea.click();
          await captionArea.fill(caption);
        }
      }

      await page.waitForTimeout(1000);

      // Share
      const shareBtn = await page.$('button:has-text("Share")');
      if (shareBtn) { await shareBtn.click(); await page.waitForTimeout(5000); }

      return { success: true, url: page.url() };
    } finally {
      await browser.close();
    }
  }

  async login({ name = 'default', headless = false } = {}) {
    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      await page.goto('https://www.instagram.com', { waitUntil: 'networkidle' });
      console.log(`\n📷 Instagram login for "${name}"`);
      console.log('Login in the browser, then press ENTER');
      await new Promise(r => process.stdin.once('data', () => r()));
      const cookies = await context.cookies();
      this._saveSession(cookies, name);
      console.log(`✅ Instagram session "${name}" saved`);
      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async checkSession(sessionName = 'default') {
    const s = this._loadSession(sessionName);
    if (!s) return { valid: false };
    const age = Date.now() - new Date(s.saved_at).getTime();
    return { valid: age < 30 * 24 * 3600000, age_hours: Math.round(age / 360000) / 10 };
  }

  getSessions() {
    try {
      return fs.readdirSync(SESSIONS_DIR).filter(f => f.startsWith('instagram_')).map(f => {
        const d = JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR, f)));
        return { name: d.name, cookies: d.cookies?.length || 0, age_hours: Math.round((Date.now()-new Date(d.saved_at))/360000) / 10 };
      });
    } catch(e) { return []; }
  }
}

module.exports = InstagramAdapter;
