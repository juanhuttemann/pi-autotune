import { appendFileSync, cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { configHash, makeEditorAgent, makeProbeAgent, type Route, routeModels, snapshot } from "./agentdir.ts";
import type { Config, Paths } from "./config.ts";
import { checkExtensions, extensionErrorsIn, type PiReference, REFERENCE_DOCS } from "./extcheck.ts";
import { leakHits } from "./events.ts";
import { Library, provenance, retiredReason } from "./library.ts";
import { type PiResult, runPi } from "./pi.ts";
import type { Limiter } from "./proxy.ts";
import { sandboxProblem } from "./sandbox.ts";
import { checkScripts, extensionNames, extensionOf, promptNames, skillNames, validate } from "./surface.ts";
import type { Score, Task } from "./tasks.ts";
import { readTree, type Tree, treeDiff, treeHash, treesEqual, writeTree } from "./tree.ts";
import { mkdirp, readJson, rmrf, Semaphore, writeJson, writeText } from "./util.ts";

const PROMPTS = join(dirname(fileURLToPath(import.meta.url)), "..", "prompts");
const prompt = (name: string) => readFileSync(join(PROMPTS, `${name}.md`), "utf8");

const EDITOR_FLAGS = ["-na", "-nc", "--no-mcp", "-ne", "-ns", "-np"];

export interface RunMeta {
	label: string;
	task: string;
	model: string;
	rc: PiResult["rc"];
	secs: number;
	queueSecs: number;
	requests: number;
	cost: number;
	toolCalls: number;
	toolErrors: number;
	tools: Record<string, number>;
	firstInputTokens: number | null;
	outputTokens: number;
	modelErrors: string[];
	system: PiResult["system"];
	skillReads: number;
	skillScriptRuns: number;
	touched: string[];
	leaks: string[];
	/** Hooks that threw, or extensions that did not load, during the run. */
	extensionErrors?: string[];
	/** Whether writes outside the run folder were discarded. */
	sandboxed?: boolean;
	final: string;
}

export interface EditResult {
	tree: Tree;
	notes: string;
	cost: number;
	validator: string[][];
	fellBack: boolean;
}

export interface UsedEntry {
	entry: string;
	cited: boolean;
	containment: number;
	kept: boolean;
}

export interface TaskSummary {
	task: string;
	title: string;
	adoptedChanged: boolean;
	adopted: Tree;
	notes: Record<string, string>;
	/** A new library entry was written. */
	library: boolean;
	/** Share of the adopted harness's new lines found in each library entry. */
	provenance: Record<string, number>;
	used: UsedEntry[];
	revised: string[];
	retired: string[];
	skipped?: string;
}

export interface TrainOpts {
	/** The library editors read; null = the paper's w/o-library ablation. */
	library: Library | null;
	/** Reflect and update the library afterwards. False freezes it (held-out measurement). */
	write: boolean;
	/** Label prefix that keeps an ablation arm's runs and edits apart. */
	arm?: string;
}

/** A library entry counts as reused when at least this share of a candidate came from it. */
export const REUSE_MIN = 0.2;

/** The editors that propose changes, each with its own scope and prompt (prompts/propose_*.md). */
export const SCOPES = ["inv", "dom", "mech"] as const;
/** Tries an editor gets to satisfy the validator. Code needs more rounds than prose. */
const TRIES = 2;
const TRIES_WITH_EXTENSIONS = 4;

/** The steps of one /learn, in order, for progress display. */
export const STAGES = ["reference", "propose", "probe", "compose", "check", "reflect", "merge", "verify"] as const;
export type Stage = (typeof STAGES)[number];

export interface JobDeps {
	paths: Paths;
	config: Config;
	worker: string;
	improver: string;
	limiter: Limiter;
	routes: Route[];
	/** What was applied before: the part of the harness this job may replace. */
	owned: Tree;
	/** Docs and examples of the running pi, shown to the editors. */
	piReference?: PiReference;
	log: (line: string) => void;
	/** Progress: which step is running, with a short human detail. */
	stage?: (stage: Stage, detail: string) => void;
	signal: AbortSignal;
}

export class Job {
	readonly dir: string;
	readonly snap: string;
	private runSlots = new Map<string, Semaphore>();
	private forbidden = new Set<string>();
	editorCost = 0;
	workerCost = 0;

	readonly id: string;
	readonly d: JobDeps;
	constructor(id: string, d: JobDeps) {
		this.id = id;
		this.d = d;
		this.dir = join(d.paths.work, id);
		this.snap = join(this.dir, "_snapshot");
		this.lib = new Library(join(d.paths.state, "library"));
	}

	/**
	 * Skill names that must never collide: what this job's overlay already has, what the user's
	 * pi has now, and what earlier jobs saw. Re-read at init and after each reference run, so a
	 * skill created while a job runs is still caught.
	 */
	private existingSkills = new Set<string>();
	private existingExtensions = new Set<string>();
	private existingPrompts = new Set<string>();

	private async refreshSkills(): Promise<void> {
		for (const name of skillNames(this.d.owned)) this.existingSkills.add(name);
		// The live config, not just the job's snapshot: the user can add a skill while a job runs.
		for (const d of [join(this.d.paths.agentDir, "skills"), join(this.snap, "skills"), join(homedir(), ".agents", "skills")])
			if (existsSync(d)) for (const n of readdirSync(d)) this.existingSkills.add(n);
		const mine = new Set(Object.keys(this.d.owned).map(extensionOf));
		for (const d of [join(this.d.paths.agentDir, "extensions"), join(this.snap, "extensions")])
			if (existsSync(d))
				for (const f of readdirSync(d)) {
					const n = f.replace(/\.(ts|js)$/, "");
					if (!mine.has(n) && !f.endsWith(".check.json")) this.existingExtensions.add(n);
				}
		const myPrompts = new Set(promptNames(this.d.owned));
		for (const d of [join(this.d.paths.agentDir, "prompts"), join(this.snap, "prompts")])
			if (existsSync(d))
				for (const f of readdirSync(d)) {
					if (!f.endsWith(".md")) continue;
					const n = f.slice(0, -3);
					if (!myPrompts.has(n)) this.existingPrompts.add(n);
				}
	}

	/** The persistent experience library R (shared by every /learn). */
	readonly lib: Library;

	async init(): Promise<void> {
		mkdirp(this.dir);
		await snapshot(this.d.paths.agentDir, this.snap, this.d.owned);
		await this.refreshSkills();
		// Names from earlier jobs' training tasks stay forbidden in anything installed.
		for (const e of this.lib.entries()) for (const n of this.lib.names(e)) this.forbidden.add(n);
	}

	ledger(row: Record<string, unknown>): void {
		mkdirp(this.d.paths.state);
		appendFileSync(join(this.d.paths.state, "ledger.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), job: this.id, ...row })}\n`);
	}

	private slot(model: string): Semaphore {
		// Run-level gating is intentional and separate from the proxy's per-request cap: a run
		// makes many requests, and one shared request queue (the proxy) would let one long run
		// starve the others. Both limits come from config.concurrency; see the concurrency docs.
		const prov = model.split("/")[0];
		let s = this.runSlots.get(prov);
		if (!s) {
			s = new Semaphore(Math.max(1, this.d.config.concurrency[prov] ?? 1));
			this.runSlots.set(prov, s);
		}
		return s;
	}

	private route(runId: string) {
		return (dir: string) => routeModels(dir, runId, this.d.limiter, this.d.routes);
	}

	private checkAbort(): void {
		if (this.d.signal.aborted) throw new Error("stopped");
	}

	// ------------------------------------------------------------ worker runs

	/** Run a task with the user's real pi + overlay. Idempotent by label within a job. */
	async execute(task: Task, overlay: Tree, label: string): Promise<RunMeta> {
		const rd = join(this.dir, "tasks", task.id, "runs", label);
		const metaPath = join(rd, "meta.json");
		if (existsSync(metaPath)) return readJson<RunMeta>(metaPath, null as unknown as RunMeta);
		this.checkAbort();
		return this.slot(this.d.worker).with(async () => {
			this.checkAbort();
			const wd = join(this.dir, "scratch", task.id, label);
			rmrf(wd);
			const wsRoot = join(wd, "workspace");
			const cwd = await task.prepareWorkspace(wsRoot);
			const runId = `${task.id}.${label}`;
			await makeProbeAgent(this.snap, join(wd, "agent"), this.d.paths.agentDir, overlay, this.route(runId));
			this.d.log(`[${task.id}] ${label}: running`);
			mkdirp(rd);
			// Every arm runs the same way, so a contrast never comes from the sandbox.
			const sandboxed = this.d.config.sandbox !== false && !(await sandboxProblem());
			const auth = join(this.d.paths.agentDir, "auth.json");
			const r = await runPi({
				agentDir: join(wd, "agent"),
				// auth.json stays writable: a refreshed login token that was discarded would log the user out.
				...(sandboxed ? { sandbox: { writable: [wd, auth], network: true } } : {}),
				cwd,
				prompt: task.prompt,
				turns: task.turns,
				model: this.d.worker,
				eventsPath: join(rd, "events.jsonl"),
				timeoutSec: this.d.config.workerTimeoutSec,
				signal: this.d.signal,
				command: this.d.config.piCommand,
			});
			const q = this.d.limiter.stats(runId);
			const extensionErrors = extensionErrorsIn(r.stderrTail, overlay);
			writeText(join(rd, "trajectory.md"), [r.trajectory, ...extensionErrors.map((e) => `[HARNESS ERROR] ${e}`)].join("\n\n"));
			writeText(join(rd, "deliverable.diff"), await task.deliverable(wsRoot));
			writeJson(join(rd, "harness.json"), overlay);
			const sub = relative(wsRoot, cwd);
			const touched = r.touchedPaths
				.map((p) => (isAbsolute(p) ? (p.startsWith(wsRoot) ? relative(wsRoot, p) : null) : normalize(join(sub, p))))
				.filter((p): p is string => !!p && !p.startsWith(".."));
			const meta: RunMeta = {
				label,
				task: task.id,
				model: this.d.worker,
				rc: r.rc,
				secs: r.secs,
				queueSecs: Math.round(q.queueMs / 100) / 10,
				requests: q.requests,
				cost: r.cost,
				toolCalls: r.toolCalls,
				toolErrors: r.toolErrors,
				tools: r.tools,
				firstInputTokens: r.firstInputTokens,
				outputTokens: r.outputTokens,
				modelErrors: r.modelErrors,
				system: r.system,
				skillReads: r.skillReads,
				skillScriptRuns: r.skillScriptRuns,
				touched,
				leaks: leakHits(`${r.trajectory}\n${r.final}`, task.hiddenMarkers),
				extensionErrors,
				sandboxed,
				final: r.final,
			};
			// Retrospective grade (only for task folders with a check). Stored apart from
			// everything that is ever copied into a model's context.
			if (task.check) {
				const g: Score | null = await task.check(wsRoot).catch(() => null);
				writeJson(join(this.dir, "grades", task.id, `${label}.json`), g);
			}
			writeJson(metaPath, meta);
			this.workerCost += r.cost;
			rmrf(wd);
			this.ledger({ stage: "run", task: task.id, label, rc: r.rc, secs: r.secs, queueSecs: meta.queueSecs, cost: r.cost });
			this.d.log(`[${task.id}] ${label}: rc=${r.rc} ${r.secs}s, ${r.toolCalls} tool calls${meta.queueSecs > 1 ? `, ${meta.queueSecs}s queued` : ""}`);
			return meta;
		});
	}

	grade(task: Task, label: string): Score | null {
		return readJson<Score | null>(join(this.dir, "grades", task.id, `${label}.json`), null);
	}

	private view(task: Task, label: string) {
		const rd = join(this.dir, "tasks", task.id, "runs", label);
		return {
			trajectory: readFileSync(join(rd, "trajectory.md"), "utf8"),
			deliverable: readFileSync(join(rd, "deliverable.diff"), "utf8"),
		};
	}

	// ------------------------------------------------------------ editors

	private installedContext(ctx: string): void {
		const settings = readJson<Record<string, unknown>>(join(this.snap, "settings.json"), {});
		const pk = (settings.packages as unknown[] | undefined) ?? [];
		const pkNames = pk.map((p) => (typeof p === "string" ? p : ((p as { source?: string }).source ?? JSON.stringify(p))));
		const lines = [
			"# The rest of the user's pi configuration (read-only; your overlay is added on top)",
			"",
			`- packages/extensions loaded: ${pkNames.join(", ") || "none"}`,
			`- defaultThinkingLevel: ${settings.defaultThinkingLevel ?? "default"}`,
			`- other skills already available: ${[...this.existingSkills].filter((s) => !skillNames(this.d.owned).includes(s)).sort().join(", ") || "none"}`,
			`- the user's own APPEND_SYSTEM.md: ${existsSync(join(this.snap, "APPEND_SYSTEM.md")) ? "yes, copied here as APPEND_SYSTEM.md" : "none"}`,
			"",
			"The tools the agent actually had are visible in the rollouts' [ACTION] lines.",
		];
		writeText(join(ctx, "installed", "README.md"), `${lines.join("\n")}\n`);
		if (existsSync(join(this.snap, "APPEND_SYSTEM.md"))) cpSync(join(this.snap, "APPEND_SYSTEM.md"), join(ctx, "installed", "APPEND_SYSTEM.md"));
	}

	private assertNoLeak(root: string, markers: string[]): void {
		const walk = (d: string) => {
			for (const n of readdirSync(d)) {
				const p = join(d, n);
				if (statSync(p).isDirectory()) walk(p);
				else if (statSync(p).size < 5_000_000) {
					const hits = leakHits(readFileSync(p, "utf8"), markers);
					if (hits.length) throw new Error(`LEAK: grader material ${JSON.stringify(hits)} in model context: ${p}`);
				}
			}
		};
		walk(root);
	}

	private validateTree(tree: Tree): string[] {
		// Skills this tool installed earlier are stripped before each install, so re-proposing
		// one is legitimate; only the user's own skills collide (job16 dropped overlay skills
		// it believed the user owned, leaving APPEND rules pointing at nothing).
		const ownedSkills = new Set(skillNames(this.d.owned));
		const ownedPrompts = new Set(promptNames(this.d.owned));
		return validate(tree, {
			forbidden: this.forbidden,
			existingSkills: this.existingSkills,
			ownedSkills,
			existingExtensions: this.existingExtensions,
			existingPrompts: this.existingPrompts,
			ownedPrompts,
			alwaysOnMax: this.d.config.alwaysOnMax,
		});
	}

	/** pi's own docs, examples, and SDK/memory patterns, for writing against the real API. */
	private piContext(ctx: string): void {
		cpSync(join(PROMPTS, "example"), join(ctx, "pi", "worked-example"), { recursive: true });
		if (existsSync(join(PROMPTS, "patterns"))) cpSync(join(PROMPTS, "patterns"), join(ctx, "pi", "patterns"), { recursive: true });
		const ref = this.d.piReference;
		if (!ref) return;
		for (const f of REFERENCE_DOCS) if (existsSync(join(ref.docs, f))) cpSync(join(ref.docs, f), join(ctx, "pi", "docs", f));
		const ex = join(ref.examples, "extensions");
		if (existsSync(ex)) for (const f of readdirSync(ex)) if (f.endsWith(".ts")) cpSync(join(ex, f), join(ctx, "pi", "examples", f));
	}

	/** One agentic editing session on the improver model; validator messages go back to it. */
	async editor(
		scopeDir: string,
		label: string,
		instructions: string,
		buildCtx: (ctx: string) => Promise<void>,
		start: Tree,
		markers: string[],
		checkNotes?: (notes: string, tree: Tree) => string[],
		opts?: { rollout?: string; loopGuard?: boolean },
	): Promise<EditResult> {
		const od = join(this.dir, scopeDir, "edits", label);
		const resPath = join(od, "result.json");
		if (existsSync(resPath)) return readJson<EditResult>(resPath, null as unknown as EditResult);
		this.checkAbort();
		return this.slot(this.d.improver).with(async () => {
			const wd = join(this.dir, "scratch", scopeDir, `edit-${label}`);
			rmrf(wd);
			const ws = join(wd, "ws");
			const ctx = join(ws, "context");
			await buildCtx(ctx);
			mkdirp(join(ctx, "harness"));
			writeTree(start, join(ctx, "harness"));
			this.installedContext(ctx);
			this.assertNoLeak(ws, markers);
			this.piContext(ctx); // after the leak check: pi's docs use everyday file names
			const runId = `${scopeDir}.${label}`.replace(/\//g, ".");
			const editorThinking = this.d.config.editorThinkingLevel;
			makeEditorAgent(join(wd, "agent"), this.d.paths.agentDir, this.d.improver, this.route(runId), editorThinking);
			const sandboxed = this.d.config.sandbox !== false && !(await sandboxProblem());
			const auth = join(this.d.paths.agentDir, "auth.json");
			const useLoopGuard = opts?.loopGuard ?? this.d.config.editorLoopGuard !== false;
			const loopGuardCfg = useLoopGuard
				? {
						commitNudge: {
							afterCalls: 25,
							afterMs: Math.max(60_000, Math.round(this.d.config.editorTimeoutSec * 400)),
						},
					}
				: false;
			const text = prompt("editor_common").replaceAll("{alwaysOnMax}", String(this.d.config.alwaysOnMax)) + "\n" + instructions;
			const go = (p: string, n: number) =>
				runPi({
					agentDir: join(wd, "agent"),
					...(sandboxed ? { sandbox: { writable: [wd, auth], network: true } } : {}),
					cwd: ws,
					prompt: p,
					model: this.d.improver,
					thinking: editorThinking,
					eventsPath: join(od, `events${n}.jsonl`),
					timeoutSec: this.d.config.editorTimeoutSec,
					flags: EDITOR_FLAGS,
					loopGuard: loopGuardCfg,
					signal: this.d.signal,
					command: this.d.config.piCommand,
				});
			mkdirp(od);
			this.d.log(`editor ${label}: working`);
			let r = await go(text, 1);
			let cost = r.cost;
			let notes = r.final;
			let traj = r.trajectory;
			const loopInterventions = [...(r.loopInterventions ?? [])];
			let tree = readTree(join(ctx, "harness"));
			const notesOf = (t: string) => (/<notes>([\s\S]*?)<\/notes>/.exec(t)?.[1] ?? t).trim();
			const check = async () => {
				const e = [...this.validateTree(tree), ...(await checkScripts(tree)), ...(checkNotes?.(notesOf(notes), tree) ?? [])];
				// Only a well-formed overlay is worth executing.
				return e.length ? e : checkExtensions(tree, { base: this.snap, command: this.d.config.piCommand, rollout: opts?.rollout });
			};
			let errs = await check();
			const attempts = [errs];
			while (errs.length && attempts.length < (extensionNames(tree).length ? TRIES_WITH_EXTENSIONS : TRIES)) {
				this.checkAbort();
				this.d.log(`editor ${label}: validator rejected ${errs.length} issue(s); try ${attempts.length + 1}`);
				const fix = `${text}\n\n## Your previous edit was REJECTED by the validator\n${errs.map((e) => `- ${e}`).join("\n")}\nYour edits are still in context/harness/. Fix them and reply again with <notes>.`;
				r = await go(fix, attempts.length + 1);
				cost += r.cost;
				notes = r.final;
				traj += `\n\n[RETRY]\n${r.trajectory}`;
				if (r.loopInterventions?.length) loopInterventions.push(...r.loopInterventions);
				tree = readTree(join(ctx, "harness"));
				errs = await check();
				attempts.push(errs);
			}
			let fellBack = false;
			// Running out of time or hitting the repeat-call abort is not a decision to change nothing.
			const loopAborted = loopInterventions.some((x) => x.startsWith("abort:"));
			if (!errs.length && (r.rc === "timeout" || loopAborted)) {
				const whyStop = loopAborted
					? `LOOP_ABORTED (${loopInterventions.join("; ")})`
					: `TIMED OUT after ${this.d.config.editorTimeoutSec}s`;
				this.d.log(`editor ${label}: ${whyStop}`);
				notes = `${whyStop}; ${treesEqual(tree, start) ? "nothing was written, which is not evidence that nothing is needed" : "this is the last state it wrote"}\n\n${notesOf(notes)}`;
			}
			if (errs.length) {
				this.d.log(`editor ${label}: rejected ${attempts.length} times; keeping its starting harness`);
				tree = start;
				// Extract the model's notes before prefixing: wrapping the raw reply and then
				// calling notesOf() would re-extract only the <notes> block and erase this marker.
				notes = `FALLBACK (validator: ${errs.join("; ")})\n\n${notesOf(notes)}`;
				fellBack = true;
			}
			const res: EditResult = { tree, notes: fellBack || r.rc === "timeout" || loopAborted ? notes : notesOf(notes), cost, validator: attempts, fellBack };
			writeText(join(od, "trajectory.md"), traj);
			writeJson(resPath, res);
			this.editorCost += cost;
			rmrf(wd);
			this.ledger({ stage: "edit", scope: scopeDir, label, cost, rejected: attempts.map((a) => a.length), fellBack, rc: r.rc, ...(loopInterventions.length ? { loopInterventions } : {}) });
			this.d.log(`editor ${label}: done ($${cost.toFixed(4)})`);
			return res;
		});
	}

	private async baseContext(task: Task, ctx: string, refs: string[], lib: Library | null): Promise<void> {
		mkdirp(ctx);
		writeText(join(ctx, "task.md"), task.prompt);
		if (task.original) writeText(join(ctx, "rollouts", "original-session.md"), task.original);
		await task.sourceForEditors(join(ctx, "source"));
		for (const lab of refs) {
			const v = this.view(task, lab);
			writeText(join(ctx, "rollouts", `${lab}.md`), v.trajectory);
			writeText(join(ctx, "deliverables", `${lab}.diff`), v.deliverable);
		}
		// A task never sees its own entry (from an earlier /learn of the same session).
		if (lib) lib.exportTo(join(ctx, "library"), [task.id]);
		else writeText(join(ctx, "library", "INDEX.md"), "# Library index\n\n(empty)\n");
	}

	// ------------------------------------------------------------ task-level recursion (k >= 1)

	private probeLabels(baseLabel: string, probes: number): string[] {
		return probes <= 1 ? [baseLabel] : Array.from({ length: probes }, (_, i) => `${baseLabel}_${i + 1}`);
	}

	private writePoolRollouts(task: Task, pd: string, labels: string[]): void {
		for (const [idx, lab] of labels.entries()) {
			const v = this.view(task, lab);
			const suf = idx === 0 ? "" : `_${idx + 1}`;
			writeText(join(pd, `rollout${suf}.md`), v.trajectory);
			writeText(join(pd, `deliverable${suf}.diff`), v.deliverable);
		}
	}

	/**
	 * One task through Propose → Probe → Compose (scaled by k in parallel+selector or
	 * sequential mode per Harness² §2.2, and multi-run probes per App. E.6), then
	 * (harnessing level) Reflect and Update.
	 * `opts.library` null is the paper's w/o-library ablation: editors see an empty library and
	 * nothing is written. `opts.write` false freezes the library (held-out measurement).
	 */
	async trainTask(task: Task, opts: TrainOpts = { library: this.lib, write: true }): Promise<TaskSummary> {
		const H = this.d.owned;
		const arm = opts.arm ?? "";
		const lib = opts.library;
		const scope = join("tasks", task.id, arm || "train");
		const st = (s: Stage, detail: string) => this.d.stage?.(s, detail);
		const probes = Math.max(1, this.d.config.probes ?? 1);
		const k = Math.max(1, this.d.config.recursionK ?? 1);
		const mode = this.d.config.recursionMode ?? "parallel";
		const base: TaskSummary = { task: task.id, title: task.title, adoptedChanged: false, adopted: H, notes: {}, library: false, provenance: {}, used: [], revised: [], retired: [] };

		const refLabels = Array.from({ length: probes }, (_, i) => `ref${i + 1}`);
		st("reference", probes > 1 ? `replaying the task ${probes}× with your pi as it is` : "replaying the task with your pi as it is");
		const refs = await Promise.all(refLabels.map((lab) => this.execute(task, H, lab)));
		const usableRefs = refs.filter((r) => r.rc !== "timeout" && !r.modelErrors.length && r.toolCalls > 0);
		for (const ref of refs) {
			for (const s of ref.system.skills) if (!skillNames(H).includes(s)) this.existingSkills.add(s);
		}
		await this.refreshSkills(); // a skill created in the user's pi while this job runs is caught too
		const names = await task.names([...new Set(refs.flatMap((r) => r.touched))]);
		for (const n of names) this.forbidden.add(n);
		if (!usableRefs.length) {
			this.d.log(`[${task.id}] reference run unusable (rc=${refs[0].rc}, ${refs[0].modelErrors.length} model errors); skipping`);
			return { ...base, skipped: "reference run unusable" };
		}

		const notes: Record<string, string> = {};
		let allEdits: EditResult[] = [];
		let allCands: Array<{ id: string; r: EditResult; probe: string; probeLabels: string[] }> = [];
		let adopted: Tree = H;
		let adoptedProbe: string | null = null;
		let composeSummaryNotes = "";

		const runStep = async (stepNo: number, curH: Tree, curRefs: string[]) => {
			const stepSuffix = k > 1 && mode === "sequential" ? `_s${stepNo}` : "";
			const rolloutText = curRefs.map((lab) => this.view(task, lab).trajectory).join("\n\n");
			const visible = (lib?.entries() ?? []).filter((x) => x !== task.id).length;
			st(
				"propose",
				`${k > 1 && mode === "sequential" ? `step ${stepNo}/${k}: ` : ""}three editors study the run${visible ? ` and ${visible} library entr${visible === 1 ? "y" : "ies"}` : ""}`,
			);
			const edits = await Promise.all(
				SCOPES.map((s) =>
					this.editor(
						scope,
						`${s}1${stepSuffix}`,
						prompt(`propose_${s}`),
						(c) => this.baseContext(task, c, curRefs, lib),
						curH,
						task.hiddenMarkers,
						undefined,
						s === "mech" ? { rollout: rolloutText } : undefined,
					),
				),
			);
			allEdits.push(...edits);
			const cands: Array<{ id: string; r: EditResult; probe: string; probeLabels: string[] }> = [];
			for (const [i, r] of edits.entries()) {
				const id = `${SCOPES[i]}1${stepSuffix}`;
				notes[id] = r.notes;
				if (treesEqual(r.tree, curH)) continue; // KEEP_BASE
				const same = cands.find((c) => treesEqual(c.r.tree, r.tree));
				const baseProbe = same ? same.probe : `${arm}probe_${id}`;
				cands.push({ id, r, probe: baseProbe, probeLabels: this.probeLabels(baseProbe, probes) });
			}
			allCands.push(...cands);
			if (!cands.length) return { next: curH, probe: null as string | null, composeNotes: "KEEP_BASE -> every editor kept the harness" };

			const uniqueProbes = new Map<string, Tree>();
			for (const c of cands) for (const lab of c.probeLabels) if (!uniqueProbes.has(lab)) uniqueProbes.set(lab, c.r.tree);
			let probed = 0;
			const probeMsg = () => `testing ${cands.length} candidate${cands.length > 1 ? "s" : ""} (${probed}/${uniqueProbes.size} runs)`;
			st("probe", probeMsg());
			await Promise.all(
				[...uniqueProbes].map(([lab, tree]) =>
					this.execute(task, tree, lab).then(() => {
						probed++;
						st("probe", probeMsg());
					}),
				),
			);

			const compCount = mode === "parallel" ? k : 1;
			st("compose", compCount > 1 ? `running ${compCount} independent composers` : "keeping only the edits the runs support");
			const composers = await Promise.all(
				Array.from({ length: compCount }, (_, idx) => {
					const j = idx + 1;
					const cLabel = `compose${j}${stepSuffix}`;
					return this.editor(
						scope,
						cLabel,
						prompt("compose").replaceAll("{j}", String(j)).replaceAll("{k}", String(compCount)),
						async (ctx) => {
							await this.baseContext(task, ctx, curRefs, lib);
							for (const c of cands) {
								const pd = join(ctx, "pool", c.id);
								writeTree(c.r.tree, join(pd, "harness"));
								writeText(join(pd, "diff.patch"), treeDiff(curH, c.r.tree) || "(identical to current harness)");
								writeText(join(pd, "notes.md"), c.r.notes);
								this.writePoolRollouts(task, pd, c.probeLabels);
							}
						},
						curH,
						task.hiddenMarkers,
					).then((res) => ({ label: cLabel, res }));
				}),
			);
			for (const c of composers) notes[c.label] = c.res.notes;

			if (composers.length === 1) {
				const chosen = composers[0].res.tree;
				const reused = cands.find((c) => treesEqual(c.r.tree, chosen));
				return { next: chosen, probe: reused ? reused.probeLabels[0] : null, composeNotes: composers[0].res.notes };
			}

			// Parallel k > 1: deduplicate non-base compositions, probe distinct ones, then run the
			// anonymized selector (Harness² §2.2) so composer order/identity never biases selection.
			const uniqueComps: Array<{ hash: string; tree: Tree; probeLabels: string[]; sourceNotes: string }> = [];
			for (const c of composers) {
				if (treesEqual(c.res.tree, curH)) continue;
				const h = treeHash(c.res.tree);
				if (uniqueComps.some((u) => u.hash === h)) continue;
				const reused = cands.find((x) => treesEqual(x.r.tree, c.res.tree));
				const pLabels = reused ? reused.probeLabels : this.probeLabels(`${arm}comp_${uniqueComps.length + 1}${stepSuffix}`, probes);
				uniqueComps.push({ hash: h, tree: c.res.tree, probeLabels: pLabels, sourceNotes: c.res.notes });
			}
			if (!uniqueComps.length) return { next: curH, probe: null, composeNotes: composers.map((c) => c.res.notes).join("\n\n") };
			if (uniqueComps.length === 1) {
				const only = uniqueComps[0];
				return { next: only.tree, probe: only.probeLabels[0], composeNotes: only.sourceNotes };
			}

			// Probe any composed harnesses not already probed during candidate probing.
			const toProbe = uniqueComps.flatMap((u) => u.probeLabels.map((lab) => ({ lab, tree: u.tree })));
			await Promise.all(toProbe.map(({ lab, tree }) => this.execute(task, tree, lab)));

			// Anonymize deterministically by content hash (independent of composer index).
			const ordered = [...uniqueComps].sort((a, b) => a.hash.localeCompare(b.hash));
			const anonMap: Record<string, { tree: Tree; probe: string; notes: string }> = {};
			const anonEntries = ordered.map((u, idx) => {
				const id = `candidate_${String.fromCharCode(65 + idx)}`;
				anonMap[id] = { tree: u.tree, probe: u.probeLabels[0], notes: u.sourceNotes };
				return { id, u };
			});
			st("compose", `anonymized selector choosing among ${anonEntries.length} candidates`);
			const sel = await this.editor(
				scope,
				`select${stepSuffix}`,
				prompt("select"),
				async (ctx) => {
					await this.baseContext(task, ctx, curRefs, lib);
					for (const { id, u } of anonEntries) {
						const pd = join(ctx, "pool", id);
						writeTree(u.tree, join(pd, "harness"));
						writeText(join(pd, "diff.patch"), treeDiff(curH, u.tree) || "(identical to current harness)");
						this.writePoolRollouts(task, pd, u.probeLabels);
					}
				},
				curH,
				task.hiddenMarkers,
			);
			notes[`select${stepSuffix}`] = sel.notes;
			const picked = parseSelection(
				sel.notes,
				Object.fromEntries(Object.entries(anonMap).map(([id, v]) => [id, v.tree])),
				curH,
			);
			const hit = anonMap[picked.chosen];
			return {
				next: picked.tree,
				probe: hit ? hit.probe : null,
				composeNotes: `${sel.notes}\n\n${hit ? hit.notes : ""}`.trim(),
			};
		};

		if (k > 1 && mode === "sequential") {
			let curH = H;
			let curRefs = [...refLabels];
			const stepNotes: string[] = [];
			for (let s = 1; s <= k; s++) {
				const step = await runStep(s, curH, curRefs);
				stepNotes.push(`### Step ${s}/${k}\n${step.composeNotes}`);
				if (treesEqual(step.next, curH)) break;
				curH = step.next;
				adoptedProbe = step.probe;
				if (s < k) {
					const nextLab = step.probe ?? `${arm}seq_${s}`;
					if (!step.probe) await this.execute(task, curH, nextLab);
					curRefs = [...curRefs, nextLab];
				}
			}
			adopted = curH;
			composeSummaryNotes = stepNotes.join("\n\n");
		} else {
			const step = await runStep(1, H, refLabels);
			adopted = step.next;
			adoptedProbe = step.probe;
			composeSummaryNotes = step.composeNotes;
		}

		if (!allCands.length) {
			this.d.log(`[${task.id}] every editor kept the base harness; nothing to compose`);
			return { ...base, notes };
		}
		writeJson(join(this.dir, scope, "adopted.json"), adopted);

		// How the library took part: cited by name, material reused (provenance), and whether
		// that material survived probe + compose into the adopted harness.
		const entries = (lib?.entries() ?? []).filter((x) => x !== task.id);
		const provAdopted = lib && !treesEqual(adopted, H) ? provenance(adopted, H, lib, entries) : {};
		const provCands = allCands.map((c) => (lib ? provenance(c.r.tree, H, lib, entries) : {}));
		const cited = lib ? lib.cited([...allEdits.map((r) => r.notes), composeSummaryNotes].join("\n")) : [];
		const keptLines = composeSummaryNotes.split("\n").filter((l) => /^[\s>*`-]*(kept|revised|select)\b/i.test(l)).join("\n");
		const citedKept = lib ? lib.cited(keptLines) : [];
		const used: UsedEntry[] = entries
			.map((e) => {
				const containment = Math.max(0, ...provCands.map((pc) => pc[e] ?? 0));
				return { entry: e, cited: cited.includes(e), containment, kept: !treesEqual(adopted, H) && ((provAdopted[e] ?? 0) >= REUSE_MIN || citedKept.includes(e)) };
			})
			.filter((u) => u.cited || u.containment >= REUSE_MIN);
		const summary: TaskSummary = { ...base, adoptedChanged: !treesEqual(adopted, H), adopted, notes, provenance: provAdopted, used };
		if (!opts.write) return summary; // frozen library: no reflection, no update

		const reuse = allCands.find((c) => treesEqual(c.r.tree, adopted));
		const finalLabel = treesEqual(adopted, H) ? "ref1" : adoptedProbe ?? (reuse ? reuse.probeLabels[0] : `${arm}final1`);
		if (finalLabel === `${arm}final1`) {
			st("check", "running the merged fix once, to see it work as a whole");
			await this.execute(task, adopted, finalLabel);
		}
		st("reflect", used.length ? `writing down lessons; re-checking ${used.length} reused entr${used.length === 1 ? "y" : "ies"}` : "writing down the lessons the runs support");
		const refl = await this.reflect(task, allCands, composeSummaryNotes, adopted, finalLabel, lib, used);
		if (lib) {
			const at = new Date().toISOString();
			for (const u of used) lib.recordUse(u.entry, { job: this.id, task: task.id, at, cited: u.cited, containment: u.containment, kept: u.kept });
			for (const [e, text] of Object.entries(refl.revisions)) {
				const why = retiredReason(text);
				lib.revise(e, text, this.id, task.id, why ? `retired: ${why}` : "revised with this task's evidence");
				summary.revised.push(e);
				if (why) {
					lib.retire(e, why);
					summary.retired.push(e);
				}
			}
			if (refl.experience) {
				lib.add(task.id, adopted, refl.experience, names, this.id, task.id);
				summary.library = true;
			}
			lib.writeIndex();
			this.ledger({ stage: "library", task: task.id, used: used.map((u) => u.entry), revised: summary.revised, retired: summary.retired, added: summary.library, adoptedHash: treeHash(adopted) });
		}
		return summary;
	}

	private async reflect(
		task: Task,
		cands: Array<{ id: string; r: EditResult; probe: string; probeLabels?: string[] }>,
		composeNotes: string,
		adopted: Tree,
		finalLabel: string,
		lib: Library | null,
		used: UsedEntry[],
	): Promise<{ experience: string | null; revisions: Record<string, string> }> {
		const od = join(this.dir, "tasks", task.id, "edits", "reflect");
		const resPath = join(od, "result.json");
		if (existsSync(resPath)) return readJson(resPath, { experience: null, revisions: {} });
		const H = this.d.owned;
		return this.slot(this.d.improver).with(async () => {
			const wd = join(this.dir, "scratch", task.id, "reflect");
			rmrf(wd);
			const ws = join(wd, "ws");
			const rec = join(ws, "context", "record");
			writeText(join(rec, "task.md"), task.prompt);
			if (task.original) writeText(join(rec, "reference", "original-session.md"), task.original);
			const ref = this.view(task, "ref1");
			writeText(join(rec, "reference", "ref1.rollout.md"), ref.trajectory);
			writeText(join(rec, "reference", "ref1.deliverable.diff"), ref.deliverable);
			for (const c of cands) {
				const labels = c.probeLabels?.length ? c.probeLabels : [c.probe];
				const cd = join(rec, "candidates", c.id);
				writeTree(c.r.tree, join(cd, "harness"));
				writeText(join(cd, "diff.patch"), treeDiff(H, c.r.tree) || "(no change)");
				writeText(join(cd, "notes.md"), c.r.notes);
				this.writePoolRollouts(task, cd, labels);
			}
			writeText(join(rec, "compose", "compose1.notes.md"), composeNotes);
			const fin = this.view(task, finalLabel);
			writeTree(adopted, join(rec, "adopted", "harness"));
			writeText(join(rec, "adopted", "diff.patch"), treeDiff(H, adopted) || "(no change: the starting harness was kept)");
			writeText(join(rec, "adopted", "rollout.md"), fin.trajectory);
			writeText(join(rec, "adopted", "deliverable.diff"), fin.deliverable);
			writeText(join(ws, "context", "library", "INDEX.md"), lib ? lib.indexText([task.id]) : "# Library index\n\n(empty)\n");
			// Entries this task reused: editable copies the reflector may revise or retire.
			const before: Record<string, string> = {};
			for (const u of used) {
				const d = join(ws, "context", "library_used", u.entry);
				before[u.entry] = lib!.experience(u.entry);
				writeText(join(d, "EXPERIENCE.md"), before[u.entry]);
				writeTree(lib!.harness(u.entry), join(d, "harness"));
				writeJson(join(d, "this_task_use.json"), {
					cited_by_an_editor: u.cited,
					share_of_a_candidate_taken_from_it: u.containment,
					survived_into_adopted_harness: u.kept,
					history: lib!.stats(u.entry).uses,
				});
			}
			this.assertNoLeak(ws, task.hiddenMarkers);
			const editorThinking = this.d.config.editorThinkingLevel;
			makeEditorAgent(join(wd, "agent"), this.d.paths.agentDir, this.d.improver, this.route(`${task.id}.reflect`), editorThinking);
			const sandboxed = this.d.config.sandbox !== false && !(await sandboxProblem());
			const auth = join(this.d.paths.agentDir, "auth.json");
			mkdirp(od);
			this.d.log(`[${task.id}] reflector: working`);
			const r = await runPi({
				agentDir: join(wd, "agent"),
				...(sandboxed ? { sandbox: { writable: [wd, auth], network: true } } : {}),
				cwd: ws,
				prompt: prompt("reflect"),
				model: this.d.improver,
				thinking: editorThinking,
				eventsPath: join(od, "events.jsonl"),
				timeoutSec: this.d.config.editorTimeoutSec,
				flags: EDITOR_FLAGS,
				loopGuard: this.d.config.editorLoopGuard !== false,
				signal: this.d.signal,
				command: this.d.config.piCommand,
			});
			const f = join(ws, "EXPERIENCE.md");
			const experience = existsSync(f) && readFileSync(f, "utf8").trim() ? readFileSync(f, "utf8") : null;
			const revisions: Record<string, string> = {};
			for (const u of used) {
				const p = join(ws, "context", "library_used", u.entry, "EXPERIENCE.md");
				const text = existsSync(p) ? readFileSync(p, "utf8") : "";
				// A revision must still be an experience note (or a retirement), not a wipe.
				if (text.trim() && text !== before[u.entry] && (/^##\s*Lessons/im.test(text) || retiredReason(text))) revisions[u.entry] = text;
			}
			writeText(join(od, "trajectory.md"), r.trajectory);
			writeJson(resPath, { experience, revisions, cost: r.cost, final: r.final });
			this.editorCost += r.cost;
			rmrf(wd);
			this.ledger({ stage: "reflect", task: task.id, cost: r.cost, experience: !!experience, revised: Object.keys(revisions) });
			this.d.log(`[${task.id}] reflector: ${experience ? "new entry" : "no new entry"}${Object.keys(revisions).length ? `, revised ${Object.keys(revisions).length}` : ""}`);
			return { experience, revisions };
		});
	}

	// ------------------------------------------------------------ one installable overlay

	async consolidate(): Promise<EditResult> {
		this.d.stage?.("merge", "merging the lessons into one change for your pi");
		const entries = this.lib.entries();
		if (!entries.length) {
			return { tree: this.d.owned, notes: "KEEP_BASE -> the library has no supported lessons yet", cost: 0, validator: [], fellBack: false };
		}
		return this.editor(
			"consolidate",
			"consolidate",
			prompt("consolidate"),
			async (ctx) => {
				mkdirp(ctx);
				this.lib.exportTo(join(ctx, "library"));
			},
			this.d.owned,
			[],
			(notes, tree) => (treesEqual(tree, this.d.owned) ? [] : checkConsolidateNotes(notes, entries)),
		);
	}

	/** Changed files in the real config since `before` (sessions and our own state excluded). */
	configChanges(before: Record<string, string>): string[] {
		const after = configHash(this.d.paths.agentDir);
		return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => before[k] !== after[k]).sort();
	}
}

const VERBS = new Set(["kept", "merged", "generalized", "dropped"]);
const HEDGE = /\b(plausible|untested|unsupported|unverified|speculative|without (?:a |any )?(?:rollout )?contrast|no (?:rollout )?contrast|not (?:yet )?(?:tested|exercised|observed))\b/i;

/**
 * A hedge counts against a kept line only when it describes the component (the field
 * between the first and second arrows). Evidence legitimately mentions material that was
 * not installed ("replaced the unsupported caveat", "t3/ **Unsupported** lists ...",
 * "inert (no contrast) here"), and scanning prose rejected correct consolidations and
 * silently fell back to the old harness in job11 and job12.
 */
function keptHedge(line: string): string | null {
	const parts = line.split(/\s*->\s*/);
	const component = parts.length >= 3 ? parts[1] : line;
	const h = HEDGE.exec(component);
	return h ? h[0] : null;
}

/** Parse the anonymized selector's `<notes>` output (`SELECT <id>` or `KEEP_BASE`). */
export function parseSelection(notes: string, candidates: Record<string, Tree>, base: Tree): { chosen: string; tree: Tree } {
	for (const raw of notes.split("\n")) {
		const line = raw.replace(/^[\s>*`-]+/, "").trim();
		if (/^KEEP_BASE\b/i.test(line)) return { chosen: "KEEP_BASE", tree: base };
		const m = /^SELECT\s+([A-Za-z0-9_-]+)/i.exec(line);
		if (m && m[1] in candidates) return { chosen: m[1], tree: candidates[m[1]] };
	}
	return { chosen: "KEEP_BASE", tree: base };
}

/**
 * Evidence gate for the consolidator: every component that survives must cite the library
 * entry whose rollout contrast supports it, and must not be hedged as unsupported.
 */
export function checkConsolidateNotes(notes: string, entries: string[]): string[] {
	const errs: string[] = [];
	const lines = notes.split("\n").map((l) => l.replace(/^[\s>*`-]+/, "").trim()).filter((l) => /^[A-Za-z_]+\s*->/.test(l));
	if (!lines.length) return ["<notes> has no decision lines (`kept|merged|generalized|dropped -> <component> -> <evidence>`)"];
	for (const l of lines) {
		const verb = l.split(/\s*->/)[0].toLowerCase();
		if (verb === "keep_base") continue;
		if (!VERBS.has(verb)) {
			errs.push(`notes: unknown decision \`${verb}\` in "${l.slice(0, 120)}"; use kept, merged, generalized or dropped`);
			continue;
		}
		if (verb === "dropped") continue;
		if (!entries.some((e) => l.includes(e)))
			errs.push(`notes: "${l.slice(0, 120)}" cites no library entry (${entries.join(", ")}); drop the component or cite the entry whose rollout contrast supports it`);
		const h = keptHedge(l);
		if (h) errs.push(`notes: "${l.slice(0, 120)}" keeps a component described as "${h}"; unsupported components must be dropped`);
	}
	return errs;
}
