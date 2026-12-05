import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import {
	type DensityCardBlock,
	type DensityCardRenderOptions,
	type DensityCardSource,
	type DensityCardStatus,
	type DensityCardStructuredView,
	sanitizeTerminalLabel,
	stripTerminalSequences,
	Text,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { redactResolvedReferenceData } from "../../../../config-reference-redaction.ts";
import type { ToolRenderContext } from "../../../types.ts";
import { formatMcpDisplayText } from "./density-json.ts";
import type { McpToolDetails } from "./register.ts";

interface McpCardState {
	readonly server: string;
	readonly tool: string;
	readonly args: unknown;
	readonly status: DensityCardStatus;
	readonly content?: readonly (TextContent | ImageContent)[];
	readonly paint: (text: string) => string;
}

/** MCP result errors still describe a completed invocation. */
export function mcpCallCardStatus(
	context: Pick<ToolRenderContext<unknown, unknown>, "isPartial" | "isError">,
	details: McpToolDetails | undefined,
): DensityCardStatus {
	if (context.isPartial) return "running";
	return details?.error || (context.isError && !details?.returnedError) ? "failed" : "done";
}

/** The original Text surface is used in Default; dense views own their title and full body. */
export class McpDensityCard extends Text implements DensityCardSource {
	private readonly call: McpCardState;
	private body: readonly DensityCardBlock[] | undefined;

	constructor(defaultText: string, call: McpCardState) {
		super(defaultText, 0, 0);
		this.call = call;
	}

	renderDensityCard(_width: number, options: DensityCardRenderOptions): DensityCardStructuredView {
		const { tool, server, status } = this.call;
		return {
			format: "structured",
			kind: "mcp",
			heading: {
				identity: sanitizeTerminalLabel(tool),
				details: [[{ text: sanitizeTerminalLabel(server), role: "text" }]],
			},
			status,
			...(status === "done" ? { statusGlyph: "◇" } : {}),
			body: options.expanded ? (this.body ??= this.buildBody()) : [],
			sections: [],
		};
	}

	private buildBody(): readonly DensityCardBlock[] {
		const { args, content, paint } = this.call;
		const input = JSON.stringify(redactResolvedReferenceData(args));
		const blocks: DensityCardBlock[] = [];
		if (input !== undefined) {
			blocks.push({ type: "text", lines: ["Input"] }, payloadBlock(displayLines(input), paint));
		}
		if (content !== undefined && content.length > 0) {
			const lines = content.flatMap((part) =>
				part.type === "text" ? displayLines(part.text) : [`[${sanitizeTerminalLabel(part.mimeType)} image]`],
			);
			blocks.push({ type: "text", lines: ["Output"] }, payloadBlock(lines, paint));
		}
		return blocks;
	}
}

function displayLines(text: string): string[] {
	return formatMcpDisplayText(
		stripTerminalSequences(text)
			.replace(/\r\n/g, "\n")
			.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""),
	).split("\n");
}

function payloadBlock(lines: readonly string[], paint: (text: string) => string): DensityCardBlock {
	return {
		type: "rich",
		render(width) {
			return lines.flatMap((line) => {
				const normalized = line.replace(/\t/g, "   ");
				const leading = /^ */.exec(normalized)?.[0].length ?? 0;
				const content = normalized.slice(leading);
				const indent = Math.min(2 + leading, Math.floor((width - 1) / 2));
				const padding = " ".repeat(indent);
				// Reserve the indent before wrapping rather than letting it become a soft break.
				return wrapTextWithAnsi(content, width - indent).map((row) => padding + paint(row));
			});
		},
	};
}
