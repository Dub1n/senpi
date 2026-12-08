import { StringEnum } from "@earendil-works/pi-ai";
import { type Static, Type } from "typebox";
import { testRunnerNames } from "./test-runner.ts";

export const testRunnerInputSchema = Type.Object(
	{
		runner: StringEnum(testRunnerNames),
		args: Type.Array(Type.String(), {
			description: "Test runner arguments, as argv entries rather than shell syntax.",
		}),
		launcher: Type.Optional(
			StringEnum(["direct", "bun-script"] as const, {
				description: "Direct runner (default), or a supported Bun package Vitest test script.",
			}),
		),
		cwd: Type.Optional(Type.String({ description: "Working directory relative to the session cwd, or absolute." })),
	},
	{ description: "Run tests and collect attributed case counts. Omit command." },
);

export type TestRunnerInput = Static<typeof testRunnerInputSchema>;
