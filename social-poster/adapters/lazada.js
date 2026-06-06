/**
 * Lazada Adapter — via Lazada Seller Center
 */
const SocialAdapter = require('./base');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const SESSIONS_DIR = path.join(__dirname, '../../sessions');

class LazadaAdapter extends SocialAdapter {
  constructor() {
    super('lazada');
    this.type = 'commerce';
    this.supportedContent = ['product'];
    this.loginUrl = 'https://sellercenter.lazada.co.th';
    this.color = '#0f146d';
    this.icon = '📦';
  }

  _sessionFile(name) { return path.join(SESSIONS_DIR, `lazada_${name}.json`); }
  _loadSession(name) {
    try { const f=this._sessionFile(name); if(fs.existsSync(f)) return JSON.parse(fs.readFileSync(f)); } catch(e){} return null;
  }
  _saveSession(cookies, name) {
    fs.writeFileSync(this._sessionFile(name), JSON.stringify({name, saved_at:new Date().toISOString(), cookies},null,2));
  }

  async post({ product = {}, sessionName = 'default', headless = true }) {
    const session = this._loadSession(sessionName);
    if (!session) return { success: false, error: 'No session' };

    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({
        viewport: { width: 1920, height: 1080 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        locale: 'th-TH',
      });
      await context.addCookies(session.cookies);
      const page = await context.newPage();

      await page.goto('https://sellercenter.lazada.co.th/apps/product/list/create', { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(5000);

      if (product.name) {
        const inp = await page.$('input[placeholder*="ชื่อ"], input[name*="name"]');
        if (inp) await inp.fill(product.name);
      }

      if (product.price) {
        const inp = await page.$('input[placeholder*="ราคา"], input[name*="price"]');
        if (inp) await inp.fill(String(product.price));
      }

      if (product.images) {
        const fi = await page.$('input[type="file"]');
        if (fi) { await fi.setInputFiles(product.images.map(p=>path.resolve(p)).slice(0,8)); await page.waitForTimeout(5000); }
      }

      const saveBtn = await page.$('button:has-text("Save"), button:has-text("บันทึก"), button:has-text("Publish")');
      if (saveBtn) { await saveBtn.click(); await page.waitForTimeout(5000); }

      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async login({ name = 'default', headless = false } = {}) {
    const browser = await chromium.launch({ headless, args: ['--no-sandbox'] });
    try {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'th-TH' });
      const page = await context.newPage();
      await page.goto('https://sellercenter.lazada.co.th', { waitUntil: 'networkidle' });
      console.log(`\n📦 Lazada login for "${name}"`);
      console.log('Login, press ENTER when done');
      await new Promise(r => process.stdin.once('data', () => r()));
      const cookies = await context.cookies();
      this._saveSession(cookies, name);
      console.log(`✅ Lazada session "${name}" saved`);
      return { success: true };
    } finally {
      await browser.close();
    }
  }

  async checkSession(name = 'default') {
    const s = this._loadSession(name); if (!s) return { valid: false };
    const a = Date.now() - new Date(s.saved_at).getTime();
    return { valid: a < 14*24*3600000, age_hours: Math.round(a/360000)/10 };
  }

  getSessions() {
    try { return fs.readdirSync(SESSIONS_DIR).filter(f=>f.startsWith('lazada_')).map(f=>{const d=JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR,f)));return{name:d.name,cookies:d.cookies?.length||0,age_hours:Math.round((Date.now()-new Date(d.saved_at))/360000)/10};}); } catch(e) { return []; }
  }
}

module.exports = LazadaAdapter;
