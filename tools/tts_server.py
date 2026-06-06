"""
TTS Helper — generates audio from text using gTTS or edge-tts
Usage: python3 tts_helper.py "ข้อความที่จะพูด" [--voice th-TH]

Returns: path to generated WAV file (written to /tmp/)
"""
import os, sys, argparse, tempfile, json

parser = argparse.ArgumentParser()
parser.add_argument("text", help="Text to speak")
parser.add_argument("--voice", default="th-TH")
parser.add_argument("--lang", default="th")
parser.add_argument("--output-format", choices=["wav", "mp3"], default="mp3")
args = parser.parse_args()

text = args.text
out_path = f"/tmp/tts_{abs(hash(text)) % 1000000}.{args.output_format}"

# Try edge-tts first (better quality Thai)
try:
    import edge_tts
    import asyncio
    async def synth():
        communicate = edge_tts.Communicate(text, voice="th-TH" if args.lang == "th" else args.voice)
        await communicate.save(out_path)
        return out_path
    result = asyncio.run(synth())
    print(json.dumps({"status": "ok", "path": result, "engine": "edge-tts"}))
    sys.exit(0)
except Exception as e:
    pass

# Fallback to gTTS
try:
    from gtts import gTTS
    tts = gTTS(text=text, lang=args.lang, slow=False)
    tts.save(out_path)
    print(json.dumps({"status": "ok", "path": out_path, "engine": "gtts"}))
    sys.exit(0)
except Exception as e:
    print(json.dumps({"status": "error", "error": str(e)}))
    sys.exit(1)
