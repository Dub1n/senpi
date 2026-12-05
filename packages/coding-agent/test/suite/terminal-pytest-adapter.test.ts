import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
	preparePytestRun,
	recognizePytestCommand,
} from "../../src/core/extensions/builtin/terminal/tools/test-runner-pytest.ts";

function runPytest(source: string, executable?: string) {
	const directory = mkdtempSync(join(tmpdir(), "senpi-pytest-project-"));
	const testFile = join(directory, "test_contract.py");
	writeFileSync(testFile, source);
	const prepared = preparePytestRun(["-q", testFile], directory, executable === undefined ? {} : { executable });
	return { directory, prepared };
}

function hasPytest(): boolean {
	return spawnSync("pytest", ["--version"], { encoding: "utf8" }).status === 0;
}

describe("pytest test-runner command recognition", () => {
	it("recognizes the direct pytest executable and preserves its arguments", () => {
		expect(recognizePytestCommand(["pytest", "-q", "tests/test_api.py"])).toEqual({
			args: ["-q", "tests/test_api.py"],
		});
	});

	it.each(["python", "python3"])("recognizes %s -m pytest and preserves the interpreter", (executable) => {
		expect(recognizePytestCommand([executable, "-m", "pytest", "-q", "tests/test_api.py"])).toEqual({
			args: ["-q", "tests/test_api.py"],
			executable,
		});
	});

	it.each(
		[
			["python", "pytest"],
			["python", "-m", "unittest"],
			["python2", "-m", "pytest"],
		].map((tokens) => ({ tokens })),
	)("does not recognize unsupported token sequences: $tokens", ({ tokens }) => {
		expect(recognizePytestCommand(tokens)).toBeUndefined();
	});
});

describe("pytest test-runner adapter", () => {
	it.runIf(hasPytest())("attributes pass, fail, skip, xfail, and xpass from the private receipt", async () => {
		const { directory, prepared: preparedPromise } = runPytest(
			`import pytest

def test_pass():
    assert True

def test_fail():
    assert False

@pytest.mark.skip
def test_skip():
    assert True

@pytest.mark.xfail
def test_xfail():
    assert False

@pytest.mark.xfail
def test_xpass():
    assert True
`,
		);
		const prepared = await preparedPromise;
		try {
			expect(prepared.command).toBe("pytest");
			const child = spawnSync(prepared.command, prepared.args, {
				cwd: directory,
				encoding: "utf8",
				env: prepared.environment(process.env),
				timeout: 30_000,
			});
			expect(child.error).toBeUndefined();
			const exit = { exitCode: child.status, signal: child.signal, cancelled: false, timedOut: false };
			expect(prepared.finish(exit)).toEqual({
				version: 1,
				runner: "pytest",
				passed: 2,
				failed: 1,
				skipped: 2,
			});
		} finally {
			prepared.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it.runIf(hasPytest())("omits counts when a teardown hook fails", async () => {
		const { directory, prepared: preparedPromise } = runPytest(
			`import pytest

@pytest.fixture
def broken_teardown():
    yield
    assert False

def test_case(broken_teardown):
    assert True
`,
		);
		const prepared = await preparedPromise;
		try {
			const child = spawnSync(prepared.command, prepared.args, {
				cwd: directory,
				encoding: "utf8",
				env: prepared.environment(process.env),
				timeout: 30_000,
			});
			expect(
				prepared.finish({ exitCode: child.status, signal: child.signal, cancelled: false, timedOut: false }),
			).toBeUndefined();
		} finally {
			prepared.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it.runIf(hasPytest())("omits counts when a setup hook fails", async () => {
		const { directory, prepared: preparedPromise } = runPytest(
			`import pytest

@pytest.fixture
def broken_setup():
    raise RuntimeError("setup failed")

def test_case(broken_setup):
    assert True
`,
		);
		const prepared = await preparedPromise;
		try {
			const child = spawnSync(prepared.command, prepared.args, {
				cwd: directory,
				encoding: "utf8",
				env: prepared.environment(process.env),
				timeout: 30_000,
			});
			expect(
				prepared.finish({ exitCode: child.status, signal: child.signal, cancelled: false, timedOut: false }),
			).toBeUndefined();
		} finally {
			prepared.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it.runIf(hasPytest())("omits counts when collection reports an error", async () => {
		const { directory, prepared: preparedPromise } = runPytest("def test_case(:\n    assert True\n");
		const prepared = await preparedPromise;
		try {
			const child = spawnSync(prepared.command, prepared.args, {
				cwd: directory,
				encoding: "utf8",
				env: prepared.environment(process.env),
				timeout: 30_000,
			});
			expect(
				prepared.finish({ exitCode: child.status, signal: child.signal, cancelled: false, timedOut: false }),
			).toBeUndefined();
		} finally {
			prepared.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it.runIf(hasPytest())("runs through the selected Python module executable", async () => {
		const { directory, prepared: preparedPromise } = runPytest("def test_case():\n    assert True\n", "python3");
		const prepared = await preparedPromise;
		try {
			expect(prepared.command).toBe("python3");
			const child = spawnSync(prepared.command, prepared.args, {
				cwd: directory,
				encoding: "utf8",
				env: prepared.environment(process.env),
				timeout: 30_000,
			});
			expect(child.status).toBe(0);
			expect(
				prepared.finish({ exitCode: child.status, signal: child.signal, cancelled: false, timedOut: false }),
			).toEqual({
				version: 1,
				runner: "pytest",
				passed: 1,
				failed: 0,
				skipped: 0,
			});
		} finally {
			prepared.dispose();
			rmSync(directory, { recursive: true, force: true });
		}
	});

	it("preserves a selected Python module executable", async () => {
		const prepared = await preparePytestRun(["-q"], tmpdir(), { executable: "python3" });
		try {
			expect(prepared.command).toBe("python3");
			expect(prepared.args.slice(0, 3)).toEqual(["-m", "pytest", "-p"]);
		} finally {
			prepared.dispose();
		}
	});

	it("omits counts for an interrupted command without requiring a receipt", async () => {
		const prepared = await preparePytestRun(["-q"], tmpdir());
		try {
			expect(
				prepared.finish({ exitCode: null, signal: "SIGINT", cancelled: false, timedOut: false }),
			).toBeUndefined();
		} finally {
			prepared.dispose();
		}
	});

	it("rejects output-only pytest modes", async () => {
		await expect(preparePytestRun(["--collect-only"], tmpdir())).rejects.toThrow(
			"The pytest adapter requires a normal test run",
		);
	});
});
