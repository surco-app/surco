#!/usr/bin/env bash
# Rebuilds yamnet.onnx from Google's TF Hub SavedModel. Everything lives in a temp dir,
# so nothing leaks into the repo or the user's home. Versions are pinned: a different
# converter can emit a different graph, and the published sha256 would no longer match.
set -euo pipefail

WORK="$(mktemp -d)"
OUT="${1:-$PWD/yamnet.onnx}"

python3 -m venv "$WORK/venv"
"$WORK/venv/bin/pip" install --quiet \
  tensorflow==2.22.0 tensorflow_hub==0.16.1 tf2onnx==1.17.0 onnx==1.23.2 "setuptools<81"

export TFHUB_CACHE_DIR="$WORK/tfhub"
SAVED_MODEL="$("$WORK/venv/bin/python" -c "import tensorflow_hub as hub; print(hub.resolve('https://tfhub.dev/google/yamnet/1'))")"

"$WORK/venv/bin/python" -m tf2onnx.convert --saved-model "$SAVED_MODEL" --opset 17 --output "$OUT"

shasum -a 256 "$OUT"
wc -c < "$OUT"
