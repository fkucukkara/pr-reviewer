# PR Reviewer

An AI-powered code review web application for **GitHub** and **Azure DevOps** pull requests.

Automatically analyzes only the changed lines (diff) across five engineering dimensions — Security, Performance, Scale, Reliability, and Maintainability — using the **Anthropic Claude API**.

---

## Features

- **Multi-platform** — Supports GitHub and Azure DevOps PRs
- **Diff-scoped analysis** — Only changed lines are sent to the AI; no noise from unrelated code
- **Five review categories** — Security, Performance, Scale, Reliability, Maintainability
- **Seven language groups** — TypeScript/JavaScript, React, Angular, Python, C#/.NET, and other
- **Parallel agents** — Each language group is reviewed simultaneously, minimizing review time
- **Prompt caching** — Static review instructions are cached with Anthropic's prompt cache, reducing cost and latency across parallel calls
- **Streaming progress** — Real-time SSE feed shows agent status as reviews complete
- **Executive summary** — AI-generated markdown summary with key findings
- **Copy report** — One-click copy of the full review as Markdown

---

## Architecture

```
┌─────────────────────────┐        ┌──────────────────────────────────────────┐
│   Client (React + Vite) │  HTTP  │         Server (Express + TypeScript)     │
│   localhost:5173        │◄──────►│         localhost:3001                    │
│                         │  SSE   │                                           │
│  - PR URL input         │        │  Routes:                                  │
│  - Auth status bar      │        │  POST /api/review  ──► OrchestratorAgent  │
│  - Live agent progress  │        │  GET  /auth/github  ──► GitHub OAuth      │
│  - Review report        │        │                                           │
└─────────────────────────┘        └──────────┬──────────────────┬────────────┘
                                              │                  │
                                    ┌─────────▼──────┐  ┌───────▼────────────┐
                                    │  GitHub API    │  │  Anthropic API      │
                                    │  ADO REST API  │  │  (Claude)           │
                                    └────────────────┘  └────────────────────┘
```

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
SESSION_SECRET=<a long random string>
PORT=3001
CLIENT_ORIGIN=http://localhost:5173

# GitHub OAuth App — used only to fetch PR data, not for AI
GITHUB_CLIENT_ID=<your-client-id>
GITHUB_CLIENT_SECRET=<your-client-secret>

# Anthropic API key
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
2. **(Optional) Add Azure DevOps PAT** — Click the **ADO PAT** button and enter a Personal Access Token with **Code (Read)** scope if you want to review Azure DevOps PRs.
3. **Paste a PR URL** and click **Review**.

### Supported URL formats

| Platform | Example |
|----------|---------|
| GitHub | `https://github.com/owner/repo/pull/123` |
| Azure DevOps | `https://dev.azure.com/org/project/_git/repo/pullrequest/456` |
| Azure DevOps (legacy) | `https://org.visualstudio.com/project/_git/repo/pullrequest/456` |

---

## Production Deployment

### Build

```bash
npm run build
```

Outputs:
- `server/dist/` — compiled Express server
- `client/dist/` — compiled React app (serve as static files from Express in production)

### Serve static files from Express (optional)

In `server/src/index.ts`, add after building:

```typescript
import { join } from 'path';
app.use(express.static(join(__dirname, '../../client/dist')));
app.get('*', (_, res) => res.sendFile(join(__dirname, '../../client/dist/index.html')));
```

### Deploy to Railway / Render

1. Set environment variables in the platform dashboard (same as `.env`)
2. Set the build command: `npm run build`
3. Set the start command: `npm run start`
4. Update `CLIENT_ORIGIN` to your production frontend URL
5. Update `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` callback URL in the GitHub OAuth App settings to match your production domain

---

## Project Structure

```
pr-reviewer/
├── shared/
│   └── types.ts              # Shared TypeScript types
├── server/
│   ├── src/
│   │   ├── index.ts          # Express app entry point
│   │   ├── agents/
│   │   │   ├── FileReviewAgent.ts    # Per-language AI review agent
│   │   │   └── OrchestratorAgent.ts  # Parallel agent coordinator
│   │   ├── routes/
│   │   │   ├── auth.ts       # GitHub OAuth + ADO PAT endpoints
│   │   │   └── review.ts     # SSE review stream endpoint
│   │   ├── services/
│   │   │   ├── GitHubPRService.ts    # GitHub REST API client
│   │   │   ├── ADOPRService.ts       # Azure DevOps REST API client
│   │   │   └── PRParserService.ts    # URL parser + language detector
│   │   └── utils/
│   │       └── ReportComposer.ts     # Markdown report generator
│   └── package.json
├── client/
│   ├── src/
│   │   ├── App.tsx           # Root component + state machine
│   │   ├── components/
│   │   │   ├── PRInput.tsx       # URL input + auth nudges
│   │   │   ├── AgentProgress.tsx # Live agent status grid
│   │   │   ├── ReviewReport.tsx  # Filterable findings report
│   │   │   └── SeverityBadge.tsx # Colored severity label
│   │   └── hooks/
│   │       └── useApi.ts     # Typed fetch helpers + SSE stream
│   └── package.json
├── .env.example
└── package.json              # npm workspaces root
```

---

## How It Works

1. **Authentication** — The user signs in via GitHub OAuth (for GitHub PRs) and/or enters an Azure DevOps PAT (for ADO PRs). These tokens are stored server-side in the session and used only to call the respective REST APIs.
2. **PR Fetch** — The server calls the GitHub or ADO REST API, collecting PR metadata and changed file diffs (up to 500 files).
3. **Language Detection** — Files are grouped into language families (TypeScript, React, Angular, Python, C#, other) based on file extensions and import patterns.
4. **Parallel Review** — One `FileReviewAgent` is spawned per language group. Each agent fans out to 5 concurrent category reviews (security, performance, scale, reliability, maintainability) using the Anthropic Claude API. The static system prompt is cached with Anthropic's prompt cache, reducing cost and latency across calls.
5. **SSE Streaming** — The server streams `AgentStatus` updates to the client in real-time as each agent completes.
6. **Report Composition** — Findings are capped by severity and rendered with an AI-generated executive summary.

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
