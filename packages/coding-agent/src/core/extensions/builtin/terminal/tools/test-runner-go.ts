import type { PreparedTestRun } from "./spawn.ts";
import { prepareReceiptRun } from "./test-runner-receipt.ts";

/** Recognize Go's direct test subcommand, including its global working-directory option. */
export function recognizeGoTestCommand(tokens: readonly string[]): { readonly args: readonly string[] } | undefined {
	if (tokens[0] !== "go") return undefined;
	if (tokens[1] === "test") return { args: tokens.slice(2) };
	const cwd = tokens[2];
	if (tokens[1] === "-C" && cwd && !cwd.startsWith("-") && tokens[3] === "test") {
		return { args: ["-C", cwd, ...tokens.slice(4)] };
	}
	return undefined;
}

/** Decode Go's JSON event protocol while forwarding the runner's Output records to the terminal. */
export async function prepareGoTestRun(
	args: readonly string[],
	_cwd: string,
	options: { readonly launcher?: "direct" | "bun-script" } = {},
): Promise<PreparedTestRun> {
	const cwd = args[0] === "-C" ? args[1] : undefined;
	const testArgs = cwd === undefined ? args : args.slice(2);
	if (
		options.launcher === "bun-script" ||
		testArgs.some((arg) => /^--?(?:(?:test\.)?(?:json|bench|fuzz|help)|h|c|o|args|exec)(?:=|$)|^--$/.test(arg))
	) {
		throw new Error(
			"The Go adapter requires a normal go test run, not benchmark, fuzz, build-only, or custom-output mode.",
		);
	}
	return prepareReceiptRun("go", ({ path, runId, write }) => {
		const worker = write(
			"report.mjs",
			`import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const child = spawn("go", process.argv.slice(2), { stdio: ["inherit", "pipe", "inherit"] });
const completion = new Promise(resolve => {
	child.once("error", error => {
		console.error(error.message);
		resolve(1);
	});
	child.once("close", (code, signal) => resolve(signal ? 128 : code ?? 1));
});
const packages = new Map();
let complete = true;
let passed = 0, failed = 0, skipped = 0;
for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
	let event;
	try {
		event = JSON.parse(line);
	} catch {
		complete = false;
		if (!process.stdout.write(line + "\\n")) await once(process.stdout, "drain");
		continue;
	}
	if (typeof event.Output === "string" && !process.stdout.write(event.Output)) await once(process.stdout, "drain");
	if (event.Action === "build-fail" || event.FailedBuild) complete = false;
	if (typeof event.Package !== "string") continue;
	let pkg = packages.get(event.Package);
	if (!pkg) packages.set(event.Package, pkg = { start: false, done: false, failed: false, open: new Set() });
	const name = event.Test;
	if (typeof name === "string") {
		// A top-level parent outcome already includes all its subtests.
		if (name.includes("/")) continue;
		if (event.Action === "run") pkg.open.add(name);
		else if (["pass", "fail", "skip"].includes(event.Action)) {
			if (!pkg.open.delete(name)) complete = false;
			if (event.Action === "pass") passed++;
			else if (event.Action === "skip") skipped++;
			else { failed++; pkg.failed = true; }
		}
	} else if (event.Action === "start") {
		pkg.start = true;
	} else if (["pass", "fail", "skip"].includes(event.Action)) {
		pkg.done = true;
		if (event.Action === "fail" && !pkg.failed) complete = false;
	}
}
const exitCode = await completion;
process.exitCode = exitCode;
if (complete && [...packages.values()].every(pkg => pkg.start && pkg.done && pkg.open.size === 0)) {
	try {
		writeFileSync(${JSON.stringify(path)}, JSON.stringify({
			runId: ${JSON.stringify(runId)}, exitCode, passed, failed, skipped,
		}), { mode: 0o600, flag: "wx" });
	} catch {
		// Preserve the child exit if the report cannot be published.
	}
}
`,
		);
		return {
			command: "node",
			args: [worker, ...(cwd === undefined ? [] : ["-C", cwd]), "test", "-json", ...testArgs],
		};
	});
}
