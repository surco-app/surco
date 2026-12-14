import difflib
import json
import os
import re
import sys
import unicodedata

import mlx_whisper
import torch
import torchaudio
from chatterbox.mtl_tts import ChatterboxMultilingualTTS

TAKES = 6
GOOD = 0.9
WHISPER = "mlx-community/whisper-large-v3-turbo"


def words(text):
    text = unicodedata.normalize("NFD", text.lower())
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9 ]+", " ", text).split()


def likeness(heard, wanted):
    return max(difflib.SequenceMatcher(None, words(heard), words(w)).ratio() for w in wanted)


# One model load for every line of a case: loading takes longer than voicing a line.
jobs = json.load(open(sys.argv[1]))
language = sys.argv[2]
sample = os.environ.get("SURCO_VIDEO_VOICE_SAMPLE") or None
device = "mps" if torch.backends.mps.is_available() else "cpu"
model = ChatterboxMultilingualTTS.from_pretrained(device=device)
for job in jobs:
    # Each take is sampled at random, and some misread a word or babble on after the
    # line. Whisper hears every take and the closest to the script is kept. Seeds are
    # fixed, so voicing a case again gives the same takes.
    best = None
    for take in range(TAKES):
        torch.manual_seed(job["seed"] * 100 + take)
        wav = model.generate(job["text"], language_id=language, audio_prompt_path=sample)
        torchaudio.save(job["out"], wav, model.sr)
        heard = mlx_whisper.transcribe(job["out"], path_or_hf_repo=WHISPER, language=language)["text"]
        score = likeness(heard, job["wanted"])
        if best is None or score > best[0]:
            best = (score, wav, heard.strip())
        if score >= GOOD:
            break
    torchaudio.save(job["out"], best[1], model.sr)
    print(f"{os.path.basename(job['out'])} {best[0]:.2f} {best[2]}", flush=True)
