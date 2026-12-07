import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { limitedFetch } from "../src/core/fetch";

describe("limitedFetch", () => {
	let stub: { mockRestore(): void } | undefined;
	afterEach(() => stub?.mockRestore());
	const answer = (response: () => Promise<Response>) => {
		stub = spyOn(globalThis, "fetch").mockImplementation(response as unknown as typeof fetch);
	};
	const get = (url = "https://endoflife.date/x") => limitedFetch("t")(url, { maxBytes: 10 });

	it("only reaches the two hosts", async () => {
		expect((await get("https://example.com/")).error).toBe("address not allowed");
		expect((await get("http://endoflife.date/")).error).toBe("address not allowed");
	});

	it("limits size, returns redirects and survives failures", async () => {
		answer(async () => new Response("x".repeat(11)));
		expect((await get()).error).toContain("longer than");
		answer(async () => new Response(null, { status: 301, headers: { location: "/y" } }));
		expect(await get()).toMatchObject({ status: 301, location: "/y" });
		answer(async () => Promise.reject(new Error("no")));
		expect((await get()).error).toBe("no answer");
	});
});
