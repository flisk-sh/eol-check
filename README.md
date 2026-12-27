# Still Supported

Which of a project's runtimes and base images are past or near end of life? Two read-only tools:

- `check_eol(repo_url)` or `check_eol(files: [{name, content}])`
- `eol_dates(product)`

Dates come from [endoflife.date](https://endoflife.date/) (`/api/v1`). No account, key, database or AI model.

What is sent, cached and logged is on the [privacy page](public/privacy.html).

Live at https://eol-check.flisk.si.

## What to ask

- "Is anything in https://github.com/expressjs/express past end of life?"
- "Check this Dockerfile and package.json for unsupported versions." (the assistant passes `files`)
- "When does Python 3.10 reach end of life?"

## Connect

<a href="https://mcps.flisk.si/#eol-check"><img width="380" height="200" src="https://mcps.flisk.si/card/eol-check.svg" alt="Still Supported MCP server"></a>

Remote MCP server, Streamable HTTP, no authentication, at `https://eol-check.flisk.si/mcp`

- Claude Code: `claude mcp add --transport http eol-check https://eol-check.flisk.si/mcp`
- claude.ai: Settings, Connectors, Add custom connector, paste the address.

JSON API: `GET /api/check?repo=owner/name` and `GET /api/eol?product=nodejs`. Pasted files are accepted by the MCP
tool only.
Every call and answer: `/openapi.json` (`public/openapi.json`). Everybody together may start 5,000 new checks a day.

## What is read

| File | Read |
|---|---|
| `Dockerfile` | `FROM` images (with `ARG` defaults) and the Alpine, Debian or Ubuntu release named in the tag |
| `package.json` | the oldest Node version `engines.node` allows |
| `.nvmrc`, `.node-version`, `.python-version` | each version |
| `go.mod` | the `go` and `toolchain` lines |
| workflow YAML | `node-version`, `python-version`, `go-version`, matrix lists, `container` and `image` |

With `repo_url`, files come from `raw.githubusercontent.com` (no GitHub API, so no folder listing). Only these paths
are tried: the files above at the top level, and in `.github/workflows` the names in `src/product/repo.ts`
(`ci.yml`, `test.yml`, `build.yml`, `main.yml` and so on). Pass other files with `files`.

## Status and score

- End of life: the end date has passed. For a product with paid or extended support, that date is also given.
- Ending soon: 180 days or less.
- Supported: later than that, or no end date announced.
- Unknown: a floating tag (`latest`, `lts`, `python:3`), an unrecognised image, a version the data does not list, a
  file or data that could not be fetched. Unknown is never counted as fine.

The score is the average over all findings: supported 100, ending soon 50, end of life 0, unknown 0, rounded down. So it is the share
confirmed as supported: a low score can come from unknowns alone, so read the counts.
When nothing could be judged, the score is unknown rather than a number. Every finding that is not supported has a fix.

## Limits

- Files: 20 per call, 50,000 characters each, 100,000 together. From a repository, 50,000 bytes per file, 5 s each.
- CPU: the first 3,000 lines of a file are read, lines over 1,000 characters (4,000 for joined lines) are not read, at most 100 declarations are checked, and
  repository files are read up to 100,000 characters together. A report says when a limit was hit.
- 8 different products per check; further ones are reported as unknown. 60 findings are listed.
- Per client and hour: 30 uncached repository checks, 60 file checks, 120 date lookups (ten times that for
  Anthropic's shared outbound addresses). Counted in the memory of one Worker isolate, so it slows abuse down and is
  not a hard quota.
- Cache: end-of-life data 24 hours, repository reports 1 hour (not kept when a download failed). Pasted files are not
  cached. The Cache API keeps nothing on `workers.dev`; it needs the custom domain.
- Cloudflare free plan: 100,000 requests a day shared by the account, 10 ms CPU and 50 subrequests per request.

## What it cannot tell

- What is actually installed or deployed, or what a floating tag resolves to today.
- Whether a version has known vulnerabilities, or whether your distribution backports fixes to it.
- Anything about dependencies (npm, pip, Go modules), or runner labels such as `ubuntu-22.04`.
- In workflows, languages other than Node, Python and Go (`ruby-version`, `java-version` and so on).
- Dockerfiles or manifests in subfolders of a repository, and workflow files with other names.
- Unusual YAML (anchors, nested inline maps, matrices built by expressions): the parser is line based.
- Whether endoflife.date is right. Volunteers maintain it; confirm important dates with the maker.

## Data

endoflife.date publishes its API and data under the
[MIT licence](https://github.com/endoflife-date/endoflife.date/blob/master/LICENSE). Its API description names no
request quota; it can answer `429`. Every result shows the date the data was generated.

## Develop

```sh
bun install
bun test
bun run typecheck
bun run dev      # http://localhost:8792 (needs Node: wrangler dev cannot forward requests under Bun)
bun run build    # wrangler deploy --dry-run
```

MIT licence.
