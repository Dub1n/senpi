import { type DensityCardSource, type DensityCardStructuredView, Text } from "@earendil-works/pi-tui";

import { attemptRouteLabel } from "./route-attempts.ts";
import type { SearchDetails, SearchErrorDetails, SearchProgressDetails, SearchRenderDetails } from "./types.ts";

interface ThemeLike {
	bold(value: string): string;
	fg(key: string, value: string): string;
}

interface SearchArgs {
	query: string;
	allowed_domains?: string[];
	blocked_domains?: string[];
}

interface ResultLike<TDetails> {
	content: ReadonlyArray<{ type: string; text?: string }>;
	details?: TDetails;
}

interface RenderResultOptions {
	expanded?: boolean;
	isPartial?: boolean;
}

class SearchResultCard extends Text implements DensityCardSource {
	readonly #view: DensityCardStructuredView;

	constructor(text: string, view: DensityCardStructuredView) {
		super(text, 0, 0);
		this.#view = view;
	}

	renderDensityCard(): DensityCardStructuredView {
		return this.#view;
	}
}

function shorten(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function durationText(durationMs: number): string {
	return durationMs >= 1000 ? `${Math.round(durationMs / 1000)}s` : `${durationMs}ms`;
}

function attemptState(attempt: NonNullable<SearchDetails["attempts"]>[number]): string | number {
	if (attempt.skipped) return "skipped";
	if (attempt.blocked === "challenge") return "challenged";
	return attempt.error ? "failed" : attempt.resultsCount;
}

function attemptLabel(attempts: SearchDetails["attempts"]): string {
	return attempts
		? attempts.map((attempt) => `${attemptRouteLabel(attempt)}:${attemptState(attempt)}`).join(" -> ")
		: "";
}

function routeStateLabel(details: SearchProgressDetails): string {
	const labels = details.routeLabels ?? details.providerLabels;
	if (labels.length === 0) return "";
	const attempts = details.attempts ?? [];
	return labels
		.map((label, index) => {
			const attempt = attempts[index];
			if (attempt) return `${label}:${attemptState(attempt)}`;
			return `${label}:${index === attempts.length ? "searching" : "pending"}`;
		})
		.join(" -> ");
}

function isSearchProgressDetails(details: SearchRenderDetails | undefined): details is SearchProgressDetails {
	return details !== undefined && "phase" in details && details.phase === "searching";
}

function isSearchErrorDetails(details: SearchRenderDetails): details is SearchErrorDetails {
	return "phase" in details && details.phase === "error";
}

export function renderSearchCall(args: SearchArgs, theme: ThemeLike): Text {
	const head = theme.fg("toolTitle", theme.bold("web_search "));
	const query = theme.fg("accent", `"${shorten(args.query, 90)}"`);
	const domains = args.allowed_domains ?? args.blocked_domains;
	const filter = domains?.length ? theme.fg("muted", ` domains:${domains.length}`) : "";
	return new Text(head + query + filter, 0, 0);
}

export function renderSearchResult(
	result: ResultLike<SearchRenderDetails>,
	options: RenderResultOptions,
	theme: ThemeLike,
): SearchResultCard | Text {
	if (options.isPartial) {
		const details = result.details;
		if (isSearchProgressDetails(details)) {
			if (details.currentProvider) {
				const line = theme.fg(
					"warning",
					`Searching "${shorten(details.query, 80)}" via ${details.currentProvider}`,
				);
				const route = routeStateLabel(details);
				const rows = options.expanded && route ? [line, theme.fg("muted", `route ${route}`)] : [line];
				return new Text(rows.join("\n"), 0, 0);
			}
			const route = details.providerLabels.length > 0 ? details.providerLabels.join(" -> ") : "configured providers";
			return new Text(theme.fg("warning", `Searching "${shorten(details.query, 80)}" via ${route}`), 0, 0);
		}
		return new Text(theme.fg("warning", result.content[0]?.text ?? "Searching the web..."), 0, 0);
	}

	const details = result.details;
	if (!details) return new Text(theme.fg("muted", result.content[0]?.text ?? ""), 0, 0);
	if (isSearchProgressDetails(details)) return new Text(theme.fg("muted", result.content[0]?.text ?? ""), 0, 0);
	if (isSearchErrorDetails(details)) {
		return new SearchResultCard(theme.fg("error", details.error), {
			format: "structured",
			kind: "search",
			heading: { identity: "web_search", details: [`"${shorten(details.query, 80)}"`, shorten(details.error, 100)] },
			status: "failed",
			body: [{ type: "text", lines: [details.error] }],
			sections: [],
		});
	}
	if (details.error) {
		return new SearchResultCard(theme.fg("error", details.error), {
			format: "structured",
			kind: "search",
			heading: { identity: "web_search", details: [`"${shorten(details.query, 80)}"`, shorten(details.error, 100)] },
			status: "failed",
			body: [{ type: "text", lines: [details.error] }],
			sections: [],
		});
	}

	const count = details.results.length;
	const provider = attemptRouteLabel(details);
	const summaryText =
		`${count} result${count === 1 ? "" : "s"} via ${provider} in ${durationText(details.durationMs)}` +
		(details.truncated ? " (truncated)" : "");
	const summary =
		theme.fg("success", `${count} result${count === 1 ? "" : "s"}`) +
		theme.fg("muted", ` via ${provider} in ${durationText(details.durationMs)}`) +
		(details.truncated ? theme.fg("warning", " (truncated)") : "");

	const heading = {
		identity: "web_search",
		details: [`"${shorten(details.query, 80)}"`, summaryText],
	};
	if (count === 0) {
		return new SearchResultCard(summary, {
			format: "structured",
			kind: "search",
			heading,
			status: "done",
			body: [],
			sections: [],
		});
	}

	const attempts = attemptLabel(details.attempts);
	const rows = options.expanded && attempts ? [summary, theme.fg("muted", `route ${attempts}`)] : [summary];
	const visibleLimit = options.expanded ? 8 : 3;
	for (const item of details.results.slice(0, visibleLimit)) {
		rows.push(`${theme.fg("accent", shorten(item.title, 80))} ${theme.fg("dim", shorten(item.url, 100))}`);
		if (item.snippet) rows.push(theme.fg("muted", `  ${shorten(item.snippet, 140)}`));
	}
	if (details.results.length > visibleLimit) {
		rows.push(theme.fg("dim", `… ${details.results.length - visibleLimit} more sources`));
	}
	const body = [
		...(attempts ? [{ type: "text" as const, role: "muted" as const, lines: [`route ${attempts}`] }] : []),
		...details.results.slice(0, 8).flatMap((item) => [
			{
				type: "text" as const,
				lines: [
					[{ text: shorten(item.title, 80) }, { text: " " }, { text: shorten(item.url, 100), link: item.url }],
				],
			},
			...(item.snippet
				? [{ type: "text" as const, role: "muted" as const, lines: [`  ${shorten(item.snippet, 140)}`] }]
				: []),
		]),
		...(details.results.length > 8
			? [{ type: "text" as const, role: "muted" as const, lines: [`… ${details.results.length - 8} more sources`] }]
			: []),
	];
	return new SearchResultCard(rows.join("\n"), {
		format: "structured",
		kind: "search",
		heading,
		status: "done",
		body,
		sections: [],
	});
}
