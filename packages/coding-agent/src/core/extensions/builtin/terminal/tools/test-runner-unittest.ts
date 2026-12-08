import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PreparedTestRun } from "./spawn.ts";
import { prepareReceiptRun } from "./test-runner-receipt.ts";

function isScript(arg: string | undefined): arg is string {
	return arg !== undefined && /^(?:\.\/)?scripts\/test-[\w-]+\.py$/.test(arg);
}

/** Recognize module runs and direct scripts with a conventional unittest.main entrypoint. */
export function recognizeUnittestCommand(tokens: readonly string[], cwd: string) {
	const executable = tokens[0];
	if (executable !== "python" && executable !== "python3") return undefined;
	if (tokens[1] === "-m" && tokens[2] === "unittest") return { executable, args: tokens.slice(3) };
	const script = tokens[1];
	if (!isScript(script)) return undefined;
	try {
		const source = readFileSync(resolve(cwd, script), "utf8");
		if (/^if __name__ == (["'])__main__\1:\r?\n[ \t]+unittest\.main\(\)\s*$/m.test(source)) {
			return { executable, script, args: tokens.slice(2) };
		}
	} catch {
		return undefined;
	}
	return undefined;
}

export async function prepareUnittestRun(
	args: readonly string[],
	_cwd: string,
	options: {
		readonly launcher?: "direct" | "bun-script";
		readonly executable?: string;
		readonly script?: string;
	} = {},
): Promise<PreparedTestRun> {
	if (options.launcher === "bun-script" || args.some((arg) => /^(?:-h|--help)(?:=|$)/.test(arg))) {
		throw new Error("The unittest adapter requires a direct test run.");
	}
	return prepareReceiptRun("unittest", ({ path, runId }) => {
		const bootstrap = `
import json, os, runpy, sys, unittest

class Result(unittest.TextTestResult):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.active = None
        self.outcome = None
        self.counts = dict(passed=0, failed=0, skipped=0)
        self.complete = True

    def startTest(self, test):
        super().startTest(test)
        self.active, self.outcome = test, None

    def stopTest(self, test):
        if self.outcome is None:
            self.complete = False
        else:
            self.counts[self.outcome] += 1
        self.active = None
        super().stopTest(test)

    def mark(self, test, outcome):
        if self.active is not test:
            self.complete = False
        elif self.outcome != "failed":
            self.outcome = outcome

    def addSuccess(self, test):
        super().addSuccess(test)
        self.mark(test, "passed")

    def addFailure(self, test, error):
        super().addFailure(test, error)
        self.mark(test, "failed")

    def addError(self, test, error):
        super().addError(test, error)
        self.mark(test, "failed")

    def addSkip(self, test, reason):
        super().addSkip(test, reason)
        self.mark(test, "skipped")

    def addExpectedFailure(self, test, error):
        super().addExpectedFailure(test, error)
        self.mark(test, "skipped")

    def addUnexpectedSuccess(self, test):
        super().addUnexpectedSuccess(test)
        self.mark(test, "failed")

    def addSubTest(self, test, subtest, error):
        super().addSubTest(test, subtest, error)
        if error is not None:
            self.mark(test, "failed")

original_run = unittest.TextTestRunner.run
def run(self, suite):
    result = original_run(self, suite)
    if isinstance(result, Result) and result.complete and not result.shouldStop:
        try:
            fd = os.open(${JSON.stringify(path)}, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, "w") as handle:
                json.dump(dict(runId=${JSON.stringify(runId)}, exitCode=0 if result.wasSuccessful() else 1, **result.counts), handle)
        except OSError:
            pass
    return result

unittest.TextTestRunner.resultclass = Result
unittest.TextTestRunner.run = run
if sys.argv[1] == "script":
    sys.argv = sys.argv[2:]
    sys.path[0] = os.path.dirname(os.path.realpath(sys.argv[0]))
    runpy.run_path(sys.argv[0], run_name="__main__")
else:
    sys.argv = sys.argv[1:]
    sys.path[0] = os.getcwd()
    runpy.run_module("unittest", run_name="__main__", alter_sys=True)
`;
		return {
			command: options.executable ?? "python3",
			args: ["-c", bootstrap, ...(options.script === undefined ? ["module"] : ["script", options.script]), ...args],
		};
	});
}
