// public/openapi.json and public/llms.txt are files, so Cloudflare serves them without running the Worker. These tests keep the
// description true: the same addresses as in the code, and answers of the shape it names.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CHECKS_A_DAY } from "../src/core/daily";
import type { Fetcher } from "../src/core/fetch";
import { route } from "../src/core/http";
import { createApp } from "../src/product/app";
import { SITE } from "../src/product/site";
import { doc, expectDescribed } from "./core/described";

test("the description names every API address, and no other", () => {
	const app = createApp({ fetcher: async () => ({ status: 404, body: "" }) });
	expect(Object.keys(doc.paths).sort()).toEqual(Object.keys(app.api).sort());
	expect(doc.openapi).toBe("3.1.0");
	expect(doc.servers).toEqual([{ url: new URL(SITE.url).origin }]);
	expect(doc.info.description).toContain(`${CHECKS_A_DAY} a day`);
});

test("llms.txt links the description", () => {
	const text = readFileSync(new URL("../public/llms.txt", import.meta.url), "utf8");
	expect(text).toContain(`${new URL(SITE.url).origin}/openapi.json`);
});

const releases = [
	{ name: "26", label: "26", releaseDate: "2026-05-05", isLts: true, eolFrom: "2029-04-30", isEol: false, latest: { name: "26.1.0" } },
	{ name: "18", label: "18", releaseDate: "2022-04-19", isLts: false, eolFrom: "2025-04-30", isEol: true, latest: null },
];
const NODE = JSON.stringify({ generated_at: "2026-12-07T00:00:00+00:00", result: { name: "nodejs", label: "Node.js", releases } });

test("every answer is described", async () => {
	let wait = 0;
	let isDown = false;
	const fetcher: Fetcher = async (url) => {
		if (isDown) return { status: 503, body: "" };
		if (url.endsWith("/products/nodejs")) return { status: 200, body: NODE };
		return url.endsWith("/HEAD/.nvmrc") ? { status: 200, body: "18\n" } : { status: 404, body: "" };
	};
	const app = createApp({ fetcher, dayWait: async () => wait, now: () => new Date("2026-12-07T12:00:00Z") });
	const get = (path: string) => route(new Request(`https://x.example${path}`), app);
	const report = await expectDescribed(await get("/api/check?repo=a/b"), "/api/check", 200);
	expect(report.findings[0]).toMatchObject({ status: "eol", release: "Node.js 18", releasedOn: "2022-04-19", endsOn: "2025-04-30" });
	await expectDescribed(await get("/api/check?repo=nope"), "/api/check", 400);
	expect((await expectDescribed(await get("/api/eol?product=nodejs"), "/api/eol", 200)).releases).toHaveLength(2);
	await expectDescribed(await get("/api/eol"), "/api/eol", 400);
	await expectDescribed(await get("/api/eol?product=nobody"), "/api/eol", 404);
	isDown = true;
	await expectDescribed(await get("/api/eol?product=python"), "/api/eol", 502);
	await expectDescribed(await get("/api/check?repo=a/down"), "/api/check", 502);
	wait = 60;
	await expectDescribed(await get("/api/check?repo=a/new"), "/api/check", 429);
	const pasted = { name: "check_eol", arguments: { files: [{ name: ".nvmrc", content: "18" }] } };
	const said = await route(
		new Request("https://x.example/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: pasted }) }),
		app,
	);
	expect(((await said.json()) as any).result.content[0].text).toContain("used up the new checks of today");
});
