#!/usr/bin/env node
/**
 * Social Poster CLI — Multi-platform poster command line
 */
const Engine = require('./engine');

async function main() {
  const cmd = process.argv[2] || 'help';
  const g = f => { const i = process.argv.indexOf(f); return i !== -1 ? process.argv[i+1] : null; };

  switch (cmd) {
    case 'post': {
      const platforms = (g('--platforms') || 'tiktok').split(',');
      const video = g('--video') || g('--media');
      const caption = g('--caption') || '';
      const account = g('--account') || 'default';
      await Engine.post({ platforms, contentPath: video, caption, sessionName: account });
      break;
    }
    case 'login': {
      const platform = g('--platform') || 'tiktok';
      const name = g('--name') || 'default';
      await Engine.login(platform, { name });
      break;
    }
    case 'platforms': {
      console.log('\n📋 Available Platforms:');
      Engine.listAdapters().forEach(a => {
        console.log(`  ${a.icon} ${a.name.padEnd(15)} ${a.type.padEnd(10)} ${a.supportedContent.join(', ')}`);
      });
      console.log('');
      break;
    }
    case 'sessions': {
      Engine.listAdapters().forEach(a => {
        const sessions = Engine.getSessions(a.name);
        if (sessions.length > 0) {
          console.log(`\n${a.icon} ${a.name}:`);
          sessions.forEach(s => {
            console.log(`  ${s.name.padEnd(15)} ${s.cookies} cookies  ${s.age_hours}h`);
          });
        }
      });
      break;
    }
    default:
      console.log(`
╔════════════════════════════════════════╗
║  Social Poster CLI                     ║
╚════════════════════════════════════════╝

  Login:     node cli.js login --platform tiktok --name main
  Post:      node cli.js post --platforms tiktok,facebook --video ./vid.mp4 --caption "text"
  Platforms: node cli.js platforms
  Sessions:  node cli.js sessions
`);
  }
}

main().catch(e => { console.error('💥', e.message); process.exit(1); });
