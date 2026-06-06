#!/usr/bin/env python3
"""
Run aider-style code review using Mistral API directly
"""
import json, os, requests

MISTRAL_KEY = "6sifzrZW8lj4bpzYFqfnAjjfCQZmy8q1"
FILES_DIR = "/opt/tiktok-ai-bridge"

files_to_review = [
    "rag-api/main.py",
    "rag-api/rag_engine.py",
    "rag-api/auth.py",
    "rag-api/models.py",
    "social-poster/server.js",
    "social-poster/engine.js",
    "social-poster/cli.js",
    "social-poster/adapters/base.js",
    "social-poster/adapters/tiktok.js",
    "social-poster/adapters/facebook.js",
    "social-poster/adapters/instagram.js",
    "social-poster/adapters/twitter.js",
    "social-poster/adapters/shopee.js",
    "social-poster/adapters/lazada.js",
    "tiktok-auto-post/poster.js",
    "tiktok-auto-post/auto-post.js",
    "tiktok-auto-post/server.js",
    "tiktok-auto-post/server-v2.js",
    "tiktok-chat/listener.py",
    "tools/video_factory.py",
    "tools/live_simulator.py",
    "tools/obs_ws_server.py",
    "tools/tts_server.py",
    "tools/serve_overlay.py",
]

# Build the review payload
code_blocks = []
for rel_path in files_to_review:
    abs_path = os.path.join(FILES_DIR, rel_path)
    if not os.path.exists(abs_path):
        code_blocks.append(f"=== {rel_path} ===\n(FILE NOT FOUND)\n")
        continue
    with open(abs_path) as f:
        content = f.read()
    # Truncate very large files
    if len(content) > 8000:
        content = content[:8000] + "\n... (truncated, {})".format(len(content))
    code_blocks.append(f"=== {rel_path} ===\n{content}")

review_prompt = """You are a senior code reviewer. Review ALL the following code files for:
1. SECURITY: API key leaks, credential exposure, injection vulnerabilities, auth bypass, XSS, CSRF
2. ERROR HANDLING: Missing try/catch, unhandled exceptions, silent failures, missing validation
3. CODE QUALITY: Duplication, readability, anti-patterns, hardcoded values, missing abstractions
4. ARCHITECTURE: Tight coupling, separation of concerns, scalability bottlenecks, single responsibility violations
5. CRITICAL BUGS: Logic errors, race conditions, incorrect assumptions

For each issue found, include:
- FILE PATH and LINE NUMBER
- SEVERITY: CRITICAL / HIGH / MEDIUM / LOW
- DESCRIPTION
- RECOMMENDATION

Write a structured markdown report with sections for each severity level. If no issues found, say so.

CODE TO REVIEW:
""" + "\n\n".join(code_blocks)

# Truncate if too long for context window
max_chars = 60000
if len(review_prompt) > max_chars:
    review_prompt = review_prompt[:max_chars] + "\n\n... (rest of files truncated due to length)"

print(f"📤 Sending review request ({len(review_prompt)} chars)...")

resp = requests.post(
    "https://api.mistral.ai/v1/chat/completions",
    headers={
        "Authorization": f"Bearer {MISTRAL_KEY}",
        "Content-Type": "application/json",
    },
    json={
        "model": "mistral-small-latest",
        "messages": [
            {"role": "system", "content": "You are an expert code reviewer. Be thorough, specific, and critical. Output in clean markdown."},
            {"role": "user", "content": review_prompt}
        ],
        "max_tokens": 4000,
        "temperature": 0.1,
    },
    timeout=120,
)

resp.raise_for_status()
data = resp.json()
review = data["choices"][0]["message"]["content"]

# Save report
report_path = "/opt/tiktok-ai-bridge/AIDER_REVIEW.md"
with open(report_path, "w") as f:
    f.write("# 🤖 Aider Code Review Report\n\n")
    f.write(f"**Date:** 2026-06-06\n")
    f.write(f"**Files reviewed:** {len(files_to_review)}\n")
    f.write(f"**Model:** mistral-small-latest\n\n")
    f.write("---\n\n")
    f.write(review)

print(f"\n✅ Review saved: {report_path}")
print(f"📊 Report size: {os.path.getsize(report_path)} bytes")
print(f"\nReport preview:")
print("=" * 60)
print(review[:2000])
print("..." if len(review) > 2000 else "")
