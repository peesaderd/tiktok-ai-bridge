/**
 * Base Adapter Interface — ทุก platform ต้อง implement ตามนี้
 */
class SocialAdapter {
  constructor(name) {
    this.name = name;
    this.type = 'social';
    this.supportedContent = [];
    this.requiresSession = true;
    this.loginUrl = '';
    this.color = '#666';
    this.icon = '🌐';
  }

  async post(opts) {
    throw new Error(`[${this.name}] post() not implemented`);
  }

  async login(opts) {
    throw new Error(`[${this.name}] login() not implemented`);
  }

  async checkSession(sessionName) {
    throw new Error(`[${this.name}] checkSession() not implemented`);
  }

  getInfo() {
    return {
      name: this.name,
      icon: this.icon,
      color: this.color,
      type: this.type,
      loginUrl: this.loginUrl,
      supported: this.supportedContent,
    };
  }
}

module.exports = SocialAdapter;
