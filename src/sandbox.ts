import { existsSync, realpathSync, statfsSync } from "node:fs";
import { homedir } from "node:os";
import { runProc } from "./util.ts";

/*
 * Worker runs execute commands and, for extension candidates, model-written TypeScript with
 * the user's permissions. With bubblewrap (Linux) they see the whole machine, but writes
 * outside the run folder are discarded: the system is read-only, the home folder is a
 * throwaway overlay, and /tmp starts empty. This protects FILES. It does not hide secrets, and a worker
 * run keeps network access because it has to reach the model.
 */

export interface SandboxOpts {
	/** Folders or files whose writes are real. */
	writable: string[];
	network: boolean;
	/** Show `from` at `at`, with writes discarded; `files` (relative paths) are laid over it. */
	layer?: { from: string; at: string; files: string; names: string[] };
}

export function sandboxArgs(cmd: string, args: string[], o: SandboxOpts): [string, string[]] {
	const a = ["--ro-bind", "/", "/", "--dev-bind", "/dev", "/dev", "--proc", "/proc"];
	const home = realpathSync(homedir());
	a.push("--tmpfs", realpathSync("/tmp"), "--overlay-src", home, "--tmp-overlay", home);
	for (const w of o.writable) if (existsSync(w)) a.push("--bind", realpathSync(w), realpathSync(w));
	if (o.layer) {
		a.push("--overlay-src", realpathSync(o.layer.from), "--tmp-overlay", o.layer.at);
		for (const n of o.layer.names) a.push("--ro-bind", `${o.layer.files}/${n}`, `${o.layer.at}/${n}`);
	}
	if (!o.network) a.push("--unshare-net");
	a.push("--die-with-parent", "--", cmd, ...args);
	return ["bwrap", a];
}

/** overlayfs cannot use a RAM disk as its lower layer. */
export function canLayer(dir: string): boolean {
	const TMPFS = 0x01021994;
	return existsSync(dir) && statfsSync(dir).type !== TMPFS;
}

let problem: Promise<string | null> | undefined;

/** Why this machine cannot run the sandbox, or null (probed once by actually using it). */
export function sandboxProblem(): Promise<string | null> {
	problem ??= (async () => {
		if (process.platform !== "linux") return "it needs Linux with bubblewrap";
		const [c, a] = sandboxArgs("true", [], { writable: [], network: false });
		const r = await runProc(c, a, { timeoutMs: 10_000 });
		return r.code === 0 ? null : `bubblewrap failed: ${r.stderr.trim().slice(0, 300)}`;
	})().catch((e) => String(e));
	return problem;
}
