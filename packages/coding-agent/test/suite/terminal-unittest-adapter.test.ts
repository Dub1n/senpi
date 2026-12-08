import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	classifyTestRunnerCommand,
	prepareTestRun,
} from "../../src/core/extensions/builtin/terminal/tools/test-runner.ts";

const pythonAvailable = spawnSync("python3", ["--version"], { timeout: 5000, stdio: "ignore" }).status === 0;

describe("unittest attribution", () => {
	it.runIf(pythonAvailable).each([
		["python3 -m unittest discover -s scripts -p test_cases.py", "test_cases.py"],
		["python3 scripts/test-cases.py", "test-cases.py"],
	])("attributes cases for %s without counting each failed subtest", async (command, filename) => {
		const cwd = mkdtempSync(join(tmpdir(), "senpi-unittest-test-"));
		try {
			const scripts = join(cwd, "scripts");
			mkdirSync(scripts);
			writeFileSync(join(scripts, "fixture.py"), "value = 42\n");
			writeFileSync(
				join(scripts, filename),
				`import unittest
from fixture import value

class Cases(unittest.TestCase):
    def test_pass(self):
        self.assertEqual(value, 42)

    @unittest.expectedFailure
    def test_expected_failure(self):
        self.fail()

    def test_subtests(self):
        for i in (1, 2):
            with self.subTest(i=i):
                self.fail()

if __name__ == "__main__":
    unittest.main()
`,
			);
			const invocation = classifyTestRunnerCommand(command, cwd);
			if (invocation === undefined) throw new Error("unittest command was not attributed");
			const run = await prepareTestRun(invocation.runner, invocation.args, cwd, invocation);
			try {
				const result = spawnSync(run.command, run.args, { cwd, encoding: "utf8", timeout: 10_000 });
				expect(result.error).toBeUndefined();
				expect(result.status).toBe(1);
				expect(result.stderr).toContain("Ran 3 tests");
				expect(
					run.finish({ exitCode: result.status, signal: result.signal, cancelled: false, timedOut: false }),
				).toEqual({
					version: 1,
					runner: "unittest",
					passed: 1,
					failed: 1,
					skipped: 1,
				});
			} finally {
				run.dispose();
			}
		} finally {
			rmSync(cwd, { recursive: true, force: true });
		}
	});
});
