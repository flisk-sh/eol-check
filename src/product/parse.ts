// The version declarations in a project's files. Deterministic and line based; no YAML or Dockerfile library. A
// declaration it cannot pin to a version is kept, with `why`, so it is reported as unknown and never dropped.

export interface Declared {
	file: string;
	line?: number;
	/** The text as written, such as `node:18-alpine` or `>=14`. */
	raw: string;
	/** endoflife.date product slug; absent when the software is not recognised. */
	product?: string;
	/** Absent when the declaration names no fixed version. */
	version?: string;
	why?: string;
	/** What the number means when it is not simply "the version used". */
	meaning?: string;
	/** Set when a size limit stopped the reading; the text says which. */
	limit?: string;
}

/** The free Worker plan has 10 ms of CPU, and some patterns cost the square of a line's length. */
export const MAX_LINE_CHARS = 1000;
/** For lines joined into one: Dockerfile continuations and multi-line YAML lists. */
export const MAX_JOINED_CHARS = 4000;
export const MAX_LINES = 3000;

export const limitHit = (file: string, limit: string, line?: number): Declared => ({
	file,
	line,
	raw: "(limit)",
	why: limit,
	limit,
});

const FLOATING = "names no fixed version, so what runs can change and cannot be judged";

const IMAGES: Record<string, string> = {
	node: "nodejs",
	python: "python",
	golang: "go",
	ruby: "ruby",
	php: "php",
	rust: "rust",
	nginx: "nginx",
	httpd: "apache-http-server",
	traefik: "traefik",
	redis: "redis",
	memcached: "memcached",
	rabbitmq: "rabbitmq",
	elasticsearch: "elasticsearch",
	postgres: "postgresql",
	mysql: "mysql",
	mariadb: "mariadb",
	mongo: "mongodb",
	alpine: "alpine-linux",
	debian: "debian",
	ubuntu: "ubuntu",
	fedora: "fedora",
	amazonlinux: "amazon-linux",
	rockylinux: "rocky-linux",
	almalinux: "almalinux",
	"eclipse-temurin": "eclipse-temurin",
	amazoncorretto: "amazon-corretto",
	"oven/bun": "bun",
	"denoland/deno": "deno",
};

const DEBIAN: Record<string, string> = {
	jessie: "8",
	stretch: "9",
	buster: "10",
	bullseye: "11",
	bookworm: "12",
	trixie: "13",
};
const UBUNTU: Record<string, string> = {
	trusty: "14.04",
	xenial: "16.04",
	bionic: "18.04",
	focal: "20.04",
	jammy: "22.04",
	noble: "24.04",
	resolute: "26.04",
};
const NODE_LTS: Record<string, string> = {
	argon: "4",
	boron: "6",
	carbon: "8",
	dubnium: "10",
	erbium: "12",
	fermium: "14",
	gallium: "16",
	hydrogen: "18",
	iron: "20",
	jod: "22",
	krypton: "24",
};

/** `18`, `3.12.1`, `v20`, `20.x`, `3.13-dev` as a plain dotted number; undefined for anything else. */
export function plainVersion(text: string): string | undefined {
	return /^v?(\d+(?:\.\d+){0,3})(?:\.[xX*])*(?:-(?:dev|rc[.\d]*|alpha[.\d]*|beta[.\d]*))?$/.exec(
		text.trim(),
	)?.[1];
}

/** `3.13t` is the free-threaded build of Python 3.13, with the same end date. */
const bare = (product: string, value: string) => (product === "python" ? value.replace(/(\d\.\d+)t$/, "$1") : value);

const declared = (
	base: { file: string; line?: number; raw: string },
	product: string,
	version: string | undefined,
	why = FLOATING,
): Declared => ({ ...base, product, ...(version ? { version } : { why }) });

/** A container image reference as declarations: the software, and the distribution its tag names. */
export function imageDeclarations(file: string, line: number, ref: string): Declared[] {
	const base = { file, line, raw: ref };
	if (ref.includes("$"))
		return [{ ...base, why: "built from a variable with no default here" }];
	const [nameAndTag, digest] = ref.split("@");
	const colon = nameAndTag.lastIndexOf(":");
	const tagged = colon > nameAndTag.lastIndexOf("/");
	let name = (tagged ? nameAndTag.slice(0, colon) : nameAndTag).toLowerCase();
	const tag = tagged ? nameAndTag.slice(colon + 1).toLowerCase() : "";
	name = name.replace(
		/^(?:(?:index\.|registry-1\.)?docker\.io\/|public\.ecr\.aws\/docker\/|mirror\.gcr\.io\/)?(?:library\/)?/,
		"",
	);
	const dotnet = name.startsWith("mcr.microsoft.com/dotnet/");
	const product = dotnet ? "dotnet" : Object.hasOwn(IMAGES, name) ? IMAGES[name] : undefined;
	if (!product)
		return [{ ...base, why: "not an image this check recognises" }];
	const parts = tag.split("-");
	const out: Declared[] = [];
	const distro = (slug: string, version: string) =>
		out.push({ ...base, product: slug, version, meaning: "the base system named in the image tag" });
	const isDistro = product === "debian" || product === "ubuntu";
	if (isDistro) {
		const codes = product === "debian" ? DEBIAN : UBUNTU;
		const word = parts[0];
		const version = Object.hasOwn(codes, word) ? codes[word] : plainVersion(word);
		return [
			declared(base, product, version, digest && !tag ? "pinned by digest only, so the version is not readable" : FLOATING),
		];
	}
	out.push(
		declared(
			base,
			product,
			plainVersion(parts[0] ?? ""),
			digest && !tag ? "pinned by digest only, so the version is not readable" : FLOATING,
		),
	);
	for (const part of parts) {
		const alpine = /^alpine(\d+\.\d+)$/.exec(part);
		if (alpine && product !== "alpine-linux") distro("alpine-linux", alpine[1]);
		else if (Object.hasOwn(DEBIAN, part)) distro("debian", DEBIAN[part]);
		else if (Object.hasOwn(UBUNTU, part)) distro("ubuntu", UBUNTU[part]);
	}
	return out;
}

function dockerfile(file: string, content: string): Declared[] {
	const args = new Map<string, string>();
	const stages = new Set<string>();
	const out: Declared[] = [];
	let seenFrom = false;
	let heredoc: string | undefined;
	let held = "";
	let start = 0;
	content.split("\n").forEach((physical, index) => {
		const line = physical.replace(/\r$/, "");
		if (heredoc !== undefined) {
			if (line.trim() === heredoc) heredoc = undefined;
			return;
		}
		// A comment inside a continued instruction is dropped by Docker.
		if (held && line.trimStart().startsWith("#")) return;
		if (!held) start = index;
		if (held.length <= MAX_JOINED_CHARS && !line.trimStart().startsWith("#") && /\\\s*$/.test(line)) {
			held += `${line.slice(0, line.lastIndexOf("\\"))} `;
			return;
		}
		const text = held + line;
		const i = start;
		held = "";
		if (text.length > MAX_JOINED_CHARS) {
			out.push(limitHit(file, `an instruction longer than ${MAX_JOINED_CHARS} characters was not read`, i + 1));
			return;
		}
		heredoc = /^\s*(?:RUN|COPY|ADD)\s.*?<<-?\s*["']?([A-Za-z_]\w*)/i.exec(text)?.[1];
		const arg = /^\s*ARG\s+([A-Za-z_]\w*)=["']?([^\s"']*)/i.exec(text);
		// Only ARGs before the first FROM are visible to FROM lines.
		if (arg && !seenFrom) args.set(arg[1], arg[2]);
		const from = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(text);
		if (!from) return;
		seenFrom = true;
		const ref = from[1].replace(
			/\$(?:\{(\w+)(?::?-([^}$]*))?\}|(\w+))/g,
			(all, braced, fallback, bare) => args.get(braced ?? bare) ?? fallback ?? all,
		);
		if (ref.length > MAX_LINE_CHARS) {
			out.push(limitHit(file, `an image name longer than ${MAX_LINE_CHARS} characters was not read`, i + 1));
			return;
		}
		const known = stages.has(ref.toLowerCase()) || ref.toLowerCase() === "scratch";
		if (from[2]) stages.add(from[2].toLowerCase());
		if (!known) out.push(...imageDeclarations(file, i + 1, ref));
	});
	return out;
}

/** The lowest version an npm range allows, or undefined when it has no readable lower bound. */
export function rangeFloor(range: string): string | undefined {
	const floors: string[] = [];
	for (const alternative of range.split("||")) {
		const text = alternative.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1");
		const lower = /^(?:>=|>|\^|~|=)?v?(\d+(?:\.\d+){0,2})(?:\.[xX*])*(?:-[\w.]+)?(?=\s|$)/.exec(text);
		if (!lower) return undefined;
		// `>18` allows 19.0.0 first, not 18.
		floors.push(/^>v?\d+(?![.\d])/.test(text) ? String(Number(lower[1]) + 1) : lower[1]);
	}
	return floors.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))[0];
}

function packageJson(file: string, content: string): Declared[] {
	let parsed: { engines?: { node?: unknown } };
	try {
		parsed = JSON.parse(content.replace(/^\uFEFF/, ""));
	} catch {
		return [{ file, raw: "(whole file)", why: "not valid JSON" }];
	}
	const node = parsed?.engines?.node;
	if (typeof node !== "string") return [];
	if (node.length > MAX_LINE_CHARS)
		return [limitHit(file, `engines.node is longer than ${MAX_LINE_CHARS} characters and was not read`)];
	const base = { file, raw: node };
	const floor = rangeFloor(node);
	return [
		{
			...declared(base, "nodejs", floor, "has no lower bound, so the oldest allowed version is open"),
			meaning: "the oldest version engines.node allows",
		},
	];
}

function versionFile(file: string, content: string, product: "nodejs" | "python"): Declared[] {
	const out: Declared[] = [];
	content.split("\n").forEach((text, i) => {
		const value = text.replace(/#.*/, "").trim();
		if (!value) return;
		const lts = product === "nodejs" ? /^lts\/(\w+)$/i.exec(value)?.[1].toLowerCase() : undefined;
		const version = lts && Object.hasOwn(NODE_LTS, lts) ? NODE_LTS[lts] : plainVersion(bare(product, value));
		out.push(declared({ file, line: i + 1, raw: value }, product, version));
	});
	return out.length ? out : [{ file, raw: "(empty)", product, why: "the file is empty" }];
}

function goMod(file: string, content: string): Declared[] {
	const out: Declared[] = [];
	content.split("\n").forEach((text, i) => {
		const found = /^(go|toolchain)\s+(?:go)?(\S+)/.exec(text);
		if (!found) return;
		out.push({
			...declared({ file, line: i + 1, raw: `${found[1]} ${found[2]}` }, "go", plainVersion(found[2].replace(/rc\d+$/, ""))),
			meaning: found[1] === "go" ? "the minimum Go version of the module" : "the preferred Go toolchain",
		});
	});
	return out;
}

const LANGUAGES: Record<string, string> = { node: "nodejs", python: "python", go: "go" };

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2");

/** A YAML value without its trailing comment. */
const uncomment = (value: string) =>
	/^\s*["'[]/.test(value) ? value.replace(/(["'\]])\s+#.*$/, "$1").trim() : value.replace(/(^|\s)#.*$/, "").trim();

interface Entry {
	key: string;
	values: { value: string; line: number }[];
	inMatrix: boolean;
}

const depth = (text: string) => (text.match(/[[{]/g)?.length ?? 0) - (text.match(/[\]}]/g)?.length ?? 0);

/** `[...]` and `{...}` values written over several lines, joined onto their key's line; line numbers stay. */
function joinFlows(content: string, cut?: (line: number) => void): string[] {
	const lines = content.split("\n").map((l) => l.replace(/\r$/, ""));
	let key: number | undefined;
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i];
		if (!text.trim() || text.trimStart().startsWith("#")) continue;
		let at = i;
		if (key !== undefined && /^\s*[[{]/.test(text)) {
			lines[key] = `${lines[key].trimEnd()} ${text.trim()}`;
			lines[i] = "";
			at = key;
		}
		key = /^\s*(?:-\s+)?[\w.-]+:\s*(?:#.*)?$/.test(lines[at]) ? at : undefined;
		if (!/^\s*(?:-\s+)?(?:[\w.-]+:\s+)?[[{]/.test(lines[at])) continue;
		let open = depth(uncomment(lines[at]));
		lines[at] = open > 0 ? lines[at].replace(/(?<!\s)\s+#[^"'\]}]*$/, "") : lines[at];
		for (let j = i + 1; open > 0 && j < lines.length && j <= i + 100; j++) {
			const part = uncomment(lines[j].trim());
			if (lines[at].length + part.length > MAX_JOINED_CHARS) {
				cut?.(at + 1);
				break;
			}
			lines[at] += ` ${part}`;
			lines[j] = "";
			open += depth(part);
		}
	}
	return lines;
}

/** `key: value`, `key: [a, b]` and block lists, with whether each sits under `matrix:`. Block scalars are skipped. */
function yamlEntries(lines: string[]): Entry[] {
	const entries: Entry[] = [];
	const parents: { key: string; indent: number }[] = [];
	let scalar: number | undefined;
	let list: { entry: Entry; indent: number } | undefined;
	for (let i = 0; i < lines.length; i++) {
		const text = lines[i];
		const indent = text.length - text.trimStart().length;
		if (!text.trim() || text.trimStart().startsWith("#")) continue;
		if (scalar !== undefined) {
			if (indent > scalar) continue;
			scalar = undefined;
		}
		const item = /^\s*-\s+(.*)$/.exec(text);
		if (list && item && indent >= list.indent && !/^[\w.-]+:(\s|$)/.test(item[1])) {
			list.entry.values.push({ value: unquote(uncomment(item[1])), line: i + 1 });
			continue;
		}
		list = undefined;
		const pair = /^(\s*(?:-\s+)?)([\w.-]+):(?:\s+(.*))?$/.exec(text);
		if (!pair) continue;
		const column = pair[1].length;
		while (parents.length && parents[parents.length - 1].indent >= column) parents.pop();
		const key = pair[2];
		const value = uncomment(pair[3] ?? "");
		const path = parents.map((p) => p.key);
		parents.push({ key, indent: column });
		if (path.includes("exclude")) continue;
		const entry: Entry = { key, values: [], inMatrix: path.includes("matrix") };
		if (/^[|>][+-]?\d*$/.test(value)) {
			scalar = column;
			entry.values.push({ value: "(multi-line value)", line: i + 1 });
		} else if (value.startsWith("[")) {
			for (const part of value.replace(/^\[|\]$/g, "").split(","))
				if (part.trim()) entry.values.push({ value: unquote(part), line: i + 1 });
		} else if (value) entry.values.push({ value: unquote(value), line: i + 1 });
		else list = { entry, indent: column };
		entries.push(entry);
	}
	return entries;
}

function workflow(file: string, content: string): Declared[] {
	const out: Declared[] = [];
	const lines = joinFlows(content, (line) =>
		out.push(limitHit(file, `a list longer than ${MAX_JOINED_CHARS} characters was only partly read`, line)),
	);
	const entries = yamlEntries(lines);
	const seen = new Set<string>();
	const add = (d: Declared) => {
		const id = `${d.product}|${d.raw}`;
		if (!seen.has(id)) {
			seen.add(id);
			out.push(d);
		}
	};
	const language = (product: string, value: string, line: number) => {
		const lts = product === "nodejs" ? /^lts\/(\w+)$/i.exec(value)?.[1].toLowerCase() : undefined;
		const version = lts && Object.hasOwn(NODE_LTS, lts) ? NODE_LTS[lts] : plainVersion(bare(product, value));
		add(declared({ file, line, raw: value }, product, version));
	};
	// Inline maps, such as `include: - {python: '3.12'}`: read the version and image pairs inside them.
	const inMaps = new Set<string>();
	lines.forEach((text, i) => {
		const map = /^\s*(?:-\s+)?(?:[\w.-]+:\s+)?(?:\[\s*)?(\{.*)$/.exec(text)?.[1];
		if (!map) return;
		const pairs = /[{,]\s*["']?((node|python|go)(?:[-_]?versions?)?|image|container)["']?\s*:\s*("[^"]*"|'[^']*'|\$\{\{[^}]*\}\}|[^,}]*)/gi;
		for (const [, key, name, written] of uncomment(map).matchAll(pairs)) {
			const value = unquote(written);
			inMaps.add(key);
			if (name && !/^[[{]/.test(value)) {
				if (!value.startsWith("${{ matrix.")) language(LANGUAGES[name.toLowerCase()], value, i + 1);
			} else if (!name && value && !/^[[{]/.test(value)) {
				for (const d of imageDeclarations(file, i + 1, value)) add(d);
			} else add({ file, line: i + 1, raw: map, why: "written as a nested inline YAML value this check does not read" });
		}
	});
	const expanded = new Set<string>();
	const matrix = new Map<string, Entry["values"]>();
	for (const e of entries) {
		if (!e.inMatrix) continue;
		const values = matrix.get(e.key) ?? [];
		for (const v of e.values) values.push(v);
		matrix.set(e.key, values);
	}
	for (const { key, values, inMatrix } of entries) {
		const named = /^(node|python|go)(?:[-_]?versions?)?$/i.exec(key);
		if (named) {
			const bare = key.toLowerCase() === named[1].toLowerCase();
			if (bare && !inMatrix) continue;
			const product = LANGUAGES[named[1].toLowerCase()];
			for (const { value, line } of values) {
				const reference = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(value)?.[1];
				if (!reference) {
					language(product, value, line);
					continue;
				}
				// Each matrix is expanded once, however many steps refer to it.
				if (expanded.has(`${product}|${reference}`)) continue;
				expanded.add(`${product}|${reference}`);
				const found = matrix.get(reference) ?? [];
				if (!found.length && !inMaps.has(reference)) add({ file, line, raw: value, product, why: "comes from a matrix this check cannot read" });
				for (const v of found) language(product, v.value, v.line);
			}
		} else if (key === "image" || key === "container") {
			for (const { value, line } of values) {
				const ref = value.replace(/^docker:\/\//, "");
				for (const d of imageDeclarations(file, line, ref)) add(d);
			}
		}
	}
	return out;
}

/** The declarations in one file, or undefined when the file name is not one this check reads. */
export function parseFile(name: string, content: string): Declared[] | undefined {
	const base = name.split("/").pop()?.toLowerCase() ?? "";
	// JSON is often one long line and is parsed natively.
	if (base === "package.json") return packageJson(name, content);
	const read = /^(dockerfile|containerfile)(\..+)?$|\.dockerfile$/.test(base)
		? dockerfile
		: base === ".nvmrc" || base === ".node-version"
			? (file: string, text: string) => versionFile(file, text, "nodejs")
			: base === ".python-version"
				? (file: string, text: string) => versionFile(file, text, "python")
				: base === "go.mod"
					? goMod
					: /\.ya?ml$/.test(base)
						? workflow
						: undefined;
	if (!read) return undefined;
	let long: number | undefined;
	const all = content.split("\n");
	const lines = all.slice(0, MAX_LINES).map((line, i) => {
		if (line.length <= MAX_LINE_CHARS) return line;
		long ??= i + 1;
		return "";
	});
	const found = read(name, lines.join("\n"));
	if (all.slice(MAX_LINES).some((line) => line.trim())) found.push(limitHit(name, `only the first ${MAX_LINES} lines were read`, MAX_LINES));
	if (long) found.push(limitHit(name, `lines longer than ${MAX_LINE_CHARS} characters were not read`, long));
	return found;
}
