#!/usr/bin/env python3
"""Makes URL Disco's instruments with the ElevenLabs Music API.

Two steps, so you only pay to split the version you like:

  python3 -I make_stems.py compose        makes every style to listen to
  python3 -I make_stems.py compose NAME   makes just one, e.g. compose express
  python3 -I make_stems.py split FILE     splits the one you pick into
                                          instrument tracks: FILE-stems.zip

Needs only Python 3, nothing to install. It asks for your API key without
showing it and never saves it. ElevenLabs refuses prompts that name real
artists, so each style is described by its sound instead.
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

COMMON = (
    " Exactly 120 BPM in A minor, made for looping. Every instrument plays from the very first bar to the end:"
    " no intro, no breakdown, no fade-out, no key change. Wordless vocals only, no lyrics, no spoken words."
    " Big, polished, glittering late-1970s studio sound."
)

STYLES = {
    "orchestral": (
        "Euphoric orchestral disco. A driving four-on-the-floor kick, open hi-hats on every off-beat, handclaps on two and four,"
        " an octave-jumping bass guitar, choppy funk guitar, a huge sweeping string orchestra with soaring violin lines and"
        " sharp staccato stabs, bright horn section punches, and glossy stacked falsetto 'ooh' and 'aah' harmonies"
        " with a touch of vocoder."
    ),
    "synth": (
        "Hypnotic electronic disco. A pulsing analog synthesizer bassline sequenced in relentless sixteenth notes,"
        " a four-on-the-floor kick, crisp off-beat hi-hats and claps, shimmering arpeggiated synthesizers, sweeping strings,"
        " and a breathy, soaring wordless female vocal holding long echoing 'aah' notes."
    ),
    "express": (
        "Mid-tempo, bittersweet orchestral disco-pop with a late-night travelling feel. A chugging, train-like"
        " eighth-note rhythm on muted guitar and hi-hats over a steady four-on-the-floor kick and handclaps, a rubbery,"
        " melodic bass guitar with slides, bright acoustic piano doubling the chords, a real string section playing"
        " short syncopated stabs and long sweeping counter-melodies, stacked falsetto male harmonies and a vocoder"
        " 'ooh' choir, and chord changes that lift from minor into major. Warm analog tape sound with rich reverb."
    ),
    "newwave": (
        "Cool new-wave disco. A tight, ticking drum-machine-style four-on-the-floor beat, a bubbling synth bass with a"
        " funky bass guitar, clean chorused electric guitar arpeggios, glassy electric piano and warm synth pads,"
        " and a dreamy, airy wordless female vocal with 'ooh' harmonies."
    ),
}


def call(url, data, headers, timeout=900):
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.read()
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:800]
        sys.exit(f"ElevenLabs answered {e.code}: {body}")


def ask_key():
    key = getpass.getpass("Paste your url-disco ElevenLabs API key (it won't show): ").strip()
    if not key:
        sys.exit("No key entered.")
    return key


def compose(only=None):
    if only and only not in STYLES:
        sys.exit(f"Unknown style {only}. Pick one of: {', '.join(STYLES)}")
    key = ask_key()
    for name, style in STYLES.items():
        if only and name != only:
            continue
        print(f"Composing the {name} version. This can take a minute or two...")
        body = json.dumps({"prompt": style + COMMON, "music_length_ms": 64000, "model_id": "music_v2_5"}).encode()
        audio = call(f"{API}?output_format=mp3_44100_128", body,
                     {"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
        out = os.path.join(HERE, f"disco-{name}.mp3")
        with open(out, "wb") as f:
            f.write(audio)
        print(f"Saved {out}")
    print("Done. Listen, then split your favorite with:  python3 -I make_stems.py split disco-NAME.mp3")


def split(path):
    path = os.path.join(HERE, os.path.basename(path))
    if not os.path.isfile(path):
        sys.exit(f"Can't find {path}")
    key = ask_key()
    with open(path, "rb") as f:
        audio = f.read()
    print("Splitting it into instruments. This can take a few minutes...")
    boundary = uuid.uuid4().hex
    parts = [
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"stem_variation_id\"\r\n\r\nsix_stems_v1\r\n".encode(),
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{os.path.basename(path)}\"\r\nContent-Type: audio/mpeg\r\n\r\n".encode(),
        audio,
        f"\r\n--{boundary}--\r\n".encode(),
    ]
    stems = call(f"{API}/stem-separation?output_format=mp3_44100_128", b"".join(parts),
                 {"xi-api-key": key, "Content-Type": f"multipart/form-data; boundary={boundary}"})
    out = path[:-4] + "-stems.zip"
    with open(out, "wb") as f:
        f.write(stems)
    print(f"Saved {out}")
    print("Done. Send the stems zip and the mp3 you picked back in the chat.")


if __name__ == "__main__":
    if len(sys.argv) in (2, 3) and sys.argv[1] == "compose":
        compose(sys.argv[2] if len(sys.argv) == 3 else None)
    elif len(sys.argv) == 3 and sys.argv[1] == "split":
        split(sys.argv[2])
    else:
        sys.exit(__doc__)
