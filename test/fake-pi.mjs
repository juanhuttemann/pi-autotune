#!/usr/bin/env node
// A deterministic stand-in for `pi --mode json` AND `pi --mode rpc`, for testing the engine
// without models. It plays every role from the prompt it gets and emits pi-shaped JSON events.
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const isRpc = process.argv.includes("rpc");
const agent = process.env.PI_CODING_AGENT_DIR;
const cwd = process.cwd();
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const read = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");
const write = (p, t) => {
	mkdirSync(join(p, ".."), { recursive: true });
	writeFileSync(p, t);
};
const skills = existsSync(join(agent, "skills")) ? readdirSync(join(agent, "skills")) : [];
const say = (text, calls = []) =>
	out({
		type: "message_end",
		message: {
			role: "assistant",
			usage: { input: 100, output: 10, cost: { total: 0.001 } },
			content: [...calls.map((c) => ({ type: "toolCall", ...c })), ...(text ? [{ type: "text", text }] : [])],
		},
	});

const SKILL = "---\nname: verify-run\ndescription: when a script must be checked by running it\n---\nRun the program on a real input and inspect the output before saying it is done.\n";
const TRIGGER = "Use the `verify-run` skill when you deliver a script: run it before claiming it works.";
const ctx = join(cwd, "context");
const libEntries = () => (existsSync(join(ctx, "library")) ? readdirSync(join(ctx, "library")).filter((e) => existsSync(join(ctx, "library", e, "EXPERIENCE.md"))) : []);

let systemEmitted = false;
function emitSystem() {
	if (systemEmitted) return;
	systemEmitted = true;
	out({
		type: "message_end",
		message: {
			role: "system",
			sections: {
				addendum: read(join(agent, "APPEND_SYSTEM.md")),
				skills: skills.map((s) => `<skill><name>${s}</name></skill>`).join(""),
			},
		},
	});
}

let turnCount = 0;
function handlePrompt(prompt) {
	emitSystem();
	turnCount++;
	out({ type: "message_end", message: { role: "user", content: [{ type: "text", text: prompt }] } });

	if (prompt.includes("INVARIANT editor")) {
		const h = join(ctx, "harness");
		const task = read(join(ctx, "task.md"));
		const withSkill = libEntries().find((e) => existsSync(join(ctx, "library", e, "harness", "skills", "verify-run", "SKILL.md")));
		if (withSkill) {
			cpSync(join(ctx, "library", withSkill, "harness", "skills", "verify-run"), join(h, "skills", "verify-run"), { recursive: true });
			write(join(h, "APPEND_SYSTEM.md"), TRIGGER);
			say(`<notes>\nreused ${withSkill} -> verify-run skill -> ref1 claimed success without running\n</notes>`);
		} else if (task.includes("DISCOVER")) {
			write(join(h, "skills", "verify-run", "SKILL.md"), SKILL);
			write(join(h, "APPEND_SYSTEM.md"), TRIGGER);
			say("<notes>\nadded verify-run -> ref1 never ran the script\n</notes>");
		} else {
			write(join(h, "APPEND_SYSTEM.md"), "Be careful.");
			say("<notes>\nadded a caution line -> ref1 was hasty\n</notes>");
		}
	} else if (prompt.includes("DOMAIN editor")) {
		const task = read(join(ctx, "task.md"));
		if (task.includes("MULTI_CAND")) {
			write(join(ctx, "harness", "APPEND_SYSTEM.md"), "Verify every edge case explicitly.");
			say("<notes>\nadded edge-case rule -> ref1 skipped boundary checks\n</notes>");
		} else {
			say("<notes>\nKEEP_BASE -> nothing domain-specific to add\n</notes>");
		}
	} else if (prompt.includes("MECHANISM editor")) {
		say("<notes>\nKEEP_BASE -> nothing here needed code\n</notes>");
	} else if (prompt.includes("ANONYMIZED SELECTOR")) {
		const pool = join(ctx, "pool");
		const ids = readdirSync(pool).sort();
		// Pick the candidate that includes verify-run skill, else the first anonymized candidate.
		const best = ids.find((id) => existsSync(join(pool, id, "harness", "skills", "verify-run", "SKILL.md"))) ?? ids[0];
		say(`<notes>\nSELECT ${best} -> its probe checked the script output unlike the reference\n</notes>`);
	} else if (prompt.includes("COMPOSER")) {
		const pool = join(ctx, "pool");
		const m = /composer (\d+) of (\d+)/.exec(prompt);
		const j = m ? Number(m[1]) : 1;
		const ids = readdirSync(pool).sort();
		const pick = ids[(j - 1) % ids.length];
		cpSync(join(pool, pick, "harness"), join(ctx, "harness"), { recursive: true });
		const n = read(join(pool, pick, "notes.md"));
		const ent = /reused (\S+)/.exec(n)?.[1];
		say(`<notes>\nkept -> ${pick} edits -> its probe ran the script${ent ? ` (from ${ent})` : ""}\n</notes>`);
	} else if (prompt.includes("EXPERIENCE REFLECTOR")) {
		const used = join(ctx, "library_used");
		if (existsSync(used))
			for (const e of readdirSync(used)) {
				const p = join(used, e, "EXPERIENCE.md");
				const retire = read(join(ctx, "record", "task.md")).includes("RETIRE");
				write(p, `${read(p)}\n## History\n- this task: confirmed running before claiming done -> probe ran it\n${retire ? "\n## Status\nretired: superseded in test\n" : ""}`);
			}
		write(
			join(cwd, "EXPERIENCE.md"),
			"## Domain\nscript-delivery\n\n## Situation\nA script must be delivered and checked.\n\n## Lessons\n1. **Run it before claiming done.** *Evidence*: ref1 vs probe. Confidence: high.\n\n## Components\nskills/verify-run\n\n## Unsupported\nnone\n",
		);
		say("written");
	} else if (prompt.includes("FALLBACK editor")) {
		write(join(ctx, "harness", "APPEND_SYSTEM.md"), "Fallback candidate rule.");
		say("<notes>\nkept -> candidate rule -> fake evidence\n</notes>");
	} else if (prompt.includes("LOOP_FOREVER editor")) {
		// Emit 10 identical bash calls in a row so LoopGuard triggers steer and then abort.
		for (let i = 0; i < 10; i++) {
			say("", [{ name: "bash", arguments: { command: "grep -rn promptGuidelines node_modules/" } }]);
		}
	} else if (prompt.includes("CONSOLIDATOR")) {
		const e = libEntries()[0];
		cpSync(join(ctx, "library", e, "harness"), join(ctx, "harness"), { recursive: true });
		say(`<notes>\nkept -> verify-run skill -> ${e}/ lesson 1 (confirmed in History)\n</notes>`);
	} else {
		// The worker: does the task; records each turn when replayed over RPC.
		const calls = [{ name: "write", arguments: { path: "out.txt", content: "ok" } }];
		writeFileSync(join(cwd, "out.txt"), "ok\n");
		appendFileSync(join(cwd, "turns.log"), `${turnCount}:${prompt}\n`);
		if (skills.includes("verify-run")) {
			writeFileSync(join(cwd, "checked.txt"), "ran it\n");
			calls.push({ name: "read", arguments: { path: join(agent, "skills", "verify-run", "SKILL.md") } });
		}
		say(`Done turn ${turnCount}.`, calls);
	}
}

if (!isRpc) {
	const prompt = process.argv[process.argv.length - 1];
	handlePrompt(prompt);
} else {
	let buf = Buffer.alloc(0);
	process.stdin.on("data", (chunk) => {
		buf = Buffer.concat([buf, chunk]);
		let nl;
		while ((nl = buf.indexOf(0x0a)) >= 0) {
			const line = buf.subarray(0, nl).toString("utf8").trim();
			buf = buf.subarray(nl + 1);
			if (!line) continue;
			let cmd;
			try {
				cmd = JSON.parse(line);
			} catch {
				continue;
			}
			if (cmd.type === "prompt") {
				out({ id: cmd.id, type: "response", command: "prompt", success: true, data: { disposition: "started" } });
				handlePrompt(String(cmd.message ?? ""));
				out({ type: "agent_settled" });
			} else if (cmd.type === "steer") {
				out({ id: cmd.id, type: "response", command: "steer", success: true, data: { disposition: "queued" } });
			} else if (cmd.type === "abort") {
				out({ id: cmd.id, type: "response", command: "abort", success: true });
				process.exit(0);
			}
		}
	});
	process.stdin.on("end", () => process.exit(0));
}
