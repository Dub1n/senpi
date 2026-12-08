import type { PreparedTestRun } from "./spawn.ts";
import { prepareReceiptRun } from "./test-runner-receipt.ts";

const wrapper = /^(?:(?:\.\/)?(?:android\/)?gradlew|(?:\.\/)?scripts\/android-build\.sh)$/;
const testTask = /^:?(?:[\w-]+:)*(?:test|test\w+UnitTest)$/;

function isUnitTestRun(args: readonly string[]): boolean {
	return (
		args.some((arg) => testTask.test(arg)) &&
		!args.some(
			(arg) =>
				/^(?:-h|--help|--version|-v|--dry-run|-m|--continuous|-t|--configuration-cache|--continue)(?:=|$)/.test(
					arg,
				) || /^:?(?:[\w-]+:)*(?:connected|device)(?:Check|\w*AndroidTest)$/.test(arg),
		)
	);
}

/** Recognize JVM Test tasks, not Android device instrumentation or unbounded runs. */
export function recognizeGradleTestCommand(tokens: readonly string[]) {
	const executable = tokens[0];
	if (executable === "gradle" || (executable !== undefined && wrapper.test(executable))) {
		if (isUnitTestRun(tokens.slice(1))) return { executable, args: tokens.slice(1) };
	}
	if (executable === "bash" && tokens[1] !== undefined && wrapper.test(tokens[1]) && isUnitTestRun(tokens.slice(2))) {
		return { executable, script: tokens[1], args: tokens.slice(2) };
	}
	return undefined;
}

export async function prepareGradleTestRun(
	args: readonly string[],
	_cwd: string,
	options: {
		readonly launcher?: "direct" | "bun-script";
		readonly executable?: string;
		readonly script?: string;
	} = {},
): Promise<PreparedTestRun> {
	if (options.launcher === "bun-script" || !isUnitTestRun(args)) {
		throw new Error(
			"The Gradle adapter requires a bounded JVM test task without configuration caching or device tests.",
		);
	}
	return prepareReceiptRun("gradle", ({ path, runId, write }) => {
		const listener = write(
			"test-summary.gradle",
			`import org.gradle.api.tasks.testing.Test
import groovy.json.JsonOutput
import static java.nio.file.StandardOpenOption.CREATE_NEW
import static java.nio.file.StandardOpenOption.WRITE

def reports = new java.util.concurrent.ConcurrentHashMap()
def failures = java.util.concurrent.ConcurrentHashMap.newKeySet()
gradle.settingsEvaluated {
    // Task listeners cannot be registered with the configuration cache active.
    if (gradle.startParameter.respondsTo("isConfigurationCacheRequested") &&
        gradle.startParameter.isConfigurationCacheRequested()) return
    gradle.projectsEvaluated {
        gradle.rootProject.allprojects {
            tasks.withType(Test).configureEach { task ->
                task.afterSuite { suite, result ->
                    if (suite.parent == null) {
                        reports.put(task.path, [
                            passed: result.successfulTestCount,
                            failed: result.failedTestCount,
                            skipped: result.skippedTestCount,
                        ])
                    }
                }
            }
        }
    }
    gradle.taskGraph.afterTask { task, state ->
        if (state.failure != null) failures.add(task.path)
    }
    gradle.buildFinished { result ->
        if (reports.isEmpty() || failures.any { !reports[it]?.failed }) return
        def passed = reports.values().sum { it.passed }
        def failed = reports.values().sum { it.failed }
        def skipped = reports.values().sum { it.skipped }
        if ((result.failure == null) != (failed == 0) || (failed > 0 && failures.isEmpty())) return
        try {
            java.nio.file.Files.write(java.nio.file.Paths.get(System.getenv("SENPI_GRADLE_RECEIPT")),
                JsonOutput.toJson([runId: System.getenv("SENPI_GRADLE_RUN_ID"),
                    exitCode: result.failure == null ? 0 : 1, passed: passed, failed: failed, skipped: skipped]).getBytes("UTF-8"),
                CREATE_NEW, WRITE)
        } catch (java.io.IOException ignored) {
            // Do not alter the build status if report publication fails.
        }
    }
}
`,
		);
		return {
			command: options.executable ?? "gradle",
			args: [...(options.script === undefined ? [] : [options.script]), "-I", listener, ...args],
			environment(env) {
				return { ...env, SENPI_GRADLE_RECEIPT: path, SENPI_GRADLE_RUN_ID: runId };
			},
		};
	});
}
