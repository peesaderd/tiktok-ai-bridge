/**
 * TikTok Adapter — ใช้ Playwright จิ้ม upload.tiktok.com
 */
const SocialAdapter = require('./base');
const path = require('path');
const fs = require('fs');

// Reuse the existing poster engine
const posterPath = path.join(__dirname, '../../tiktok-auto-post/poster.js');
const { uploadVideo, doLogin, listSessions, loadSession } = require(posterPath);

class TikTokAdapter extends SocialAdapter {
  constructor() {
    super('tiktok');
    this.type = 'social';
    this.supportedContent = ['video'];
    this.loginUrl = 'https://www.tiktok.com';
    this.color = '#ff0050';
    this.icon = '🎵';
  }

  async post({ contentPath, caption = '', sessionName = 'default', headless = true }) {
    return await uploadVideo({
      videoPath: contentPath,
      caption,
      sessionName,
      headless,
    });
  }

  async login({ name = 'default' } = {}) {
    const session = loadSession(name);
    await doLogin({ name, cookies: session?.cookies || [] });
    return { success: true };
  }

  async checkSession(sessionName = 'default') {
    const sessions = listSessions();
    const s = sessions.find(x => x.name === sessionName);
    if (!s) return { valid: false, info: null };
    return { valid: s.age_hours < 720, info: s };
  }

  async getSessions() {
    return listSessions();
  }
}

module.exports = TikTokAdapter;
