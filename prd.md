# PR Reviewer — Product Requirements Document

> Version 1.0 · May 2, 2026

---

## 1. Product Overview

| Field | Value |
|---|---|
| **Product name** | PR Reviewer |
| **Type** | VS Code Extension |
| **AI backend** | GitHub Copilot Language Model API (`vscode.lm`) |
| **Target users** | Individual developers & engineering teams |
| **Version** | 1.0 (MVP) |

PR Reviewer is a VS Code extension that accepts a GitHub or Azure DevOps pull request URL, orchestrates parallel AI sub-agents — one per detected programming language — and produces a structured Markdown review report. The review is **strictly scoped to the PR diff**: only lines marked as additions (`+`) in the unified diff are analyzed. Pre-existing code in context lines is never flagged.

---

## 2. Functional Requirements

### 2.1 User Interface (Webview Sidebar)

**Technology:** React 18 · TypeScript · Tailwind CSS · Lucide React icons · react-markdown

**Three views, driven by a state machine:**

| View | State | Description |
|---|---|---|
| **Input** | `idle` | URL input + "Start Review" button |
| **Progress** | `fetching` / `reviewing` | Animated agent status list |
| **Report** | `complete` | Filtered, copyable Markdown report |

**Input View:**
- Single text field: "GitHub or Azure DevOps PR URL"
- Placeholder: `https://github.com/owner/repo/pull/123`
- Primary "Start Review" CTA button
- "How to authenticate" link → triggers OAuth / PAT flow

**Progress View:**
- `AgentProgress` component — animated list of parallel sub-agents
- Each row: language badge · spinner/check/error icon · file count
- Cancel button

**Report View:**
- `ReviewReport` component — rendered Markdown with syntax-highlighted code
- Severity filter tabs: **All · 🔴 High · 🟡 Medium · 🟢 Low**
- Category filter tabs: **All · Security · Performance · Scale · Reliability · Maintainability**
- **"Copy Markdown"** button (top-right)
- "New Review" button to reset

---

### 2.2 PR Data Fetching

#### 2.2.1 GitHub

| Item | Value |
|---|---|
| URL pattern | `github.com/{owner}/{repo}/pull/{number}` |
| PR metadata | `GET /repos/{owner}/{repo}/pulls/{number}` |
| Changed files | `GET /repos/{owner}/{repo}/pulls/{number}/files` (paginate 100/page, max 500 files) |
| Full file content | `GET /repos/{owner}/{repo}/git/blobs/{sha}` with `Accept: application/vnd.github.raw+json` (for patches > 1 MB) |
| Auth | `vscode.authentication.getSession('github', ['repo'])` — VS Code built-in GitHub OAuth |

#### 2.2.2 Azure DevOps

| Item | Value |
|---|---|
| URL patterns | `dev.azure.com/{org}/{project}/_git/{repo}/pullrequest/{id}` and legacy `{org}.visualstudio.com/{project}/_git/{repo}/pullrequest/{id}` |
| PR metadata | `GET /_apis/git/repositories/{repoId}/pullrequests/{prId}?api-version=7.1` |
| Iterations | `GET /pullRequests/{prId}/iterations` |
| Changed files | `GET /pullRequests/{prId}/iterations/{latestId}/changes` |
| File diffs | `GET /diffs/commits?baseVersion=...&targetVersion=...&path=...` |
| Auth | Personal Access Token (PAT) stored in `vscode.SecretStorage` |

---

### 2.3 Review Scope Constraint ⚠️

> **CRITICAL:** The review is always scoped to the PR diff only.

- Only lines starting with `+` (newly added lines) are reviewed and flagged.
- Lines starting with `-` (removed) are never flagged.
- Lines starting with ` ` (context) are provided for understanding only — never flagged.
- No assumptions are made about code outside the diff.
- All findings cite a specific file and approximate line number from the diff.

---

### 2.4 Language Detection & File Routing

Files are grouped by detected language and dispatched to the appropriate sub-agent:

| Language | File extensions / signals |
|---|---|
| **C# / .NET Core** | `.cs`, `.csproj`, `.sln`, `.razor`, `.cshtml` |
| **Python** | `.py`, `.pyi`, `.ipynb` |
| **Angular** | `.ts` or `.html` files containing `@Component`, `@Injectable`, `@NgModule`, or named `*.component.ts`, `*.service.ts`, etc. |
| **React** | `.tsx`, `.jsx` |
| **TypeScript** | `.ts` (non-Angular) |
| **JavaScript** | `.js`, `.mjs`, `.cjs` |
| **Other** | Everything else |

> Angular detection runs before generic TypeScript to correctly classify Angular files.

---

### 2.5 Parallel Sub-Agent Architecture

```
User submits URL
      │
      ▼
OrchestratorAgent
  ├── FetchPRTool ──► GitHub API / ADO API
  ├── Group files by language
  └── Promise.all([
        FileReviewAgent(csharp, files) ──► LM (all 5 categories in parallel)
        FileReviewAgent(python, files) ──► LM (all 5 categories in parallel)
        FileReviewAgent(react, files)  ──► LM (all 5 categories in parallel)
        ...
      ])
          │
          ▼
    ComposeReportTool
    (deduplicate · rank by severity · top-10 per category · generate Markdown)
          │
          ▼
    WebviewManager → Report View
```

**FileReviewAgent per language:**
- Loads language-specific instructions via `contributes.chatInstructions`
- Runs 5 category reviews concurrently (`Promise.all` over categories)
- Returns structured JSON findings per category
- Capped at **top 10 findings per category per severity level**

---

### 2.6 Language Skills (Instruction Files)

Bundled via `contributes.chatInstructions` with YAML frontmatter:

| File | Covers |
|---|---|
| `prompts/csharp-dotnet.instructions.md` | C# idioms, LINQ N+1, async/await pitfalls, EF Core, nullable, OWASP for .NET |
| `prompts/python.instructions.md` | PEP 8, GIL, async, type hints, SQLAlchemy, Pydantic, eval/pickle/subprocess injection |
| `prompts/angular.instructions.md` | Change detection, subscription leaks, RxJS anti-patterns, lazy loading, XSS in templates |
| `prompts/react.instructions.md` | Hook rules, memoization, re-render perf, key props, XSS in JSX, bundle size |
| `prompts/typescript.instructions.md` | Type safety, `any` usage, strict mode, utility types, type narrowing |
| `prompts/javascript.instructions.md` | Prototype pollution, async patterns, event loop, closure leaks, eval/injection |

---

### 2.7 Review Category Prompts

Bundled via `contributes.chatPromptFiles`:

| File | Instructs the agent to look for |
|---|---|
| `prompts/security-review.prompt.md` | OWASP Top 10, injection, auth bypass, secrets in code, insecure deserialization, SSRF |
| `prompts/performance-review.prompt.md` | Algorithmic complexity, DB query patterns, caching misses, unnecessary re-renders, blocking I/O |
| `prompts/scale-review.prompt.md` | Stateful services, horizontal scaling blockers, connection pool sizing, distributed lock misuse |
| `prompts/reliability-review.prompt.md` | Error handling, retry logic, circuit breakers, null derefs, resource leaks |
| `prompts/maintainability-review.prompt.md` | Code duplication, SRP violations, magic numbers, missing tests, naming clarity |

---

### 2.8 LM Tools (`vscode.lm.registerTool`)

| Tool name | Purpose |
|---|---|
| `prreviewer_fetchPR` | Given PR URL → returns PR metadata + file patches |
| `prreviewer_reviewFiles` | Given file patches + language + category → returns top-10 findings JSON |
| `prreviewer_composeReport` | Given all findings → merges, ranks by severity, produces final Markdown |

---

### 2.9 MCP Server Integration

Declared via `contributes.mcpServerDefinitionProviders`, running via `McpStdioServerDefinition`:

| MCP Server | Purpose |
|---|---|
| **GitHub MCP** (`github/github-mcp-server`) | Fallback PR data, issue/PR linking |
| **Azure DevOps MCP** | ADO PR data, work item correlation |

Tokens injected via environment variables resolved from `vscode.SecretStorage`.

---

### 2.10 Chat Participant (`@pr-reviewer`)

Declared in `contributes.chatParticipants`:
- `/review <url>` command from VS Code Chat panel
- Uses `request.model` (respects user's selected Copilot model)
- Streams Markdown progressively via `ChatResponseStream`
- Follow-up suggestions: "Re-run security only", "Show only High severity", "Export report"

---

### 2.11 Review Output Format

```markdown
# PR Review: {PR title}

**Repository:** {owner/repo} | **PR #{number}** | **Author:** @{username}  
**Base:** `{base}` ← `{head}` | **Changed files:** {N} | **Languages:** {list}  
**Reviewed:** {datetime} | **Model:** Claude 3.5 Sonnet

---

## Summary
{2-3 sentence executive summary of overall PR quality}

---

## 🔴 High Severity

### Security
1. **[`file.cs` : line 42]** — Unsanitized user input passed to SQL query
   > Explanation and suggested fix with code example

... (top 10 max per category)

### Performance
...

---

## 🟡 Medium Severity
...

## 🟢 Low Severity
...

---
*Generated by PR Reviewer · VS Code · GitHub Copilot*
```

---

## 3. Architecture & Module Structure

```
PRReviewer/
├── prd.md
├── package.json                    ← Extension manifest (all contributes)
├── tsconfig.json
├── esbuild.js                      ← Extension bundler
├── .vscodeignore
├── .gitignore
├── media/
│   ├── icon.svg
│   └── webview.js                  ← Built React output (gitignored)
├── src/
│   ├── extension.ts                ← activate(): registers all providers
│   ├── types.ts                    ← Shared TypeScript interfaces
│   ├── services/
│   │   ├── PRParserService.ts      ← URL parsing & language detection
│   │   ├── GitHubPRService.ts      ← GitHub REST API client
│   │   ├── ADOPRService.ts         ← Azure DevOps REST API client
│   │   └── AuthService.ts          ← OAuth / PAT token management
│   ├── agents/
│   │   ├── OrchestratorAgent.ts    ← Main flow, Promise.all dispatch
│   │   └── FileReviewAgent.ts      ← Per-language LM invocation
│   ├── tools/
│   │   ├── FetchPRTool.ts          ← LanguageModelTool: fetch PR data
│   │   ├── ReviewFilesTool.ts      ← LanguageModelTool: review file batch
│   │   └── ComposeReportTool.ts    ← LanguageModelTool: compose final report
│   ├── participant/
│   │   └── PRReviewParticipant.ts  ← @pr-reviewer chat participant
│   ├── mcp/
│   │   └── MCPServerProvider.ts    ← GitHub + ADO MCP server definitions
│   └── webview/
│       └── WebviewManager.ts       ← Sidebar WebviewView provider
├── webview-ui/                     ← React app (separate npm workspace)
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts              ← Builds to ../media/webview.js
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   ├── index.html
│   └── src/
│       ├── main.tsx
│       ├── App.tsx
│       ├── index.css
│       ├── types.ts                ← Message types mirrored from extension
│       ├── components/
│       │   ├── PRInput.tsx
│       │   ├── AgentProgress.tsx
│       │   ├── ReviewReport.tsx
│       │   └── SeverityBadge.tsx
│       └── hooks/
│           └── useVSCode.ts
└── prompts/
    ├── csharp-dotnet.instructions.md
    ├── python.instructions.md
    ├── angular.instructions.md
    ├── react.instructions.md
    ├── typescript.instructions.md
    ├── javascript.instructions.md
    ├── security-review.prompt.md
    ├── performance-review.prompt.md
    ├── scale-review.prompt.md
    ├── reliability-review.prompt.md
    └── maintainability-review.prompt.md
```

---

## 4. Severity Categories

| Severity | Definition |
|---|---|
| 🔴 **High** | Immediate risk — security vulnerability, data loss, crash, or severe performance degradation |
| 🟡 **Medium** | Significant issue that should be addressed before merge |
| 🟢 **Low** | Minor improvement, style concern, or optional optimization |

---

## 5. Review Categories

| Category | Focus Areas |
|---|---|
| **Security** | OWASP Top 10, injection, auth bypass, secrets in code, insecure deserialization, SSRF |
| **Performance** | Algorithmic complexity, DB query patterns, caching misses, unnecessary re-renders, blocking I/O |
| **Scale** | Stateful services, horizontal scaling blockers, connection pool sizing, distributed lock misuse |
| **Reliability** | Error handling, retry logic, circuit breakers, null derefs, resource leaks |
| **Maintainability** | Code duplication, SRP violations, magic numbers, missing tests, naming clarity |

---

## 6. Non-Functional Requirements

| Requirement | Target |
|---|---|
| **Parallel agent timeout** | 120 s per sub-agent; cancel all on user cancel via `CancellationToken` |
| **Max files per PR** | 500 files reviewed; remainder reported as skipped count |
| **Max patch size** | Patches > 6,000 chars are truncated with a note; binary files skipped |
| **Rate limiting** | Retry with exponential back-off up to 3×; surface `x-ratelimit-reset` to user |
| **Token budget** | Diffs truncated to fit model context window; `model.maxInputTokens` respected |
| **Security** | All tokens in `vscode.SecretStorage`; CSP on all webviews; no secrets in Output channel |
| **Error UX** | Friendly messages for: invalid URL, auth failure, rate limit, LM unavailable, empty diff |
| **Theme** | Fully adapts to VS Code dark / light / high-contrast themes via CSS variables |

---

## 7. Agentic Capabilities Leveraged

| Capability | Usage |
|---|---|
| **Sub-agents (parallel)** | `FileReviewAgent` per language — all run via `Promise.all` |
| **Skills (`chatInstructions`)** | 6 language-specific instruction files bundled with extension |
| **Prompts (`chatPromptFiles`)** | 5 category review prompts reusable from chat |
| **MCP Servers** | GitHub MCP + ADO MCP via `McpServerDefinitionProvider` |
| **LM Tools** | `FetchPRTool`, `ReviewFilesTool`, `ComposeReportTool` via `vscode.lm.registerTool` |
| **Chat Participant** | `@pr-reviewer` for chat-driven reviews with streaming response |
| **Hooks** | Extension command hook + webview message bridge |

---

## 8. Out of Scope (v1.0)

- Review history / persistence
- Posting comments back to GitHub/ADO PRs
- GitLab / Bitbucket / other platforms
- CI/CD pipeline integration
- Team dashboards / analytics
- Languages beyond the 6 specified
- Inline diff viewer (only PR URL input)

---

## 9. Verification Checklist

1. `PRParserService` correctly parses GitHub, ADO cloud, and ADO legacy URLs
2. Integration: `GitHubPRService` + `ADOPRService` fetch real PR data
3. Language detection correctly identifies Angular vs. generic TypeScript
4. Parallel sub-agents complete independently (cancel one, others still finish)
5. Diff-only scope: no findings reference lines not in the `+` diff
6. Token budget: extension handles PRs with 500+ files without crash
7. UI: Input → Progress → Report flow works end-to-end
8. "Copy Markdown" produces clean, renderable Markdown
9. Rate limit simulation: `x-ratelimit-remaining: 0` → friendly back-off message
10. Tokens never appear in VS Code Output channel or developer console
11. Theme: correct rendering in dark, light, and high-contrast themes
12. `@pr-reviewer /review <url>` in Chat panel produces the same report

---

*PRD · PR Reviewer VS Code Extension · v1.0 · May 2, 2026*
