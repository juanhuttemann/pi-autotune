// Example: when the request names a file to deliver and it does not exist, send the agent back once.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
	let wanted: string[] = [];
	let sentBack = false;

	// A new request: forget the last one.
	pi.on("before_agent_start", async (event) => {
		sentBack = false;
		wanted = [...event.prompt.matchAll(/\b(?:write|create|save|produce)\b[^.\n]{0,60}?`([\w./-]+\.\w+)`/gi)].map((m) => m[1]);
	});

	pi.on("agent_before_settle", async (event, ctx) => {
		const missing = wanted.filter((f) => !existsSync(join(ctx.cwd, f)));
		if (sentBack || !missing.length) return;
		sentBack = true;
		return {
			entries: [...event.entries, { type: "custom_message", customType: "finish-check", content: `Not finished: the request asks for ${missing.join(", ")}, which does not exist yet.`, display: false }],
			continue: true,
		};
	});

	// Other hooks have the same shape:
	//   pi.on("tool_call", async (event) => {
	//     if (event.toolName !== "bash") return;
	//     const input = event.input as { command: string; timeout?: number };
	//     input.command = ...;                             // change the call
	//     return { block: true, reason: "do X instead" };  // or refuse it
	//   });
	//   pi.on("tool_result", async (event) => {
	//     const text = event.content.map((c) => (c.type === "text" ? c.text : "")).join("");
	//     return { content: [{ type: "text", text: shorter(text) }] };
	//   });
	//   pi.registerTool({ name, label, description, parameters: Type.Object({ ... }),   // import { Type } from "typebox"
	//     async execute(_id, params, signal, _onUpdate, ctx) {
	//       const r = await pi.exec("python3", ["-c", params.code], { cwd: ctx.cwd, signal, timeout: 30_000 });
	//       return { content: [{ type: "text", text: r.stdout }], details: {} };          // throw to report failure
	//     } });
}
