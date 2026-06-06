#!/usr/bin/env python3
"""
🎬 Video Factory — Assemble silent video + AI voiceover + subtitles
Pipeline: silent video → mix TTS audio → optional subtitles → social post

Usage:
  python3 video_factory.py --video silent.mp4 --script "สวัสดีครับ" [--lang th] [--post]
  python3 video_factory.py --rag "สร้างสคริปต์สอนภาษาไทย" --duration 30
  python3 video_factory.py --batch ./scripts.json
"""

import os, sys, json, subprocess, tempfile, argparse, time
from pathlib import Path

ROOT = Path(__file__).parent
TTS_SERVER = "http://localhost:8765"  # Tools TTS server
RAG_API = "http://localhost:8188/ask"
SOCIAL_API = "http://localhost:8194/post"

# ──────────────── TTS ────────────────

def generate_tts(text, lang="th", output_path=None):
    """Generate TTS audio from text using edge-tts or gTTS"""
    if output_path is None:
        output_path = tempfile.mktemp(suffix='.mp3')
    
    # Try edge-tts first (better quality Thai)
    try:
        import edge_tts
        voice = "th-TH-PremwadeeNeural" if lang == "th" else "en-US-JennyNeural"
        print(f"  🎤 edge-tts ({voice})...")
        subprocess.run([
            sys.executable, "-m", "edge_tts",
            "--voice", voice,
            "--text", text,
            "--write-media", output_path,
        ], check=True, capture_output=True, timeout=60)
        if os.path.getsize(output_path) > 1000:
            return output_path
    except Exception as e:
        print(f"  ⚠️ edge-tts failed: {e}")
    
    # Fallback to gTTS
    try:
        from gtts import gTTS
        print(f"  🎤 gTTS ({lang})...")
        tts = gTTS(text=text, lang=lang, slow=False)
        tts.save(output_path)
        if os.path.getsize(output_path) > 1000:
            return output_path
    except Exception as e:
        print(f"  ❌ gTTS failed: {e}")
    
    return None

# ──────────────── RAG Script Generation ────────────────

def generate_script(query, duration=30, language="th"):
    """Generate a script from RAG API"""
    import urllib.request
    import urllib.parse
    
    payload = json.dumps({
        "query": query,
        "language": language,
        "top_k": 5,
    }).encode()
    
    req = urllib.request.Request(RAG_API, data=payload, 
        headers={'Content-Type': 'application/json'},
        method='POST')
    
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read())
            return data.get('answer', '')
    except Exception as e:
        print(f"  ❌ RAG error: {e}")
        return None

# ──────────────── FFmpeg Assembly ────────────────

def assemble_video(silent_video, audio_path, output_path=None, 
                   add_subtitles=False, subtitle_text=None, lang="th"):
    """Combine silent video + audio, optionally add subtitles"""
    if output_path is None:
        output_path = tempfile.mktemp(suffix='.mp4')
    
    silent = Path(silent_video)
    if not silent.exists():
        print(f"  ❌ Video not found: {silent_video}")
        return None
    
    print(f"  🎬 Assembling: {silent.name} + audio → {Path(output_path).name}")
    
    # Detect video duration
    probe = subprocess.run([
        'ffprobe', '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', str(silent)
    ], capture_output=True, text=True, timeout=10)
    video_dur = float(probe.stdout.strip() or 0)
    
    # Detect audio duration
    probe_a = subprocess.run([
        'ffprobe', '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', audio_path
    ], capture_output=True, text=True, timeout=10)
    audio_dur = float(probe_a.stdout.strip() or 0)
    
    print(f"  ⏱  Video: {video_dur:.1f}s, Audio: {audio_dur:.1f}s")
    
    # Build FFmpeg filter
    if add_subtitles and subtitle_text:
        # Create SRT subtitles
        srt_path = tempfile.mktemp(suffix='.srt')
        with open(srt_path, 'w') as f:
            f.write(f"""1
00:00:00,000 --> 00:00:{int(audio_dur):02d},000
{subtitle_text}
""")
        
        cmd = [
            'ffmpeg', '-y',
            '-i', str(silent),
            '-i', audio_path,
            '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
            '-c:a', 'aac', '-b:a', '128k',
            '-vf', f"subtitles={srt_path}:fontsdir=/usr/share/fonts",
            '-shortest',
            '-movflags', '+faststart',
            str(output_path)
        ]
    else:
        # Simple audio overlay
        cmd = [
            'ffmpeg', '-y',
            '-i', str(silent),
            '-i', audio_path,
            '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
            '-c:a', 'aac', '-b:a', '128k',
            '-shortest',
            '-movflags', '+faststart',
            str(output_path)
        ]
    
    print(f"  ⚙️  FFmpeg processing...")
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    
    if result.returncode != 0:
        print(f"  ❌ FFmpeg error: {result.stderr[-200:]}")
        return None
    
    size_mb = os.path.getsize(output_path) / 1024 / 1024
    print(f"  ✅ Output: {output_path} ({size_mb:.1f} MB)")
    return output_path

# ──────────────── Post to Social ────────────────

def post_video(video_path, caption="", platforms=None):
    """Post assembled video to social platforms via social-poster API"""
    if platforms is None:
        platforms = ["tiktok"]
    
    import urllib.request
    
    # Read file and create multipart
    import http.client
    import mimetypes
    from email.message import EmailMessage
    
    print(f"  📤 Posting to {len(platforms)} platform(s)...")
    
    # Use curl for multipart upload
    platforms_json = json.dumps(platforms)
    cmd = [
        'curl', '-s', '-X', 'POST', SOCIAL_API,
        '-F', f"platforms={platforms_json}",
        '-F', f"media=@{video_path}",
        '-F', f"caption={caption}",
    ]
    
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    try:
        data = json.loads(result.stdout)
        if data.get('success'):
            print(f"  ✅ Posted! {data.get('message', '')}")
        else:
            print(f"  ⚠️  Post queued: {data.get('message', '')}")
    except:
        print(f"  📤 Post initiated (async)")
    
    return True

# ──────────────── Batch Processing ────────────────

def batch_process(batch_file):
    """Process multiple videos from a JSON file"""
    with open(batch_file) as f:
        jobs = json.load(f)
    
    print(f"\n📦 Batch: {len(jobs)} jobs\n")
    
    results = []
    for i, job in enumerate(jobs):
        print(f"─── [{i+1}/{len(jobs)}] {job.get('name', 'unnamed')} ───")
        
        # Generate or use provided script
        script = job.get('script')
        if not script and job.get('rag_query'):
            print(f"  🤖 Generating script from RAG...")
            script = generate_script(job['rag_query'], job.get('duration', 30))
        
        if not script:
            print(f"  ❌ No script")
            results.append({'name': job.get('name'), 'status': 'no script'})
            continue
        
        # Generate TTS
        audio = generate_tts(script, lang=job.get('lang', 'th'))
        if not audio:
            print(f"  ❌ TTS failed")
            results.append({'name': job.get('name'), 'status': 'tts failed'})
            continue
        
        # Assemble
        video = job.get('video')
        if not video:
            print(f"  ❌ No video source")
            results.append({'name': job.get('name'), 'status': 'no video'})
            continue
        
        output = assemble_video(
            video, audio,
            output_path=job.get('output', f"output_{i:03d}.mp4"),
            add_subtitles=job.get('subtitles', False),
            subtitle_text=script if job.get('subtitles') else None,
        )
        
        if not output:
            results.append({'name': job.get('name'), 'status': 'assembly failed'})
            continue
        
        # Post
        if job.get('post', False):
            post_video(output, caption=job.get('caption', script[:200]),
                      platforms=job.get('platforms', ['tiktok']))
        
        results.append({'name': job.get('name'), 'status': 'done', 'output': output})
        
        if i < len(jobs) - 1:
            time.sleep(2)
    
    print(f"\n📊 Results: {sum(1 for r in results if r['status']=='done')}/{len(jobs)} done\n")
    return results

# ──────────────── MAIN ────────────────

def main():
    parser = argparse.ArgumentParser(description='🎬 Video Factory')
    parser.add_argument('--video', help='Silent video file path')
    parser.add_argument('--script', help='Script text for TTS')
    parser.add_argument('--rag', help='Generate script from RAG query')
    parser.add_argument('--duration', type=int, default=30, help='Target video duration (s)')
    parser.add_argument('--lang', default='th', help='Language: th/en')
    parser.add_argument('--output', help='Output video path')
    parser.add_argument('--subtitles', action='store_true', help='Add subtitles')
    parser.add_argument('--post', action='store_true', help='Post to social after assembly')
    parser.add_argument('--platforms', default='tiktok', help='Platforms (comma sep)')
    parser.add_argument('--caption', help='Social media caption')
    parser.add_argument('--batch', help='Batch JSON file')
    parser.add_argument('--list-voices', action='store_true', help='List available TTS voices')
    
    args = parser.parse_args()
    
    if args.list_voices:
        print("\n🎤 Available edge-tts Thai voices:")
        try:
            import edge_tts
            import asyncio
            voices = asyncio.run(edge_tts.list_voices())
            th_voices = [v for v in voices if 'TH' in v['Name']]
            for v in th_voices:
                print(f"  {v['Name']} — {v['Locale']}")
        except:
            print("  th-TH-PremwadeeNeural (default)")
        return
    
    if args.batch:
        batch_process(args.batch)
        return
    
    if args.rag:
        print(f"🤖 Generating script: {args.rag}")
        script = generate_script(args.rag, args.duration, args.lang)
        if script:
            print(f"\n📝 Script:\n{script[:500]}")
        else:
            print("❌ Script generation failed")
        return
    
    if not args.video:
        parser.print_help()
        return
    
    # Get script
    script = args.script
    if args.rag and not script:
        print(f"🤖 Generating script...")
        script = generate_script(args.rag, args.duration, args.lang)
    
    if not script:
        script = input("📝 Enter script text: ").strip()
    
    print(f"\n🎬 Video Factory Pipeline")
    print("═══════════════════════════")
    print(f"  📹 Video: {args.video}")
    print(f"  📝 Script: {script[:80]}...")
    print(f"  🌐 Lang: {args.lang}")
    
    # Step 1: TTS
    print(f"\n[1/3] 🎤 Generating voiceover...")
    audio = generate_tts(script, args.lang)
    if not audio:
        print("❌ TTS failed")
        sys.exit(1)
    
    # Step 2: Assemble
    print(f"\n[2/3] 🎬 Assembling video...")
    output = assemble_video(
        args.video, audio,
        output_path=args.output,
        add_subtitles=args.subtitles,
        subtitle_text=script if args.subtitles else None,
    )
    if not output:
        print("❌ Assembly failed")
        sys.exit(1)
    
    # Step 3: Post
    if args.post:
        print(f"\n[3/3] 📤 Posting to {args.platforms}...")
        platforms = [p.strip() for p in args.platforms.split(',')]
        caption = args.caption or script[:200]
        post_video(output, caption=caption, platforms=platforms)
    
    print(f"\n✅ Done! Output: {output}")
    print(f"   Size: {os.path.getsize(output)/1024/1024:.1f} MB")

if __name__ == '__main__':
    main()
