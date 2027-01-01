const token = process.env.BOT_TOKEN;
if (!token) {
	console.error("BOT_TOKEN secret is missing");
	process.exit(1);
}

const owner = "NGMN886";
const repo = "NGMN_BLOG";
const headers = {
	Authorization: `Bearer ${token}`,
	Accept: "application/vnd.github+json",
	"X-GitHub-Api-Version": "2022-11-28",
	"User-Agent": "ngmn-blog-schedule-check",
};

async function apiFetch(path, options = {}) {
	const response = await fetch(`https://api.github.com${path}`, {
		...options,
		headers: { ...headers, ...(options.headers ?? {}) },
	});
	if (!response.ok) {
		const text = await response.text();
		throw new Error(
			`${options.method ?? "GET"} ${path} -> ${response.status} ${text.slice(0, 300)}`,
		);
	}
	if (response.status === 204) return null;
	return response.json();
}

const tree = await apiFetch(
	`/repos/${owner}/${repo}/git/trees/main?recursive=1`,
);
const files = (tree.tree ?? []).filter(
	(entry) =>
		entry.type === "blob" &&
		/^src\/content\/posts\/.+\.mdx?$/i.test(entry.path),
);

const due = [];
for (const file of files) {
	const encoded = file.path
		.split("/")
		.map((part) => encodeURIComponent(part))
		.join("/");
	const content = await apiFetch(
		`/repos/${owner}/${repo}/contents/${encoded}?ref=main`,
	);
	if (!content?.content) continue;
	const raw = Buffer.from(content.content, content.encoding ?? "base64").toString(
		"utf8",
	);
	const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!frontmatter) continue;

	const head = frontmatter[1];
	const draftMatch = head.match(/^draft\s*:\s*(.+)$/m);
	const timeMatch = head.match(/^scheduledAt\s*:\s*(.+)$/m);
	const draft = draftMatch
		? draftMatch[1].trim().replace(/^['"]|['"]$/g, "")
		: "";
	if (draft !== "true" || !timeMatch) continue;

	const whenText = timeMatch[1].trim().replace(/^['"]|['"]$/g, "");
	const when = new Date(whenText).getTime();
	if (!Number.isFinite(when)) continue;
	if (when <= Date.now()) due.push(file.path);
}

if (due.length === 0) {
	console.log("No scheduled posts due.");
	process.exit(0);
}

console.log(`Due scheduled posts: ${due.join(", ")}`);

const runs = await apiFetch(
	`/repos/${owner}/${repo}/actions/workflows/deploy.yml/runs?per_page=10`,
);
const activeStatuses = new Set([
	"in_progress",
	"queued",
	"waiting",
	"requested",
	"pending",
]);
if ((runs.workflow_runs ?? []).some((run) => activeStatuses.has(run.status))) {
	console.log("A deploy is already running; will check again next time.");
	process.exit(0);
}

await apiFetch(
	`/repos/${owner}/${repo}/actions/workflows/deploy.yml/dispatches`,
	{
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ ref: "main" }),
	},
);
console.log("Triggered deploy workflow.");
