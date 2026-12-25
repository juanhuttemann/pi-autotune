import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appendHistory, type BenchRecord, countExtensionFires, overlayMechanisms, readHistory, type RoundRecord } from "../review/metrics.ts";
import { buildTimeline, generateReport } from "../review/report.ts";
import { rmrf } from "../src/util.ts";

test("overlayMechanisms classifies prompt, skill, script, extension, template, settings", () => {
	assert.deepEqual(
		overlayMechanisms([
			"APPEND_SYSTEM.md",
			"skills/foo/SKILL.md",
			"skills/foo/scripts/run.py",
			"extensions/guard.ts",
			"extensions/guard.check.json",
			"prompts/audit.md",
			"settings.json",
		]).sort(),
		["extension", "prompt", "script", "settings", "skill", "template"],
	);
});

test("countExtensionFires counts custom tools and custom messages only when extensions exist", () => {
	const events = [
		JSON.stringify({ type: "message_end", message: { role: "custom", customType: "finish-check", content: "missing file" } }),
		JSON.stringify({ type: "message_end", message: { role: "custom", customType: "pi-autotune-report", content: "ignore me" } }),
	].join("\n");
	assert.equal(countExtensionFires(events, { bash: 3, read: 2, my_validator: 2 }, true), 3);
	assert.equal(countExtensionFires(events, { bash: 3, my_validator: 2 }, false), 0);
});

test("buildTimeline synthesizes untagged-free bench runs and generateReport writes valid SVGs + PROGRESS.md", () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-autotune-report-"));
	try {
		const hist = join(dir, "history.jsonl");
		const r1: RoundRecord = {
			kind: "round",
			ts: "2026-12-25T00:00:00Z",
			round: "1",
			label: "R1",
			title: "baseline",
			outcome: "null",
			why: "no gain yet",
			mechanisms: ["prompt"],
			libraryEntries: 1,
			baselinePct: 98,
			candidatePct: 98,
			baselineCalls: 20,
			candidateCalls: 19,
			baselineSecs: 100,
			candidateSecs: 105,
			n: 3,
			taskScope: "b1",
			source: "round",
		};
		const bBase: BenchRecord = {
			kind: "bench",
			ts: "2026-12-25T01:00:00Z",
			runId: "bench-1",
			commit: "abc1234",
			round: "2",
			model: "m/x",
			task: "b27",
			arm: "baseline",
			runs: 3,
			meanPct: 100,
			perfect: 3,
			passedSum: 12,
			totalSum: 12,
			medianSecs: 300,
			toolCalls: 90,
			toolErrors: 6,
			skillReads: 0,
			extensionFires: 0,
			extensionErrors: 0,
			medianFirstInputTokens: 5000,
			outputTokens: 4000,
			leaks: 0,
			overlayFiles: [],
			mechanisms: [],
			why: "test ext",
			source: "bench.ts",
		};
		const bCand: BenchRecord = {
			...bBase,
			arm: "guard",
			toolCalls: 45,
			toolErrors: 1,
			medianSecs: 180,
			extensionFires: 3,
			overlayFiles: ["extensions/guard.ts"],
			mechanisms: ["extension"],
		};
		appendHistory([r1, bBase, bCand], hist);
		const recs = readHistory(hist);
		assert.equal(recs.length, 3);
		const tl = buildTimeline(recs);
		assert.equal(tl.rounds.length, 2);
		assert.equal(tl.rounds[1].outcome, "gain");
		assert.equal(tl.rounds[1].baselineCalls, 30);
		assert.equal(tl.rounds[1].candidateCalls, 15);

		const out = generateReport(hist, dir);
		assert.equal(out.charts.length, 3);
		for (const c of out.charts) {
			assert.ok(existsSync(c), `missing chart ${c}`);
			const svg = readFileSync(c, "utf8");
			assert.ok(svg.startsWith("<?xml"), `${c} should be valid XML SVG`);
			assert.ok(svg.includes("</svg>"), `${c} should close svg tag`);
		}
		const md = readFileSync(out.markdown, "utf8");
		assert.ok(md.includes("charts/accuracy-over-time.svg"));
		assert.ok(md.includes("charts/efficiency-over-time.svg"));
		assert.ok(md.includes("charts/timeline-and-mechanisms.svg"));
		assert.ok(md.includes("R2"));
		assert.ok(md.includes("test ext"));
	} finally {
		rmrf(dir);
	}
});
