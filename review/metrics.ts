import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirp } from "../src/util.ts";

export type MechanismKind = "prompt" | "skill" | "script" | "extension" | "template" | "subagent" | "settings" | "infra" | "bench";
export type RoundOutcome = "gain" | "null" | "negative" | "mixed" | "infra";

export interface BenchRecord {
	kind: "bench";
	ts: string;
	runId: string;
	commit: string;
	round: string;
	model: string;
	task: string; // task id or "POOLED"
	arm: string; // "baseline" | "current" | "<overlay>"
	runs: number;
	meanPct: number; // 0..100
	perfect: number;
	passedSum: number;
	totalSum: number;
	medianSecs: number;
	toolCalls: number;
	toolErrors: number;
	skillReads: number;
	extensionFires: number;
	extensionErrors: number;
	medianFirstInputTokens: number | null;
	outputTokens: number;
	leaks: number;
	pValue?: number | null;
	overlayFiles: string[];
	mechanisms: MechanismKind[];
	why: string;
	source: "bench.ts" | "backfill-review-md";
}

export interface RoundRecord {
	kind: "round";
	ts: string;
	round: string;
	label: string;
	commit?: string;
	title: string;
	outcome: RoundOutcome;
	why: string;
	mechanisms: MechanismKind[];
	libraryEntries?: number;
	baselinePct?: number | null;
	candidatePct?: number | null;
	baselineCalls?: number | null;
	candidateCalls?: number | null;
	baselineSecs?: number | null;
	candidateSecs?: number | null;
	baselineErrors?: number | null;
	candidateErrors?: number | null;
	n?: number;
	taskScope?: string;
	source: "round" | "backfill-review-md";
}

export type HistoryRecord = BenchRecord | RoundRecord;

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const HISTORY_PATH = join(REPO, "review", "metrics", "history.jsonl");

const BUILTIN_TOOLS = new Set(["read", "bash", "edit", "write", "grep", "find", "ls", "powershell", "codemode", "tool_search"]);

/** Classify which harness mechanisms an overlay tree touches. */
export function overlayMechanisms(files: string[]): MechanismKind[] {
	const out = new Set<MechanismKind>();
	for (const f of files) {
		if (f === "APPEND_SYSTEM.md") out.add("prompt");
		else if (/^skills\/[^/]+\/scripts\//.test(f)) out.add("script");
		else if (f.startsWith("skills/")) out.add("skill");
		else if (f.startsWith("extensions/") && f.endsWith(".ts")) out.add("extension");
		else if (f.startsWith("prompts/")) out.add("template");
		else if (f === "settings.json") out.add("settings");
	}
	return [...out];
}

/**
 * Count observable extension fires in a run from its tool counts and events stream:
 * custom tool invocations (tools outside Pi's built-ins) + custom extension messages
 * injected into the conversation (e.g., agent_before_settle finish checks).
 */
export function countExtensionFires(eventsJsonl: string, tools: Record<string, number>, hasExtensions: boolean): number {
	if (!hasExtensions) return 0;
	let fires = 0;
	for (const [name, count] of Object.entries(tools)) {
		if (!BUILTIN_TOOLS.has(name)) fires += count;
	}
	for (const line of eventsJsonl.split("\n")) {
		if (!line.trim()) continue;
		try {
			const e = JSON.parse(line) as { type?: string; message?: { role?: string; customType?: string } };
			if (e.type === "message_end" && e.message?.customType && e.message.customType !== "pi-autotune-report") fires++;
		} catch {
			/* ignore malformed lines */
		}
	}
	return fires;
}

export function readHistory(path = HISTORY_PATH): HistoryRecord[] {
	if (!existsSync(path)) return [];
	const out: HistoryRecord[] = [];
	for (const line of readFileSync(path, "utf8").split("\n")) {
		if (!line.trim()) continue;
		try {
			out.push(JSON.parse(line) as HistoryRecord);
		} catch {
			/* ignore malformed line */
		}
	}
	return out;
}

export function appendHistory(records: HistoryRecord[], path = HISTORY_PATH): void {
	if (!records.length) return;
	mkdirp(dirname(path));
	const body = `${records.map((r) => JSON.stringify(r)).join("\n")}\n`;
	appendFileSync(path, body, "utf8");
}
