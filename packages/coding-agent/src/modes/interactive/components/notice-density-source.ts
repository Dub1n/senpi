import {
	Box,
	type Component,
	type DensityCardView,
	joinLineArrays,
	sanitizeTerminalLabel,
	stripTerminalSequences,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { parseRuleActivationDetails } from "../../../core/extensions/builtin/rule-activation/types.ts";
import type { CustomEntry } from "../../../core/session-manager.ts";
import { theme } from "../theme/theme.ts";

/** Project known persisted entry facts without interpreting the rendered title. */
export function entryNoticeCard(
	entry: CustomEntry<unknown>,
	component: Component | undefined,
): DensityCardView | undefined {
	const box = purpleBox(component);
	if (!box) return undefined;
	let heading: { readonly identity?: string; readonly details?: readonly string[] };
	let kind: "memory" | "project-rules" | "rules" | "kibitz";
	let statusGlyph: string;
	let bodyLines: string[] = [];
	if (entry.customType === "senpi-memory.reflection-completion") {
		if (typeof entry.data !== "object" || entry.data === null || Reflect.get(entry.data, "outcome") !== "merged")
			return undefined;
		kind = "memory";
		heading = { details: ["on reflection"] };
		statusGlyph = "●";
	} else if (entry.customType === "senpi-memory.reflection-parked" || entry.customType === "senpi-memory.health") {
		if (typeof entry.data !== "object" || entry.data === null || Reflect.get(entry.data, "schemaVersion") !== 1)
			return undefined;
		const streak = Reflect.get(entry.data, "streak");
		if (typeof streak !== "number" || !Number.isSafeInteger(streak) || streak < 1) return undefined;
		kind = "memory";
		const parked = entry.customType === "senpi-memory.reflection-parked";
		const countLabel = parked ? "failure" : "run";
		heading = {
			identity: "memory",
			details: [
				parked ? "reflection paused" : "reflection failing",
				`${streak} ${countLabel}${streak === 1 ? "" : "s"} in a row`,
			],
		};
		statusGlyph = parked ? "Ⅱ" : "✗";
	} else if (entry.customType === "omo-memory:soul-updated") {
		kind = "memory";
		heading = { details: ["about myself"] };
		statusGlyph = "●";
	} else if (entry.customType === "omo-memory:agreement-flagged") {
		kind = "memory";
		heading = { identity: "memory", details: ["agreement keeps being broken"] };
		statusGlyph = "!";
	} else if (entry.customType === "omo-kibitzer:recall" || entry.customType === "omo-memorian:recall") {
		const paths = entry.data && typeof entry.data === "object" ? Reflect.get(entry.data, "paths") : undefined;
		if (!Array.isArray(paths)) return undefined;
		bodyLines = paths.flatMap((path) => (typeof path === "string" && path ? [sanitizeTerminalLabel(path)] : []));
		if (!bodyLines.length) return undefined;
		kind = "memory";
		heading = {
			identity: "memory",
			details: ["recalled", `${bodyLines.length} ${bodyLines.length === 1 ? "path" : "paths"}`],
		};
		statusGlyph = "●";
	} else if (entry.customType === "rule-activation") {
		const details = parseRuleActivationDetails(entry.data);
		if (!details) return undefined;
		if (details.kind === "project-rules") {
			kind = "project-rules";
			heading = { details: [details.targetPath] };
			statusGlyph = "●";
		} else {
			kind = "rules";
			heading = { details: ["stream rule", details.owner] };
			statusGlyph = "⚠";
		}
	} else if (
		(entry.customType === "omo-kibitzer:nudged" ||
			entry.customType === "omo-kibitzer:gate" ||
			entry.customType === "omo-kibitzer:unavailable" ||
			entry.customType === "omo-memorian:nudged" ||
			entry.customType === "omo-memorian:gate") &&
		typeof entry.data === "object" &&
		entry.data !== null &&
		Reflect.get(entry.data, "version") === 1
	) {
		kind = "kibitz";
		const status = Reflect.get(entry.data, "status");
		const category = Reflect.get(entry.data, "category");
		if (entry.customType.endsWith(":nudged")) {
			heading = {};
			statusGlyph = "✦";
		} else if (entry.customType.endsWith(":gate") && (status === "skipped" || status === "failed")) {
			heading = { details: [`gate ${status}`] };
			statusGlyph = status === "skipped" ? "⚠" : "✗";
		} else if (entry.customType === "omo-kibitzer:unavailable" && typeof category === "string") {
			heading = { details: ["unavailable", category] };
			statusGlyph = "⚠";
		} else return undefined;
	} else {
		return undefined;
	}
	return {
		format: "structured",
		kind,
		heading,
		statusGlyph,
		body: [
			{ type: "rich", render: (width) => joinLineArrays(box.children.slice(1).map((child) => child.render(width))) },
			...(bodyLines.length > 0 ? [{ type: "text" as const, lines: bodyLines }] : []),
		],
		sections: [],
	};
}

/** Returns the first styled title line from a recognized purple notice box. */
export function renderNoticeBoxTitle(component: Component | undefined, width: number): string[] | undefined {
	const box = noticeBox(component);
	if (!box) return undefined;
	const firstLine = box.children[0]
		?.render(Math.max(width + 1, 4096))
		.find((line) => stripTerminalSequences(line).trim().length > 0);
	if (firstLine === undefined) return undefined;
	// Text pads its rendered lines to the probe width; only the title counts toward truncation.
	return [truncateToWidth(firstLine, visibleWidth(stripTerminalSequences(firstLine).trimEnd()), "")];
}

/** Returns the notice box painter when the component uses the shared purple notice background. */
export function noticeBoxBackground(component: Component | undefined): ((text: string) => string) | undefined {
	return purpleBox(component)?.getBackgroundPainter();
}

/** Returns whether a component is a purple box with one of the shared notice title forms. */
export function isNoticeBox(component: Component | undefined): boolean {
	return noticeBox(component) !== undefined;
}

/** Returns whether a rendered box is a known notice rather than an arbitrary purple extension box. */
export function isRememberedNoticeBox(component: Component | undefined): boolean {
	const box = purpleBox(component);
	return box !== undefined && hasTitle(box, (title) => /^(?:●\s*)?Remembered(?:$|\s|·)/u.test(title));
}

/** Show the engine diagnostic once; the OmO notice's friendly first row restates that error. */
export function failedMemoryDensityCard(
	component: Component | undefined,
	diagnostics: readonly string[],
): DensityCardView {
	const box = purpleBox(component);
	const normalize = (lines: readonly string[]): string[] => [
		...new Set(
			lines
				.flatMap((line) => stripTerminalSequences(line).split(/\r?\n/u))
				.map((line) => line.replace(/^\s*memory:\s*/iu, "").trimEnd())
				.filter(
					(line) => line.trim() && !/^(?:○\s*)?(?:not remembered|couldn['’]t let go)[.!]?$/iu.test(line.trim()),
				),
		),
	];
	return {
		kind: "memory",
		name: "memory",
		status: "failed",
		title: " · not remembered",
		renderContent: (width) => {
			const lines = normalize(diagnostics);
			// A notice with no engine text may still supply the only explanation.
			const body =
				lines.length === 0 &&
				box &&
				hasTitle(box, (title) => /^○\s+(?:Not remembered|Couldn't let go)(?:$|\s)/u.test(title))
					? normalize(box.children.slice(1).flatMap((child) => child.render(width)))
					: lines;
			return body.flatMap((line) => wrapTextWithAnsi(theme.fg("text", line), width));
		},
		sections: [],
	};
}

/** Adapt the title slot of a known local or pinned OmO notice; keep its child rows intact. */
export function renderNamedNoticeCard(
	component: Component | undefined,
	kind: "memory" | "rules" | "kibitz",
): DensityCardView | undefined {
	const box = purpleBox(component);
	if (!box) return undefined;
	const title = stripTerminalSequences(box.children[0]?.render(4096)[0] ?? "").trim();
	const match = /^(?:(●|⚠|⚡|✦|↯)\s+)?(.*)$/u.exec(title);
	if (!match) return undefined;
	const [, glyph, text] = match;
	const prefix = kind === "memory" ? "Remembered" : kind === "rules" ? "Project rules" : "Kibitzer";
	if (!(text === prefix || text.startsWith(`${prefix} `) || text.startsWith(`${prefix} ·`))) return undefined;
	const renderContent = (width: number) => joinLineArrays(box.children.slice(1).map((child) => child.render(width)));
	if (kind === "memory") {
		// The pinned OmO memory renderer exposes its title slot as a painted Box child, not a density view.
		const details = text
			.slice(prefix.length)
			.split(" · ")
			.map((part) => part.trim())
			.filter(Boolean);
		return {
			format: "structured",
			kind,
			heading: { details },
			...(glyph ? { statusGlyph: glyph } : {}),
			body: [{ type: "rich", render: renderContent }],
			sections: [],
		};
	}
	return {
		name: kind === "kibitz" ? "kibitz" : prefix.toLowerCase(),
		kind,
		title: text.slice(prefix.length),
		...(glyph ? { statusGlyph: glyph } : {}),
		renderContent,
		sections: [],
	};
}

/** These custom types are the identities used by the rule and pinned OmO notice producers. */
export function namedNoticeKind(customType: string): "rules" | "kibitz" | undefined {
	switch (customType) {
		case "rule-activation":
			return "rules";
		case "omo-kibitzer:nudged":
		case "omo-kibitzer:gate":
		case "omo-kibitzer:unavailable":
			return "kibitz";
		default:
			return undefined;
	}
}

function noticeBox(component: Component | undefined): Box | undefined {
	const box = purpleBox(component);
	return box !== undefined && hasTitle(box, isNoticeTitle) ? box : undefined;
}

function purpleBox(component: Component | undefined): Box | undefined {
	if (!(component instanceof Box)) return undefined;
	const painter = component.getBackgroundPainter();
	return painter?.("notice-density-probe") === theme.bg("customMessageBg", "notice-density-probe")
		? component
		: undefined;
}

function hasTitle(box: Box, matches: (title: string) => boolean): boolean {
	const title = box.children[0]?.render(128)[0];
	return title !== undefined && matches(stripTerminalSequences(title).trimStart());
}

function isNoticeTitle(title: string): boolean {
	return (
		/^(?:●|⚠|⚡|✦)\s/u.test(title) ||
		/^(?:Cache[\s-]?warm\b|Project rules\b|Stream rule\b|Remembered notice\b|Aha moment\b|Loop guard\b)/u.test(title)
	);
}
