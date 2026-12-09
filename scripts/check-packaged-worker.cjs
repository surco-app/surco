// Run by the packaged app's own binary with ELECTRON_RUN_AS_NODE=1, after electron-builder and
// before the upload: it starts the analysis worker from inside the app.asar about to ship and
// asks it one question. That thread reads every DJ program's collection, the tags, the waveform,
// the BPM and the key, and it can die in the packaged app alone: 1.49.0 shipped with it unable
// to require 'electron', which a dev build, the tests and the performance runs all have in
// node_modules. A thread that answers has loaded its whole module graph, native modules too.
const { Worker } = require("node:worker_threads");
const { readdirSync } = require("node:fs");
const { resolve } = require("node:path");

const resources = process.argv[2];
const chunks = resolve(resources, "app.asar", "out", "main", "chunks");
const entry = readdirSync(chunks).find((f) => f.startsWith("analysisWorker-"));
if (!entry) {
	console.error(`no analysis worker in ${chunks}`);
	process.exit(1);
}

const worker = new Worker(resolve(chunks, entry));
const give = (code, text) => {
	console[code === 0 ? "log" : "error"](text);
	void worker.terminate().finally(() => process.exit(code));
};
const late = setTimeout(
	() => give(1, `the analysis worker did not answer within 30 s`),
	30_000,
);
worker.on("error", (err) => {
	clearTimeout(late);
	give(
		1,
		`the packaged analysis worker cannot start: ${String(err?.stack ?? err)}`,
	);
});
worker.on("message", (message) => {
	if (message?.id !== 1) return;
	clearTimeout(late);
	give(0, `the packaged analysis worker answers (${entry})`);
});
worker.postMessage({ id: 1, job: { type: "packaged-app-probe" } });
