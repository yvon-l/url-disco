#!/usr/bin/env python3
"""Makes URL Disco's instruments with the ElevenLabs Music API.

1. Generates one disco groove (about 48 seconds).
2. Splits it into six stems (separate instrument tracks).

Writes disco-full.mp3 and disco-stems.zip next to this file. Needs only
Python 3, nothing to install. It asks for your API key without showing it,
and never saves it anywhere.

Run it with:  python3 make_stems.py
"""
import getpass
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

API = "https://api.elevenlabs.io/v1/music"
HERE = os.path.dirname(os.path.abspath(__file__))

PROMPT = (
    "Classic late-1970s disco groove at exactly 120 BPM in A minor, made for looping. "
    "Four-on-the-floor kick drum, open hi-hats on every off-beat, crisp handclaps on two and four, "
    "a shaker playing sixteenth notes, an octave-bouncing bass guitar, funky muted rhythm guitar chops, "
    "warm electric piano chords, a lush string section with short stabs and long swells, "
    "and soulful wordless 'ooh' and 'aah' backing vocals with no lyrics. "
    "One steady, joyful groove from start to finish: no intro, no breakdown, no fade-out, "
    "every instrument playing the whole time, clean studio mix."
)


def call(url, data, headers, timeout=600):
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.read()
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:800]
        sys.exit(f"ElevenLabs answered {e.code}: {body}")


def main():
    key = getpass.getpass("Paste your url-disco ElevenLabs API key (it won't show): ").strip()
    if not key:
        sys.exit("No key entered.")

    print("Composing the groove. This can take a minute or two...")
    body = json.dumps({"prompt": PROMPT, "music_length_ms": 48000, "model_id": "music_v2_5"}).encode()
    audio = call(f"{API}?output_format=mp3_44100_128", body,
                 {"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    full = os.path.join(HERE, "disco-full.mp3")
    with open(full, "wb") as f:
        f.write(audio)
    print(f"Saved {full}")

    print("Splitting it into six instruments. This can take a few minutes...")
    boundary = uuid.uuid4().hex
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"stem_variation_id\"\r\n\r\nsix_stems_v1\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"disco-full.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\n".encode(),
        audio,
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    stems = call(f"{API}/stem-separation?output_format=mp3_44100_128", b"".join(parts),
                 {"xi-api-key": key, "Content-Type": f"multipart/form-data; boundary={boundary}"})
    out = os.path.join(HERE, "disco-stems.zip")
    with open(out, "wb") as f:
        f.write(stems)
    print(f"Saved {out}")
    print("Done. Send disco-stems.zip and disco-full.mp3 back in the chat.")


if __name__ == "__main__":
    main()
