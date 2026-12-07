// A public GitHub repository's files from raw.githubusercontent.com. There is no directory listing without the GitHub
// API, so a fixed set of paths is tried; the report says which were read.
import type { Fetcher } from "../core/fetch";

export const ROOT_FILES = ["Dockerfile", "package.json", ".nvmrc", ".node-version", ".python-version", "go.mod"];
export const WORKFLOWS = [
	"ci.yml",
	"ci.yaml",
	"test.yml",
	"tests.yml",
	"test.yaml",
	"tests.yaml",
	"build.yml",
	"main.yml",
	"check.yml",
	"checks.yml",
	"lint.yml",
	"release.yml",
	"publish.yml",
	"deploy.yml",
	"docker.yml",
	"python-package.yml",
	"node.js.yml",
];
export const PATHS = [...ROOT_FILES, ...WORKFLOWS.map((w) => `.github/workflows/${w}`)];

export interface Repo {
	owner: string;
	name: string;
	ref: string;
}

/** `https://github.com/owner/name`, `owner/name`, with an optional `/tree/<ref>`; undefined for anything else. */
export function parseRepo(input: unknown): Repo | undefined {
	if (typeof input !== "string" || input.length > 300) return undefined;
	const found =
		/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([\w.-]{1,100}?)(?:\.git)?(?:\/tree\/([\w./-]{1,100}?))?\/?$/.exec(
			input.trim(),
		);
	if (!found) return undefined;
	const [, owner, name, ref = "HEAD"] = found;
	if (/^\.+$/.test(name) || ref.split("/").some((part) => /^\.*$/.test(part))) return undefined;
	return { owner, name, ref };
}

export interface RepoFiles {
	files: { name: string; content: string }[];
	/** Paths that may exist but could not be read. */
	failed: { name: string; why: string }[];
}

export async function readRepo({ owner, name, ref }: Repo, fetcher: Fetcher): Promise<RepoFiles> {
	const base = `https://raw.githubusercontent.com/${owner}/${name}/${ref}/`;
	const out: RepoFiles = { files: [], failed: [] };
	const answers: Awaited<ReturnType<Fetcher>>[] = [];
	// Six at a time, the number of connections a Worker may hold open.
	for (let i = 0; i < PATHS.length; i += 6)
		answers.push(
			...(await Promise.all(PATHS.slice(i, i + 6).map((p) => fetcher(base + p, { maxBytes: 50_000 })))),
		);
	answers.forEach((answer, i) => {
		const path = PATHS[i];
		if (answer.error) out.failed.push({ name: path, why: answer.error });
		else if (answer.status === 200) out.files.push({ name: path, content: answer.body });
		else if (answer.status !== 404) out.failed.push({ name: path, why: `HTTP ${answer.status}` });
	});
	return out;
}
