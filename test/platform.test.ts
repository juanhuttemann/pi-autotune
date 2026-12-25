import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyOverlay, makeEditorAgent, stripOwned } from "../src/agentdir.ts";
import { parseArgs } from "../src/args.ts";
import { DEFAULTS, type Paths } from "../src/config.ts";
import { Job, parseSelection } from "../src/engine.ts";
import { checkExtensions, parseChecks, REFERENCE_DOCS } from "../src/extcheck.ts";
import { install, undo } from "../src/install.ts";
import { LoopGuard } from "../src/loopguard.ts";
import { runPi } from "../src/pi.ts";
import { Limiter } from "../src/proxy.ts";
import { validate, validateSettingsOverlay } from "../src/surface.ts";
import { loadFolderTasks } from "../src/tasks.ts";
import { rmrf } from "../src/util.ts";

const FAKE = join(dirname(fileURLToPath(import.meta.url)), "fake-pi.mjs");
const tmp = () => mkdtempSync(join(tmpdir(), "pi-autotune-plat-"));

function makeTask(root: string, name: string, text: string): string {
	const d = join(root, name);
	mkdirSync(join(d, "workspace"), { recursive: true });
	writeFileSync(join(d, "task.md"), text);
	writeFileSync(join(d, "workspace", "README.txt"), "hello\n");
	writeFileSync(join(d, "check"), '#!/bin/sh\nif [ -f "$1/checked.txt" ]; then echo \'{"passed": 1, "total": 1}\'; else echo \'{"passed": 0, "total": 1}\'; fi\n', { mode: 0o755 });
	return d;
}

async function newJob(id: string, overrides: Partial<typeof DEFAULTS> = {}) {
	const agent = tmp();
	writeFileSync(join(agent, "settings.json"), "{}");
	const paths: Paths = { agentDir: agent, state: join(agent, "pi-autotune"), work: tmp() };
	const limiter = new Limiter(() => 1);
	await limiter.start();
	const job = new Job(id, {
		paths,
		config: { ...DEFAULTS, concurrency: { fake: 2 }, sandbox: false, piCommand: [process.execPath, FAKE], ...overrides },
		worker: "fake/worker",
		improver: "fake/improver",
		limiter,
		routes: [],
		owned: {},
		log: () => {},
		signal: new AbortController().signal,
	});
	await job.init();
	return { job, limiter, paths };
}

test("LoopGuard: steers on consecutive identical calls and aborts on persistent loop (Round 11 regression)", () => {
	const g = new LoopGuard({ consecutiveSteer: 3, windowSteer: 4, windowSize: 12, windowAbort: 8, maxSteers: 2 });
	const call = { command: "grep -rn promptGuidelines node_modules/" };
	assert.equal(g.observe("bash", call).kind, "ok");
	assert.equal(g.observe("bash", call).kind, "ok");
	const s1 = g.observe("bash", call);
	assert.equal(s1.kind, "steer");
	assert.equal(g.observe("bash", call).kind, "ok");
	assert.equal(g.observe("bash", call).kind, "ok");
	const s2 = g.observe("bash", call);
	assert.equal(s2.kind, "steer");
	assert.equal(g.observe("bash", call).kind, "ok");
	const ab = g.observe("bash", call);
	assert.equal(ab.kind, "abort");
	assert.equal(g.stats.aborted, true);
});

test("LoopGuard commitNudge steers on call or time budget with zero harness writes (Round 10 & 12 regression)", () => {
	let now = 1000;
	const gCalls = new LoopGuard({ commitNudge: { afterCalls: 3, afterMs: 60_000 }, now: () => now });
	assert.equal(gCalls.observe("read", { path: "a" }).kind, "ok");
	assert.equal(gCalls.observe("read", { path: "b" }).kind, "ok");
	const n1 = gCalls.observe("read", { path: "c" });
	assert.equal(n1.kind, "steer");
	assert.match(n1.reason, /no harness write after 3 tool calls/);
	// Only fires once.
	assert.equal(gCalls.observe("read", { path: "d" }).kind, "ok");

	// Time-based commit nudge (slow thinking starvation: few calls, long wall time).
	now = 10_000;
	const gTime = new LoopGuard({ commitNudge: { afterCalls: 25, afterMs: 5_000 }, now: () => now });
	assert.equal(gTime.checkTime().kind, "ok");
	now = 16_000;
	const nt = gTime.checkTime();
	assert.equal(nt.kind, "steer");
	assert.match(nt.reason, /no harness write after 6s/);

	// Once a write occurs, commit nudge never fires.
	now = 20_000;
	const gWritten = new LoopGuard({ commitNudge: { afterCalls: 2, afterMs: 1_000 }, now: () => now });
	assert.equal(gWritten.observe("write", { path: "context/harness/APPEND_SYSTEM.md", content: "ok" }).kind, "ok");
	now = 30_000;
	assert.equal(gWritten.observe("read", { path: "x" }).kind, "ok");
	assert.equal(gWritten.stats.hasWritten, true);
	assert.equal(gWritten.stats.nudgeSent, false);
});

test("makeEditorAgent sets defaultThinkingLevel and folder tasks expose suite tag", () => {
	const dst = tmp();
	const real = tmp();
	const root = tmp();
	try {
		makeEditorAgent(dst, real, "inference-loan/arc-inference/qwen4", () => {}, "low");
		const settings = JSON.parse(readFileSync(join(dst, "settings.json"), "utf8")) as Record<string, unknown>;
		assert.equal(settings.defaultThinkingLevel, "low");
		const dHard = makeTask(root, "h1", "hard task\n");
		writeFileSync(join(dHard, "task.json"), '{"suite": "hard"}\n');
		const dCore = makeTask(root, "c1", "core task\n");
		const loaded = loadFolderTasks([dHard, dCore]);
		assert.equal(loaded.find((t) => t.id === "h1")?.suite, "hard");
		assert.equal(loaded.find((t) => t.id === "c1")?.suite, "core");
	} finally {
		rmrf(dst);
		rmrf(real);
		rmrf(root);
	}
});

test("live RPC loop-breaker intercepts a looping editor and marks LOOP_ABORTED", async () => {
	const { job, limiter } = await newJob("job-loopguard");
	try {
		const res = await job.editor(
			"test-loop",
			"loop1",
			"LOOP_FOREVER editor",
			async (ctx) => {
				mkdirSync(join(ctx, "harness"), { recursive: true });
			},
			{},
			[],
		);
		assert.match(res.notes, /^LOOP_ABORTED \(/, `expected LOOP_ABORTED prefix, got: ${res.notes}`);
	} finally {
		await limiter.stop();
	}
});

test("extcheck: rollout_evidence rejects triggers absent from the reference rollout before running pi", async () => {
	const base = tmp();
	try {
		const tree = {
			"extensions/x.ts": 'export default function(pi: any) { pi.on("tool_result", async () => {}); }\n',
			"extensions/x.check.json": JSON.stringify({
				cases: [
					{
						name: "imagined table",
						rollout_evidence: ["OK/PASS/FAIL"],
						steps: [{ tool: "bash", input: { command: "echo hi" } }],
						expect: { contains: "hi" },
					},
				],
			}),
		};
		const errs = await checkExtensions(tree, { base, rollout: "MISMATCH 123\nTOTAL FAILS: 2 of 540\n" });
		assert.ok(errs.some((e) => e.includes('rollout_evidence "OK/PASS/FAIL" does not appear in the reference rollout')), errs.join("\n"));
		assert.match(parseChecks(JSON.stringify({ cases: [{ name: "a", rollout_evidence: [""], steps: [], expect: { continues: false } }] })).errs.join(), /rollout_evidence/);
		// REFERENCE_DOCS exposes full Pi platform docs (sdk, rpc, codemode, templates, settings).
		for (const doc of ["sdk.md", "rpc.md", "codemode.md", "prompt-templates.md", "settings.md"]) {
			assert.ok(REFERENCE_DOCS.includes(doc), `missing ${doc} in REFERENCE_DOCS`);
		}
	} finally {
		rmrf(base);
	}
});

test("turn-by-turn RPC replay sends every session turn sequentially", async () => {
	const dir = tmp();
	const agent = tmp();
	try {
		writeFileSync(join(agent, "settings.json"), "{}");
		const res = await runPi({
			agentDir: agent,
			cwd: dir,
			prompt: "fallback",
			turns: ["First request", "Second follow-up", "Third fix"],
			model: "fake/worker",
			eventsPath: join(dir, "events.jsonl"),
			timeoutSec: 30,
			command: [process.execPath, FAKE],
		});
		assert.equal(res.rc, 0);
		assert.equal(res.final, "Done turn 3.");
		const log = readFileSync(join(dir, "turns.log"), "utf8").trim().split("\n");
		assert.deepEqual(log, ["1:First request", "2:Second follow-up", "3:Third fix"]);
	} finally {
		rmrf(dir);
		rmrf(agent);
	}
});

test("surface: prompts/<name>.md and settings.overlay.json validation, merge, strip, and undo", () => {
	const V = { forbidden: new Set<string>(), existingSkills: new Set<string>(), existingPrompts: new Set(["user-cmd"]), ownedPrompts: new Set(["owned-cmd"]), alwaysOnMax: 4000 };
	const good = {
		"prompts/audit-diff.md": "---\ndescription: Audit staged diff\n---\nReview staged changes for edge cases.\n",
		"prompts/owned-cmd.md": "Re-proposed owned template.\n",
		"settings.overlay.json": JSON.stringify({ defaultTools: ["+codemode", "+grep"], codemode: { mode: "on", inlineBudget: 3000 }, defaultThinkingLevel: "medium", compaction: { enabled: true, reserveTokens: 16384 } }),
	};
	assert.deepEqual(validate(good, V), []);

	const bad = {
		"prompts/user-cmd.md": "Collides with user template.\n",
		"prompts/empty-cmd.md": "---\ndescription: empty\n---\n   \n",
		"settings.overlay.json": JSON.stringify({ defaultProvider: "nope", defaultTools: ["bash"], defaultThinkingLevel: "ultra" }),
	};
	const errs = validate(bad, V).join("\n");
	assert.match(errs, /collides with a template/);
	assert.match(errs, /prompt template body is empty/);
	assert.match(errs, /unsupported key `defaultProvider`/);
	assert.match(errs, /must be \+\/- one of/);
	assert.match(errs, /defaultThinkingLevel must be one of/);
	assert.match(validateSettingsOverlay("{").join(), /invalid JSON/);

	// Install + undo preserves user's existing settings.json byte-for-byte.
	const agent = tmp();
	try {
		const origSettings = JSON.stringify({ defaultProvider: "my-prov", defaultTools: ["read", "bash", "edit", "write"] }, null, 2);
		writeFileSync(join(agent, "settings.json"), origSettings);
		const p: Paths = { agentDir: agent, state: join(agent, "pi-autotune"), work: tmp() };
		install(p, good, "job-settings");
		assert.ok(existsSync(join(agent, "prompts", "audit-diff.md")));
		const merged = JSON.parse(readFileSync(join(agent, "settings.json"), "utf8")) as Record<string, unknown>;
		assert.equal(merged.defaultProvider, "my-prov");
		assert.deepEqual(merged.defaultTools, ["read", "bash", "edit", "write", "+codemode", "+grep"]);
		assert.equal(merged.defaultThinkingLevel, "medium");

		// stripOwned removes only overlay tool deltas cleanly.
		stripOwned(agent, good);
		const stripped = JSON.parse(readFileSync(join(agent, "settings.json"), "utf8")) as Record<string, unknown>;
		assert.deepEqual(stripped.defaultTools, ["read", "bash", "edit", "write"]);
		assert.ok(!existsSync(join(agent, "prompts", "audit-diff.md")));

		// Re-install then undo restores exact original settings.json.
		writeFileSync(join(agent, "settings.json"), origSettings);
		install(p, good, "job-settings-2");
		undo(p);
		assert.equal(readFileSync(join(agent, "settings.json"), "utf8"), origSettings);
		assert.ok(!existsSync(join(agent, "prompts", "audit-diff.md")));
	} finally {
		rmrf(agent);
	}
});

test("args: --k, --mode, --probes parsing and validation", () => {
	assert.deepEqual(parseArgs("tasks/t1 --k 3 --mode sequential --probes 2 --yes"), {
		folders: ["tasks/t1"],
		k: 3,
		mode: "sequential",
		probes: 2,
		yes: true,
	});
	assert.throws(() => parseArgs("--k 0"), /--k needs an integer >= 1/);
	assert.throws(() => parseArgs("--mode random"), /--mode needs parallel or sequential/);
	assert.throws(() => parseArgs("--probes 0"), /--probes needs an integer >= 1/);
});

test("parseSelection parses anonymized SELECT and KEEP_BASE cleanly", () => {
	const a = { "APPEND_SYSTEM.md": "A" };
	const b = { "APPEND_SYSTEM.md": "B" };
	const base = {};
	assert.deepEqual(parseSelection("SELECT candidate_B -> fewer errors", { candidate_A: a, candidate_B: b }, base), { chosen: "candidate_B", tree: b });
	assert.deepEqual(parseSelection("KEEP_BASE -> both noisy", { candidate_A: a, candidate_B: b }, base), { chosen: "KEEP_BASE", tree: base });
	assert.deepEqual(parseSelection("SELECT unknown -> oops", { candidate_A: a }, base), { chosen: "KEEP_BASE", tree: base });
});

test("Harness² M4: parallel k=2 runs anonymized selector and adopts winning candidate", async () => {
	const root = tmp();
	const { job, limiter } = await newJob("job-par-k2", { recursionK: 2, recursionMode: "parallel", probes: 2 });
	try {
		const [t] = loadFolderTasks([makeTask(root, "tk2", "Write a script. DISCOVER MULTI_CAND\n")]);
		const s = await job.trainTask(t);
		assert.ok(s.adoptedChanged);
		assert.ok(s.adopted["skills/verify-run/SKILL.md"], "anonymized selector chose verify-run candidate");
		assert.ok(s.notes.compose1 && s.notes.compose2, "ran both parallel composers");
		assert.ok(s.notes.select, "ran anonymized selector");
		assert.match(s.notes.select, /^SELECT candidate_[AB]/);
		// Multi-probe ran ref1 and ref2.
		assert.ok(existsSync(join(job.dir, "tasks", "tk2", "runs", "ref1", "meta.json")));
		assert.ok(existsSync(join(job.dir, "tasks", "tk2", "runs", "ref2", "meta.json")));
	} finally {
		await limiter.stop();
		rmrf(root);
	}
});

test("Harness² M4: sequential k=2 chains refinement steps cleanly", async () => {
	const root = tmp();
	const { job, limiter } = await newJob("job-seq-k2", { recursionK: 2, recursionMode: "sequential", probes: 1 });
	try {
		const [t] = loadFolderTasks([makeTask(root, "tseq", "Write a script. DISCOVER\n")]);
		const s = await job.trainTask(t);
		assert.ok(s.adoptedChanged);
		assert.ok(s.notes.inv1_s1, "step 1 ran");
		assert.ok(s.notes.inv1_s2, "step 2 ran after step 1 changed harness");
		assert.ok(s.adopted["skills/verify-run/SKILL.md"]);
	} finally {
		await limiter.stop();
		rmrf(root);
	}
});
