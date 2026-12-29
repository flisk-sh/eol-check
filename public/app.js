// Everything from the checked files goes in as text; there is no innerHTML here.
const $ = (id) => document.getElementById(id);
const el = (tag, className, ...children) => {
	const node = document.createElement(tag);
	if (className) node.className = className;
	node.append(...children);
	return node;
};
const YEAR = 365.25 * 86_400_000;
const WORD = { eol: "Past its last day", ending: "Ending soon", unknown: "Unknown", supported: "Supported" };
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The years the chart covers, and where a day stands in them, in percent. */
function scale(starts, ends, today) {
	const from = Date.UTC(new Date(Math.min(...starts, today - YEAR)).getUTCFullYear(), 0);
	const to = Date.UTC(new Date(Math.max(...ends, today + YEAR)).getUTCFullYear() + 1, 0);
	return { from, to, at: (time) => (Math.min(Math.max(time, from), to) - from) / (to - from) * 100 };
}

/** The chart: one row for each release, a line for today, and the years below. */
function chart(rows, axis, today, className = "") {
	const now = el("div", "now", el("span", "", "Today"));
	now.style.left = `${axis.at(today)}%`;
	const years = el("div", "years");
	const first = new Date(axis.from).getUTCFullYear();
	const last = new Date(axis.to).getUTCFullYear();
	const step = Math.ceil((last - first) / 6);
	for (let y = first; y < last; y += step) {
		const mark = el("span", "", String(y));
		mark.style.left = `${axis.at(Date.UTC(y, 0))}%`;
		years.append(mark);
	}
	years.setAttribute("aria-hidden", "true");
	return el("div", `card chart ${className}`, el("div", "plot", now), el("ol", "", ...rows), years);
}

function track(axis, start, end, status) {
	const bar = el("i", `${status}${end ? "" : " open"}`);
	bar.style.left = `${axis.at(start)}%`;
	bar.style.width = `${Math.max(axis.at(end ?? axis.to) - axis.at(start), 1)}%`;
	return el("div", "track", bar);
}

/** Before a repository is there: grey bars around the real today, moving while a check runs. */
function placeholders(waiting) {
	const today = Date.now();
	const spans = [[-4.2, -1], [-3.1, 0.3], [-2, 1.4], [-0.8, 2.3]];
	const axis = scale(spans.map(([s]) => today + s * YEAR), spans.map(([, e]) => today + e * YEAR), today);
	const rows = spans.map(([s, e]) => el("li", "", el("div", "top-line", el("span", "sk name")), track(axis, today + s * YEAR, today + e * YEAR, "blank")));
	const box = chart(rows, axis, today, waiting ? "wait" : "");
	box.setAttribute("aria-hidden", "true");
	$("shown").replaceChildren(box);
}

/** What the row does not show yet: why this release is meant (the oldest one a range allows), and paid support after the last day. */
const more = (f) => (f.release && !f.detail.includes(" Extended ") && [" is ", " reaches "].some((w) => f.detail.startsWith(`${f.release}${w}`)) ? "" : f.detail);

/** Where a version is written, and what to write instead. */
const places = (findings) =>
	el("ul", "places", ...findings.map((f) => el("li", "", el("code", "", `${f.file}${f.line ? `:${f.line}` : ""}  ${f.declared}`), ...[f.release && more(f), f.fix].filter(Boolean).map((text) => el("span", "", text)))));

function show(report) {
	const c = report.counts;
	const today = Date.parse(report.checkedOn);
	// One row for each release, however many files name it.
	const groups = [...Map.groupBy(report.findings, (f) => f.release ?? `${f.file} ${f.line} ${f.declared}`).values()];
	const dated = groups.filter(([f]) => f.releasedOn);
	const rest = groups.filter(([f]) => !f.releasedOn);
	const axis = scale(dated.map(([f]) => Date.parse(f.releasedOn)), dated.map(([f]) => Date.parse(f.endsOn ?? f.releasedOn)), today);
	const rows = dated.map((findings) => {
		const [f] = findings;
		const said = f.endsOn ? `${f.status === "eol" ? "ended" : "until"} ${day(f.endsOn)}` : f.status === "eol" ? "" : "no end date yet";
		return el("li", "",
			el("div", "top-line", el("h3", "", f.release), el("span", f.status, WORD[f.status]), el("span", "date", said)),
			track(axis, Date.parse(f.releasedOn), f.endsOn ? Date.parse(f.endsOn) : f.status === "eol" ? today : undefined, f.status),
			places(findings));
	});
	const boxes = rows.length ? [chart(rows, axis, today)] : [];
	if (rest.length) boxes.push(el("div", "card loose", ...rest.map((findings) => el("div", "", el("p", "", el("span", findings[0].status, WORD[findings[0].status]), ` ${findings[0].detail.replace(/^Unknown: (.)/, (_, a) => a.toUpperCase())}`), places(findings)))));
	$("shown").replaceChildren(...(boxes.length ? boxes : [el("p", "card none", "No version was found in the files this check reads.")]));
	$("score").replaceChildren(...(report.score === null ? ["Not scored"] : [el("b", "", String(report.score)), " of 100"]));
	$("facts").textContent = `${c.eol} past the last day, ${c.ending} ending soon, ${c.unknown} unknown, ${c.supported} supported.`;
	$("notes").replaceChildren(
		el("li", "", `Files: ${report.filesRead.join(", ") || "none"}.`),
		...report.notes.map((n) => el("li", "", n)),
		el("li", "", report.dataDate ? `Dates from endoflife.date, generated ${report.dataDate.slice(0, 10)}.` : "No end-of-life data was used."),
	);
	$("verdict").hidden = $("about").hidden = false;
	$("score").focus({ preventScroll: true });
}

async function run(repo) {
	const buttons = document.querySelectorAll(".btn, .try button");
	for (const b of buttons) b.disabled = true;
	$("verdict").hidden = $("about").hidden = true;
	$("status").textContent = "Checking...";
	placeholders(true);
	try {
		const response = await fetch(`/api/check?repo=${encodeURIComponent(repo)}`);
		const body = await response.json();
		if (!response.ok) throw new Error(body.error);
		$("status").textContent = "";
		show(body);
	} catch (error) {
		placeholders();
		$("status").textContent = error.message || "The check failed.";
	}
	for (const b of buttons) b.disabled = false;
}

function ask(repo) {
	$("repo").value = repo;
	history.replaceState(null, "", `?repo=${encodeURIComponent(repo)}`);
	run(repo);
}
$("form").addEventListener("submit", (event) => {
	event.preventDefault();
	ask($("repo").value.trim());
});
for (const button of document.querySelectorAll("[data-try]")) button.addEventListener("click", () => ask(button.dataset.try));

const asked = new URLSearchParams(location.search).get("repo");
if (asked) ask(asked);
else placeholders();
