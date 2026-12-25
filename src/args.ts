export const USAGE = `/learn                       learn from this session in the background; asks before applying
/learn undo                  restore your pi as it was before the last apply
/learn stop                  cancel a running /learn
/learn model                 change the improved model or the improver
/learn <task-folder>...      learn from task folders instead (task.md + workspace/)
/learn ... --verify <dir>    also measure the result on held-out task folders with checks
/learn ... --k <n>           task-level recursion budget (default 1; >1 enables selector/chaining)
/learn ... --mode <m>        recursion mode when k > 1: parallel (default) or sequential
/learn ... --probes <n>      probe executions per candidate/reference (default 1)`;

export interface Args {
	sub?: "undo" | "stop" | "help" | "model";
	folders: string[];
	verify?: string;
	runs?: number;
	k?: number;
	mode?: "parallel" | "sequential";
	probes?: number;
	/** Skip the "this is a lot of runs" confirmation; --yes is for scripts and the truly determined. */
	yes?: boolean;
}

export function parseArgs(raw: string): Args {
	const toks = raw.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^["']|["']$/g, "")) ?? [];
	const a: Args = { folders: [] };
	// A flag's value is the next token, and it must exist and not be another flag or a subcommand.
	const value = (flag: string, i: number): string => {
		const v = toks[i + 1];
		if (v === undefined || v.startsWith("--") || v === "undo" || v === "stop" || v === "help" || v === "model") {
			const want = flag === "--verify" ? "a directory" : flag === "--mode" ? "parallel or sequential" : "a number >= 1";
			throw new Error(`${flag} needs ${want}\n\n${USAGE}`);
		}
		return v;
	};
	for (let i = 0; i < toks.length; i++) {
		const t = toks[i];
		if (i === 0 && (t === "undo" || t === "stop" || t === "help" || t === "model")) a.sub = t;
		else if (t === "--verify") a.verify = value("--verify", i++);
		else if (t === "--runs") {
			const n = Number(value("--runs", i++));
			if (!(n >= 1)) throw new Error(`--runs needs a number >= 1\n\n${USAGE}`);
			a.runs = n;
		} else if (t === "--k") {
			const n = Number(value("--k", i++));
			if (!Number.isInteger(n) || n < 1) throw new Error(`--k needs an integer >= 1\n\n${USAGE}`);
			a.k = n;
		} else if (t === "--mode") {
			const m = value("--mode", i++);
			if (m !== "parallel" && m !== "sequential") throw new Error(`--mode needs parallel or sequential\n\n${USAGE}`);
			a.mode = m;
		} else if (t === "--probes") {
			const n = Number(value("--probes", i++));
			if (!Number.isInteger(n) || n < 1) throw new Error(`--probes needs an integer >= 1\n\n${USAGE}`);
			a.probes = n;
		} else if (t === "--yes") a.yes = true;
		else if (t.startsWith("--")) throw new Error(`unknown option ${t}\n\n${USAGE}`);
		else a.folders.push(t);
	}
	return a;
}
