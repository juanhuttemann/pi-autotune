#!/usr/bin/env node
// drive-learn.mjs — runs a /learn job non-interactively over pi's RPC mode.
//
// Usage: node review/drive-learn.mjs <taskdir> <logfile> [options]
//   taskdir: folder with task.md + workspace/ (or the working dir when --session is given)
//   logfile: JSONL transcript of everything that happens (events, UI dialogs, notifications)
//   --improver P/M          model for the improver picker
//   --answer yes|no|cancel  answer to the Apply prompt
//   --verify <dir>          pass --verify <dir> to /learn
//   --runs <n>              pass --runs <n> to /learn
//   --yes                   pass --yes to /learn (skip cost confirmation)
//   --session <file>        open a saved pi session and run /learn with no task folder
//
// Exit codes: 0 job finished, 2 job failed, 3 usage/transport error.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const taskdir = argv[0];
const logfile = argv[1];
const opt = (name, dflt) => {
	const i = argv.indexOf(name);
	return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const improver = opt("--improver", null);
// Runs MUST use the calibrated inference-loan Qwen model. settings.json pins it
// as defaultProvider/defaultModel; we also write an autotune config so worker
// and improver are pinned explicitly for unattended runs.
const CALIBRATED_MODEL = "inference-loan/arc-inference/qwen4-35b-a3b-unlocked";
const answer = opt("--answer", "no"); // the final Apply prompt; "yes" installs into the live pi
const verifyDir = opt("--verify", null);
const runs = opt("--runs", null);
const kBudget = opt("--k", null);
const mode = opt("--mode", null);
const probes = opt("--probes", null);
const yes = argv.includes("--yes");
const sessionFile = opt("--session", null);
const repo = process.env.PI_AUTOTUNE_REPO || resolve(dirname(fileURLToPath(import.meta.url)), "..");
const agentDir = process.env.PI_AGENT_DIR || join(homedir(), ".pi", "agent");
// Pin worker+improver to the calibrated model for unattended runs so a job can
// never silently use a different model (settings.json also defaults to it).
if (!opt("--no-pin")) {
	const cfgDir = join(agentDir, "pi-autotune");
	const cfgPath = join(cfgDir, "config.json");
	try {
		const cur = existsSync(cfgPath) ? JSON.parse(readFileSync(cfgPath, "utf8")) : {};
		if (cur.worker !== CALIBRATED_MODEL || cur.improver !== CALIBRATED_MODEL) {
			mkdirSync(cfgDir, { recursive: true });
			writeFileSync(cfgPath, JSON.stringify({ ...cur, worker: CALIBRATED_MODEL, improver: CALIBRATED_MODEL }, null, "\t") + "\n");
			console.error(`driver: pinned config worker/improver to ${CALIBRATED_MODEL}`);
		}
	} catch (e) {
		console.error(`driver: config pin failed: ${e.message}`);
	}
}
const idleMs = Number(opt("--idle-ms", 30 * 60 * 1000)); // no output for this long => give up

if (!taskdir || !logfile || (!sessionFile && !existsSync(join(resolve(taskdir), "task.md"))) || (sessionFile && !existsSync(resolve(sessionFile)))) {
	console.error(
		"usage: drive-learn.mjs <taskdir> <logfile> [--improver provider/model] [--answer yes|no|cancel] [--verify dir] [--runs n] [--yes] [--session file]",
	);
	process.exit(3);
}
writeFileSync(logfile, "");
const log = (obj) => appendFileSync(logfile, JSON.stringify({ t: Date.now(), ...obj }) + "\n");

const child = spawn(
	"pi",
	["--mode", "rpc", ...(sessionFile ? ["--session", resolve(sessionFile)] : ["--no-session"]), "-e", join(repo, "src/index.ts")],
	{
		cwd: resolve(taskdir),
		env: { ...process.env, PI_SKIP_VERSION_CHECK: "1", PI_CODING_AGENT_DIR: agentDir },
		stdio: ["pipe", "pipe", "pipe"],
	},
);
let outBuf = "";
let idleTimer;
const bump = () => {
	clearTimeout(idleTimer);
	idleTimer = setTimeout(() => {
		log({ kind: "driver", note: `idle for ${idleMs}ms, killing` });
		child.kill("SIGKILL");
	}, idleMs);
};
const send = (obj) => child.stdin.write(JSON.stringify(obj) + "\n");
let settled = false;
let exitTimer;
const finishAfter = (ms, code) => {
	if (settled || exitTimer) return;
	exitTimer = setTimeout(() => done(code), ms);
};
const done = (code) => {
	if (settled) return;
	settled = true;
	clearTimeout(idleTimer);
	if (exitTimer) clearTimeout(exitTimer);
	child.kill("SIGKILL");
	process.exit(code);
};

let sawReport = false;
// RPC emits the /learn command's prompt response immediately (the job runs in the
// background) and sends the report as a custom message. There is no agent_settled after a
// background command, so waiting for one left completed jobs alive for the full idle timeout.
// The report is the completion marker; the short grace lets the Apply dialog finish first.
const failureNotice = /^(\/learn failed:|Can't learn from this session:|Model .* is not available|No model selected|--verify tasks|This session isn't saved|Nothing to learn yet|Already learning in the background|Learning is still running)/;

child.stdout.on("data", (c) => {
	outBuf += c.toString();
	let i;
	while ((i = outBuf.indexOf("\n")) >= 0) {
		const line = outBuf.slice(0, i);
		outBuf = outBuf.slice(i + 1);
		if (!line.trim()) continue;
		let ev;
		try {
			ev = JSON.parse(line);
		} catch {
			continue;
		}
		bump();
		log({ kind: "event", ev });

		if (ev.type === "extension_ui_request") {
			const m = ev.method;
			if (m === "select") {
				let value;
				if (improver && ev.options?.includes(improver)) value = improver;
				else value = ev.options?.[0];
				if (value === undefined) log({ kind: "driver", note: "select unanswered: " + ev.title, options: ev.options });
				send(value === undefined ? { type: "extension_ui_response", id: ev.id, cancelled: true } : { type: "extension_ui_response", id: ev.id, value });
			} else if (m === "confirm") {
				let confirmed = answer !== "cancel";
				if (ev.title?.includes("Apply these changes")) confirmed = answer === "yes";
				if (ev.title?.includes("Undo")) confirmed = false; // never undo in the driver
				send({ type: "extension_ui_response", id: ev.id, confirmed });
			} else if (m === "input") {
				send({ type: "extension_ui_response", id: ev.id, value: improver || "" });
			}
		}
		if (ev.type === "message_end" && ev.message?.customType === "pi-autotune-report") {
			sawReport = true;
			finishAfter(5000, 0);
		}
		if ((ev.type === "agent_settled" || ev.type === "agent_end") && sawReport) finishAfter(3000, 0);
		if (ev.type === "extension_ui_request" && ev.method === "notify" && ev.notifyType === "error" && failureNotice.test(ev.message ?? ""))
			finishAfter(500, 2);
		if (ev.type === "response" && ev.command === "prompt" && ev.success === false) finishAfter(500, 2);
	}
});

child.stderr.on("data", (c) => log({ kind: "stderr", text: c.toString() }));
child.on("exit", (code, sig) => {
	log({ kind: "driver", note: "pi exited", code, sig });
	done(code === 0 ? 0 : 2);
});

bump();
const learn = ["/learn"];
if (!sessionFile) learn.push(resolve(taskdir));
if (verifyDir) learn.push("--verify", resolve(verifyDir));
if (runs) learn.push("--runs", String(runs));
if (kBudget) learn.push("--k", String(kBudget));
if (mode) learn.push("--mode", String(mode));
if (probes) learn.push("--probes", String(probes));
if (yes) learn.push("--yes");
send({ type: "prompt", message: learn.join(" ") });