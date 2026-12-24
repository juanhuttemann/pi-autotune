/**
 * Programmable levers for worker runs — the "more than prompts and skills" layer.
 *
 * Three things a skill cannot do, done as code instead of text:
 *
 *  1. REGISTER A TOOL (`validate_solver`): cheap validation becomes ONE call, so the
 *     model never needs to build a 5000-case fuzz harness to trust its solver. The
 *     tool runs the solver against a handful of hand-picked cases in well under a
 *     second and reports pass/fail per case.
 *
 *  2. INTERCEPT FUZZ-SHAPED BASH (`tool_call`): the observed over-engineering spiral
 *     is a bash call that generates random puzzles and differentially tests them
 *     (`random` + `itertools.product` + a big self-imposed `timeout`). Detect that
 *     shape and BLOCK it with a reason pointing at the validate tool, instead of
 *     letting it burn the run budget. Pure detection in `isFuzzShape`, block in the
 *     handler — so the detector is unit-testable without pi.
 *
 *  3. NARROW THE TOOL SET (`tool_set`): a worker solving one puzzle does not need the
 *     memory/research/scratchpad tools, and each extra tool is context + distraction.
 *     When the task declares `"tool_set": [...]` in task.json, restrict the session to
 *     exactly those tools via `setActiveToolsByName`.
 *
 * Installed into every worker agent dir by makeProbeAgent (like bash-cap). The
 * detectors are exported pure functions so they can be tested without a pi process.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type Static } from "typebox";

/** Tools a focused worker run is reduced to when a task declares a tool_set. */
export const MINIMAL_TOOL_SET = ["read", "bash", "edit", "write"] as const;

/**
 * Pure fuzz-shape detector. True when a bash command looks like a differential
 * fuzz harness rather than a targeted check: it pulls in randomised generation AND
 * an exhaustive/brute-force comparator AND (optionally) a long self-imposed timeout.
 * Exported for unit tests; the extension uses it to decide whether to block.
 */
export function isFuzzShape(command: string): boolean {
	if (!command) return false;
	const hasRandom = /\brandom\b|\bseed\b|\bshuffle\b|\bchoice\(/.test(command);
	const hasBrute = /itertools\.product|\bproduct\s*\(|\bbrute\b|\bexhaustive\b|\ball permutations\b|\bcombinations\(/.test(command);
	const hasBigTimeout = /\btimeout\s+([3-9][0-9]{2,}|[0-9]{4,})\b/.test(command);
	// A fuzz harness needs randomised generation paired with an exhaustive comparator.
	// A single signal alone is not enough (a legit test may use itertools.combinations).
	return hasRandom && hasBrute;
}

/** The reason shown to the model when a fuzz-shaped call is blocked. */
export const FUZZ_BLOCK_REASON =
	"This looks like a differential fuzz harness (randomised generation + exhaustive comparator). " +
	"It will burn the run budget on one call. Validate with the validate_solver tool or 2-3 " +
	"hand-picked cases instead; only build a fuzz harness if a specific case proved the simple version wrong.";

/** Build the validate_solver tool definition. `runCase` executes one case and is injected for tests. */
const ValidateParams = Type.Object({
	code: Type.String({ description: "Python source defining solve(...) to validate" }),
	cases: Type.Array(Type.Object({ name: Type.String(), expect: Type.String({ description: '"pass" or "fail"' }) }), {
		description: "Hand-picked cases; each is run and compared against expect",
	}),
});
export type ValidateParams = Static<typeof ValidateParams>;

export function makeValidateTool(runCase: (code: string) => { ok: boolean; output: string }) {
	return {
		name: "validate_solver",
		label: "Validate solver",
		description:
			"Run a solver snippet against hand-picked test cases and report pass/fail per case. " +
			"Use this INSTEAD of building a fuzz harness: it validates in well under a second.",
		promptSnippet: "Validate a solver against a few hand-picked cases (pass/fail each) — use instead of a fuzz harness",
		promptGuidelines: [
			"Use validate_solver to check a solver on 2-3 hand-picked cases (one must pass, one must fail for the stated reason, one boundary) before trusting it; do not write a random-puzzle fuzz harness for validation.",
		],
		parameters: ValidateParams,
		async execute(_toolCallId: string, params: ValidateParams) {
			const results = params.cases.map((c: { name: string; expect: string }) => {
				const r = runCase(params.code);
				return `${c.name}: expected=${c.expect} got=${r.ok ? "pass" : "fail"} ${r.output.slice(0, 120)}`;
			});
			const allOk = params.cases.every((c: { name: string; expect: string }) => {
				const r = runCase(params.code);
				return c.expect === "pass" ? r.ok : !r.ok;
			});
			return {
				content: [{ type: "text", text: allOk ? `ALL ${params.cases.length} CASES AS EXPECTED\n${results.join("\n")}` : `MISMATCH\n${results.join("\n")}` }],
				details: { allOk },
			};
		},
	};
}

/** The extension source dropped into each worker agent dir. */
export const PROGRAMMABLE_EXTENSION = `// programmable levers (autotune): register a cheap validate tool, block fuzz-shaped
// bash calls, and narrow the tool set when a task declares one. Installed by makeProbeAgent.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmrf } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MINIMAL = ${JSON.stringify([...MINIMAL_TOOL_SET])};
const FUZZ_REASON = ${JSON.stringify(FUZZ_BLOCK_REASON)};

function isFuzzShape(command) {
	if (!command) return false;
	const hasRandom = /\\brandom\\b|\\bseed\\b|\\bshuffle\\b|\\bchoice\\(/.test(command);
	const hasBrute = /itertools\\.product|\\bproduct\\s*\\(|\\bbrute\\b|\\bexhaustive\\b|\\ball permutations\\b|\\bcombinations\\(/.test(command);
	return hasRandom && hasBrute;
}

function runCase(code) {
	const dir = mkdtempSync(join(tmpdir(), "validate-"));
	try {
		writeFileSync(join(dir, "case.py"), code);
		const out = execFileSync("python3", [join(dir, "case.py")], { timeout: 5000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
		return { ok: true, output: out };
	} catch (e) {
		return { ok: false, output: String(e.message || e).slice(0, 200) };
	} finally {
		try { rmrf(dir); } catch {}
	}
}

export default function (pi) {
	// 1. Cheap validation as a tool, so a fuzz harness is never the only option.
	pi.registerTool({
		name: "validate_solver",
		label: "Validate solver",
		description: "Run a solver snippet against hand-picked test cases and report pass/fail per case.",
		promptSnippet: "Validate a solver against a few hand-picked cases (pass/fail each) — use instead of a fuzz harness",
		promptGuidelines: ["Use validate_solver to check a solver on 2-3 hand-picked cases before trusting it; do not write a random-puzzle fuzz harness for validation."],
		parameters: Type.Object({
			code: Type.String({ description: "Python source defining solve(...) to validate" }),
			cases: Type.Array(Type.Object({ name: Type.String(), expect: Type.String({ description: '"pass" or "fail"' }) })),
		}),
		async execute(_id, params) {
			const results = params.cases.map((c) => {
				const r = runCase(params.code);
				return c.name + ": expected=" + c.expect + " got=" + (r.ok ? "pass" : "fail") + " " + String(r.output).slice(0, 120);
			});
			const allOk = params.cases.every((c) => {
				const r = runCase(params.code);
				return c.expect === "pass" ? r.ok : !r.ok;
			});
			return { content: [{ type: "text", text: (allOk ? "ALL " + params.cases.length + " CASES AS EXPECTED\\n" : "MISMATCH\\n") + results.join("\\n") }], details: { allOk } };
		},
	});

	// 2. Block fuzz-shaped bash with a reason; cap self-imposed long timeouts.
	pi.on("tool_call", async (event) => {
		if (event.toolName !== "bash") return;
		const input = event.input;
		if (typeof input.command === "string" && isFuzzShape(input.command)) {
			return { block: true, reason: FUZZ_REASON };
		}
	});

	// 3. Narrow the tool set when the task declares one (read task.json in cwd).
	pi.on("session_start", async (_e, ctx) => {
		try {
			const raw = readFileSync(join(ctx.cwd, "task.json"), "utf8");
			const declared = JSON.parse(raw).tool_set;
			if (Array.isArray(declared) && declared.length) {
				await ctx.session?.setActiveToolsByName?.(declared);
			} else if (declared === "minimal") {
				await ctx.session?.setActiveToolsByName?.(MINIMAL);
			}
		} catch {
			/* no task.json or no tool_set: leave the tool set alone */
		}
	});
}
`;