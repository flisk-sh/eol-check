// Everything from the checked files goes in with textContent; there is no innerHTML here.
const $ = (id) => document.getElementById(id);
const el = (tag, text, className) => {
	const node = document.createElement(tag);
	if (text) node.textContent = text;
	if (className) node.className = className;
	return node;
};
const WORD = { eol: "End of life", ending: "Ending soon", unknown: "Unknown", supported: "Supported" };

function show(report) {
	const c = report.counts;
	$("score").textContent = report.score === null ? "Score: unknown" : `Score: ${report.score} / 100`;
	$("summary").textContent = `In the files read (${report.filesRead.join(", ") || "none"}): ${c.eol} past end of life, ${c.ending} ending soon, ${c.unknown} unknown, ${c.supported} supported.`;
	$("findings").replaceChildren(
		...report.findings.map((f) => {
			const item = el("li");
			item.append(
				el("strong", `${WORD[f.status]}: `, f.status),
				el("code", `${f.file}${f.line ? `:${f.line}` : ""} ${f.declared}`),
				el("div", f.detail),
			);
			if (f.fix) item.append(el("div", f.fix));
			return item;
		}),
	);
	$("notes").replaceChildren(...report.notes.map((n) => el("li", n)));
	$("data").textContent = report.dataDate
		? `Checked ${report.checkedOn}. Data: endoflife.date, generated ${report.dataDate.slice(0, 10)}.`
		: `Checked ${report.checkedOn}. No end-of-life data was used.`;
	$("result").hidden = false;
	$("score").focus();
}

async function run(repo) {
	const button = $("form").querySelector("button");
	button.disabled = true;
	$("result").hidden = true;
	$("status").textContent = "Checking...";
	try {
		const response = await fetch(`/api/check?repo=${encodeURIComponent(repo)}`);
		const body = await response.json();
		if (!response.ok) throw new Error(body.error);
		$("status").textContent = "";
		show(body);
	} catch (error) {
		$("status").textContent = error.message || "The check failed.";
	}
	button.disabled = false;
}

$("form").addEventListener("submit", (event) => {
	event.preventDefault();
	const repo = $("repo").value.trim();
	history.replaceState(null, "", `?repo=${encodeURIComponent(repo)}`);
	run(repo);
});

const asked = new URLSearchParams(location.search).get("repo");
if (asked) {
	$("repo").value = asked;
	run(asked);
}
