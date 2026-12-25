/**
 * Live repetition-loop detector for agentic editor sessions (M2 / Round 11 fix).
 *
 * In Round 11, the mechanism editor ran the exact same grep command 270+ times (calls #68-#566)
 * and timed out with zero writes. Prompt guidance alone could not break the loop once entered.
 * LoopGuard watches streamed tool calls over Pi's RPC channel and returns:
 *   - "steer" on the first repetition breach (injects a steering message via RPC `steer`),
 *   - "abort" if the model keeps repeating past the hard limit (sends RPC `abort`).
 */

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

export class LoopGuard {
	private readonly consecutiveSteer: number;
	private readonly windowSteer: number;
	private readonly windowSize: number;
	private readonly windowAbort: number;
	private readonly maxSteers: number;
	private window: string[] = [];
	private lastSig = "";
	private consecutive = 0;
	private steersSent = 0;
	private callsSinceSteer = 0;
	private aborted = false;

	constructor(o: LoopGuardOpts = {}) {
		this.consecutiveSteer = o.consecutiveSteer ?? 3;
		this.windowSteer = o.windowSteer ?? 4;
		this.windowSize = o.windowSize ?? 12;
		this.windowAbort = o.windowAbort ?? 8;
		this.maxSteers = o.maxSteers ?? 2;
	}

	/** Observe one tool call from a streamed `message_end` event. */
	observe(name: string, args: unknown): LoopAction {
		if (this.aborted) return { kind: "ok" };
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
		return { kind: "ok" };
	}

	get stats(): { steersSent: number; aborted: boolean } {
		return { steersSent: this.steersSent, aborted: this.aborted };
	}
}
