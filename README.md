# PR Reviewer

An AI-powered code review web application for **GitHub** and **Azure DevOps** pull requests.

Automatically analyzes only the changed lines (diff) across six engineering dimensions — Security, Performance, Scale, Reliability, Maintainability, and Correctness — using the **Anthropic Claude API**.

---

## Features

- **Multi-platform** — Supports GitHub and Azure DevOps PRs
- **Diff-scoped analysis** — Only changed lines are sent to the AI; no noise from unrelated code
- **Six review categories** — Security, Performance, Scale, Reliability, Maintainability, Correctness
- **Engineering principles** — Reviews apply SOLID, KISS, YAGNI, and design pattern guidance
- **Seven language groups** — TypeScript, JavaScript, React, Angular, Python, C#/.NET, and Other
- **Parallel agents** — Each language group is reviewed simultaneously, minimizing review time
- **Prompt caching** — Static review instructions are cached with Anthropic's prompt cache, reducing cost and latency
- **Streaming progress** — Real-time SSE feed shows agent status as reviews complete
- **Executive summary** — AI-generated summary written after all findings are collected
- **Copy report** — One-click copy of the full review as Markdown
- **Rate limiting** — Built-in per-IP rate limiting protects against abuse

---

## Architecture

```
┌─────────────────────────┐        ┌──────────────────────────────────────────────────┐
│   Client (React + Vite) │  HTTP  │         Server (Express + TypeScript)            │
│   localhost:5173        │◄──────►│         localhost:3001                           │
│                         │  SSE   │                                                  │
│  - PR URL input         │        │  POST /api/review ──► OrchestratorAgent         │
│  - Auth status bar      │        │    ├─► FileReviewAgent (×N langs, parallel)     │
│  - Live agent progress  │        │    └─► SummaryAgent                             │
│  - Review report        │        │  GET  /auth/github  ──► GitHub OAuth             │
│                         │        │  POST /auth/ado-pat ──► ADO PAT (session)        │
└─────────────────────────┘        └──────────┬──────────────────┬────────────────────┘
                                              │                  │
                                    ┌─────────▼──────┐  ┌───────▼────────────┐
                                    │  GitHub API    │  │  Anthropic API      │
                                    │  ADO REST API  │  │  (Claude)           │
                                    └────────────────┘  └────────────────────┘
```

### Architecture layers

```
routes/review.ts          — HTTP: validate, stream SSE, delegate, done
  └── OrchestratorAgent   — Pipeline: fetch PR → fan-out reviews → summarise → compose
        ├── FileReviewAgent (×N languages, parallel)
        │     └── Anthropic Claude API  — 1 call per language, all 6 categories
        └── SummaryAgent
              └── Anthropic Claude API  — 1 call for executive summary
```

| Layer | Responsibility |
|-------|---------------|
| `review.ts` | HTTP validation, SSE setup, error → event mapping |
| `OrchestratorAgent` | Deterministic pipeline: PR fetch, parallel file reviews, summary, report |
| `FileReviewAgent` | Single AI call per language; returns structured JSON across all 6 categories |
| `SummaryAgent` | Single AI call after all findings are collected; generates executive summary |

---

## Prerequisites

- **Node.js 18+** (uses built-in `fetch` and `ReadableStream`)
- **An Anthropic API key** — get one at [console.anthropic.com](https://console.anthropic.com)
- **GitHub OAuth App credentials** — for GitHub PR access (see setup below)

---

## Setup

### 1. Configure environment variables

```bash
cp .env.example .env
```

Edit `.env`:

```env
# Session secret — use a long random string in production
SESSION_SECRET=<a long random string>

# Server configuration
PORT=3001
CLIENT_ORIGIN=http://localhost:5173
NODE_ENV=development

# GitHub OAuth App — used only to fetch PR data, not for AI
# Create one at https://github.com/settings/developers → OAuth Apps
# Set the callback URL to: http://localhost:3001/auth/github/callback
GITHUB_CLIENT_ID=<your-client-id>
GITHUB_CLIENT_SECRET=<your-client-secret>

# Anthropic API key — get one at https://console.anthropic.com
ANTHROPIC_API_KEY=sk-ant-...

# AI model (optional, defaults to claude-sonnet-4-6)
# AI_MODEL=claude-sonnet-4-6
```

> **Tip**: Generate a secure session secret with:
> ```bash
> node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
> ```

### 2. Create a GitHub OAuth App

1. Go to [github.com/settings/developers](https://github.com/settings/developers) → **OAuth Apps** → **New OAuth App**
2. Set **Authorization callback URL** to `http://localhost:3001/auth/github/callback`
3. Copy the **Client ID** and generate a **Client Secret**, then add them to `.env`

### 3. Install dependencies

```bash
npm install
```

This installs dependencies for the root workspace, `server/`, and `client/` in one step.

### 4. Start the development servers

```bash
npm run dev
```

This starts both the Express server (`localhost:3001`) and the Vite dev server (`localhost:5173`) concurrently.

Open [http://localhost:5173](http://localhost:5173) in your browser.

---

## Usage

1. **Sign in with GitHub** — Click the GitHub button to authenticate via OAuth. This grants the server access to read pull request data from your repositories.
2. **(Optional) Add Azure DevOps PAT** — Click the **ADO PAT** button and enter a Personal Access Token with **Code (Read)** scope if you want to review Azure DevOps PRs. The token is stored server-side in your session (not in the browser) for 24 hours.
3. **Paste a PR URL** and click **Review**.

### Supported URL formats

| Platform | Example |
|----------|---------|
| GitHub | `https://github.com/owner/repo/pull/123` |
| Azure DevOps | `https://dev.azure.com/org/project/_git/repo/pullrequest/456` |
| Azure DevOps (legacy) | `https://org.visualstudio.com/project/_git/repo/pullrequest/456` |

---

## Review Categories

| Category | What it checks |
|----------|---------------|
| **Security** | Injection flaws, hardcoded secrets, broken auth/authz, OWASP Top-10 |
| **Performance** | O(n²) algorithms, N+1 queries, blocking async code, inefficient data structures |
| **Scale** | Stateful caches that break horizontal scaling, missing pagination, unbounded data |
| **Reliability** | Unhandled rejections, swallowed errors, race conditions, null dereferences |
| **Maintainability** | SOLID/KISS/YAGNI violations, design pattern misuse, magic numbers, misleading names |
| **Correctness** | Logic bugs, off-by-one errors, type coercion surprises, broken edge cases |

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/review` | Start a review — streams SSE events; body: `{ url, adoPat? }` |
| `GET` | `/auth/github` | Initiate GitHub OAuth flow |
| `GET` | `/auth/github/callback` | GitHub OAuth callback (handled automatically) |
| `POST` | `/auth/ado-pat` | Save Azure DevOps PAT to session; body: `{ pat }` |
| `DELETE` | `/auth/ado-pat` | Remove ADO PAT from session |
| `GET` | `/auth/status` | Returns `{ github: boolean, githubUser?: string }` |
| `POST` | `/auth/logout` | Destroy session |
| `GET` | `/health` | Server health check — returns `{ status: "ok" }` |

### SSE event types (streamed from `POST /api/review`)

```typescript
{ type: 'stateChange'; state: 'fetching' | 'reviewing' }
{ type: 'agentUpdate'; agent: AgentStatus }
{ type: 'report';      findings: ReviewFinding[]; markdown: string }
{ type: 'error';       message: string }
```

---

## Production Deployment

### Security checklist before deploying

- [ ] Set a strong `SESSION_SECRET` (32+ random bytes)
- [ ] Set `NODE_ENV=production` (enables `Secure` + `SameSite=None` cookies)
- [ ] Restrict `CLIENT_ORIGIN` to your production frontend URL
- [ ] Set `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` to a new OAuth App with the production callback URL
- [ ] Rotate your `ANTHROPIC_API_KEY` if it was ever committed to source control

### Build

```bash
npm run build
```

Outputs:
- `server/dist/` — compiled Express server
- `client/dist/` — compiled React app (serve as static files from Express in production)

### Serve static files from Express (optional)

To serve the React app from the same Express process, add this to `server/src/index.ts` after the routes:

```typescript
import { join } from 'path';
// Serve the built React app
app.use(express.static(join(__dirname, '../../../../client/dist')));
app.get('*', (_, res) =>
  res.sendFile(join(__dirname, '../../../../client/dist/index.html'))
);
```

> Note: The compiled server entry point is at `server/dist/server/src/index.js`, so the path up to the repo root is four levels (`../../../../`).

### Deploy to Railway / Render

1. Set environment variables in the platform dashboard (same as `.env`, with `NODE_ENV=production`)
2. Set the build command: `npm run build`
3. Set the start command: `npm run start`
4. Update `CLIENT_ORIGIN` to your production frontend URL
5. Update the GitHub OAuth App callback URL to match your production domain

### Rate limits (built-in)

| Endpoint | Limit |
|----------|-------|
| `POST /api/review` | 5 requests / minute / IP |
| `/auth/*` | 20 requests / 15 minutes / IP |

---

## Project Structure

```
pr-reviewer/
├── shared/
│   └── types.ts              # Shared TypeScript types + LANGUAGE_LABELS constant
├── server/
│   ├── src/
│   │   ├── index.ts          # Express app, middleware, rate limiters, startup validation
│   │   ├── agents/
│   │   │   ├── OrchestratorAgent.ts  # Deterministic pipeline: fetch → fan-out → summarise → compose
│   │   │   ├── FileReviewAgent.ts    # AI boundary: 1 Claude call per language, all 6 categories
│   │   │   └── SummaryAgent.ts       # AI boundary: 1 Claude call for executive summary
│   │   ├── routes/
│   │   │   ├── auth.ts       # GitHub OAuth + ADO PAT endpoints
│   │   │   └── review.ts     # Thin HTTP handler: validate, SSE, delegate to OrchestratorAgent
│   │   ├── services/
│   │   │   ├── GitHubPRService.ts    # GitHub REST API client (paginated, up to 500 files)
│   │   │   ├── ADOPRService.ts       # Azure DevOps REST API client (parallel diff fetching)
│   │   │   └── PRParserService.ts    # URL parser + file extension / language detector
│   │   └── utils/
│   │       └── ReportComposer.ts     # Markdown report generator (dedup, sort, cap findings)
│   └── package.json
├── client/
│   ├── src/
│   │   ├── App.tsx           # Root component + state machine reducer
│   │   ├── components/
│   │   │   ├── PRInput.tsx       # URL input + auth nudges
│   │   │   ├── AgentProgress.tsx # Live agent status grid
│   │   │   ├── ReviewReport.tsx  # Filterable findings report (severity + category filters)
│   │   │   └── SeverityBadge.tsx # Colored severity label
│   │   └── hooks/
│   │       └── useApi.ts     # Typed fetch helpers + SSE stream handler
│   └── package.json
├── .env.example
└── package.json              # npm workspaces root (dev / build / start scripts)
```

---

## How It Works

1. **Authentication** — The user signs in via GitHub OAuth (for GitHub PRs) and/or enters an Azure DevOps PAT (for ADO PRs). Tokens are stored server-side in the session (never sent to the browser after the initial exchange) and expire after 24 hours.

2. **PR Fetch** — `OrchestratorAgent` calls the GitHub or ADO REST API, collecting PR metadata and changed file diffs (up to 500 files). GitHub files are fetched with pagination (100 per page). ADO diffs are fetched in parallel batches of 5 to avoid the serial N+1 pattern.

3. **Language Detection** — `PRParserService` groups files into language families (TypeScript, JavaScript, React, Angular, Python, C#, Other) based on file extensions and import patterns (e.g. Angular component decorators).

4. **Parallel Review** — `OrchestratorAgent` fans out to one `FileReviewAgent` per language group in parallel. Each agent makes a **single consolidated API call** covering all six review categories at once. The model returns structured JSON keyed by category (`{ security: [...], correctness: [...], ... }`). The static system prompt — which embeds SOLID, KISS, YAGNI, and design pattern guidance — is marked for Anthropic's prompt cache, so subsequent language calls hit the cache instead of re-encoding it.

5. **Executive Summary** — Once all findings are collected, `SummaryAgent` makes one additional AI call to generate a 2–3 sentence executive summary of the overall review. If this call fails, a fallback summary is derived from the finding counts.

6. **Report Composition** — `ReportComposer` deduplicates findings, sorts by severity then category, caps at 10 findings per severity/category bucket, and renders the final Markdown report.

7. **SSE Streaming** — All state transitions (fetching, reviewing, agent completions, final report) are streamed to the client in real-time via Server-Sent Events, so the UI updates progressively rather than waiting for the full review to finish.

---

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b my-feature`
3. Commit your changes: `git commit -m "Add my feature"`
4. Push to the branch: `git push origin my-feature`
5. Open a Pull Request

---

## License

MIT
