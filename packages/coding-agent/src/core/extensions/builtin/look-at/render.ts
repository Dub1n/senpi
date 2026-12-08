import { basename } from "node:path";
import { type DensityCardSource, type DensityCardStructuredView, Text, truncateToWidth } from "@earendil-works/pi-tui";
import type { Theme } from "../../../../modes/interactive/theme/theme.ts";
import type { ToolRenderContext, ToolRenderResultOptions } from "../../types.ts";

const GOAL_PREVIEW_WIDTH = 110;
const RESULT_PREVIEW_LINES = 4;
const RESULT_PREVIEW_WIDTH = 120;

const IMAGE_ATTACHMENT_REFERENCE =
	/^\s*(?:\[?Image #([1-9]\d*)(?:,[^\]\n]*)?\]?|(?:attachment|image):\/\/([1-9]\d*))\s*$/i;

export interface LookAtToolDetails {
	model: string;
	sources: string[];
	mimeTypes: string[];
}

export interface LookAtRenderArgs {
	file_path?: string;
	file_paths?: readonly string[];
	image_data?: string;
	image_data_list?: readonly string[];
	goal?: string;
}

interface LookAtRenderResult {
	content: ReadonlyArray<{ type: string; text?: string }>;
	details?: LookAtToolDetails;
}

class LookAtResultCard extends Text implements DensityCardSource {
	private readonly view: DensityCardStructuredView;

	constructor(defaultText: string, view: DensityCardStructuredView) {
		super(defaultText, 0, 0);
		this.view = view;
	}

	renderDensityCard(
		_width: number,
		_options: { readonly grouped: boolean; readonly expanded?: boolean },
	): DensityCardStructuredView {
		return this.view;
	}
}

export function renderLookAtCall(
	args: LookAtRenderArgs,
	theme: Theme,
	_context: ToolRenderContext<unknown, LookAtRenderArgs>,
): Text {
	const sources = sourceLabels(args);
	const sourceSummary = sources.length > 0 ? sources.join(", ") : "no sources";
	const goal = oneLine(args.goal) || "pending";
	const title = theme.fg("toolTitle", theme.bold("look_at "));

	return new Text(
		[
			title + theme.fg("accent", sourceSummary),
			theme.fg("muted", "goal: ") + theme.fg("toolOutput", shorten(goal, GOAL_PREVIEW_WIDTH)),
		].join("\n"),
		0,
		0,
	);
}

export function renderLookAtResult(
	result: LookAtRenderResult,
	options: ToolRenderResultOptions,
	theme: Theme,
	context: ToolRenderContext<unknown, LookAtRenderArgs>,
): LookAtResultCard {
	const model = typeof result.details?.model === "string" ? result.details.model.trim() : "";
	const text = textContent(result);
	const rows: string[] = [];
	const expandedRows: string[] = [];

	if (model) {
		const modelLine = `[vision ${model}]`;
		rows.push(theme.fg("accent", modelLine));
		expandedRows.push(modelLine);
	}
	if (!text) {
		const message = options.isPartial ? "Analyzing media..." : "empty response";
		rows.push(theme.fg(options.isPartial ? "warning" : "dim", message));
		expandedRows.push(message);
	} else if (options.expanded) {
		rows.push(...text.split("\n").map((line) => theme.fg("toolOutput", line)));
		expandedRows.push(...text.split("\n"));
	} else {
		rows.push(...previewLines(text, theme));
		expandedRows.push(...text.split("\n"));
	}

	const sources = result.details?.sources ?? sourceLabels(context.args);
	const sourceSummary =
		sources.length > 0 ? `${sources.length} source${sources.length === 1 ? "" : "s"}: ${sources.join(", ")}` : "";
	const preview = text
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.length > 0);
	const headingDetails = [
		...(model ? [model] : []),
		...(sourceSummary ? [sourceSummary] : []),
		...(preview ? [shorten(preview, RESULT_PREVIEW_WIDTH)] : []),
	];
	return new LookAtResultCard(rows.join("\n"), {
		format: "structured",
		kind: "viewed",
		heading: { identity: "look_at", details: headingDetails },
		expandedHeading: { identity: "look_at", details: sourceSummary ? [sourceSummary] : [] },
		status: context.isError ? "failed" : options.isPartial ? "running" : "done",
		body: [{ type: "text", lines: expandedRows }],
		sections: [],
	});
}

function sourceLabels(args: LookAtRenderArgs): string[] {
	const paths = [...stringValues(args.file_paths), ...stringValue(args.file_path)];
	const base64Inputs = [...stringValues(args.image_data_list), ...stringValue(args.image_data)];
	return [...paths.map(pathLabel), ...base64Inputs.map(() => "base64 input")];
}

function stringValues(value: readonly string[] | undefined): readonly string[] {
	return value?.filter((item) => item.trim().length > 0) ?? [];
}

function stringValue(value: string | undefined): readonly string[] {
	return value?.trim() ? [value] : [];
}

function pathLabel(path: string): string {
	const match = IMAGE_ATTACHMENT_REFERENCE.exec(path);
	const imageIndex = match?.[1] ?? match?.[2];
	return imageIndex ? `Image #${imageIndex}` : basename(path);
}

function textContent(result: LookAtRenderResult): string {
	return result.content.find((block) => block.type === "text")?.text ?? "";
}

function previewLines(text: string, theme: Theme): string[] {
	const lines = text
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		.slice(0, RESULT_PREVIEW_LINES);
	if (lines.length === 0) return [theme.fg("dim", "empty response")];
	return lines.map((line) => theme.fg("toolOutput", `  ${truncateToWidth(line, RESULT_PREVIEW_WIDTH)}`));
}

function oneLine(value: string | undefined): string {
	return value?.replace(/\s+/g, " ").trim() ?? "";
}

function shorten(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}
