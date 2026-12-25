/**
 * Live repetition-loop detector & orientation-budget commit nudge for agentic editor
 * sessions (M2 / Round 11 & Round 12 fixes).
 *
 * Addresses two observed editor timeout pathologies:
 *   1. Repetition loop (Round 11: 270+ identical greps) -> `steer` then `abort` over Pi RPC.
 *   2. Orientation / thinking starvation (Round 10: 153 exploration calls; Round 12: 9,796
 *      thinking deltas with 0 writes in 1200s) -> one live `steer` commit nudge once either
 *      `afterCalls` or `afterMs` elapses with zero writes to `context/harness/`.
 */

export interface CommitNudgeOpts {
	/** Send commit nudge after this many tool calls without a harness write (default 25). */
	afterCalls?: number;
	/** Send commit nudge after this many milliseconds without a harness write. */
	afterMs?: number;
	/** Tool names counted as direct harness writes (default ["write", "edit"]). */
	writeTools?: string[];
}

export interface LoopGuardOpts {
	/** Consecutive identical calls before steering (default 3). */
	consecutiveSteer?: number;
	/** Identical calls inside the sliding window before steering (default 4). */
	windowSteer?: number;
	/** Sliding window size in tool calls (default 12). */
	windowSize?: number;
	/** Identical calls inside the window before hard aborting (default 8). */
	windowAbort?: number;
	/** Max steers before escalating to abort (default 2). */
	maxSteers?: number;
	/** Optional one-shot steer if the editor explores too long without writing anything. */
	commitNudge?: CommitNudgeOpts;
	/** Clock override for deterministic tests. */
	now?: () => number;
}

export type LoopAction =
	| { kind: "ok" }
	| { kind: "steer"; reason: string; message: string; signature: string; count: number }
	| { kind: "abort"; reason: string; signature: string; count: number };

function stableKey(name: string, args: unknown): string {
	const norm = (v: unknown): unknown => {
		if (Array.isArray(v)) return v.map(norm);
		if (v && typeof v === "object") {
			const out: Record<string, unknown> = {};
			for (const k of Object.keys(v as Record<string, unknown>).sort()) out[k] = norm((v as Record<string, unknown>)[k]);
			return out;
		}
		return v;
	};
	return `${name}:${JSON.stringify(norm(args ?? {}))}`;
}

function looksLikeHarnessWrite(name: string, args: unknown, writeTools: Set<string>): boolean {
	if (writeTools.has(name)) return true;
	if (name === "bash" && args && typeof args === "object") {
		const cmd = String((args as { command?: unknown }).command ?? "");
		if (/\bharness\b/.test(cmd) && /(?:>|tee\b|cp\b|mv\b|cat\s*<<|python3?\b.*open\()/.test(cmd)) return true;
	}
	return false;
}

export class LoopGuard {
	private readonly consecutiveSteer: number;
	private readonly windowSteer: number;
	private readonly windowSize: number;
	private readonly windowAbort: number;
	private readonly maxSteers: number;
	private readonly nudgeAfterCalls: number | null;
	private readonly nudgeAfterMs: number | null;
	private readonly writeTools: Set<string>;
	private readonly now: () => number;
	private readonly startedAt: number;

	private window: string[] = [];
	private lastSig = "";
	private consecutive = 0;
	private steersSent = 0;
	private callsSinceSteer = 0;
	private totalCalls = 0;
	private hasWritten = false;
	private nudgeSent = false;
	private aborted = false;

	constructor(o: LoopGuardOpts = {}) {
		this.consecutiveSteer = o.consecutiveSteer ?? 3;
		this.windowSteer = o.windowSteer ?? 4;
		this.windowSize = o.windowSize ?? 12;
		this.windowAbort = o.windowAbort ?? 8;
		this.maxSteers = o.maxSteers ?? 2;
		this.nudgeAfterCalls = o.commitNudge ? (o.commitNudge.afterCalls ?? 25) : null;
		this.nudgeAfterMs = o.commitNudge?.afterMs ?? null;
		this.writeTools = new Set(o.commitNudge?.writeTools ?? ["write", "edit"]);
		this.now = o.now ?? Date.now;
		this.startedAt = this.now();
	}

	/** Check wall-clock orientation budget even between slow thinking turns. */
	checkTime(): LoopAction {
		if (this.aborted || this.hasWritten || this.nudgeSent || this.nudgeAfterMs === null) return { kind: "ok" };
		const elapsed = this.now() - this.startedAt;
		if (elapsed >= this.nudgeAfterMs) {
			this.nudgeSent = true;
			const secs = Math.round(elapsed / 1000);
			return {
				kind: "steer",
				signature: "commit-nudge:time",
				count: this.totalCalls,
				reason: `no harness write after ${secs}s (${this.totalCalls} calls)`,
				message:
					`Orientation budget reached (${secs}s elapsed, 0 harness edits written). Stop exploring and stop deliberating: ` +
					`either write your first minimal version into context/harness/ right now (the validator will check and guide any fixes), ` +
					`or reply immediately with <notes>KEEP_BASE -> why</notes>.`,
			};
		}
		return { kind: "ok" };
	}

	/** Observe one tool call from a streamed `message_end` event. */
	observe(name: string, args: unknown): LoopAction {
		if (this.aborted) return { kind: "ok" };
		this.totalCalls++;
		if (!this.hasWritten && looksLikeHarnessWrite(name, args, this.writeTools)) this.hasWritten = true;

		const sig = stableKey(name, args);
		this.window.push(sig);
		if (this.window.length > this.windowSize) this.window.shift();
		if (sig === this.lastSig) this.consecutive++;
		else {
			this.lastSig = sig;
			this.consecutive = 1;
		}
		this.callsSinceSteer++;

		const inWindow = this.window.filter((s) => s === sig).length;
		if (inWindow >= this.windowAbort) {
			this.aborted = true;
			return {
				kind: "abort",
				signature: sig,
				count: inWindow,
				reason: `repeated identical tool call ${inWindow}× in last ${this.window.length} calls (${sig.slice(0, 120)})`,
			};
		}
		const tripped = this.consecutive >= this.consecutiveSteer || inWindow >= this.windowSteer;
		if (tripped && (this.steersSent === 0 || this.callsSinceSteer >= this.consecutiveSteer)) {
			if (this.steersSent >= this.maxSteers) {
				this.aborted = true;
				return {
					kind: "abort",
					signature: sig,
					count: Math.max(this.consecutive, inWindow),
					reason: `still repeating after ${this.steersSent} steering message(s) (${sig.slice(0, 120)})`,
				};
			}
			this.steersSent++;
			this.callsSinceSteer = 0;
			return {
				kind: "steer",
				signature: sig,
				count: Math.max(this.consecutive, inWindow),
				reason: `repeated identical tool call (${this.consecutive} consecutive, ${inWindow}/${this.window.length} in window)`,
				message:
					`STOP repeating the same tool call (${name}). You have already run this exact call ${Math.max(this.consecutive, inWindow)} times and the output will not change. ` +
					`Commit now: either write your concrete edit into context/harness/ immediately, or reply with <notes>KEEP_BASE -> why</notes>.`,
			};
		}

		// Commit nudge: orientation call count exceeded without any write.
		if (!this.hasWritten && !this.nudgeSent && this.nudgeAfterCalls !== null && this.totalCalls >= this.nudgeAfterCalls) {
			this.nudgeSent = true;
			return {
				kind: "steer",
				signature: "commit-nudge:calls",
				count: this.totalCalls,
				reason: `no harness write after ${this.totalCalls} tool calls`,
				message:
					`You have spent ${this.totalCalls} tool calls exploring without writing anything to context/harness/. ` +
					`Commit now: write your first minimal version into context/harness/ immediately, or reply with <notes>KEEP_BASE -> why</notes>.`,
			};
		}
		return this.checkTime();
	}

	get stats(): { steersSent: number; nudgeSent: boolean; hasWritten: boolean; aborted: boolean } {
		return { steersSent: this.steersSent, nudgeSent: this.nudgeSent, hasWritten: this.hasWritten, aborted: this.aborted };
	}
}
