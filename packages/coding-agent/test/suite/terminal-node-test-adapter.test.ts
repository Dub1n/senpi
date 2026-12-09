import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	classifyTestRunnerCommand,
	prepareTestRun,
} from "../../src/core/extensions/builtin/terminal/tools/test-runner.ts";

function nodeCases(cwd: string) {
	writeFileSync(
		join(cwd, "a.test.mjs"),
		`import test from "node:test";
test("first case", () => console.log("fixture stdout"));
test.skip("skipped case", () => {});
test.todo("todo case");`,
	);
	writeFileSync(
		join(cwd, "b.test.mjs"),
		`import test from "node:test";
test("failed case", () => { throw new Error("fixture failure"); });`,
	);
}

describe("Node test-runner attribution", () => {
	it.each([
		'node --test --test-name-pattern="failed case" b.test.mjs',
		"node --test --test-name-pattern 'failed.*case' b.test.mjs",
	])("attaches native counts to a failed run selected by a quoted filter: %s", async (command) => {
		const cwd = mkdtempSync(join(tmpdir(), "senpi-node-filter-"));
		try {
			nodeCases(cwd);
			const invocation = classifyTestRunnerCommand(command, cwd);
			if (!invocation) throw new Error("Quoted Node filter was not attributed");
			const run = await prepareTestRun(invocation.runner, invocation.args, cwd, invocation);
			try {
				const result = spawnSync(run.command, run.args, {
					cwd,
					encoding: "utf8",
					timeout: 10_000,
					env: run.environment?.(process.env) ?? process.env,
				});
				expect(result.error).toBeUndefined();
				expect(result.status).toBe(1);
				expect(result.stdout).toContain("fixture failure");
				expect(
					run.finish({ exitCode: result.status, signal: result.signal, timedOut: false, cancelled: false }),
				).toEqual({ version: 1, runner: "node", passed: 0, failed: 1, skipped: 0 });
			} finally {
				run.dispose();
			}
		} finally {
			rmSync(cwd, { recursive: true, force: true });
		}
	});

	it.each(["node --test *.test.mjs", "npm test", "npm run test:profile:metrics"])(
		"uses the final summary and preserves the ordinary reporter for %s",
		async (command) => {
			const cwd = mkdtempSync(join(tmpdir(), "senpi-node-test-"));
			try {
				nodeCases(cwd);
				writeFileSync(
					join(cwd, "package.json"),
					JSON.stringify({
						scripts: {
							test: "node --test *.test.mjs",
							"test:profile:metrics": "node --test a.test.mjs b.test.mjs",
						},
					}),
				);
				const invocation = classifyTestRunnerCommand(command, cwd);
				if (invocation === undefined) throw new Error("Node command was not attributed");
				const run = await prepareTestRun(invocation.runner, invocation.args, cwd, invocation);
				try {
					const result = spawnSync(run.command, run.args, {
						cwd,
						encoding: "utf8",
						timeout: 10_000,
						env: run.environment?.(process.env) ?? process.env,
					});
					expect(result.error).toBeUndefined();
					expect(result.status).toBe(1);
					expect(result.stdout).toContain("TAP version 13");
					expect(result.stdout).toContain("fixture stdout");
					expect(
						run.finish({ exitCode: result.status, signal: result.signal, timedOut: false, cancelled: false }),
					).toEqual({
						version: 1,
						runner: "node",
						passed: 1,
						failed: 1,
						skipped: 2,
					});
				} finally {
					run.dispose();
				}
			} finally {
				rmSync(cwd, { recursive: true, force: true });
			}
		},
	);

	it.each([
		"node --test --watch *.test.mjs",
		"node --test --test-reporter=dot *.test.mjs",
		"node --test *.test.mjs && echo done",
		"node --import ts* --test a.test.mjs",
		"node script.mjs --test",
		'node --test --test-name-pattern="$(echo fail)" b.test.mjs',
		'node --test --test-name-pattern="failed case" b.test.mjs; true',
		'node --test --test-name-pattern="failed case"suffix b.test.mjs',
		"node --test --test-name-pattern=fail* b.test.mjs",
	])("leaves %s on the ordinary command path", (command) => {
		expect(classifyTestRunnerCommand(command, process.cwd())).toBeUndefined();
	});
});
