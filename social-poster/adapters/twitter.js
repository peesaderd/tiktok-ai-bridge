/**
 * Twitter/X Adapter — via x.com/compose/post
 */
const SocialAdapter = require('./base');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const SESSIONS_DIR = path.join(__dirname, '../../sessions');

class TwitterAdapter extends SocialAdapter {
  constructor() {
    super('twitter');
    this.type = 'social';
    this.supportedContent = ['video', 'image', 'text'];
    this.loginUrl = 'https://x.com';
    this.color = '#1da1f2';
    this.icon = '🐦';
  }

  _sessionFile(name) { return path.join(SESSIONS_DIR, `twitter_${name}.json`); }
  _loadSession(name) {
    try { const f=this._sessionFile(name); if(fs.existsSync(f)) return JSON.parse(fs.readFileSync(f)); } catch(e){} return null;
  }
  _saveSession(cookies, name) {
    fs.writeFileSync(this._sessionFile(name), JSON.stringify({name, saved_at:new Date().toISOString(), cookies},null,2));
  }

  async post({ contentPath, caption = '', sessionName = 'default', headless = true }) {
    const session = this._loadSession(sessionName);
    if (!session) return { success: false, error: 'No session' };

    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      });
      await context.addCookies(session.cookies);
      const page = await context.newPage();

      await page.goto('https://x.com/compose/post', { waitUntil: 'networkidle', timeout: 30000 });
      if (page.url().includes('login') || page.url().includes('i/flow')) return { success: false, error: 'Session expired' };

      await page.waitForTimeout(3000);

      // Caption
      if (caption) {
        const textBox = await page.$('[data-testid="tweetTextarea_0"], [role="textbox"]');
        if (textBox) { await textBox.click(); await textBox.fill(caption); }
      }

      // Media
      if (contentPath) {
        const fileInput = await page.$('input[type="file"]');
        if (fileInput) await fileInput.setInputFiles(path.resolve(contentPath));
        await page.waitForTimeout(3000);
      }

      // Post
      const postBtn = await page.$('[data-testid="tweetButton"], button:has-text("Post")');
      if (postBtn) { await postBtn.click(); await page.waitForTimeout(3000); }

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
      await page.goto('https://x.com', { waitUntil: 'networkidle' });
      console.log(`\n🐦 Twitter login for "${name}"`);
      console.log('Login in browser, press ENTER when done');
      await new Promise(r => process.stdin.once('data', () => r()));
      const cookies = await context.cookies();
      this._saveSession(cookies, name);
      console.log(`✅ Twitter session "${name}" saved`);
      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async checkSession(name = 'default') {
    const s = this._loadSession(name); if (!s) return { valid: false };
    const a = Date.now() - new Date(s.saved_at).getTime();
    return { valid: a < 30*24*3600000, age_hours: Math.round(a/360000)/10 };
  }

  getSessions() {
    try { return fs.readdirSync(SESSIONS_DIR).filter(f=>f.startsWith('twitter_')).map(f=>{const d=JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR,f)));return{name:d.name,cookies:d.cookies?.length||0,age_hours:Math.round((Date.now()-new Date(d.saved_at))/360000)/10};}); } catch(e) { return []; }
  }
}

module.exports = TwitterAdapter;
