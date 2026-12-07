// Reports as the text a model reads. Everything that came from files or from the data source stays inside blocks
// marked as data.
import { untrusted } from "../core/text";
import { MAX_PRODUCTS, type Report } from "./check";
import { NEAR_DAYS, type Product, releaseStatus } from "./eol";

const WORD = { eol: "END OF LIFE", ending: "ENDING SOON", unknown: "UNKNOWN", supported: "supported" };

const SOURCE = (date: string | null) =>
	date
		? `End-of-life data: endoflife.date, generated ${date.slice(0, 10)}. It is community maintained; confirm important dates with the maker.`
		: "No end-of-life data was used.";

export function reportText(report: Report): string {
	const { counts } = report;
	const out = [
		report.score === null
			? "Score: unknown. Nothing could be judged, which does not mean the project is fine."
			: `Score: ${report.score}/100, counting only the versions found in the files read. It is the share confirmed as supported (ending soon counts half); an unknown version earns no points but is not shown to be end of life.`,
		`Found: ${counts.eol} past end of life, ${counts.ending} ending within ${NEAR_DAYS} days, ${counts.unknown} unknown (not confirmed as supported), ${counts.supported} supported.`,
		`Checked on ${report.checkedOn}. ${SOURCE(report.dataDate)}`,
		"",
	];
	const lines: string[] = [];
	if (report.repo) lines.push(`repository: ${report.repo}`);
	lines.push(`files read: ${report.filesRead.join(", ") || "none"}`);
	for (const f of report.findings) {
		lines.push(`[${WORD[f.status]}] ${f.file}${f.line ? `:${f.line}` : ""} ${JSON.stringify(f.declared)}: ${f.detail}`);
		if (f.fix) lines.push(`  fix: ${f.fix}`);
	}
	lines.push(...report.notes.map((n) => `note: ${n}`));
	out.push(untrusted("the checked files and endoflife.date", lines));
	out.push(
		"",
		`This reads declared versions only (at most ${MAX_PRODUCTS} products per check). It cannot see what is actually installed or deployed, and does not look for known vulnerabilities.`,
	);
	return out.join("\n");
}

export interface Dates {
	product: string;
	label: string;
	dataDate: string;
	releases: { name: string; status: string; releaseDate?: string; eolFrom?: string; eoesFrom?: string; lts: boolean; latest?: string }[];
	omitted: number;
}

export function dates(product: Product, now: Date): Dates {
	return {
		product: product.name,
		label: product.label,
		dataDate: product.generatedAt,
		releases: product.releases.slice(0, 30).map((r) => ({
			name: r.name,
			status: releaseStatus(r, now),
			releaseDate: r.releaseDate,
			eolFrom: r.eolFrom,
			eoesFrom: r.eoesFrom,
			lts: r.isLts,
			latest: r.latest,
		})),
		omitted: Math.max(0, product.releases.length - 30),
	};
}

export function datesText(d: Dates): string {
	const lines = [
		`product: ${d.label}`,
		...d.releases.map(
			(r) =>
				`${r.name}${r.lts ? " LTS" : ""}: ${WORD[r.status as keyof typeof WORD]}; end of life ${r.eolFrom ?? "date not announced"}${r.eoesFrom ? `; extended support until ${r.eoesFrom}` : ""}${r.latest ? `; latest ${r.latest}` : ""}`,
		),
	];
	if (d.omitted) lines.push(`${d.omitted} older releases are not listed.`);
	return [SOURCE(d.dataDate), "", untrusted("endoflife.date", lines)].join("\n");
}
