import { describe, expect, it } from "vitest";
import { formatMcpDisplayText } from "../../src/core/extensions/builtin/mcp/expose/density-json.ts";

describe("formatMcpDisplayText", () => {
	it("indents JSON objects and arrays while preserving original tokens", () => {
		const text = ` {"z":1e+03,"a":[true,{"x":"\\\\u0061","x":-0.0}]} `;

		expect(formatMcpDisplayText(text)).toBe(
			'{\n  "z": 1e+03,\n  "a": [\n    true,\n    {\n      "x": "\\\\u0061",\n      "x": -0.0\n    }\n  ]\n}',
		);
	});

	it("returns prose and invalid JSON verbatim", () => {
		const prose = "A response\nwith multiple lines.";
		const invalid = '{"value": nope}';

		expect(formatMcpDisplayText(prose)).toBe(prose);
		expect(formatMcpDisplayText(invalid)).toBe(invalid);
	});

	it("leaves empty containers and JSON scalars unchanged", () => {
		expect(formatMcpDisplayText(" { } ")).toBe("{}");
		expect(formatMcpDisplayText("[]")).toBe("[]");
		expect(formatMcpDisplayText('"text"')).toBe('"text"');
	});
});
