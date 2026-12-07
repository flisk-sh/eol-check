// End-of-life data from https://endoflife.date/api/v1 (MIT licensed). One product per request, kept for a day in the
// Cache API and in memory. A failed or unreadable answer is reported as such and never cached.
import type { SharedCache } from "../core/checker";
import type { Fetcher } from "../core/fetch";
import { TtlCache } from "../core/guard";
import { clean } from "../core/text";

export const API = "https://endoflife.date/api/v1/products/";
export const NEAR_DAYS = 180;
const TTL_SECONDS = 86_400;

export interface Release {
	name: string;
	label: string;
	releaseDate?: string;
	isLts: boolean;
	ltsFrom?: string;
	isEol?: boolean;
	eolFrom?: string;
	eoesFrom?: string;
	latest?: string;
}

export interface Product {
	name: string;
	label: string;
	/** When endoflife.date generated the answer. */
	generatedAt: string;
	releases: Release[];
}

export type Loaded = Product | { missing: "unknown-product" | "unavailable" };

const date = (v: unknown) => (typeof v === "string" && /^\d{4}-\d\d-\d\d/.test(v) ? v : undefined);
const text = (v: unknown) => (typeof v === "string" ? clean(v, 60) : "");

/** Only the fields used, checked; undefined when the answer does not have the expected shape. */
export function readProduct(body: string): Product | undefined {
	try {
		const { generated_at, result } = JSON.parse(body);
		const generatedAt = date(generated_at);
		if (!generatedAt || !Array.isArray(result?.releases)) return undefined;
		return {
			name: text(result.name),
			label: text(result.label) || text(result.name),
			generatedAt,
			releases: result.releases.slice(0, 200).map((r: Record<string, unknown>) => ({
				name: text(r.name),
				label: text(r.label) || text(r.name),
				releaseDate: date(r.releaseDate),
				isLts: r.isLts === true,
				ltsFrom: date(r.ltsFrom),
				isEol: typeof r.isEol === "boolean" ? r.isEol : undefined,
				eolFrom: date(r.eolFrom),
				eoesFrom: date(r.eoesFrom),
				latest: text((r.latest as { name?: unknown } | null)?.name) || undefined,
			})),
		};
	} catch {
		return undefined;
	}
}

export function createLoader(fetcher: Fetcher, cache?: SharedCache) {
	const memory = new TtlCache<Product>(TTL_SECONDS * 1000, 100);
	return async function load(slug: string): Promise<Loaded> {
		const near = memory.get(slug);
		if (near) return near;
		const key = new Request(`https://cache.invalid/eol/v1/${encodeURIComponent(slug)}`);
		const hit = await cache?.match(key).catch(() => undefined);
		if (hit) {
			const product = (await hit.json()) as Product;
			memory.set(slug, product);
			return product;
		}
		const options = { maxBytes: 500_000, timeoutMs: 5000 };
		let answer = await fetcher(`${API}${encodeURIComponent(slug)}`, options);
		// Products get renamed (alpine is now alpine-linux); one redirect, to the same API only.
		if (answer.status === 301 && answer.location) {
			const next = new URL(answer.location, API).href;
			if (next.startsWith(API)) answer = await fetcher(next, options);
		}
		if (answer.status === 404) return { missing: "unknown-product" };
		const product = answer.status === 200 && !answer.error ? readProduct(answer.body) : undefined;
		if (!product) return { missing: "unavailable" };
		memory.set(slug, product);
		await cache
			?.put(
				key,
				new Response(JSON.stringify(product), {
					headers: { "content-type": "application/json", "cache-control": `public, max-age=${TTL_SECONDS}` },
				}),
			)
			.catch(() => {});
		return product;
	};
}

export type Status = "eol" | "ending" | "supported" | "unknown";

const days = (from: Date, to: string) => Math.ceil((Date.parse(to.slice(0, 10)) - from.getTime()) / 86_400_000);

/** The dates decide, so a day-old cached answer still turns on the right day. */
export function releaseStatus(release: Release, now: Date): Status {
	if (release.isEol === true) return "eol";
	if (release.eolFrom) {
		const left = days(now, release.eolFrom);
		return left <= 0 ? "eol" : left <= NEAR_DAYS ? "ending" : "supported";
	}
	return release.isEol === false ? "supported" : "unknown";
}

/**
 * The release a version belongs to: the one it equals or extends (`3.8.10` is in `3.8`). A version that several
 * releases extend (`3` for Python) floats between them and matches none.
 */
export function findRelease(releases: Release[], version: string): Release | "floating" | undefined {
	const inside = releases
		.filter((r) => version === r.name || version.startsWith(`${r.name}.`))
		.sort((a, b) => b.name.length - a.name.length)[0];
	if (inside) return inside;
	const under = releases.filter((r) => r.name.startsWith(`${version}.`));
	return under.length === 1 ? under[0] : under.length ? "floating" : undefined;
}

/** What to move to: the newest supported long-term release, or the newest supported one. */
export function target(releases: Release[], now: Date): Release | undefined {
	const good = releases.filter(
		(r) => releaseStatus(r, now) === "supported" && (!r.releaseDate || Date.parse(r.releaseDate) <= now.getTime()),
	);
	return good.find((r) => r.isLts && (!r.ltsFrom || Date.parse(r.ltsFrom) <= now.getTime())) ?? good[0];
}
