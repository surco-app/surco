# yamnet-onnx

`yamnet.onnx` is Google's YAMNet (AudioSet) converted from the TF Hub SavedModel `https://tfhub.dev/google/yamnet/1` with `convert.sh`, which pins every tool version and works in a temp dir.
YAMNet is Apache 2.0, from the `research` folder of `tensorflow/models`.
Run `./convert.sh [output path]`; it prints the sha256 and size to compare with `src/shared/embeddingAssets.ts`.
To publish, commit `yamnet.onnx` and the `ort-wasm-simd-threaded.wasm` from `node_modules/onnxruntime-web/dist` to the `similar-assets` branch of `surco-app/surco-releases`.
`embeddingAssets.ts` downloads from that commit, not from the branch head, so installed versions keep finding the files they hash.
Changing the model or the onnxruntime-web version means committing the new files to the `similar-assets` branch, pinning that new commit in `BASE_URL` and new hashes and bytes in `embeddingAssets.ts`.
