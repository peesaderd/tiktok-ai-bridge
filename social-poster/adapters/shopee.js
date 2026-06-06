/**
 * Shopee Adapter — via Shopee Seller Center
 * สำหรับลงสินค้าอัตโนมัติ
 */
const SocialAdapter = require('./base');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const SESSIONS_DIR = path.join(__dirname, '../../sessions');

class ShopeeAdapter extends SocialAdapter {
  constructor() {
    super('shopee');
    this.type = 'commerce';
    this.supportedContent = ['product'];
    this.loginUrl = 'https://seller.shopee.co.th';
    this.color = '#ee4d2d';
    this.icon = '🛍️';
  }

  _sessionFile(name) { return path.join(SESSIONS_DIR, `shopee_${name}.json`); }
  _loadSession(name) {
    try { const f=this._sessionFile(name); if(fs.existsSync(f)) return JSON.parse(fs.readFileSync(f)); } catch(e){} return null;
  }
  _saveSession(cookies, name) {
    fs.writeFileSync(this._sessionFile(name), JSON.stringify({name, saved_at:new Date().toISOString(), cookies},null,2));
  }

  async post({ product = {}, sessionName = 'default', headless = true }) {
    // product: { name, description, price, stock, images[], category, variation }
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

      await page.goto('https://seller.shopee.co.th/portal/product/create', { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(5000);

      if (product.name) {
        const nameInput = await page.$('input[placeholder*="ชื่อ"], input[name*="name"], [data-testid*="name"]');
        if (nameInput) await nameInput.fill(product.name);
      }

      if (product.price) {
        const priceInput = await page.$('input[placeholder*="ราคา"], input[name*="price"]');
        if (priceInput) await priceInput.fill(String(product.price));
      }

      if (product.stock) {
        const stockInput = await page.$('input[placeholder*="สต็อก"], input[name*="stock"], input[name*="quantity"]');
        if (stockInput) await stockInput.fill(String(product.stock));
      }

      if (product.images && product.images.length > 0) {
        const fileInput = await page.$('input[type="file"]');
        if (fileInput) {
          const imagePaths = product.images.map(p => path.resolve(p));
          await fileInput.setInputFiles(imagePaths.slice(0, 8));
          await page.waitForTimeout(5000);
        }
      }

      if (product.description) {
        const descArea = await page.$('[contenteditable="true"], textarea[placeholder*="คำอธิบาย"]');
        if (descArea) {
          await descArea.click();
          await descArea.fill(product.description);
        }
      }

      await page.waitForTimeout(2000);

      // Save/Publish
      const saveBtn = await page.$('button:has-text("บันทึก"), button:has-text("Save"), button:has-text("เผยแพร่"), button:has-text("Publish")');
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
      await page.goto('https://seller.shopee.co.th', { waitUntil: 'networkidle' });
      console.log(`\n🛍️ Shopee login for "${name}"`);
      console.log('Login with QR code or account, press ENTER when done');
      await new Promise(r => process.stdin.once('data', () => r()));
      const cookies = await context.cookies();
      this._saveSession(cookies, name);
      console.log(`✅ Shopee session "${name}" saved`);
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
    try { return fs.readdirSync(SESSIONS_DIR).filter(f=>f.startsWith('shopee_')).map(f=>{const d=JSON.parse(fs.readFileSync(path.join(SESSIONS_DIR,f)));return{name:d.name,cookies:d.cookies?.length||0,age_hours:Math.round((Date.now()-new Date(d.saved_at))/360000)/10};}); } catch(e) { return []; }
  }
}

module.exports = ShopeeAdapter;
