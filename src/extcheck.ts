import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, normalize } from "node:path";
import { applyOverlay, cloneDir } from "./agentdir.ts";
import { CANARY_EXTENSION } from "./canary.ts";
import { CHILD_ENV, piCommand } from "./pi.ts";
import { canLayer, sandboxArgs, sandboxProblem } from "./sandbox.ts";
import { extensionNames, extensionOf } from "./surface.ts";
import { readTree, type Tree } from "./tree.ts";
import { mkdirp, rmrf, runProc, Semaphore, trunc, writeText } from "./util.ts";

/*
 * An extension is code, so it is tested as code before a model run is spent on it. Each one
 * ships `extensions/<name>.check.json`: short scripted agent runs and what must be true. They
 * are played in the real pi with a scripted model (canary.ts), sandboxed and offline, both
 * with and without the extension. A check that also passes without it proves nothing.
 */

export interface CheckStep {
	tool: string;
	input: Record<string, unknown>;
}
export interface CheckExpect {
	/** The last scripted tool call came back as an error (a blocked call is one). */
	is_error?: boolean;
	/** Text the last tool result contains / does not contain. */
	contains?: string;
	not_contains?: string;
	/** Text that is / is not anywhere in what the model was sent: prompt, tools, messages. */
	model_sees?: string;
	model_not_sees?: string;
	/** After the model says it is done, the extension makes it go on (true) or not (false). */
	continues?: boolean;
}
export interface CheckCase {
	name: string;
	prompt?: string;
	files?: Record<string, string>;
	steps: CheckStep[];
	expect: CheckExpect;
	/**
	 * Optional exact substrings that must appear in the reference rollout (M2 trigger-grounding
	 * check): prevents dead-code extensions tuned to imagined output shapes (Round 10 addendum 2).
	 */
	rollout_evidence?: string[];
}

const EXPECT: Record<keyof CheckExpect, "string" | "boolean"> = {
	is_error: "boolean",
	contains: "string",
	not_contains: "string",
	model_sees: "string",
	model_not_sees: "string",
	continues: "boolean",
};
const MAX_CASES = 8;
const MAX_STEPS = 12;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Parse a check file; problems are messages for the editor. */
export function parseChecks(text: string): { cases: CheckCase[]; errs: string[] } {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		return { cases: [], errs: [`not valid JSON: ${(e as Error).message}`] };
	}
	const list = isObj(raw) ? raw.cases : undefined;
	if (!Array.isArray(list) || !list.length) return { cases: [], errs: ['needs {"cases": [...]} with at least one case'] };
	const errs: string[] = [];
	if (list.length > MAX_CASES) errs.push(`has ${list.length} cases; at most ${MAX_CASES}`);
	const cases: CheckCase[] = [];
	for (const [i, c] of list.slice(0, MAX_CASES).entries()) {
		const at = `case ${i + 1}`;
		if (!isObj(c) || typeof c.name !== "string") {
			errs.push(`${at}: needs a "name"`);
			continue;
		}
		const steps = c.steps ?? [];
		if (!Array.isArray(steps) || steps.length > MAX_STEPS || !steps.every((s) => isObj(s) && typeof s.tool === "string" && isObj(s.input))) {
			errs.push(`${at}: "steps" must be up to ${MAX_STEPS} of {"tool": "<name>", "input": {...}}`);
			continue;
		}
		const files = c.files ?? {};
		if (!isObj(files) || !Object.entries(files).every(([p, t]) => typeof t === "string" && !p.startsWith("/") && !normalize(p).startsWith(".."))) {
			errs.push(`${at}: "files" must map relative paths to text`);
			continue;
		}
		const expect = c.expect;
		const keys = isObj(expect) ? Object.keys(expect) : [];
		if (!isObj(expect) || !keys.length || !keys.every((k) => k in EXPECT && typeof expect[k] === EXPECT[k as keyof CheckExpect] && expect[k] !== "")) {
			errs.push(`${at}: "expect" needs at least one of ${Object.entries(EXPECT).map(([k, t]) => `${k} (${t})`).join(", ")}, and nothing else`);
			continue;
		}
		if (!steps.length && ["is_error", "contains", "not_contains"].some((k) => k in expect)) {
			errs.push(`${at}: is_error, contains and not_contains describe the last tool result, so the case needs a step`);
			continue;
		}
		let rollout_evidence: string[] | undefined;
		if (c.rollout_evidence !== undefined) {
			if (!Array.isArray(c.rollout_evidence) || !c.rollout_evidence.every((x) => typeof x === "string" && x.trim().length > 0)) {
				errs.push(`${at}: "rollout_evidence" must be an array of non-empty strings copied from the reference rollout`);
				continue;
			}
			rollout_evidence = c.rollout_evidence;
		}
		cases.push({ name: c.name, prompt: typeof c.prompt === "string" ? c.prompt : undefined, files: files as Record<string, string>, steps: steps as CheckStep[], expect: expect as CheckExpect, rollout_evidence });
	}
	return { cases, errs };
}

const IMPORT_OK = /^(\.{1,2}\/|node:(fs|fs\/promises|path|os|crypto|url|util)$|@earendil-works\/pi-(coding-agent|ai|agent-core|tui)$|typebox(\/|$))/;
const BANNED: Array<[RegExp, string]> = [
	[/\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b/, "network access"],
	[/\bprocess\s*(\.\s*env\b|\[)/, "process.env"],
	[/\beval\s*\(|\bnew\s+Function\b/, "eval"],
	[/\bimport\s*\(|\brequire\s*\(/, "dynamic import/require"],
	[/\bregisterProvider\b|\bbefore_provider_headers\b/, "providers and request headers (they carry credentials)"],
];

/** A tripwire for things a harness extension never needs. Not a security boundary: the sandbox is. */
export function staticErrors(tree: Tree): string[] {
	const errs: string[] = [];
	for (const [rel, text] of Object.entries(tree)) {
		if (!/^extensions\/.*\.ts$/.test(rel)) continue;
		for (const m of text.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g))
			if (!IMPORT_OK.test(m[1])) errs.push(`${rel}: may not import \`${m[1]}\` (allowed: pi's packages, typebox, node:fs, path, os, crypto, url, util; run commands with pi.exec)`);
		for (const [re, what] of BANNED) if (re.test(text)) errs.push(`${rel}: may not use ${what}`);
	}
	return errs;
}

export interface CanaryRun {
	code: number | null;
	timedOut: boolean;
	settled: boolean;
	extensionErrors: string[];
	stderr: string;
	results: Array<{ tool: string; isError: boolean; text: string }>;
	/** Turns the agent took (a package's own side requests are not turns). */
	turns: number;
	/** Every string the agent's model was sent, one entry per request. */
	requests: string[];
}

function strings(v: unknown, out: string[] = []): string[] {
	if (typeof v === "string") out.push(v);
	else if (Array.isArray(v)) for (const x of v) strings(x, out);
	else if (isObj(v)) for (const x of Object.values(v)) strings(x, out);
	return out;
}

function resultText(result: unknown): string {
	const content = isObj(result) && Array.isArray(result.content) ? result.content : [];
	return content.map((b) => (isObj(b) && typeof b.text === "string" ? b.text : "")).join("");
}

/**
 * pi prints a failing hook, or an extension that does not load, on stderr with its path and
 * carries on. Only the overlay's own extensions count: the user's packages are not on trial.
 */
export function extensionErrorsIn(stderr: string, overlay: Tree): string[] {
	const own = extensionNames(overlay).map((n) => new RegExp(`/extensions/${n}(\\.ts|/)`));
	return stderr
		.split("\n")
		.filter((l) => /error|failed/i.test(l) && own.some((re) => re.test(l)))
		.map((l) => l.trim().slice(0, 500));
}

export interface ExtCheckOpts {
	/** The agent dir candidates are layered on (the job's snapshot of the user's config). */
	base: string;
	command?: string[];
	timeoutMs?: number;
	/** Reference rollout text, used to verify `rollout_evidence` trigger shapes actually occurred. */
	rollout?: string;
}

async function play(o: ExtCheckOpts, overlay: Tree, c: Pick<CheckCase, "prompt" | "files" | "steps">): Promise<CanaryRun> {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "pi-autotune-ext-")));
	try {
		const agent = join(root, "agent");
		const cwd = mkdirp(join(root, "cwd"));
		mkdirp(agent);
		// Layered, not copied: a real config holds whole node_modules trees.
		const layered = canLayer(o.base);
		const top = layered ? mkdirp(join(root, "top")) : agent;
		if (layered) {
			const own = join(o.base, "APPEND_SYSTEM.md");
			if (existsSync(own)) copyFileSync(own, join(top, "APPEND_SYSTEM.md"));
		} else if (existsSync(o.base)) await cloneDir(o.base, agent, false);
		applyOverlay(top, overlay);
		writeText(join(top, "extensions", "zz-autotune-canary.ts"), CANARY_EXTENSION);
		const layer = layered ? { from: o.base, at: agent, files: top, names: Object.keys(readTree(top)) } : undefined;
		for (const [p, t] of Object.entries(c.files ?? {})) writeText(join(cwd, p), t);
		const log = join(root, "requests.jsonl");
		writeText(log, "");
		const env: NodeJS.ProcessEnv = {};
		for (const k of ["PATH", "HOME", "LANG", "LC_ALL", "TERM", "USER", "SHELL", "TMPDIR"]) if (process.env[k]) env[k] = process.env[k];
		Object.assign(env, { PI_CODING_AGENT_DIR: agent, PI_SKIP_VERSION_CHECK: "1", [CHILD_ENV]: "1", AUTOTUNE_CANARY_STEPS: JSON.stringify(c.steps), AUTOTUNE_CANARY_LOG: log });
		const [cmd, ...pre] = piCommand(o.command);
		const args = [...pre, "--mode", "json", "--no-session", "--offline", "--no-mcp", "-na", "-nc", "--provider", "canary", "--model", "canary", "--", c.prompt ?? "Do the task."];
		const [sc, sa] = sandboxArgs(cmd, args, { writable: [root], network: false, layer });
		const r = await runProc(sc, sa, { cwd, env, timeoutMs: o.timeoutMs ?? 45_000, settle: { pattern: /"type":"agent_settled"/, graceMs: 3_000 } });
		const out: CanaryRun = { code: r.code, timedOut: r.timedOut, settled: false, extensionErrors: extensionErrorsIn(r.stderr, overlay), stderr: r.stderr, results: [], turns: 0, requests: [] };
		for (const line of r.stdout.split("\n")) {
			let e: { type?: string; toolName?: string; isError?: boolean; result?: unknown };
			try {
				e = JSON.parse(line);
			} catch {
				continue;
			}
			if (e.type === "agent_settled") out.settled = true;
			else if (e.type === "turn_start") out.turns++;
			else if (e.type === "tool_execution_end") out.results.push({ tool: e.toolName ?? "?", isError: !!e.isError, text: resultText(e.result) });
		}
		const sent = readFileSync(log, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as { tools?: unknown[] });
		const agentOnly = sent.filter((q) => q.tools?.length);
		for (const q of agentOnly.length ? agentOnly : sent) out.requests.push(strings(q).join("\n"));
		return out;
	} finally {
		rmrf(root);
	}
}

/** Problems with how the run went, whatever the case expects. */
function broken(r: CanaryRun): string[] {
	if (r.extensionErrors.length) return r.extensionErrors;
	if (r.code === 97) return ["the agent never got to finish: the extension kept it going after it was done"];
	if (r.timedOut) return ["the run hung until the time limit"];
	if (!r.settled) return [`pi did not complete the run (exit ${r.code}): ${trunc(r.stderr.trim(), 600)}`];
	return [];
}

/** Which expectations a run misses. */
export function misses(r: CanaryRun, c: CheckCase): string[] {
	const x = c.expect;
	const last = r.results.at(-1);
	const got = last ? `got ${last.isError ? "an error" : "a normal result"}: ${JSON.stringify(trunc(last.text, 300))}` : "no tool result";
	const sent = r.requests.join("\n");
	const out: string[] = [];
	if (c.steps.length && r.results.length < c.steps.length) out.push(`only ${r.results.length} of ${c.steps.length} steps ran`);
	if (x.is_error !== undefined && last?.isError !== x.is_error) out.push(`is_error ${x.is_error}: ${got}`);
	if (x.contains !== undefined && !last?.text.includes(x.contains)) out.push(`contains ${JSON.stringify(x.contains)}: ${got}`);
	if (x.not_contains !== undefined && (!last || last.text.includes(x.not_contains))) out.push(`not_contains ${JSON.stringify(x.not_contains)}: ${got}`);
	if (x.model_sees !== undefined && !sent.includes(x.model_sees)) out.push(`model_sees ${JSON.stringify(x.model_sees)}: it was never sent to the model`);
	if (x.model_not_sees !== undefined && sent.includes(x.model_not_sees)) out.push(`model_not_sees ${JSON.stringify(x.model_not_sees)}: it was sent to the model`);
	const continued = r.turns > c.steps.length + 1;
	if (x.continues !== undefined && continued !== x.continues) out.push(`continues ${x.continues}: the agent ${continued ? "went on" : "stopped"} after saying it was done`);
	return out;
}

/** Ordinary work every extension must leave possible. */
const ORDINARY: CheckCase = {
	name: "ordinary work (built in)",
	steps: [
		{ tool: "bash", input: { command: "echo hello" } },
		{ tool: "write", input: { path: "notes.txt", content: "one\ntwo\n" } },
		{ tool: "read", input: { path: "notes.txt" } },
		{ tool: "bash", input: { command: "ls -la" } },
	],
	expect: {},
};

/** Test every extension in the overlay. Messages go back to the editor verbatim. */
export async function checkExtensions(tree: Tree, o: ExtCheckOpts): Promise<string[]> {
	const names = extensionNames(tree);
	if (!names.length) return [];
	const errs = staticErrors(tree);
	const checks = new Map<string, CheckCase[]>();
	for (const n of names) {
		const file = `extensions/${n}.check.json`;
		if (!(file in tree)) {
			errs.push(`extension \`${n}\` has no ${file}: add scripted runs that show it working`);
			continue;
		}
		const p = parseChecks(tree[file]);
		for (const e of p.errs) errs.push(`${file}: ${e}`);
		if (o.rollout !== undefined) {
			for (const c of p.cases) {
				for (const ev of c.rollout_evidence ?? []) {
					if (!o.rollout.includes(ev))
						errs.push(`${file}: "${c.name}" rollout_evidence ${JSON.stringify(ev)} does not appear in the reference rollout — pick a trigger shape that actually occurred or KEEP_BASE`);
				}
			}
		}
		checks.set(n, p.cases);
	}
	if (errs.length) return errs; // nothing that fails here is ever executed
	const no = await sandboxProblem();
	if (no) return [`extensions cannot be tested safely on this machine (${no}), so they are not accepted: use a skill or a rule instead`];

	const gate = new Semaphore(4);
	const run = (t: Tree, c: CheckCase) => gate.with(() => play(o, t, c));
	const ordinary = await run(tree, ORDINARY);
	const bad = broken(ordinary);
	if (bad.length) return bad.map((b) => `extensions: ${ORDINARY.name}: ${b}`); // it does not even load or settle
	const failed = ordinary.results.filter((r) => r.isError);
	if (failed.length || ordinary.results.length < ORDINARY.steps.length) {
		const plain = await run({}, ORDINARY);
		if (!plain.results.some((r) => r.isError) && plain.results.length === ORDINARY.steps.length)
			errs.push(`extensions: they break ${ORDINARY.name}: ${failed.map((f) => `${f.tool} -> ${trunc(f.text, 200)}`).join("; ") || "not every step ran"}`);
	}
	await Promise.all(
		[...checks].map(async ([n, cases]) => {
			const without = Object.fromEntries(Object.entries(tree).filter(([rel]) => extensionOf(rel) !== n));
			let proves = 0;
			let missed = 0;
			await Promise.all(
				cases.map(async (c) => {
					const [a, b] = await Promise.all([run(tree, c), run(without, c)]);
					const m = [...broken(a), ...misses(a, c)];
					for (const x of m) errs.push(`extensions/${n}.check.json: "${c.name}" failed: ${x}`);
					if (m.length) missed++;
					else if (misses(b, c).length) proves++;
				}),
			);
			if (!proves && !missed)
				errs.push(`extension \`${n}\`: every case also passes WITHOUT the extension, so nothing shows it does anything. Add a case for the moment in the rollout it should have changed`);
		}),
	);
	return errs.sort();
}

/** Where the docs and examples for the running pi live, when it ships them. */
export interface PiReference {
	docs: string;
	examples: string;
}
export const REFERENCE_DOCS = [
	"extensions.md",
	"sdk.md",
	"rpc.md",
	"codemode.md",
	"compaction.md",
	"prompt-templates.md",
	"skills.md",
	"settings.md",
	"message-types.md",
];
