// Opens the app electron-builder just packed and asks its window two things: whether it drew
// something, and whether the main process answers it. The checks before packaging run on the
// sources, where a file left out of app.asar or a preload that does not load cannot be seen.
// Usage: node check-packaged-app.mjs <app binary> [arguments the binary needs first]
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const LIMIT_MS = 60_000;
const end = Date.now() + LIMIT_MS;
const [binary, ...first] = process.argv.slice(2);
const profile = mkdtempSync(join(tmpdir(), "surco-packaged-"));
// Run by hand on a DJ's computer it must not touch their music: no rekordbox collection to
// find, and Music hidden, which a new profile would otherwise copy the Grouping from.
writeFileSync(
	join(profile, "settings.json"),
	JSON.stringify({
		rekordboxDbPath: join(profile, "none.db"),
		hiddenSources: ["appleMusic"],
		hasSeenOnboarding: true,
	}),
);

const said = [];
const app = spawn(
	binary,
	[...first, `--user-data-dir=${profile}`, "--remote-debugging-port=0"],
	{ stdio: ["ignore", "pipe", "pipe"] },
);
for (const out of [app.stdout, app.stderr])
	out.on("data", (chunk) => said.push(String(chunk)));
let gone;
app.on("error", (err) => {
	gone = String(err);
});
app.on("exit", (code, signal) => {
	gone ??= `exit ${code ?? signal}`;
});

async function until(what, ask) {
	while (Date.now() < end) {
		if (gone) throw new Error(`the app closed before ${what}: ${gone}`);
		const answer = await ask().catch(() => undefined);
		if (answer) return answer;
		await wait(250);
	}
	throw new Error(`no ${what} within ${LIMIT_MS / 1000} s`);
}

function evaluate(url, expression) {
	return new Promise((done, fail) => {
		const socket = new WebSocket(url);
		const late = setTimeout(() => {
			socket.close();
			fail(new Error("no answer"));
		}, 10_000);
		socket.onerror = () => fail(new Error("no connection"));
		socket.onopen = () =>
			socket.send(
				JSON.stringify({
					id: 1,
					method: "Runtime.evaluate",
					params: { expression, awaitPromise: true, returnByValue: true },
				}),
			);
		socket.onmessage = ({ data }) => {
			clearTimeout(late);
			socket.close();
			done(JSON.parse(data).result?.result?.value);
		};
	});
}

let failed;
try {
	const portFile = join(profile, "DevToolsActivePort");
	const port = await until(
		"debugging port",
		async () => existsSync(portFile) && readFileSync(portFile, "utf8").split("\n")[0],
	);
	const page = await until("window", async () => {
		const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
		return pages.find((p) => p.type === "page")?.webSocketDebuggerUrl;
	});
	await until("drawn window", () =>
		evaluate(page, "document.getElementById('root')?.childElementCount > 0"),
	);
	await until("answer from the main process", () =>
		evaluate(page, "window.api.libraryStatus().then((s) => 'rekordbox' in s)"),
	);
} catch (err) {
	failed = err;
}
if (!gone) {
	const closed = new Promise((done) => app.once("exit", done));
	app.kill("SIGKILL");
	await closed;
}
rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
if (failed) {
	console.error(failed.message);
	console.error(said.join("").split("\n").slice(-40).join("\n"));
	process.exit(1);
}
console.log("the packaged app opens, draws its window and answers it");
