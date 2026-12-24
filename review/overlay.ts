#!/usr/bin/env node
// Work with overlay candidates outside /learn, through the same code /learn uses.
//   node review/overlay.ts check <overlay>     validate it and play its extension checks
//   node review/overlay.ts install <overlay>   install into the real pi (backed up, undoable)
//   node review/overlay.ts undo | status
// <overlay> is a folder shaped like the agent dir, or a .json file with {"overlay": {...}}.
// Never paste a rule into ~/.pi/agent/APPEND_SYSTEM.md by hand: nothing would track it.
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, loadInstalled, paths } from "../src/config.ts";
import { checkExtensions } from "../src/extcheck.ts";
import { activeOverlay, install, undo } from "../src/install.ts";
import { checkScripts, validate } from "../src/surface.ts";
import { loadOverlay } from "./overlays.ts";

const [cmd, target] = process.argv.slice(2);
const p = paths(process.env.PI_AGENT_DIR || join(homedir(), ".pi", "agent"));
if (cmd === "status") {
	const rec = loadInstalled(p);
	const files = Object.keys(activeOverlay(p));
	console.log(files.length ? `active: ${files.join(", ")} (${rec ? `installed ${rec.installedAt} by ${rec.job}` : "placed by hand, not tracked"})` : "nothing installed");
} else if (cmd === "undo") console.log(undo(p));
else if ((cmd === "check" || cmd === "install") && target) {
	const tree = loadOverlay(target);
	const t0 = Date.now();
	const errs = [...validate(tree, { forbidden: new Set(), existingSkills: new Set(), alwaysOnMax: DEFAULTS.alwaysOnMax }), ...(await checkScripts(tree))];
	if (!errs.length) errs.push(...(await checkExtensions(tree, { base: p.agentDir, command: ["pi"] })));
	for (const e of errs) console.error(`- ${e}`);
	console.log(errs.length ? `REJECTED (${errs.length})` : `OK: ${Object.keys(tree).join(", ")} (${Date.now() - t0}ms)`);
	if (errs.length) process.exit(1);
	if (cmd === "install") console.log(`installed; backup in ${install(p, tree, "review/overlay.ts").backup}`);
} else {
	console.error("usage: overlay.ts check|install <overlay> | undo | status");
	process.exit(2);
}
