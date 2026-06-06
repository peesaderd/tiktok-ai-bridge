/**
 * Social Poster Engine — Router + Dispatcher
 */
const path = require('path');
const fs = require('fs');

// Auto-discover all adapters
const ADAPTERS_DIR = path.join(__dirname, 'adapters');
const adapters = {};

// Load all platform adapters
fs.readdirSync(ADAPTERS_DIR).forEach(f => {
  if (f === 'base.js') return;
  if (!f.endsWith('.js')) return;
  try {
    const AdapterClass = require(path.join(ADAPTERS_DIR, f));
    const instance = new AdapterClass();
    adapters[instance.name] = instance;
    console.log(`  📦 ${instance.icon} ${instance.name.padEnd(12)} (${instance.type})`);
  } catch(e) {
    console.error(`  ❌ Failed to load ${f}: ${e.message}`);
  }
});

const Engine = {
  /** List all registered adapters */
  listAdapters() {
    return Object.values(adapters).map(a => a.getInfo());
  },

  /** Get adapter by platform name */
  getAdapter(platform) {
    const a = adapters[platform];
    if (!a) throw new Error(`❌ Unknown platform: ${platform}. Available: ${Object.keys(adapters).join(', ')}`);
    return a;
  },

  /**
   * โพสต์ content ไปยัง platform ที่指定
   * @param {Object} opts
   * @param {string|string[]} opts.platforms - Platform(s) to post to
   * @param {string} [opts.contentPath] - Path to video/image file
   * @param {string} [opts.caption] - Caption/text
   * @param {Object} [opts.product] - Product data (Shopee/Lazada)
   * @param {string} [opts.sessionName] - Session name
   */
  async post(opts) {
    const { platforms, contentPath, caption, product, sessionName = 'default' } = opts;
    const targets = Array.isArray(platforms) ? platforms : [platforms];
    const results = {};

    console.log(`\n🚀 Social Poster — Posting to ${targets.length} platform(s)`);
    console.log('═══════════════════════════════════════\n');

    for (const platform of targets) {
      try {
        const adapter = this.getAdapter(platform);
        console.log(`📤 ${adapter.icon} ${adapter.name}...`);

        if (adapter.type === 'commerce' && product) {
          results[platform] = await adapter.post({ product, sessionName });
        } else {
          results[platform] = await adapter.post({ contentPath, caption, sessionName });
        }

        console.log(`   → ${results[platform].success ? '✅ Done' : '❌ ' + (results[platform].error || 'Failed')}`);
      } catch (e) {
        results[platform] = { success: false, error: e.message };
        console.log(`   → ❌ ${e.message}`);
      }

      // Delay between platforms
      if (targets.indexOf(platform) < targets.length - 1) {
        await new Promise(r => setTimeout(r, 3000));
      }
    }

    const stats = { total: targets.length, success: 0, failed: 0 };
    Object.values(results).forEach(r => r.success ? stats.success++ : stats.failed++);

    console.log(`\n📊 Results: ✅ ${stats.success} / ❌ ${stats.failed} / 📦 ${stats.total}`);
    
    return { results, stats };
  },

  /** Login to a platform */
  async login(platform, opts = {}) {
    const adapter = this.getAdapter(platform);
    return await adapter.login(opts);
  },

  /** Check session */
  async checkSession(platform, sessionName = 'default') {
    const adapter = this.getAdapter(platform);
    return await adapter.checkSession(sessionName);
  },

  /** Get sessions for a platform */
  getSessions(platform) {
    try {
      const adapter = this.getAdapter(platform);
      return adapter.getSessions ? adapter.getSessions() : [];
    } catch(e) { return []; }
  }
};

console.log(`\n📋 Available Platforms:`);
Object.values(adapters).forEach(a => {
  console.log(`  ${a.icon} ${a.name.padEnd(15)} ${a.type.padEnd(10)} ${a.supportedContent.join(', ')}`);
});
console.log('');

module.exports = Engine;
