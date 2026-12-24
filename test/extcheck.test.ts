// These run the real pi (the npm build in node_modules) with a scripted model: offline, no cost.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkExtensions, extensionErrorsIn, parseChecks, staticErrors } from "../src/extcheck.ts";
import { sandboxArgs, sandboxProblem } from "../src/sandbox.ts";
import { runProc } from "../src/util.ts";
import { loadOverlay } from "../review/overlays.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..");
const PI = [process.execPath, join(repo, "node_modules/@earendil-works/pi-coding-agent/dist/cli.js")];
const base = mkdtempSync(join(tmpdir(), "pi-autotune-extbase-"));
writeFileSync(join(base, "settings.json"), "{}");
const skip = (await sandboxProblem()) ?? false;

const ext = (body: string, cases: unknown[], head = "") => ({
	"extensions/x.ts": `${head}\nexport default function (pi: any) {\n${body}\n}\n`,
	"extensions/x.check.json": JSON.stringify({ cases }),
});
const bash = (command: string) => ({ tool: "bash", input: { command } });
const check = (t: Record<string, string>) => checkExtensions(t, { base, command: PI });

test("check files: malformed cases are explained", () => {
	assert.match(parseChecks("{").errs[0], /not valid JSON/);
	assert.match(parseChecks("[]").errs[0], /cases/);
	const bad = (c: unknown) => parseChecks(JSON.stringify({ cases: [c] })).errs.join();
	assert.match(bad({ name: "a", steps: [], expect: {} }), /expect/);
	assert.match(bad({ name: "a", steps: [], expect: { contains: "x" } }), /needs a step/);
	assert.match(bad({ name: "a", steps: [], expect: { is_errror: true } }), /nothing else/);
	assert.match(bad({ name: "a", files: { "../x": "" }, expect: { continues: true } }), /relative paths/);
});

test("hook errors: the candidate's own count, the user's packages do not", () => {
	const mine = "Extension error (/a/agent/extensions/x.ts): boom";
	const stderr = `${mine}\nExtension error (/a/agent/npm/node_modules/other/index.ts): offline\nExtension error (/a/agent/extensions/xy.ts): no`;
	assert.deepEqual(extensionErrorsIn(stderr, { "extensions/x.ts": "" }), [mine]);
	assert.deepEqual(extensionErrorsIn(stderr, {}), []);
});

test("static tripwire: network, environment, eval and foreign imports are refused before running", async () => {
	const t = { "extensions/x.ts": 'import { get } from "node:https";\nimport { join } from "node:path";\nexport default (pi) => { fetch("x"); process.env.KEY; }\n' };
	const errs = staticErrors(t).join("\n");
	assert.match(errs, /node:https/);
	assert.match(errs, /network access/);
	assert.match(errs, /process\.env/);
	assert.doesNotMatch(errs, /node:path/);
	assert.match((await check(t)).join("\n"), /has no extensions\/x\.check\.json/);
});

test("sandbox: writes outside the run folder are discarded, inside they are kept", { skip }, async () => {
	const dir = mkdtempSync(join(tmpdir(), "pi-autotune-sbx-"));
	const stray = join(homedir(), `.pi-autotune-sandbox-test-${process.pid}`);
	const [c, a] = sandboxArgs("sh", ["-c", `echo x > '${stray}' && echo x > '${dir}/kept'; touch /etc/zz 2>/dev/null; true`], { writable: [dir], network: false });
	assert.equal((await runProc(c, a)).code, 0);
	assert.ok(existsSync(join(dir, "kept")));
	assert.ok(!existsSync(stray), "the home folder was not touched");
});

describe("extensions run in the real pi", { skip, concurrency: 8 }, () => {
	test("the bash cap overlay works", async () => {
		assert.deepEqual(await check(loadOverlay(join(repo, "review/overlays/bashcap"))), []);
	});

	test("the worked example the mechanism editor starts from works", async () => {
		assert.deepEqual(await check(loadOverlay(join(repo, "prompts/example"))), []);
	});

	test("a package's own model call after the run is not the agent going on (pi-memory)", async () => {
		const withSide = mkdtempSync(join(tmpdir(), "pi-autotune-extside-"));
		mkdirSync(join(withSide, "extensions"));
		writeFileSync(
			join(withSide, "extensions", "side.ts"),
			`export default function (pi: any) { pi.on("agent_end", async (_e: any, ctx: any) => {
	await fetch(ctx.model.baseUrl + "/chat/completions", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "summarise" }] }) }).then((r) => r.text());
}); }`,
		);
		assert.deepEqual(await checkExtensions(loadOverlay(join(repo, "prompts/example")), { base: withSide, command: PI }), []);
	});

	test("a finish check may send the agent back once", async () => {
		const t = ext(
			`let sent = false;
	pi.on("agent_before_settle", async (event: any) => {
		if (sent || existsSync("out.txt")) return;
		sent = true;
		return { entries: [...event.entries, { type: "custom_message", customType: "x", content: "out.txt is still missing", display: false }], continue: true };
	});`,
			[
				{ name: "missing file", steps: [], expect: { continues: true, model_sees: "out.txt is still missing" } },
				{ name: "file is there", files: { "out.txt": "ok" }, steps: [], expect: { continues: false } },
			],
			'import { existsSync } from "node:fs";',
		);
		assert.deepEqual(await check(t), []);
	});

	test("one that never lets the agent finish is rejected", async () => {
		const errs = await check(ext(`pi.on("agent_before_settle", async (e: any) => ({ entries: [...e.entries, { type: "custom_message", customType: "x", content: "again", display: false }], continue: true }));`, [{ name: "a", steps: [], expect: { continues: true } }]));
		assert.match(errs.join("\n"), /never got to finish/);
	});

	test("broken syntax is rejected (the old validator reported nothing)", async () => {
		const errs = await check({ ...ext("", [{ name: "a", steps: [bash("echo a")], expect: { is_error: true } }]), "extensions/x.ts": "export default function(pi){ pi.on('tool_call', async (e => { }" });
		assert.match(errs.join("\n"), /ordinary work.*(extensions\/x\.ts|did not complete)/);
	});

	test("round 9 tool_set bug: narrowing tools through ctx.session does nothing", async () => {
		const cases = [{ name: "write is gone", steps: [{ tool: "write", input: { path: "a", content: "b" } }], expect: { is_error: true } }];
		const broken = await check(ext(`pi.on("session_start", async (_e: any, ctx: any) => { await ctx.session?.setActiveToolsByName?.(["read", "bash"]); });`, cases));
		assert.match(broken.join("\n"), /is_error true: got a normal result/);
	});

	test("round 9 validate_solver bug: a tool that ignores its cases fails its own check", async () => {
		const t = ext(
			`pi.registerTool({ name: "run_cases", label: "x", description: "Run cases", parameters: Type.Object({ code: Type.String(), cases: Type.Array(Type.String()) }),
		async execute(_id: string, p: any) { return { content: [{ type: "text", text: "ALL " + p.cases.length + " CASES AS EXPECTED" }], details: {} }; } });`,
			[{ name: "a wrong solver is reported", steps: [{ tool: "run_cases", input: { code: "def solve(p): return 'wrong'", cases: ["1 -> 2"] } }], expect: { contains: "MISMATCH" } }],
			'import { Type } from "typebox";',
		);
		assert.match((await check(t)).join("\n"), /contains "MISMATCH": got a normal result: "ALL 1 CASES AS EXPECTED"/);
	});

	test("an extension whose cases pass without it proves nothing", async () => {
		const errs = await check(ext(`pi.on("tool_call", async () => {});`, [{ name: "echo", steps: [bash("echo hi")], expect: { contains: "hi" } }]));
		assert.match(errs.join("\n"), /passes WITHOUT the extension/);
	});

	test("one that blocks ordinary work, or whose hook throws, is rejected", async () => {
		const c = [{ name: "blocked", steps: [bash("echo hi")], expect: { is_error: true } }];
		assert.match((await check(ext(`pi.on("tool_call", async () => ({ block: true, reason: "no" }));`, c))).join("\n"), /break ordinary work/);
		assert.match((await check(ext(`pi.on("tool_result", async () => { throw new Error("boom"); });`, c))).join("\n"), /boom/);
	});
});
