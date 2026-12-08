import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Resolve a bare package-script invocation without accepting shell composition or lifecycle hooks. */
export function readTestPackageScript(tokens: readonly string[], cwd: string) {
	const executable = tokens[0];
	const short = executable === "npm" && tokens[1] === "test";
	if (executable !== "npm" && executable !== "bun") return undefined;
	if (!short && tokens[1] !== "run") return undefined;
	const name = short ? "test" : tokens[2];
	if (name === undefined || !/^test(?::[\w-]+)*$/.test(name)) return undefined;
	const forwarded = tokens.slice(short ? 2 : 3);
	if (forwarded.length > 0 && forwarded[0] !== "--") return undefined;
	try {
		const manifest: unknown = JSON.parse(readFileSync(resolve(cwd, "package.json"), "utf8"));
		if (typeof manifest !== "object" || manifest === null || !("scripts" in manifest)) return undefined;
		const scripts = manifest.scripts;
		if (typeof scripts !== "object" || scripts === null) return undefined;
		if (Object.hasOwn(scripts, `pre${name}`) || Object.hasOwn(scripts, `post${name}`)) return undefined;
		const script: unknown = Reflect.get(scripts, name);
		if (typeof script !== "string") return undefined;
		const argv = script.trim().split(/ +/);
		if (argv.some((arg) => !/^[A-Za-z0-9_./:@%+=,*?-]+$/.test(arg))) return undefined;
		return { executable, commandArgs: tokens.slice(1), scriptArgs: [...argv, ...forwarded.slice(1)] };
	} catch {
		return undefined;
	}
}
