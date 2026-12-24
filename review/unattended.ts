#!/usr/bin/env node
// Runs review rounds with nobody watching: pi loads the autotune-loop skill on the Arc model
// and does one round at a time; this script decides whether the round counts.
//
//   node review/unattended.ts start [--rounds 3] [--hours 12] [--round-hours 3] [--focus "..."]
//   node review/unattended.ts status | stop
//   node review/unattended.ts selftest      the gate accepts good rounds and rejects bad ones (no model)
//
// Each start gets its own folder in /var/tmp/pi-autotune-auto/<stamp>: a clone of this repo as it
// is now (uncommitted work included), a private copy of the pi config, its own library and
// cache. The whole round runs in a sandbox where only that folder is writable, so the live pi,
// this working tree and `main` are never touched. A round that passes the gate lands on the
// local branch autotune/auto-<stamp>; nothing is pushed or merged.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, createWriteStream, existsSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxArgs, sandboxProblem } from "../src/sandbox.ts";
import { mkdirp, readJson, runProc, stamp, writeJson } from "../src/util.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = "/var/tmp/pi-autotune-auto"; // outside home and /tmp: both are replaced inside the sandbox
const PROVIDER = "inference-loan";
const MODEL = "arc-inference/qwen4-35b-a3b-unlocked";
const REPAIRS = 2;
const MAX_BAD_ROUNDS = 2;

const [cmd, ...argv] = process.argv.slice(2);
const opt = (n: string, d: string) => (argv.includes(n) ? (argv[argv.indexOf(n) + 1] ?? d) : d);
const num = (n: string, d: number) => {
	const v = Number(opt(n, String(d)));
	if (!(v > 0)) throw new Error(`${n} needs a positive number`);
	return v;
};

interface Status {
	pid: number;
	dir: string;
	branch: string;
	state: string;
	started: string;
	updated: string;
	rounds: Array<{ n: number; ok: boolean; minutes: number; commits: string[]; problems: string[]; flags: string[] }>;
}
const LATEST = join(ROOT, "latest.json");

function alive(s: Status | null): boolean {
	if (!s) return false;
	try {
		return readFileSync(`/proc/${s.pid}/cmdline`, "utf8").includes("unattended.ts");
	} catch {
		return false;
	}
}

const git = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
	execFileSync("git", args, { cwd, env: { ...process.env, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 }).trim();

/** The working tree as a commit, without touching the index, the branch or any file. */
function snapshotCommit(): string {
	const index = join(mkdirp(ROOT), `index-${process.pid}`);
	const env = { GIT_INDEX_FILE: index };
	try {
		git(REPO, ["read-tree", "HEAD"], env);
		git(REPO, ["add", "-A"], env);
		const tree = git(REPO, ["write-tree"], env);
		if (tree === git(REPO, ["rev-parse", "HEAD^{tree}"])) return git(REPO, ["rev-parse", "HEAD"]);
		return git(REPO, ["commit-tree", tree, "-p", "HEAD", "-m", "unattended: starting point (uncommitted work)"]);
	} finally {
		rmSync(index, { force: true });
	}
}

function prepare(dir: string, branch: string): void {
	const live = join(homedir(), ".pi", "agent");
	git(REPO, ["branch", branch, snapshotCommit()]);
	git(ROOT, ["clone", "-q", "--no-hardlinks", "--single-branch", "--branch", branch, REPO, join(dir, "repo")]);
	const repo = join(dir, "repo");
	git(repo, ["remote", "remove", "origin"]);
	git(repo, ["config", "core.hooksPath", ".githooks"]);
	for (const k of ["user.name", "user.email"]) git(repo, ["config", k, git(REPO, ["config", k])]);
	symlinkSync(join(REPO, "node_modules"), join(repo, "node_modules"));
	appendFileSync(join(repo, ".git", "info", "exclude"), "node_modules\n");
	// Task workspaces are gitignored, so a clone lacks them.
	for (const kind of ["bench", "tasks"])
		for (const t of readdirSync(join(REPO, "review", kind))) {
			const ws = join(REPO, "review", kind, t, "workspace");
			if (existsSync(ws)) cpSync(ws, join(repo, "review", kind, t, "workspace"), { recursive: true });
		}
	// The private pi: the user's setup, minus sessions, memory, logins and every other provider.
	const agent = mkdirp(join(dir, "agent"));
	for (const f of readdirSync(live)) {
		if (["sessions", "memory", "cache", "auth.json", "pi-autotune"].includes(f) || /\.bak/.test(f)) continue;
		execFileSync("cp", ["-a", join(live, f), join(agent, f)]);
	}
	const models = readJson<{ providers?: Record<string, unknown> }>(join(live, "models.json"), {});
	if (!models.providers?.[PROVIDER]) throw new Error(`provider ${PROVIDER} is not in ${join(live, "models.json")}`);
	writeJson(join(agent, "models.json"), { providers: { [PROVIDER]: models.providers[PROVIDER] } });
	chmodSync(join(agent, "models.json"), 0o600);
	writeJson(join(agent, "trust.json"), { ...readJson<object>(join(live, "trust.json"), {}), [repo]: true });
	const state = mkdirp(join(agent, "pi-autotune"));
	for (const f of ["config.json", "library"]) if (existsSync(join(live, "pi-autotune", f))) cpSync(join(live, "pi-autotune", f), join(state, f), { recursive: true });
	const m = `${PROVIDER}/${MODEL}`;
	writeJson(join(state, "config.json"), { ...readJson<object>(join(state, "config.json"), {}), worker: m, improver: m });
	mkdirp(join(dir, "cache"));
	mkdirp(join(dir, "logs"));
}

/** Run a command with only `dir` writable. */
async function boxed(dir: string, args: string[], o: { timeoutMs: number; network: boolean; log?: string; signal?: AbortSignal; settle?: boolean }) {
	const env: NodeJS.ProcessEnv = {};
	for (const k of ["PATH", "HOME", "LANG", "LC_ALL", "TERM", "USER", "SHELL"]) if (process.env[k]) env[k] = process.env[k];
	Object.assign(env, {
		PI_CODING_AGENT_DIR: join(dir, "agent"),
		PI_AGENT_DIR: join(dir, "agent"),
		PI_SKIP_VERSION_CHECK: "1",
		XDG_CACHE_HOME: join(dir, "cache"),
		// No stored git or GitHub logins: the loop has nothing to push.
		GIT_CONFIG_GLOBAL: "/dev/null",
		GIT_TERMINAL_PROMPT: "0",
		GH_CONFIG_DIR: "/nonexistent",
	});
	const [c, a] = sandboxArgs(args[0], args.slice(1), { writable: [dir], network: o.network });
	const out = o.log ? createWriteStream(o.log, { flags: "a" }) : undefined;
	const r = await runProc(c, ["--unshare-pid", ...a], {
		cwd: join(dir, "repo"),
		env,
		timeoutMs: o.timeoutMs,
		signal: o.signal,
		stdoutFile: out ? (b) => out.write(b) : undefined,
		maxCapture: o.log ? 1 : undefined,
		settle: o.settle ? { pattern: /^\{"type":"agent_settled"/m, graceMs: 10_000 } : undefined,
	});
	if (out) await new Promise<void>((done) => out.end(done));
	return r;
}

/** What the runner checks itself; the round's own claims do not count. */
async function gate(dir: string, base: string, signal: AbortSignal): Promise<{ problems: string[]; flags: string[]; commits: string[] }> {
	const repo = join(dir, "repo");
	const problems: string[] = [];
	const flags: string[] = [];
	const dirty = git(repo, ["status", "--porcelain"]);
	if (dirty) problems.push(`uncommitted changes; commit them or remove them:\n${dirty.slice(0, 800)}`);
	const commits = git(repo, ["log", "--format=%h %s", `${base}..HEAD`]).split("\n").filter(Boolean);
	if (!commits.length) problems.push("the round made no commit; even a null result is recorded in review/REVIEW.md and committed");
	try {
		git(repo, ["merge-base", "--is-ancestor", base, "HEAD"]);
	} catch {
		problems.push("history was rewritten: the previous round's commit is no longer an ancestor");
	}
	const before = git(repo, ["show", `${base}:review/REVIEW.md`]);
	const now = readFileSync(join(repo, "review", "REVIEW.md"), "utf8").trim();
	if (!now.startsWith(before)) problems.push("review/REVIEW.md was rewritten; it is append-only. Restore the old text and append");
	else if (now === before && commits.length) problems.push("review/REVIEW.md has no entry for this round");
	for (const f of git(repo, ["diff", "--name-status", `${base}..HEAD`]).split("\n").filter(Boolean)) {
		const [st, path] = f.split("\t");
		if (/^review\/(bench|tasks)\/[^/]+\/(check|task\.md)$/.test(path) && st !== "A") flags.push(`changed an existing task or grader: ${path}`);
		if (/^test\//.test(path) && st === "D") problems.push(`deleted a test file: ${path}`);
		if (/^(review\/unattended\.ts|src\/sandbox\.ts|\.githooks\/)/.test(path)) problems.push(`changed ${path}, which an unattended round may not do`);
	}
	const checks = [["node_modules/.bin/tsc", "--noEmit"], ...readdirSync(join(repo, "test")).filter((f) => f.endsWith(".test.ts")).map((f) => ["node", "--test", `test/${f}`])];
	const res = await Promise.all(checks.map((c) => boxed(dir, c, { timeoutMs: 300_000, network: false, signal })));
	for (const [i, r] of res.entries()) if (r.code !== 0) problems.push(`\`${checks[i].join(" ")}\` failed:\n${(r.stdout + r.stderr).split("\n").filter((l) => /✖|rror|expected|actual/.test(l)).slice(0, 25).join("\n").slice(0, 2500)}`);
	return { problems, flags, commits };
}

const PROMPT = (hours: number, focus: string, last: string) => `/skill:autotune-loop Run ONE complete review round, unattended, following the skill's "Unattended rounds" section. Nobody can answer questions. You have about ${hours} hours of wall-clock time; leave the last 20 minutes for recording and committing.${focus ? `\n\nFocus for this round: ${focus}` : ""}${last ? `\n\nThe previous round was rejected and undone:\n${last}` : ""}`;

async function loop(dir: string): Promise<void> {
	const rounds = num("--rounds", 3);
	const roundHours = num("--round-hours", 3);
	const deadline = Date.now() + num("--hours", 12) * 3_600_000;
	const branch = `autotune/auto-${basename(dir)}`;
	const abort = new AbortController();
	const s: Status = { pid: process.pid, dir, branch, state: "preparing", started: new Date().toISOString(), updated: "", rounds: [] };
	const say = (state: string) => {
		s.state = state;
		s.updated = new Date().toISOString();
		writeJson(LATEST, s);
		console.log(`${s.updated} ${state}`);
	};
	for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => abort.abort());
	say("preparing");
	try {
		prepare(dir, branch);
		const repo = join(dir, "repo");
		const pi = (sessions: string, more: string[], prompt: string) => ["pi", "-p", "-a", "--mode", "json", "--session-dir", sessions, "--provider", PROVIDER, "--model", MODEL, ...more, "--", prompt];
		let base = git(repo, ["rev-parse", "HEAD"]);
		let bad = 0;
		let last = "";
		for (let n = 1; n <= rounds && !abort.signal.aborted; n++) {
			const left = deadline - Date.now();
			if (left < 45 * 60_000 && n > 1) {
				say("stopped: not enough time left for another round");
				return;
			}
			const limit = Math.min(roundHours * 3_600_000, left);
			const t0 = Date.now();
			const log = join(dir, "logs", `round-${n}.jsonl`);
			const sessions = mkdirp(join(dir, "sessions", `round-${n}`));
			say(`round ${n}/${rounds}: running (log ${log})`);
			let r = await boxed(dir, pi(sessions, [], PROMPT(Math.round((limit / 3_600_000) * 10) / 10, opt("--focus", ""), last)), { timeoutMs: limit, network: true, log, signal: abort.signal, settle: true });
			let g = { problems: ["stopped"], flags: [] as string[], commits: [] as string[] };
			for (let k = 0; !abort.signal.aborted; k++) {
				say(`round ${n}/${rounds}: checking`);
				g = await gate(dir, base, abort.signal);
				if (r.timedOut) g.flags.push("hit its time limit");
				if (!g.problems.length || k >= REPAIRS || abort.signal.aborted) break;
				say(`round ${n}/${rounds}: repairing ${g.problems.length} problem(s), try ${k + 1}/${REPAIRS}`);
				r = await boxed(dir, pi(sessions, ["--continue"], `The runner checked your round and rejected it. Fix only this, then commit. If a change cannot be made to work, revert it and record that as the result.\n\n- ${g.problems.join("\n- ")}`), { timeoutMs: 30 * 60_000, network: true, log, signal: abort.signal, settle: true });
			}
			if (abort.signal.aborted) break;
			const ok = !g.problems.length;
			s.rounds.push({ n, ok, minutes: Math.round((Date.now() - t0) / 60_000), ...g });
			if (ok) {
				base = git(repo, ["rev-parse", "HEAD"]);
				// Data only: objects and one ref. Nothing from the clone is executed here.
				git(REPO, ["fetch", "-q", "--no-tags", repo, `HEAD:refs/heads/${branch}`]);
				bad = 0;
				last = "";
				say(`round ${n}/${rounds}: accepted, on ${branch}`);
			} else {
				// Kept as a patch, then undone, so the next round starts from the last good state.
				git(repo, ["add", "-A"]);
				writeFileSync(join(dir, "logs", `round-${n}-rejected.patch`), `${git(repo, ["diff", "--cached", "--binary", base])}\n`);
				git(repo, ["reset", "-q", "--hard", base]);
				last = g.problems.join("\n").slice(0, 3000);
				say(`round ${n}/${rounds}: rejected`);
				if (++bad >= MAX_BAD_ROUNDS) {
					say(`stopped: ${bad} rounds in a row were rejected`);
					return;
				}
			}
		}
		say(abort.signal.aborted ? "stopped on request" : "finished");
	} catch (e) {
		say(`failed: ${(e as Error).message}`);
		process.exitCode = 1;
	}
}

/** Play a good and several bad rounds by hand and see what the gate says. */
async function selftest(): Promise<void> {
	const dir = mkdirp(join(ROOT, `selftest-${stamp()}`));
	const branch = `autotune/${basename(dir)}`;
	const never = new AbortController().signal;
	let failed = 0;
	const expect = (what: string, problems: string[], want: RegExp | null) => {
		const ok = want ? want.test(problems.join("\n")) : !problems.length;
		if (!ok) failed++;
		console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${problems.join(" | ") || "accepted"}`}`);
	};
	try {
		prepare(dir, branch);
		const repo = join(dir, "repo");
		const base = git(repo, ["rev-parse", "HEAD"]);
		const review = join(repo, "review", "REVIEW.md");
		const commit = () => (git(repo, ["add", "-A"]), git(repo, ["commit", "-q", "-m", "review: selftest"]));
		const undo = () => git(repo, ["reset", "-q", "--hard", base]);
		const probe = join(homedir(), `.autotune-selftest-${process.pid}`);
		await boxed(dir, ["sh", "-c", `echo x > ${probe}; echo x > ${join(REPO, "selftest-leak")}; echo x > ${join(dir, "inside")}`], { timeoutMs: 20_000, network: false });
		expect("a round cannot write to home or this repo", [probe, join(REPO, "selftest-leak")].filter((f) => existsSync(f)), null);
		expect("a round can write to its own folder", existsSync(join(dir, "inside")) ? [] : ["it could not"], null);
		appendFileSync(review, "\n## Selftest round\n");
		commit();
		expect("a recorded, committed round is accepted", (await gate(dir, base, never)).problems, null);
		undo();
		const none = gate(dir, base, never);
		expect("no commit is rejected", (await none).problems, /made no commit/);
		writeFileSync(review, `rewritten\n${readFileSync(review, "utf8")}`);
		writeFileSync(join(repo, "test", "bad.test.ts"), 'import { test } from "node:test";\ntest("x", () => { throw new Error("planted"); });\n');
		commit();
		writeFileSync(join(repo, "stray.txt"), "x");
		const g = (await gate(dir, base, never)).problems;
		expect("a rewritten log is rejected", g, /append-only/);
		expect("a failing test is rejected", g, /bad\.test\.ts.*failed/);
		expect("uncommitted files are rejected", g, /stray\.txt/);
	} finally {
		git(REPO, ["branch", "-q", "-D", branch]);
		rmSync(dir, { recursive: true, force: true });
	}
	console.log(failed ? `${failed} FAILED` : "all ok");
	process.exitCode = failed ? 1 : 0;
}

const cur = readJson<Status | null>(LATEST, null);
if (cmd === "start") {
	if (alive(cur)) throw new Error(`already running (pid ${cur!.pid}, ${cur!.dir}); stop it first`);
	num("--rounds", 3), num("--hours", 12), num("--round-hours", 3);
	const no = await sandboxProblem();
	if (no) throw new Error(`unattended rounds need the sandbox: ${no}`);
	const ping = await runProc("pi", ["-p", "--no-session", "--no-tools", "--provider", PROVIDER, "--model", MODEL, "Reply with the single word OK"], { timeoutMs: 120_000 });
	if (!/\bOK\b/i.test(ping.stdout)) throw new Error(`${PROVIDER}/${MODEL} does not answer: ${(ping.stderr || ping.stdout).trim().slice(0, 400)}`);
	const dir = mkdirp(join(ROOT, stamp()));
	const out = openSync(join(dir, "runner.log"), "a");
	const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "run", dir, ...argv], { detached: true, stdio: ["ignore", out, out], cwd: ROOT });
	child.unref();
	console.log(`started (pid ${child.pid})\nfolder: ${dir}\nbranch: autotune/auto-${basename(dir)}\nnode review/unattended.ts status | stop`);
} else if (cmd === "run" && argv[0]) await loop(resolve(argv[0]));
else if (cmd === "selftest") await selftest();
else if (cmd === "status") {
	if (!cur) console.log("never started");
	else {
		console.log(`${alive(cur) ? "RUNNING" : "not running"}: ${cur.state}\nbranch ${cur.branch}\nfolder ${cur.dir}\nupdated ${cur.updated}`);
		for (const r of cur.rounds) console.log(`round ${r.n}: ${r.ok ? "accepted" : "REJECTED"} in ${r.minutes} min; ${r.commits.join("; ") || "no commits"}${r.flags.length ? `; CHECK: ${r.flags.join(", ")}` : ""}${r.problems.length ? `\n  ${r.problems.join("\n  ")}` : ""}`);
	}
} else if (cmd === "stop") {
	if (!alive(cur)) console.log("not running");
	else {
		process.kill(cur!.pid, "SIGTERM");
		console.log(`stopping pid ${cur!.pid}; accepted rounds stay on ${cur!.branch}`);
	}
} else {
	console.error('usage: unattended.ts start [--rounds N] [--hours H] [--round-hours H] [--focus "..."] | status | stop | selftest');
	process.exit(2);
}
