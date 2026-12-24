import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { readTree, type Tree } from "../src/tree.ts";

/** An overlay from a folder shaped like the agent dir, or a .json file. */
export function loadOverlay(path: string): Tree {
	const p = resolve(path);
	if (!statSync(p).isDirectory()) {
		const j = JSON.parse(readFileSync(p, "utf8"));
		return j.overlay ?? j;
	}
	const { "overlay.json": _json, ...tree } = readTree(p);
	return tree;
}
