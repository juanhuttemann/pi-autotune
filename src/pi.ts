import { spawn } from "node:child_process";
import { createWriteStream, readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseEvents, type RunStats } from "./events.ts";
import { LoopGuard, type LoopGuardOpts } from "./loopguard.ts";
import { type SandboxOpts, sandboxArgs } from "./sandbox.ts";
import { runProc, writeText } from "./util.ts";

/**
 * How to start pi again from inside pi. Upstream pi runs as `node .../cli.js`; compiled
 * builds are a single executable. `override` is a configured command, e.g. ["pi"].
 */
export function piCommand(override?: string[]): string[] {
	if (override?.length) return override;
	const exe = process.execPath;
	const script = process.argv[1];
	if (/^(node|bun|deno)(\.exe)?$/i.test(basename(exe)) && script && !script.startsWith("/$bunfs")) return [exe, script];
	return [exe];
}

export const CHILD_ENV = "AUTOTUNE_CHILD";

export interface PiRun {
	agentDir: string;
	cwd: string;
	prompt: string;
	/**
	 * When provided with more than 1 turn, runPi uses Pi's RPC mode (`--mode rpc`) to replay
	 * each user message sequentially (`prompt` -> wait `agent_settled` -> next turn) instead of
	 * flattening the whole conversation into one prompt.
	 */
	turns?: string[];
	model: string; // provider/model
	/** Optional Pi thinking level override (`--thinking <level>`). */
	thinking?: string;
	eventsPath: string;
	timeoutSec: number;
	flags?: string[];
	signal?: AbortSignal;
	command?: string[];
	/** Discard writes outside these paths. */
	sandbox?: SandboxOpts;
	/**
	 * When set, runPi drives Pi in RPC mode and watches tool calls in real time, sending
	 * `steer` / `abort` commands if the model enters a degenerate repetition loop (M2).
	 */
	loopGuard?: boolean | LoopGuardOpts;
}

export interface PiResult extends RunStats {
	rc: number | "timeout" | null;
	secs: number;
	stderrTail: string;
	/** Live loop-breaker interventions during RPC runs, if any. */
	loopInterventions?: string[];
}

function buildEnv(agentDir: string): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("PI_")) env[k] = v;
	env.PI_CODING_AGENT_DIR = agentDir;
	env.PI_SKIP_VERSION_CHECK = "1";
	env[CHILD_ENV] = "1"; // pi-autotune stays inert inside the pi processes it starts
	return env;
}

function splitModel(model: string): [string, string] {
	const slash = model.indexOf("/");
	return [model.slice(0, slash), model.slice(slash + 1).split(":")[0]];
}

export async function runPi(r: PiRun): Promise<PiResult> {
	const multiTurn = !!r.turns && r.turns.length > 1;
	if (multiTurn || r.loopGuard) return runPiRpc(r);
	const env = buildEnv(r.agentDir);
	const [cmd, ...pre] = piCommand(r.command);
	const [provider, id] = splitModel(r.model);
	const args = [
		...pre,
		"--mode",
		"json",
		"--no-session",
		...(r.flags ?? []),
		"--provider",
		provider,
		"--model",
		id,
		...(r.thinking ? ["--thinking", r.thinking] : []),
		"--",
		r.prompt,
	];
	const out = createWriteStream(r.eventsPath);
	// Watch the event stream, not just process liveness: once pi reports agent_settled (or
	// agent_end) its work is done, but the process can linger — a keep-alive connection, a
	// child holding the pipe. runProc kills it after a short grace period; the events are
	// already on disk and parseEvents reads exactly those.
	const t0 = Date.now();
	const [c, a] = r.sandbox ? sandboxArgs(cmd, args, r.sandbox) : [cmd, args];
	const proc = await runProc(c, a, {
		cwd: r.cwd,
		env,
		timeoutMs: r.timeoutSec * 1000,
		settle: { pattern: /"type":"agent_(settled|end)"/, graceMs: 5_000 },
		signal: r.signal,
		stdoutFile: (chunk) => out.write(chunk),
		maxCapture: 1,
	});
	await new Promise<void>((resolve) => out.end(resolve));
	const secs = Math.round((Date.now() - t0) / 100) / 10;
	writeText(r.eventsPath.replace(/\.jsonl$/, ".stderr"), proc.stderr);
	const stats = parseEvents(readFileSync(r.eventsPath, "utf8"));
	return { ...stats, rc: proc.timedOut ? "timeout" : proc.code, secs, stderrTail: proc.stderr.slice(-2000) };
}

/**
 * Drive Pi over its structured JSONL RPC protocol (`--mode rpc`):
 *   - Supports true turn-by-turn session replay (`prompt` -> `agent_settled` -> next turn).
 *   - Supports live repeat-call loop breaking (`steer` / `abort`) without waiting for timeout.
 *   - Strict LF framing (per docs/rpc.md; never uses readline, which splits on U+2028/U+2029).
 */
export async function runPiRpc(r: PiRun): Promise<PiResult> {
	const env = buildEnv(r.agentDir);
	const [cmd, ...pre] = piCommand(r.command);
	const [provider, id] = splitModel(r.model);
	const args = [
		...pre,
		"--mode",
		"rpc",
		"--no-session",
		...(r.flags ?? []),
		"--provider",
		provider,
		"--model",
		id,
		...(r.thinking ? ["--thinking", r.thinking] : []),
	];
	const [c, a] = r.sandbox ? sandboxArgs(cmd, args, r.sandbox) : [cmd, args];
	const turns = r.turns && r.turns.length ? r.turns : [r.prompt];
	const guard = r.loopGuard ? new LoopGuard(typeof r.loopGuard === "object" ? r.loopGuard : {}) : null;
	const interventions: string[] = [];

	const out = createWriteStream(r.eventsPath);
	const t0 = Date.now();

	const res = await new Promise<{ code: number | null; timedOut: boolean; stderr: string }>((resolve) => {
		const child = spawn(c, a, { cwd: r.cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: true });
		let buf = Buffer.alloc(0);
		let stderr = "";
		let timedOut = false;
		let finished = false;
		let turnIdx = 0;
		let reqSeq = 0;
		let shuttingDown = false;
		let shutdownTimer: ReturnType<typeof setTimeout> | undefined;

		const send = (obj: Record<string, unknown>) => {
			if (finished || child.stdin.destroyed || !child.stdin.writable) return;
			try {
				child.stdin.write(`${JSON.stringify(obj)}\n`);
			} catch {
				/* broken pipe */
			}
		};

		const hardKill = () => {
			if (!child.pid) return;
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				/* gone */
			}
			try {
				child.kill("SIGKILL");
			} catch {
				/* gone */
			}
		};

		const beginShutdown = () => {
			if (shuttingDown || finished) return;
			shuttingDown = true;
			try {
				child.stdin.end();
			} catch {
				/* ignore */
			}
			shutdownTimer = setTimeout(hardKill, 5_000);
			shutdownTimer.unref?.();
		};

		const sendNextTurn = () => {
			if (turnIdx >= turns.length) {
				beginShutdown();
				return;
			}
			const message = turns[turnIdx++];
			send({ id: `turn-${turnIdx}`, type: "prompt", message });
		};

		const timer = setTimeout(() => {
			timedOut = true;
			hardKill();
		}, r.timeoutSec * 1000);

		const onAbort = () => hardKill();
		r.signal?.addEventListener("abort", onAbort, { once: true });

		const handleRecord = (line: string) => {
			out.write(`${line}\n`);
			let ev: {
				type?: string;
				id?: string;
				command?: string;
				success?: boolean;
				data?: { disposition?: string };
				message?: { role?: string; content?: Array<{ type?: string; name?: string; arguments?: unknown }> };
			};
			try {
				ev = JSON.parse(line);
			} catch {
				return;
			}
			// Live loop-breaker & orientation-budget nudge: watch assistant tool calls + elapsed time.
			if (guard && ev.type === "turn_start") {
				const act = guard.checkTime();
				if (act.kind === "steer") {
					interventions.push(`steer: ${act.reason}`);
					send({ id: `steer-${++reqSeq}`, type: "steer", message: act.message });
				}
			}
			if (guard && ev.type === "message_end" && ev.message?.role === "assistant" && Array.isArray(ev.message.content)) {
				for (const blk of ev.message.content) {
					if (blk.type !== "toolCall" || !blk.name) continue;
					const act = guard.observe(blk.name, blk.arguments);
					if (act.kind === "steer") {
						interventions.push(`steer: ${act.reason}`);
						send({ id: `steer-${++reqSeq}`, type: "steer", message: act.message });
					} else if (act.kind === "abort") {
						interventions.push(`abort: ${act.reason}`);
						send({ id: `abort-${++reqSeq}`, type: "abort" });
						// Advance past remaining turns so shutdown happens once aborted.
						turnIdx = turns.length;
					}
				}
			}
			// A prompt that was consumed synchronously ("handled") emits no agent_settled.
			if (ev.type === "response" && ev.command === "prompt") {
				if (ev.success === false) beginShutdown();
				else if (ev.data?.disposition === "handled") sendNextTurn();
			} else if (ev.type === "agent_settled") {
				sendNextTurn();
			} else if (ev.type === "response" && ev.command === "abort") {
				beginShutdown();
			}
		};

		child.stdout.on("data", (chunk: Buffer) => {
			buf = Buffer.concat([buf, chunk]);
			let nl: number;
			while ((nl = buf.indexOf(0x0a)) >= 0) {
				let raw = buf.subarray(0, nl);
				if (raw.length && raw[raw.length - 1] === 0x0d) raw = raw.subarray(0, raw.length - 1);
				buf = buf.subarray(nl + 1);
				const line = raw.toString("utf8");
				if (line.trim()) handleRecord(line);
			}
		});
		child.stderr.on("data", (chunk: Buffer) => {
			if (stderr.length < 1_000_000) stderr += chunk.toString("utf8");
		});
		const done = (code: number | null) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			if (shutdownTimer) clearTimeout(shutdownTimer);
			r.signal?.removeEventListener("abort", onAbort);
			const rem = buf.toString("utf8").trim();
			if (rem) handleRecord(rem);
			resolve({ code, timedOut, stderr });
		};
		child.on("error", (e) => {
			stderr += String(e);
			done(null);
		});
		child.on("close", (code) => done(code));

		// Kick off turn 1.
		sendNextTurn();
	});

	await new Promise<void>((resolve) => out.end(resolve));
	const secs = Math.round((Date.now() - t0) / 100) / 10;
	writeText(r.eventsPath.replace(/\.jsonl$/, ".stderr"), res.stderr);
	const stats = parseEvents(readFileSync(r.eventsPath, "utf8"));
	return {
		...stats,
		rc: res.timedOut ? "timeout" : res.code,
		secs,
		stderrTail: res.stderr.slice(-2000),
		...(interventions.length ? { loopInterventions: interventions } : {}),
	};
}
