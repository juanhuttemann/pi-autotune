#!/usr/bin/env node
// Generates visual progress charts (SVG) and review/PROGRESS.md from review/metrics/history.jsonl.
// Zero external dependencies; safe to re-run after every round (`npm run report`).
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdirp, writeText } from "../src/util.ts";
import { type BenchRecord, HISTORY_PATH, type HistoryRecord, type MechanismKind, readHistory, type RoundOutcome, type RoundRecord } from "./metrics.ts";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const esc = (s: string) =>
	s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const trunc = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

const OUTCOME_COLOR: Record<RoundOutcome, string> = {
	gain: "#059669",
	mixed: "#d97706",
	null: "#64748b",
	negative: "#dc2626",
	infra: "#2563eb",
};

const OUTCOME_BG: Record<RoundOutcome, string> = {
	gain: "#d1fae5",
	mixed: "#fef3c7",
	null: "#f1f5f9",
	negative: "#fee2e2",
	infra: "#dbeafe",
};

const OUTCOME_LABEL: Record<RoundOutcome, string> = {
	gain: "GAIN",
	mixed: "MIXED",
	null: "NULL",
	negative: "NEG",
	infra: "INFRA",
};

/**
 * Merge explicit `round` records with any new `bench` runs whose round does not yet have a
 * `round` summary, so charts stay current even right after `review/bench.ts` runs.
 */
export function buildTimeline(records: HistoryRecord[]): { rounds: RoundRecord[]; benches: BenchRecord[] } {
	const rounds: RoundRecord[] = [];
	const benches: BenchRecord[] = [];
	for (const r of records) {
		if (r.kind === "round") rounds.push(r);
		else benches.push(r);
	}
	const seenRounds = new Set(rounds.map((r) => r.round));
	const byRound = new Map<string, BenchRecord[]>();
	for (const b of benches) {
		if (b.round === "untagged" || seenRounds.has(b.round)) continue;
		const arr = byRound.get(b.round) ?? [];
		arr.push(b);
		byRound.set(b.round, arr);
	}
	for (const [round, rows] of byRound) {
		const pooled = rows.filter((r) => r.task === "POOLED");
		const pick = pooled.length ? pooled : rows;
		const base = pick.find((r) => r.arm === "baseline");
		const cand = pick.find((r) => r.arm !== "baseline");
		const mechs = new Set<MechanismKind>(["bench"]);
		for (const r of pick) for (const m of r.mechanisms) mechs.add(m);
		let outcome: RoundOutcome = "null";
		if (base && cand) {
			if (cand.meanPct > base.meanPct + 0.5 || (cand.meanPct >= base.meanPct && base.toolCalls > 0 && cand.toolCalls <= base.toolCalls * 0.8 && cand.toolErrors <= base.toolErrors))
				outcome = "gain";
			else if (cand.meanPct < base.meanPct - 1 || (base.medianSecs > 0 && cand.medianSecs > base.medianSecs * 1.5)) outcome = "negative";
		}
		rounds.push({
			kind: "round",
			ts: pick[0].ts,
			round,
			label: `R${round}`,
			commit: pick[0].commit,
			title: `${pick[0].task} bench (${cand ? `${base?.arm ?? "none"} vs ${cand.arm}` : pick[0].arm})`,
			outcome,
			why: pick.find((r) => r.why)?.why || "Auto-summarized from review/bench.ts run",
			mechanisms: [...mechs],
			baselinePct: base?.meanPct ?? null,
			candidatePct: cand?.meanPct ?? null,
			baselineCalls: base && base.runs ? Math.round((base.toolCalls / base.runs) * 10) / 10 : null,
			candidateCalls: cand && cand.runs ? Math.round((cand.toolCalls / cand.runs) * 10) / 10 : null,
			baselineSecs: base?.medianSecs ?? null,
			candidateSecs: cand?.medianSecs ?? null,
			baselineErrors: base && base.runs ? Math.round((base.toolErrors / base.runs) * 10) / 10 : null,
			candidateErrors: cand && cand.runs ? Math.round((cand.toolErrors / cand.runs) * 10) / 10 : null,
			n: cand?.runs ?? base?.runs,
			taskScope: [...new Set(rows.filter((r) => r.task !== "POOLED").map((r) => r.task))].slice(0, 3).join(", "),
			source: "round",
		});
	}
	return { rounds, benches };
}

function svgFrame(w: number, h: number, title: string, subtitle: string, body: string): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(title)}">
  <style>
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; fill: #0f172a; }
    .title { font-size: 16px; font-weight: 700; }
    .sub { font-size: 11.5px; fill: #475569; }
    .axis { font-size: 10.5px; fill: #475569; }
    .label { font-size: 10.5px; font-weight: 600; }
    .small { font-size: 9.5px; fill: #475569; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; }
  </style>
  <rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="10" fill="#ffffff" stroke="#e2e8f0"/>
  <text x="24" y="30" class="title">${esc(title)}</text>
  <text x="24" y="48" class="sub">${esc(subtitle)}</text>
${body}
</svg>
`;
}

/** 1. Accuracy over rounds (baseline vs candidate/installed) + saturation ceiling + "why" callouts. */
export function renderAccuracySvg(rounds: RoundRecord[]): string {
	const pts = rounds.filter((r) => r.baselinePct != null || r.candidatePct != null);
	const W = 940;
	const H = 410;
	const padL = 62;
	const padR = 32;
	const padT = 84;
	const padB = 112;
	const plotW = W - padL - padR;
	const plotH = H - padT - padB;
	const xInset = 36;
	const yMin = 80;
	const yMax = 102;
	const xAt = (i: number) => (pts.length <= 1 ? padL + plotW / 2 : padL + xInset + (i / (pts.length - 1)) * (plotW - xInset * 2));
	const yAt = (v: number) => padT + ((yMax - Math.max(yMin, Math.min(yMax, v))) / (yMax - yMin)) * plotH;

	const parts: string[] = [];

	// Legend
	parts.push(
		`  <g transform="translate(560, 22)">
    <line x1="0" y1="7" x2="22" y2="7" stroke="#64748b" stroke-width="2" stroke-dasharray="5,3"/>
    <circle cx="11" cy="7" r="4" fill="#ffffff" stroke="#64748b" stroke-width="2"/>
    <text x="28" y="11" class="axis">Empty baseline</text>
    <line x1="125" y1="7" x2="147" y2="7" stroke="#2563eb" stroke-width="2.5"/>
    <circle cx="136" cy="7" r="4.5" fill="#2563eb"/>
    <text x="153" y="11" class="axis">Candidate / overlay (colored by outcome)</text>
  </g>`,
	);

	// Saturation band 95..100%
	const satTop = yAt(100);
	const satBot = yAt(95);
	parts.push(`  <rect x="${padL}" y="${satTop.toFixed(1)}" width="${plotW}" height="${(satBot - satTop).toFixed(1)}" fill="#fef9c3" opacity="0.55"/>`);
	parts.push(`  <text x="${W - padR - 8}" y="${(satBot - 5).toFixed(1)}" text-anchor="end" class="small" style="fill:#854d0e;font-weight:600">Saturation ceiling (95–100%): bare model leaves little accuracy headroom</text>`);

	// Gridlines
	for (const tick of [80, 85, 90, 95, 100]) {
		const y = yAt(tick);
		parts.push(`  <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="${tick === 100 ? "#cbd5e1" : "#e2e8f0"}" stroke-width="1"/>`);
		parts.push(`  <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" class="axis">${tick}%</text>`);
	}

	if (!pts.length) {
		parts.push(`  <text x="${W / 2}" y="${padT + plotH / 2}" text-anchor="middle" class="sub">No benchmark accuracy points recorded yet.</text>`);
		return svgFrame(W, H, "Accuracy Over Time (Baseline vs Harness Overlay)", "No bench runs recorded in history.jsonl yet.", parts.join("\n"));
	}

	// Polyline paths
	const basePts = pts.map((r, i) => (r.baselinePct != null ? `${xAt(i).toFixed(1)},${yAt(r.baselinePct).toFixed(1)}` : null)).filter(Boolean);
	const candPts = pts.map((r, i) => (r.candidatePct != null ? `${xAt(i).toFixed(1)},${yAt(r.candidatePct).toFixed(1)}` : null)).filter(Boolean);
	if (basePts.length > 1)
		parts.push(`  <polyline fill="none" stroke="#64748b" stroke-width="2" stroke-dasharray="5,4" points="${basePts.join(" ")}"/>`);
	if (candPts.length > 1)
		parts.push(`  <polyline fill="none" stroke="#2563eb" stroke-width="2.5" points="${candPts.join(" ")}"/>`);

	// Points & annotations
	for (let i = 0; i < pts.length; i++) {
		const r = pts[i];
		const x = xAt(i);
		parts.push(`  <line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${padT + plotH}" stroke="#f1f5f9" stroke-width="1"/>`);
		// X-axis label + task scope
		parts.push(`  <text x="${x.toFixed(1)}" y="${padT + plotH + 18}" text-anchor="middle" class="label">${esc(r.label)}</text>`);
		parts.push(`  <text x="${x.toFixed(1)}" y="${padT + plotH + 32}" text-anchor="middle" class="small">${esc(trunc(r.taskScope ?? "", 14))}</text>`);
		if (r.n) parts.push(`  <text x="${x.toFixed(1)}" y="${padT + plotH + 44}" text-anchor="middle" class="small">n=${r.n}</text>`);

		if (r.baselinePct != null) {
			const yb = yAt(r.baselinePct);
			parts.push(`  <circle cx="${x.toFixed(1)}" cy="${yb.toFixed(1)}" r="4.5" fill="#ffffff" stroke="#64748b" stroke-width="2"/>`);
		}
		if (r.candidatePct != null) {
			const yc = yAt(r.candidatePct);
			const col = OUTCOME_COLOR[r.outcome];
			parts.push(`  <circle cx="${x.toFixed(1)}" cy="${yc.toFixed(1)}" r="5.5" fill="${col}" stroke="#ffffff" stroke-width="1.5"/>`);
			const diff = r.baselinePct != null ? Math.round((r.candidatePct - r.baselinePct) * 10) / 10 : null;
			const tag =
				r.outcome === "gain" && r.baselineCalls && r.candidateCalls
					? `${r.candidatePct}% (${Math.round(((r.candidateCalls - r.baselineCalls) / r.baselineCalls) * 100)}% calls)`
					: diff !== null && diff !== 0
						? `${r.candidatePct}% (${diff > 0 ? "+" : ""}${diff}%)`
						: `${r.candidatePct}%`;
			const dy = i === 0 ? 18 : r.candidatePct >= 99 ? (i % 2 === 0 ? -12 : 18) : r.candidatePct < 94 ? 18 : -12;
			parts.push(`  <text x="${x.toFixed(1)}" y="${(yc + dy).toFixed(1)}" text-anchor="middle" class="label" style="fill:${col}">${esc(tag)}</text>`);
		} else if (r.baselinePct != null) {
			const yb = yAt(r.baselinePct);
			parts.push(`  <text x="${x.toFixed(1)}" y="${(yb - 10).toFixed(1)}" text-anchor="middle" class="small">${r.baselinePct}% cal</text>`);
		}
	}

	// Bottom "WHY" callout bar
	const keyNotes = [
		"Key inflection points:",
		"R6a (-3.2%): bloated 2.8k APPEND + 80-line skill hurt accuracy",
		"R8b (-6.7%): threshold rules doubled cost on b15",
		"R9c (GAIN): ship-when-correct cut b27 calls -58% at 100% acc",
	];
	parts.push(`  <rect x="24" y="${H - 52}" width="${W - 48}" height="38" rx="6" fill="#f8fafc" stroke="#e2e8f0"/>`);
	parts.push(`  <text x="36" y="${H - 36}" class="small" style="font-weight:600;fill:#0f172a">${esc(keyNotes[0])}  ${esc(keyNotes[1])}  ·  ${esc(keyNotes[2])}</text>`);
	parts.push(`  <text x="36" y="${H - 21}" class="small" style="fill:#065f46;font-weight:600">${esc(keyNotes[3])}  ·  Next lever: unsaturated open-world tasks (M5) &amp; k&gt;1 recursion (M4)</text>`);

	return svgFrame(
		W,
		H,
		"Harness Accuracy Over Time (Baseline vs Overlay)",
		`Tracks ${pts.length} measured benchmark rounds from review/metrics/history.jsonl — most current tasks saturate near 98–100%.`,
		parts.join("\n"),
	);
}

/** 2. Efficiency over rounds: Tool Calls/Run (left) + Median Latency & Tool Errors (right). */
export function renderEfficiencySvg(rounds: RoundRecord[]): string {
	const callRows = rounds.filter((r) => r.baselineCalls != null && r.candidateCalls != null);
	const secRows = rounds.filter((r) => r.baselineSecs != null && r.candidateSecs != null);
	const W = 940;
	const H = 390;
	const parts: string[] = [];

	// Legend
	parts.push(
		`  <g transform="translate(650, 22)">
    <rect x="0" y="1" width="12" height="12" rx="2" fill="#94a3b8"/>
    <text x="17" y="11" class="axis">Baseline</text>
    <rect x="82" y="1" width="12" height="12" rx="2" fill="#059669"/>
    <text x="99" y="11" class="axis">Improved</text>
    <rect x="166" y="1" width="12" height="12" rx="2" fill="#dc2626"/>
    <text x="183" y="11" class="axis">Slower / More calls</text>
  </g>`,
	);

	// Left panel: Tool Calls per Run
	const lx = 24;
	const ly = 72;
	const lw = 432;
	const lh = 264;
	parts.push(`  <rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" rx="8" fill="#f8fafc" stroke="#e2e8f0"/>`);
	parts.push(`  <text x="${lx + 14}" y="${ly + 22}" class="label" style="font-size:12.5px">Tool Calls per Run (lower = less wasted work)</text>`);

	const maxCalls = Math.max(10, ...callRows.flatMap((r) => [r.baselineCalls ?? 0, r.candidateCalls ?? 0]));
	const rowHCalls = callRows.length ? Math.min(54, (lh - 44) / callRows.length) : 50;
	for (let i = 0; i < callRows.length; i++) {
		const r = callRows[i];
		const y = ly + 38 + i * rowHCalls;
		const b = r.baselineCalls!;
		const c = r.candidateCalls!;
		const barX = lx + 82;
		const barMaxW = lw - 186;
		const bw = (b / maxCalls) * barMaxW;
		const cw = (c / maxCalls) * barMaxW;
		const pctDiff = b > 0 ? Math.round(((c - b) / b) * 100) : 0;
		const good = c < b;
		const col = good ? "#059669" : c > b ? "#dc2626" : "#64748b";
		parts.push(`  <text x="${lx + 12}" y="${(y + 13).toFixed(1)}" class="label">${esc(r.label)}</text>`);
		parts.push(`  <text x="${lx + 12}" y="${(y + 26).toFixed(1)}" class="small">${esc(trunc(r.taskScope ?? "", 11))}</text>`);
		parts.push(`  <rect x="${barX}" y="${(y + 2).toFixed(1)}" width="${Math.max(2, bw).toFixed(1)}" height="12" rx="3" fill="#94a3b8"/>`);
		parts.push(`  <text x="${(barX + bw + 5).toFixed(1)}" y="${(y + 12).toFixed(1)}" class="small">${b}</text>`);
		parts.push(`  <rect x="${barX}" y="${(y + 17).toFixed(1)}" width="${Math.max(2, cw).toFixed(1)}" height="12" rx="3" fill="${col}"/>`);
		parts.push(`  <text x="${(barX + cw + 5).toFixed(1)}" y="${(y + 27).toFixed(1)}" class="label" style="fill:${col}">${c} (${pctDiff > 0 ? "+" : ""}${pctDiff}%)</text>`);
	}

	// Right panel: Median Latency (s) + Tool Errors
	const rx = 474;
	const ry = 72;
	const rw = 442;
	const rh = 264;
	parts.push(`  <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="8" fill="#f8fafc" stroke="#e2e8f0"/>`);
	parts.push(`  <text x="${rx + 14}" y="${ry + 22}" class="label" style="font-size:12.5px">Median Wall-Clock (s) &amp; Tool Errors / Run</text>`);

	const maxSecs = Math.max(60, ...secRows.flatMap((r) => [r.baselineSecs ?? 0, r.candidateSecs ?? 0]));
	const rowHSecs = secRows.length ? Math.min(40, (rh - 40) / secRows.length) : 40;
	for (let i = 0; i < secRows.length; i++) {
		const r = secRows[i];
		const y = ry + 36 + i * rowHSecs;
		const b = r.baselineSecs!;
		const c = r.candidateSecs!;
		const barX = rx + 76;
		const barMaxW = rw - 224;
		const bw = (b / maxSecs) * barMaxW;
		const cw = (c / maxSecs) * barMaxW;
		const col = c <= b * 0.95 ? "#059669" : c >= b * 1.15 ? "#dc2626" : "#2563eb";
		const errNote = r.baselineErrors != null && r.candidateErrors != null ? `err ${r.baselineErrors}→${r.candidateErrors}` : "";
		parts.push(`  <text x="${rx + 12}" y="${(y + 11).toFixed(1)}" class="label">${esc(r.label)}</text>`);
		parts.push(`  <text x="${rx + 12}" y="${(y + 23).toFixed(1)}" class="small">${esc(trunc(r.taskScope ?? "", 10))}</text>`);
		parts.push(`  <rect x="${barX}" y="${(y + 1).toFixed(1)}" width="${Math.max(2, bw).toFixed(1)}" height="10" rx="2" fill="#94a3b8"/>`);
		parts.push(`  <text x="${(barX + bw + 5).toFixed(1)}" y="${(y + 10).toFixed(1)}" class="small">${b}s</text>`);
		parts.push(`  <rect x="${barX}" y="${(y + 13).toFixed(1)}" width="${Math.max(2, cw).toFixed(1)}" height="10" rx="2" fill="${col}"/>`);
		parts.push(`  <text x="${(barX + cw + 5).toFixed(1)}" y="${(y + 22).toFixed(1)}" class="small" style="fill:${col};font-weight:600">${c}s ${esc(errNote)}</text>`);
	}

	// Footer takeaway
	parts.push(`  <text x="24" y="${H - 22}" class="sub">Why: R9c (ship-when-correct) cut calls -58% and errors -79% on b27 without changing wall-clock variance; R8b &amp; R9b show prompt/skill bloat adds cost.</text>`);

	return svgFrame(
		W,
		H,
		"Efficiency Over Time: Tool Calls, Latency & Errors",
		"Paired baseline vs candidate measurements across rounds — distinguishes genuine efficiency wins from prompt bloat.",
		parts.join("\n"),
	);
}

/** 3. Round outcomes, experience library growth, and Pi / Harness² surface coverage matrix. */
export function renderTimelineSvg(rounds: RoundRecord[]): string {
	const W = 940;
	const H = 430;
	const parts: string[] = [];

	// Top panel: Round outcome timeline + Library size curve
	const tx = 24;
	const ty = 70;
	const tw = W - 48;
	const th = 165;
	parts.push(`  <rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="8" fill="#f8fafc" stroke="#e2e8f0"/>`);
	parts.push(`  <text x="${tx + 14}" y="${ty + 22}" class="label" style="font-size:12.5px">Review Rounds: Outcomes &amp; Experience Library Growth</text>`);

	// Outcome legend
	const legItems: RoundOutcome[] = ["gain", "mixed", "null", "negative", "infra"];
	let lx = tx + 440;
	for (const k of legItems) {
		parts.push(`  <rect x="${lx}" y="${ty + 10}" width="48" height="16" rx="8" fill="${OUTCOME_BG[k]}" stroke="${OUTCOME_COLOR[k]}"/>`);
		parts.push(`  <text x="${lx + 24}" y="${ty + 21}" text-anchor="middle" class="small" style="fill:${OUTCOME_COLOR[k]};font-weight:700">${OUTCOME_LABEL[k]}</text>`);
		lx += 56;
	}

	const n = Math.max(1, rounds.length);
	const plotX = tx + 36;
	const plotW = tw - 72;
	const pillY = ty + 46;
	const libTop = ty + 84;
	const libBot = ty + th - 26;
	const maxLib = Math.max(10, ...rounds.map((r) => r.libraryEntries ?? 0));
	const xAt = (i: number) => (n === 1 ? plotX + plotW / 2 : plotX + (i / (n - 1)) * plotW);
	const yLib = (v: number) => libBot - (v / maxLib) * (libBot - libTop);

	// Library line
	const libPts = rounds
		.map((r, i) => (r.libraryEntries != null ? `${xAt(i).toFixed(1)},${yLib(r.libraryEntries).toFixed(1)}` : null))
		.filter(Boolean);
	if (libPts.length > 1) {
		parts.push(`  <polyline fill="none" stroke="#7c3aed" stroke-width="2.2" points="${libPts.join(" ")}"/>`);
	}
	parts.push(`  <text x="${plotX - 6}" y="${libTop + 4}" text-anchor="end" class="small" style="fill:#7c3aed">lib:${maxLib}</text>`);
	parts.push(`  <text x="${plotX - 6}" y="${libBot + 3}" text-anchor="end" class="small" style="fill:#7c3aed">0</text>`);

	const pillW = Math.max(24, Math.min(42, Math.floor(plotW / Math.max(1, n)) - 6));
	for (let i = 0; i < rounds.length; i++) {
		const r = rounds[i];
		const x = xAt(i);
		const col = OUTCOME_COLOR[r.outcome];
		const bg = OUTCOME_BG[r.outcome];
		parts.push(`  <rect x="${(x - pillW / 2).toFixed(1)}" y="${pillY}" width="${pillW}" height="18" rx="9" fill="${bg}" stroke="${col}"/>`);
		parts.push(`  <text x="${x.toFixed(1)}" y="${pillY + 12}" text-anchor="middle" class="small" style="fill:${col};font-weight:700">${esc(OUTCOME_LABEL[r.outcome])}</text>`);
		parts.push(`  <text x="${x.toFixed(1)}" y="${ty + th - 8}" text-anchor="middle" class="label">${esc(r.label)}</text>`);
		if (r.libraryEntries != null) {
			const y = yLib(r.libraryEntries);
			parts.push(`  <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#7c3aed"/>`);
			if (i === 0 || i === rounds.length - 1 || rounds[i - 1]?.libraryEntries !== r.libraryEntries) {
				parts.push(`  <text x="${x.toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="middle" class="small" style="fill:#7c3aed;font-weight:600">${r.libraryEntries}</text>`);
			}
		}
	}

	// Bottom panel: Pi & Harness² Component Coverage
	const bx = 24;
	const by = 250;
	const bw = W - 48;
	const bh = 160;
	parts.push(`  <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="8" fill="#f8fafc" stroke="#e2e8f0"/>`);
	parts.push(`  <text x="${bx + 14}" y="${by + 22}" class="label" style="font-size:12.5px">Pi Platform &amp; Harness² (arXiv:2610.14224) Surface Coverage</text>`);

	const cards: Array<{ name: string; status: "active" | "partial" | "unused"; detail: string }> = [
		{ name: "System Prompt (APPEND)", status: "active", detail: "R9c shipwhen -58% calls" },
		{ name: "Skills + Scripts", status: "active", detail: "SKILL.md + stdlib scripts" },
		{ name: "Extensions & Hooks", status: "partial", detail: "extcheck + rollout_evidence; 0 live wins" },
		{ name: "Custom Tools & Memory", status: "partial", detail: "API + memory pattern; 0 live wins" },
		{ name: "Prompt Templates", status: "partial", detail: "surface.ts ready; 0 live runs" },
		{ name: "Subagents (Pi SDK)", status: "partial", detail: "SDK pattern + docs; 0 live runs" },
		{ name: "Turn-by-Turn RPC + Guard", status: "active", detail: "runPiRpc replay + live LoopGuard" },
		{ name: "Settings / Codemode / k>1", status: "partial", detail: "settings.overlay + k>1 selector ready" },
	];
	const stCol = { active: "#059669", partial: "#d97706", unused: "#94a3b8" };
	const stBg = { active: "#ecfdf5", partial: "#fffbeb", unused: "#f1f5f9" };
	const stTxt = { active: "ACTIVE", partial: "PARTIAL", unused: "PLANNED" };
	const cols = 4;
	const cardW = (bw - 28 - (cols - 1) * 10) / cols;
	for (let i = 0; i < cards.length; i++) {
		const c = cards[i];
		const colIdx = i % cols;
		const rowIdx = Math.floor(i / cols);
		const cx = bx + 14 + colIdx * (cardW + 10);
		const cy = by + 36 + rowIdx * 58;
		parts.push(`  <rect x="${cx.toFixed(1)}" y="${cy.toFixed(1)}" width="${cardW.toFixed(1)}" height="48" rx="6" fill="${stBg[c.status]}" stroke="${stCol[c.status]}"/>`);
		parts.push(`  <text x="${(cx + 10).toFixed(1)}" y="${(cy + 18).toFixed(1)}" class="label">${esc(c.name)}</text>`);
		parts.push(`  <text x="${(cx + cardW - 8).toFixed(1)}" y="${(cy + 18).toFixed(1)}" text-anchor="end" class="small" style="fill:${stCol[c.status]};font-weight:700">${stTxt[c.status]}</text>`);
		parts.push(`  <text x="${(cx + 10).toFixed(1)}" y="${(cy + 36).toFixed(1)}" class="small">${esc(c.detail)}</text>`);
	}

	return svgFrame(
		W,
		H,
		"Autotune Loop Timeline, Library Growth & Platform Coverage",
		"Shows what each round produced, how the experience library evolved, and which Pi / Harness² levers remain untapped.",
		parts.join("\n"),
	);
}

export function renderProgressMd(rounds: RoundRecord[], benches: BenchRecord[]): string {
	const counts = { gain: 0, mixed: 0, null: 0, negative: 0, infra: 0 };
	for (const r of rounds) counts[r.outcome]++;
	const latestLib = [...rounds].reverse().find((r) => r.libraryEntries != null)?.libraryEntries ?? 0;
	const latestRound = rounds.at(-1);

	const fmtDelta = (r: RoundRecord) => {
		const bits: string[] = [];
		if (r.baselinePct != null && r.candidatePct != null) {
			const d = Math.round((r.candidatePct - r.baselinePct) * 10) / 10;
			bits.push(`acc ${r.baselinePct}%→${r.candidatePct}% (${d >= 0 ? "+" : ""}${d}%)`);
		} else if (r.baselinePct != null) {
			bits.push(`baseline ${r.baselinePct}%`);
		}
		if (r.baselineCalls != null && r.candidateCalls != null) {
			const d = Math.round(((r.candidateCalls - r.baselineCalls) / r.baselineCalls) * 100);
			bits.push(`calls ${r.baselineCalls}→${r.candidateCalls} (${d >= 0 ? "+" : ""}${d}%)`);
		}
		if (r.baselineSecs != null && r.candidateSecs != null) {
			bits.push(`time ${r.baselineSecs}s→${r.candidateSecs}s`);
		}
		if (r.baselineErrors != null && r.candidateErrors != null) {
			bits.push(`err ${r.baselineErrors}→${r.candidateErrors}`);
		}
		return bits.join("; ") || "—";
	};

	const lines: string[] = [
		"# pi-autotune Progress & Visual Telemetry",
		"",
		`> Auto-generated from [review/metrics/history.jsonl](metrics/history.jsonl) by \`npm run report\` (\`node review/report.ts\`).  `,
		`> Roadmap: [ROADMAP.md](../ROADMAP.md) · Changelog: [CHANGELOG.md](../CHANGELOG.md) · Full lab notes: [REVIEW.md](REVIEW.md)`,
		"",
		"## Summary Scorecard",
		"",
		"| Total Rounds Logged | Validated Gains | Mixed | Null | Negative | Infra | Library Entries | Latest Round |",
		"|---:|---:|---:|---:|---:|---:|---:|---|",
		`| ${rounds.length} | **${counts.gain}** | ${counts.mixed} | ${counts.null} | ${counts.negative} | ${counts.infra} | ${latestLib} | ${latestRound ? `${latestRound.label} (${latestRound.outcome})` : "none"} |`,
		"",
		"## 1. Accuracy Over Time",
		"",
		"![Accuracy Over Time](charts/accuracy-over-time.svg)",
		"",
		"## 2. Efficiency Over Time (Tool Calls, Latency & Errors)",
		"",
		"![Efficiency Over Time](charts/efficiency-over-time.svg)",
		"",
		"## 3. Loop Timeline, Experience Library & Pi Surface Coverage",
		"",
		"![Timeline and Mechanisms](charts/timeline-and-mechanisms.svg)",
		"",
		"## Why Metrics Moved (Round-by-Round)",
		"",
		"| Round | Outcome | Scope | Mechanisms | Metric Delta | Why (Causal Evidence) |",
		"|---|---|---|---|---|---|",
		...rounds.map(
			(r) =>
				`| **${r.label}**${r.commit ? ` (\`${r.commit}\`)` : ""} | \`${OUTCOME_LABEL[r.outcome]}\` | ${r.taskScope ?? "—"} | ${r.mechanisms.join(", ")} | ${fmtDelta(r)} | ${r.why.replaceAll("|", "\\|")} |`,
		),
		"",
	];

	if (benches.length) {
		lines.push(
			"## Recorded Benchmark Runs (`review/bench.ts`)",
			"",
			"| Date | Round | Task | Arm | n | Mean % | Median s | Calls | Errors | Skill Reads | Ext Fires | Med In-Tok | Why |",
			"|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|",
			...benches.slice(-40).map(
				(b) =>
					`| ${b.ts.slice(0, 10)} | R${b.round} | ${b.task} | ${b.arm} | ${b.runs} | ${b.meanPct}% | ${b.medianSecs}s | ${b.toolCalls} | ${b.toolErrors} | ${b.skillReads} | ${b.extensionFires} | ${b.medianFirstInputTokens ?? "n/a"} | ${b.why.replaceAll("|", "\\|") || "—"} |`,
			),
			"",
		);
	}

	return `${lines.join("\n")}`;
}

export function generateReport(historyPath = HISTORY_PATH, outDir = join(REPO, "review")): { charts: string[]; markdown: string } {
	const records = readHistory(historyPath);
	const { rounds, benches } = buildTimeline(records);
	const chartsDir = mkdirp(join(outDir, "charts"));
	const accPath = join(chartsDir, "accuracy-over-time.svg");
	const effPath = join(chartsDir, "efficiency-over-time.svg");
	const timePath = join(chartsDir, "timeline-and-mechanisms.svg");
	const mdPath = join(outDir, "PROGRESS.md");
	writeText(accPath, renderAccuracySvg(rounds));
	writeText(effPath, renderEfficiencySvg(rounds));
	writeText(timePath, renderTimelineSvg(rounds));
	writeText(mdPath, renderProgressMd(rounds, benches));
	return { charts: [accPath, effPath, timePath], markdown: mdPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const res = generateReport();
	console.log(`Generated ${res.markdown} and ${res.charts.length} SVG charts:`);
	for (const c of res.charts) console.log(`  - ${c}`);
}
