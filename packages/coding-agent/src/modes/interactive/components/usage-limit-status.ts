import { ACCOUNT_LIMIT_NEXT_STEP_LEAD, type AssistantMessage } from "@earendil-works/pi-ai";
import { type DensityCardStructuredView, nextRenderRevision, Text } from "@earendil-works/pi-tui";
import { limitResetAt } from "../../../core/retry-fallback/limit-reset.ts";
import { usageLimitScope } from "../../../core/retry-fallback/usage-limit.ts";
import type { DensityCardSource } from "./tool-density-row.ts";

const minuteMs = 60_000;

type UsageLimitReport = {
	readonly provider: string;
	readonly model: string | undefined;
	readonly resetAt: number | undefined;
	readonly plan: string | undefined;
	readonly nextStep: string | undefined;
	readonly detail: string;
};

/** Project the settled assistant error while its diagnostic and observation timestamp are available. */
export function usageLimitReport(message: AssistantMessage, detail: string): UsageLimitReport | undefined {
	const diagnostic = message.providerDiagnostic;
	const scope = usageLimitScope(message) ?? (diagnostic?.category === "quota" ? "account" : undefined);
	if (!scope) return undefined;
	const reset =
		diagnostic?.category === "quota" || diagnostic?.category === "rate_limit" ? diagnostic.resetsAt : undefined;
	const resetAt = reset ?? limitResetAt(message, message.timestamp);
	const chatGptLead =
		message.provider === "chatgpt-subscription"
			? /^You have hit your ChatGPT usage limit(?: \(([^()\r\n]+) plan\))?\./u.exec(detail)
			: null;
	const guidance = chatGptLead ? detail.slice(chatGptLead[0].length).trimStart() : detail;
	// The adapter's rounded duration is historical. Compute the reset from the clock instead.
	const timeless =
		resetAt === undefined ? guidance : guidance.replace(/(?:^|\s+)Try again in ~\d+ min\.(?=\s|$)/iu, "").trim();
	const nextStepAt = timeless.indexOf(ACCOUNT_LIMIT_NEXT_STEP_LEAD);
	return {
		provider: message.provider,
		model: scope === "model" ? message.model : undefined,
		resetAt,
		plan: chatGptLead?.[1],
		nextStep: nextStepAt < 0 ? undefined : timeless.slice(nextStepAt),
		detail: nextStepAt < 0 ? timeless : timeless.slice(0, nextStepAt).trimEnd(),
	};
}

/** The legacy error row carries data for dense rendering without changing Default mode. */
export class UsageLimitNotice extends Text {
	report: UsageLimitReport;

	constructor(text: string, pad: number, report: UsageLimitReport) {
		super(text, pad, 0);
		this.report = report;
	}
}

type LimitTarget = {
	readonly name: string;
	readonly resetAt: number | undefined;
	readonly plan: string | undefined;
	readonly nextStep: string | undefined;
	readonly details: Set<string>;
};

/** One render and fold target for a consecutive run of notices. */
export class UsageLimitStatus extends Text implements DensityCardSource {
	readonly densityExpanded = false;
	private reports: readonly UsageLimitReport[] = [];
	private targets: ReadonlyMap<string, LimitTarget> = new Map();
	private latest: LimitTarget | undefined;
	private now = 0;
	private statusRevision = nextRenderRevision();

	constructor() {
		super("", 0, 0);
	}

	setNotices(notices: readonly UsageLimitNotice[]): void {
		if (this.reports.length === notices.length && this.reports.every((report, i) => report === notices[i]?.report))
			return;
		this.reports = notices.map(({ report }) => report);
		const targets = new Map<string, LimitTarget>();
		for (const report of this.reports) {
			const name = report.model === undefined ? report.provider : `${report.provider}/${report.model}`;
			const previous = targets.get(name);
			const details = previous?.details ?? new Set<string>();
			if (report.detail) details.add(report.detail);
			const target = {
				name,
				resetAt: report.resetAt ?? previous?.resetAt,
				plan: report.plan ?? previous?.plan,
				nextStep: report.nextStep ?? previous?.nextStep,
				details,
			};
			targets.set(name, target);
			this.latest = target;
		}
		this.targets = targets;
		this.statusRevision = nextRenderRevision();
	}

	refresh(now: number): number {
		let next = Number.POSITIVE_INFINITY;
		let changed = false;
		for (const { resetAt } of this.targets.values()) {
			if (resetAt === undefined) continue;
			const minutes = Math.max(0, Math.ceil((resetAt - now) / minuteMs));
			if (minutes !== Math.max(0, Math.ceil((resetAt - this.now) / minuteMs))) changed = true;
			if (minutes > 0) next = Math.min(next, resetAt - (minutes - 1) * minuteMs);
		}
		this.now = now;
		if (changed) this.statusRevision = nextRenderRevision();
		return next;
	}

	override getRenderRevision(): number {
		return this.statusRevision;
	}

	renderDensityCard(): DensityCardStructuredView {
		const display = this.latest ? targetDetails(this.latest, this.now) : [];
		return {
			format: "structured",
			kind: "system",
			heading: { identity: "status", details: ["usage limit reached", ...display] },
			statusGlyph: "■",
			body: [
				{
					type: "text",
					lines: [...this.targets.values()].flatMap((target) => [
						[...targetDetails(target, this.now), ...(target.plan ? [`${target.plan} plan`] : [])].join(" · "),
						...[...target.details].flatMap((detail) => detail.split(/\r?\n/u)),
						...(target.nextStep?.split(/\r?\n/u) ?? []),
					]),
				},
			],
			sections: [],
		};
	}

	renderDensitySummary(): string[] {
		return ["■ status • usage limit reached"];
	}

	getBackgroundPainter(): undefined {
		return undefined;
	}

	setExpanded(): void {}
}

function targetDetails(target: LimitTarget, now: number): string[] {
	if (target.resetAt === undefined) return [target.name];
	const minutes = Math.ceil((target.resetAt - now) / minuteMs);
	return [target.name, minutes > 0 ? `~${minutes} min` : "reset time passed"];
}
