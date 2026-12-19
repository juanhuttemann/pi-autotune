export const USAGE = `/learn                       learn from this session in the background; asks before applying
/learn undo                  restore your pi as it was before the last apply
/learn stop                  cancel a running /learn
/learn model                 change the improved model or the improver
/learn <task-folder>...      learn from task folders instead (task.md + workspace/)
/learn ... --verify <dir>    also measure the result on held-out task folders with checks`;

export interface Args {
	sub?: "undo" | "stop" | "help" | "model";
	folders: string[];
	verify?: string;
	runs?: number;
	/** Skip the "this is a lot of runs" confirmation; --yes is for scripts and the truly determined. */
	yes?: boolean;
}

export function parseArgs(raw: string): Args {
	const toks = raw.match(/"[^"]*"|'[^']*'|\S+/g)?.map((t) => t.replace(/^["']|["']$/g, "")) ?? [];
	const a: Args = { folders: [] };
	// A flag's value is the next token, and it must exist and not be another flag or a subcommand.
	const value = (flag: string, i: number): string => {
		const v = toks[i + 1];
		if (v === undefined || v.startsWith("--") || (v === "undo" || v === "stop" || v === "help" || v === "model"))
			throw new Error(`${flag} needs ${flag === "--runs" ? "a number >= 1" : "a directory"}\n\n${USAGE}`);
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
		}
		else if (t === "--yes") a.yes = true;
		else if (t.startsWith("--")) throw new Error(`unknown option ${t}\n\n${USAGE}`);
		else a.folders.push(t);
	}
	return a;
}
