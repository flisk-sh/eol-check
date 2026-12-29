// Files to a report: every declared version with its status, a 0-100 score and an exact fix for every miss.
import type { Fetcher } from "../core/fetch";
import { clean } from "../core/text";
import { findRelease, type Loaded, NEAR_DAYS, releaseStatus, type Status, target } from "./eol";
import { type Declared, limitHit, parseFile } from "./parse";
import { PATHS, type Repo, readRepo } from "./repo";

export const MAX_FILES = 20;
export const MAX_FILE_CHARS = 50_000;
export const MAX_TOTAL_CHARS = 100_000;
/** Each product costs up to three subrequests of the 50 a free Worker request has; the repo paths use the rest. */
export const MAX_PRODUCTS = 8;
export const MAX_FINDINGS = 60;
/** CPU limits for what is parsed and judged, so one request stays near the free plan's 10 ms. */
export const MAX_DECLARATIONS = 100;

const POINTS: Record<Status, number> = { supported: 100, ending: 50, eol: 0, unknown: 0 };
const ORDER: Record<Status, number> = { eol: 0, ending: 1, unknown: 2, supported: 3 };

export interface Finding {
	file: string;
	line?: number;
	declared: string;
	product?: string;
	version?: string;
	status: Status;
	/** The release it belongs to, such as "Node.js 18", with its first day and the last day of support. */
	release?: string;
	releasedOn?: string;
	endsOn?: string;
	detail: string;
	fix?: string;
}

export interface Report {
	repo?: string;
	/** Null when nothing could be judged. Never 100 unless every declaration found is supported. */
	score: number | null;
	counts: Record<Status, number>;
	findings: Finding[];
	filesRead: string[];
	notes: string[];
	/** The oldest date among the endoflife.date answers used. */
	dataDate: string | null;
	checkedOn: string;
	/** True when a download failed, so the report is not kept. */
	incomplete: boolean;
}

export interface Deps {
	fetcher: Fetcher;
	load: (slug: string) => Promise<Loaded>;
	now?: () => Date;
}

function judge(d: Declared, product: Loaded | undefined, now: Date): Finding {
	const base = {
		file: clean(d.file, 100),
		line: d.line,
		declared: clean(d.raw, 100),
		product: d.product,
		version: d.version,
	};
	const where = `${base.file}${d.line ? ` line ${d.line}` : ""}`;
	const unknown = (why: string, fix: string): Finding => ({
		...base,
		status: "unknown",
		detail: `Unknown: ${why}.`,
		fix,
	});
	if (d.limit) return unknown(d.limit, "Pass a smaller or shorter file in files, or check the rest by hand.");
	if (!d.product)
		return unknown(
			d.why ?? "not recognised",
			`Check by hand what ${where} runs and whether its maker still supports it, or use an official image with a version tag.`,
		);
	if (!d.version)
		return unknown(d.why ?? "no version", `In ${where}, replace "${base.declared}" with an explicit version number.`);
	if (!product)
		return unknown(
			`more than ${MAX_PRODUCTS} different products in one check`,
			`Check ${d.product} with the eol_dates tool.`,
		);
	if ("missing" in product)
		return unknown(
			product.missing === "unavailable"
				? "end-of-life data could not be fetched"
				: "endoflife.date does not list this product",
			product.missing === "unavailable" ? "Run the check again later." : `Check ${d.product} with its maker.`,
		);
	const release = findRelease(product.releases, d.version);
	if (release === "floating")
		return unknown(
			`${product.label} ${d.version} covers several releases with different end dates`,
			`In ${where}, name the minor version too, instead of "${base.declared}".`,
		);
	if (!release)
		return unknown(
			`endoflife.date lists no ${product.label} release for ${d.version}`,
			`Check that ${d.version} in ${where} is a real released version.`,
		);
	const status = releaseStatus(release, now);
	const dated = {
		...base,
		release: `${product.label} ${release.name}`,
		releasedOn: release.releaseDate?.slice(0, 10),
		endsOn: release.eolFrom?.slice(0, 10),
	};
	const meaning = d.meaning ? ` (${d.meaning})` : "";
	const name = `${product.label} ${release.name}${meaning}`;
	const extended = release.eoesFrom ? ` Extended (often paid) support is listed until ${release.eoesFrom}.` : "";
	const next = target(product.releases, now);
	const move = next
		? `In ${where}, change "${base.declared}" to use ${product.label} ${next.name}${next.eolFrom ? ` (supported until ${next.eolFrom})` : ""}, then run your tests.${d.file.toLowerCase().includes("docker") ? " Confirm that the new image tag exists." : ""}`
		: `endoflife.date lists no ${product.label} release with more than ${NEAR_DAYS} days left; check with its maker.`;
	if (status === "eol")
		return {
			...dated,
			status,
			detail: `${name} is past end of life${release.eolFrom ? ` since ${release.eolFrom}` : ""}.${extended}`,
			fix: move,
		};
	if (status === "ending")
		return { ...dated, status, detail: `${name} reaches end of life on ${release.eolFrom}.${extended}`, fix: move };
	if (status === "unknown")
		return unknown(`endoflife.date gives no end-of-life information for ${name}`, `Check ${name} with its maker.`);
	return {
		...dated,
		status,
		detail: `${name} is supported${release.eolFrom ? ` until ${release.eolFrom}` : "; no end date is announced"}.`,
	};
}

export async function checkFiles(
	files: { name: string; content: string }[],
	deps: Deps,
	extra: { repo?: string; failed?: { name: string; why: string }[] } = {},
): Promise<Report> {
	const now = deps.now?.() ?? new Date();
	const declared: Declared[] = [];
	const filesRead: string[] = [];
	const notes: string[] = [];
	let chars = 0;
	for (const file of files) {
		chars += file.content.length;
		// Pasted files are refused above this size; files from a repository can add up to more.
		const found =
			chars > MAX_TOTAL_CHARS
				? [limitHit(clean(file.name, 100), `not read: the files add up to more than ${MAX_TOTAL_CHARS} characters`)]
				: parseFile(file.name, file.content);
		const name = clean(file.name, 100);
		if (!found) {
			notes.push(`Not a file type this check reads, so nothing is known about it: ${name}`);
			continue;
		}
		if (chars <= MAX_TOTAL_CHARS) filesRead.push(name);
		if (!found.length) notes.push(`No version declaration found in ${name}.`);
		for (const d of found) declared.push(d);
	}
	// Limit entries go first, so the cap below never drops them.
	declared.sort((a, b) => Number(Boolean(b.limit)) - Number(Boolean(a.limit)));
	if (declared.length > MAX_DECLARATIONS) {
		const total = declared.length;
		declared.length = MAX_DECLARATIONS;
		declared.unshift(limitHit("(all files)", `only ${MAX_DECLARATIONS} of ${total} declarations were checked`));
	}
	for (const d of declared) if (d.limit) notes.unshift(`Limit hit in ${clean(d.file, 100)}: ${d.limit}.`);
	const slugs = [...new Set(declared.flatMap((d) => (d.product && d.version ? [d.product] : [])))];
	const products = new Map<string, Loaded>(
		await Promise.all(slugs.slice(0, MAX_PRODUCTS).map(async (s) => [s, await deps.load(s)] as const)),
	);
	const findings = declared.map((d) => judge(d, d.product ? products.get(d.product) : undefined, now));
	for (const f of extra.failed ?? [])
		findings.push({
			file: f.name,
			declared: "(not read)",
			status: "unknown",
			detail: `Unknown: the file could not be read (${f.why}).`,
			fix: "Run the check again, or pass the file's content in files.",
		});
	findings.sort((a, b) => ORDER[a.status] - ORDER[b.status]);
	const counts: Record<Status, number> = { eol: 0, ending: 0, supported: 0, unknown: 0 };
	for (const f of findings) counts[f.status]++;
	const judged = counts.eol + counts.ending + counts.supported;
	const sum = findings.reduce((n, f) => n + POINTS[f.status], 0);
	if (findings.length > MAX_FINDINGS)
		notes.push(`Only the ${MAX_FINDINGS} most urgent of ${findings.length} findings are listed; counts and score cover all.`);
	const dates = [...products.values()].flatMap((p) => ("generatedAt" in p ? [p.generatedAt] : [])).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
	return {
		repo: extra.repo,
		score: judged ? Math.floor(sum / findings.length) : null,
		counts,
		findings: findings.slice(0, MAX_FINDINGS),
		filesRead,
		notes: notes.slice(0, 30),
		dataDate: dates[0] ?? null,
		checkedOn: now.toISOString().slice(0, 10),
		incomplete: Boolean(extra.failed?.length) || [...products.values()].some((p) => "missing" in p && p.missing === "unavailable"),
	};
}

export async function checkRepo(repo: Repo, deps: Deps): Promise<Report> {
	const { files, failed } = await readRepo(repo, deps.fetcher);
	if (!files.length && failed.length === PATHS.length)
		throw new Unreadable("GitHub's file host did not answer. Nothing is known about this repository; try again later.");
	const label = `${repo.owner}/${repo.name}${repo.ref === "HEAD" ? "" : ` at ${repo.ref}`}`;
	const report = await checkFiles(files, deps, { repo: label, failed });
	report.notes.unshift(
		files.length
			? `Only these paths were tried: Dockerfile, package.json, .nvmrc, .node-version, .python-version and go.mod at the top level, and ${PATHS.length - 6} common names in .github/workflows. Subfolders and other workflow names were not read.`
			: "None of the paths tried could be read. The repository may be private, misspelled or missing that branch, or keeps its versions elsewhere. Nothing is known about it.",
	);
	return report;
}

export class Unreadable extends Error {}
