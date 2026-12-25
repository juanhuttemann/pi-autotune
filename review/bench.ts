#!/usr/bin/env node
// Accuracy & efficiency benchmark: runs held-out task folders with checks under two or more
// harness overlays (empty baseline, current installed, or --overlay name=file), alternates
// arms, prints scores + process metrics, and appends structured records to
// review/metrics/history.jsonl (unless --no-record).
//
// Usage:
//   node review/bench.ts [bench-dir] [--runs N] [--model provider/id]
//     [--arms baseline,current] [--overlay name=path] [--only id,id]
//     [--suite all|hard|core] [--concurrency N]
//     [--round R] [--why "what changed and why"] [--keep] [--no-record]
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type Paths } from "../src/config.ts";
import { Job, type RunMeta } from "../src/engine.ts";
import { checkExtensions } from "../src/extcheck.ts";
import { activeOverlay } from "../src/install.ts";
import { Limiter } from "../src/proxy.ts";
import { median, permTest } from "../src/stats.ts";
import { extensionNames } from "../src/surface.ts";
import { loadFolderTasks } from "../src/tasks.ts";
import { readJson, rmrf, stamp } from "../src/util.ts";
import { appendHistory, type BenchRecord, countExtensionFires, HISTORY_PATH, overlayMechanisms } from "./metrics.ts";
import { loadOverlay } from "./overlays.ts";

const argv = process.argv.slice(2);
const opt = (name: string, dflt: string | null = null) => {
	const i = argv.indexOf(name);
	// a following value only when it is not another flag; a bare flag means "yes" (null sentinel)
	if (i >= 0) return argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt ?? null;
	return dflt;
};
/** A flag that takes no value: present means true. */
const flag = (name: string) => argv.includes(name);
const benchDir = argv[0] && !argv[0].startsWith("--") ? argv[0] : "review/bench";
const runs = Math.max(1, Number(opt("--runs", "3")));
const roundTag = opt("--round", "untagged") ?? "untagged";
const whyNote = opt("--why", "") ?? "";
const noRecord = flag("--no-record");

const overlayArgs: Record<string, Record<string, string>> = {};
for (let i = 0; i < argv.length; i++) {
	if (argv[i] === "--overlay" && argv[i + 1]) {
		const [name, file] = argv[i + 1].split("=");
		if (name && file) overlayArgs[name] = loadOverlay(file);
	}
}
const armNames = (opt("--arms", `baseline,current${Object.keys(overlayArgs).map((n) => `,${n}`).join("")}`) ?? "baseline,current").split(",");
const only = (opt("--only", "") ?? "").split(",").filter(Boolean);
const suite = (opt("--suite", "all") ?? "all") as "all" | "hard" | "core";
if (!["all", "hard", "core"].includes(suite)) {
	console.error(`unknown --suite ${suite} (use: all, hard, core)`);
	process.exit(2);
}
const agentDir = process.env.PI_AGENT_DIR || join(homedir(), ".pi", "agent");
const real: Paths = { agentDir, state: join(agentDir, "pi-autotune"), work: join(homedir(), ".cache", "pi-autotune") };
const baseConfig = loadConfig(real);
const provHint = (opt("--model") ?? baseConfig.worker ?? baseConfig.improver ?? "inference-loan/x").split("/")[0];
const concOpt = opt("--concurrency");
const defaultConc = baseConfig.concurrency[provHint] ?? (/^(local|ollama|vllm|lmstudio|llama)/i.test(provHint) ? 1 : 4);
const effectiveConc = Math.max(1, concOpt ? Number(concOpt) : defaultConc);
const config = {
	...baseConfig,
	concurrency: { ...baseConfig.concurrency, [provHint]: effectiveConc },
	piCommand: [opt("--pi", "pi") ?? "pi"],
};
// Runs MUST go through pi with the inference-loan Qwen model unless explicitly
// overridden — that is the calibrated worker for this repo's reviews.
const DEFAULT_MODEL = "inference-loan/arc-inference/qwen4-35b-a3b-unlocked";
const model = opt("--model") ?? config.worker ?? config.improver ?? DEFAULT_MODEL;
if (model !== DEFAULT_MODEL && !opt("--model")) {
	console.error(`note: using configured model ${model} (not the calibrated default ${DEFAULT_MODEL}); pass --model ${DEFAULT_MODEL} to override`);
}
if (!model || !model.includes("/")) {
	console.error("need --model provider/id or config.worker/improver");
	process.exit(2);
}
const currentOverlay = activeOverlay(real);
const unknown = armNames.filter((a) => a !== "baseline" && a !== "current" && !(a in overlayArgs));
if (unknown.length) {
	console.error(`unknown arm(s): ${unknown.join(", ")} (known: baseline, current${Object.keys(overlayArgs).map((n) => `, ${n}`).join("")})`);
	process.exit(2);
}
// With nothing installed, "current" would be a second baseline posing as a comparison.
const arms = armNames.filter((a) => a !== "current" || Object.keys(currentOverlay).length);
if (arms.length < armNames.length) console.error("note: nothing is installed, so the `current` arm is the baseline; skipping it");
const overlays: Record<string, Record<string, string>> = { baseline: {}, current: currentOverlay, ...overlayArgs };

const root = mkdtempSync(join(tmpdir(), "pi-autotune-bench-"));
const p: Paths = { agentDir, state: join(root, "state"), work: join(root, "work") };
const limiter = new Limiter((prov) => config.concurrency[prov] ?? 1);
await limiter.start();
const job = new Job("bench", {
	paths: p,
	config,
	worker: model,
	improver: config.improver ?? model,
	limiter,
	routes: [],
	owned: currentOverlay,
	log: () => {},
	signal: new AbortController().signal,
});
await job.init();
for (const arm of arms) {
	const errs = await checkExtensions(overlays[arm], { base: job.snap, command: config.piCommand });
	if (!errs.length) continue;
	console.error(`arm ${arm}: its extensions do not work, so there is nothing to measure:\n${errs.map((e) => `- ${e}`).join("\n")}`);
	await limiter.stop();
	rmrf(root);
	process.exit(2);
}

const tasks = loadFolderTasks([benchDir]).filter(
	(t) => t.check && (!only.length || only.includes(t.id)) && (suite === "all" || (t.suite ?? "core") === suite),
);
if (!tasks.length) {
	console.error(`no checked tasks in ${benchDir} (suite=${suite})`);
	process.exit(2);
}

interface RunRow {
	arm: string;
	i: number;
	passed: number;
	total: number;
	frac: number;
	secs: number;
	skillReads: number;
	extensionFires: number;
	extensionErrors: number;
	firstInputTokens: number | null;
	outputTokens: number;
	leaks: number;
	toolCalls: number;
	toolErrors: number;
	requests: number;
	detail: string;
	final: string;
}
const results = new Map<string, Map<string, RunRow[]>>();
const t0 = Date.now();
const runId = `bench-${stamp()}`;
let commit = "unknown";
try {
	commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
	/* outside git */
}

try {
	// Interleaved execution queue: preserves alternating arm order per round while allowing up
	// to `effectiveConc` runs in flight (gated by Job.slot() and Limiter). Cuts 18-run cloud
	// benchmarks from ~70 min to ~18-22 min without biasing arm ordering.
	const queue: Array<{ task: (typeof tasks)[number]; arm: string; i: number }> = [];
	for (const task of tasks) {
		const byArm = new Map<string, RunRow[]>();
		results.set(task.id, byArm);
		for (const arm of arms) byArm.set(arm, []);
		for (let i = 1; i <= runs; i++) {
			const order = i % 2 ? [...arms] : [...arms].reverse();
			for (const arm of order) queue.push({ task, arm, i });
		}
	}
	await Promise.all(
		queue.map(async ({ task, arm, i }) => {
			const label = `${arm}_${i}`;
			await job.execute(task, overlays[arm], label);
			const g = job.grade(task, label);
			const runDir = join(job.dir, "tasks", task.id, "runs", label);
			const meta = readJson<Partial<RunMeta>>(join(runDir, "meta.json"), {});
			const eventsFile = join(runDir, "events.jsonl");
			const eventsText = existsSync(eventsFile) ? readFileSync(eventsFile, "utf8") : "";
			const hasExt = extensionNames(overlays[arm]).length > 0;
			const passed = g?.passed ?? 0;
			const total = g?.total ?? 0;
			const row: RunRow = {
				arm,
				i,
				passed,
				total,
				frac: total ? passed / total : 0,
				secs: meta.secs ?? 0,
				skillReads: meta.skillReads ?? 0,
				extensionFires: countExtensionFires(eventsText, meta.tools ?? {}, hasExt),
				extensionErrors: meta.extensionErrors?.length ?? 0,
				firstInputTokens: meta.firstInputTokens ?? null,
				outputTokens: meta.outputTokens ?? 0,
				leaks: meta.leaks?.length ?? 0,
				toolCalls: meta.toolCalls ?? 0,
				toolErrors: meta.toolErrors ?? 0,
				requests: meta.requests ?? 0,
				detail: g?.detail ?? "ungraded",
				final: meta.final ?? "",
			};
			results.get(task.id)!.get(arm)!.push(row);
			console.log(`${task.id} ${arm} #${i}: ${passed}/${total} (${row.frac ? Math.round(row.frac * 1000) / 10 : 0}%) ${row.secs}s`);
		}),
	);
	for (const byArm of results.values()) for (const rows of byArm.values()) rows.sort((a, b) => a.i - b.i);
	if (flag("--keep")) console.log(`job records kept at ${join(root, "work", "bench")}`);
} finally {
	await limiter.stop();
	if (!flag("--keep")) rmrf(root);
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;
const round1 = (n: number) => Math.round(n * 10) / 10;
console.log(`\n# Harness accuracy benchmark (${runs} run${runs === 1 ? "" : "s"} per arm, model ${model})`);
console.log(`\n| Task | ${arms.map((a) => `${a} mean (perfect)`).join(" | ")} | p |`);
console.log(`|---|${arms.map(() => "---").join("|")}|---|`);
const fracs: Record<string, number[]> = Object.fromEntries(arms.map((a) => [a, []]));
const records: BenchRecord[] = [];
const now = new Date().toISOString();

for (const task of tasks) {
	const cells: string[] = [];
	const fs: Record<string, number[]> = {};
	for (const arm of arms) {
		const rows = results.get(task.id)!.get(arm)!;
		const arr = rows.map((r) => r.frac);
		fs[arm] = arr;
		fracs[arm].push(...arr);
		const mean = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
		const perfect = arr.filter((f) => f === 1).length;
		cells.push(`${pct(mean)} (${perfect}/${arr.length})`);
	}
	const pVal = arms.length === 2 && fs[arms[0]].length && fs[arms[1]].length ? permTest(fs[arms[0]], fs[arms[1]]) : null;
	console.log(`| ${task.id} | ${cells.join(" | ")} | ${pVal === null ? "n/a" : pVal.toFixed(3)} |`);
	for (const arm of arms) {
		const rows = results.get(task.id)!.get(arm)!;
		const arr = rows.map((r) => r.frac);
		const mean = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
		const inToks = rows.map((r) => r.firstInputTokens).filter((x): x is number => x !== null);
		const files = Object.keys(overlays[arm]).sort();
		records.push({
			kind: "bench",
			ts: now,
			runId,
			commit,
			round: roundTag,
			model,
			task: task.id,
			arm,
			runs: rows.length,
			meanPct: round1(mean * 100),
			perfect: arr.filter((f) => f === 1).length,
			passedSum: rows.reduce((a, r) => a + r.passed, 0),
			totalSum: rows.reduce((a, r) => a + r.total, 0),
			medianSecs: round1(median(rows.map((r) => r.secs)) ?? 0),
			toolCalls: rows.reduce((a, r) => a + r.toolCalls, 0),
			toolErrors: rows.reduce((a, r) => a + r.toolErrors, 0),
			skillReads: rows.reduce((a, r) => a + r.skillReads, 0),
			extensionFires: rows.reduce((a, r) => a + r.extensionFires, 0),
			extensionErrors: rows.reduce((a, r) => a + r.extensionErrors, 0),
			medianFirstInputTokens: inToks.length ? Math.round(median(inToks) ?? 0) : null,
			outputTokens: rows.reduce((a, r) => a + r.outputTokens, 0),
			leaks: rows.reduce((a, r) => a + r.leaks, 0),
			pValue: pVal,
			overlayFiles: files,
			mechanisms: overlayMechanisms(files),
			why: whyNote,
			source: "bench.ts",
		});
	}
}
const pooledP = arms.length === 2 ? permTest(fracs[arms[0]], fracs[arms[1]]) : null;
if (pooledP !== null) console.log(`\nPooled permutation p = ${pooledP.toFixed(4)}`);
console.log("\n| Arm | runs | mean | perfect | total passed | median time | tool calls | tool errors | skill reads | ext fires | med in-tok | leaks |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const arm of arms) {
	const rows = tasks.flatMap((t) => results.get(t.id)!.get(arm)!);
	const arr = rows.map((r) => r.frac);
	const mean = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
	const passedSum = rows.reduce((a, r) => a + r.passed, 0);
	const totalSum = rows.reduce((a, r) => a + r.total, 0);
	const inToks = rows.map((r) => r.firstInputTokens).filter((x): x is number => x !== null);
	const medInTok = inToks.length ? Math.round(median(inToks) ?? 0) : null;
	const extFires = rows.reduce((a, r) => a + r.extensionFires, 0);
	console.log(
		`| ${arm} | ${rows.length} | ${pct(mean)} | ${arr.filter((f) => f === 1).length}/${rows.length} | ${passedSum}/${totalSum} | ${median(rows.map((r) => r.secs))}s | ${rows.reduce((a, r) => a + r.toolCalls, 0)} | ${rows.reduce((a, r) => a + r.toolErrors, 0)} | ${rows.reduce((a, r) => a + r.skillReads, 0)} | ${extFires} | ${medInTok ?? "n/a"} | ${rows.reduce((a, r) => a + r.leaks, 0)} |`,
	);
	if (tasks.length > 1) {
		const files = Object.keys(overlays[arm]).sort();
		records.push({
			kind: "bench",
			ts: now,
			runId,
			commit,
			round: roundTag,
			model,
			task: "POOLED",
			arm,
			runs: rows.length,
			meanPct: round1(mean * 100),
			perfect: arr.filter((f) => f === 1).length,
			passedSum,
			totalSum,
			medianSecs: round1(median(rows.map((r) => r.secs)) ?? 0),
			toolCalls: rows.reduce((a, r) => a + r.toolCalls, 0),
			toolErrors: rows.reduce((a, r) => a + r.toolErrors, 0),
			skillReads: rows.reduce((a, r) => a + r.skillReads, 0),
			extensionFires: extFires,
			extensionErrors: rows.reduce((a, r) => a + r.extensionErrors, 0),
			medianFirstInputTokens: medInTok,
			outputTokens: rows.reduce((a, r) => a + r.outputTokens, 0),
			leaks: rows.reduce((a, r) => a + r.leaks, 0),
			pValue: pooledP,
			overlayFiles: files,
			mechanisms: overlayMechanisms(files),
			why: whyNote,
			source: "bench.ts",
		});
	}
}
if (!noRecord) {
	appendHistory(records);
	console.log(`\nRecorded ${records.length} row(s) to ${HISTORY_PATH} (round=${roundTag}, runId=${runId}). Run \`npm run report\` to update charts.`);
}
const failures = tasks.flatMap((t) =>
	arms.flatMap((a) => results.get(t.id)!.get(a)!.filter((r) => r.frac < 1).map((r) => ({ t: t.id, ...r }))),
);
if (failures.length) {
	console.log("\n## Failures");
	for (const f of failures) {
		const msg = f.detail.split("\n").filter((l) => l.startsWith("FAIL")).slice(0, 4).join("; ") || f.detail.replace(/\s+/g, " ").slice(-260);
		console.log(`- **${f.t}** ${f.arm} #${f.i}: ${f.passed}/${f.total} — ${msg.slice(0, 400)}`);
	}
}
console.log(`\n(elapsed ${Math.round((Date.now() - t0) / 1000)}s)`);
