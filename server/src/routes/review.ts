import { Router, Request, Response } from 'express';
import OpenAI from 'openai';
import { PRParserService } from '../services/PRParserService';
import { GitHubPRService } from '../services/GitHubPRService';
import { ADOPRService } from '../services/ADOPRService';
import { OrchestratorAgent } from '../agents/OrchestratorAgent';
import { ReportComposer } from '../utils/ReportComposer';
import type { ReviewRequest, SSEEvent, AgentStatus, ReviewFinding, Language } from '../../../shared/types';

export const reviewRouter = Router();

const parser = new PRParserService();
const githubService = new GitHubPRService();
const adoService = new ADOPRService();

const LANGUAGE_LABELS: Record<Language, string> = {
  csharp: 'C# / .NET', python: 'Python', angular: 'Angular',
  react: 'React', typescript: 'TypeScript', javascript: 'JavaScript', other: 'Other',
};

function sendSSE(res: Response, event: SSEEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

// ─── AI config resolution ─────────────────────────────────────────────────────
// GitHub Models (models.inference.ai.azure.com) and GitHub Copilot API
// (api.githubcopilot.com) accept GitHub OAuth tokens directly.
// When OPENAI_BASE_URL is not set and the token looks like a GitHub token,
// the server automatically defaults to the Copilot API endpoint.

const GITHUB_TOKEN_PREFIXES = ['ghu_', 'ghp_', 'github_pat_', 'gho_'];

function isGitHubToken(token: string): boolean {
  return GITHUB_TOKEN_PREFIXES.some(prefix => token.startsWith(prefix));
}

function resolveAiConfig(req: Request) {
  const envApiKey = process.env.OPENAI_API_KEY?.trim();
  const sessionToken = req.session.githubToken?.trim();
  const model = process.env.AI_MODEL?.trim() || 'gpt-4o';

  let baseURL = process.env.OPENAI_BASE_URL?.trim() || undefined;

  // Auto-detect: if no explicit base URL is configured and the winning token
  // looks like a GitHub token, default to the GitHub Copilot API endpoint.
  if (!baseURL) {
    const candidateKey = envApiKey || sessionToken || '';
    if (candidateKey && isGitHubToken(candidateKey)) {
      baseURL = 'https://api.githubcopilot.com';
    }
  }

  // GitHub-compatible endpoints accept GitHub tokens directly — prefer the
  // live session token over a static env key for those endpoints.
  if (baseURL?.includes('models.inference.ai.azure.com') || baseURL?.includes('githubcopilot.com')) {
    const apiKey = sessionToken || envApiKey || '';
    return { apiKey, baseURL, model };
  }

  // Standard OpenAI-compatible endpoint: prefer explicit API key.
  const apiKey = envApiKey || sessionToken || '';
  return { apiKey, baseURL, model };
}

reviewRouter.post('/', async (req: Request, res: Response) => {
  const body = req.body as ReviewRequest;
  const url = body.url?.trim();

  if (!url) {
    res.status(400).json({ error: 'url is required.' });
    return;
  }

  const parsed = parser.parse(url);
  if (!parsed) {
    res.status(400).json({ error: 'Unrecognised PR URL.' });
    return;
  }

  // Validate auth before starting the SSE stream
  if (parsed.platform === 'github' && !req.session.githubToken) {
    res.status(401).json({ error: 'Sign in with GitHub to review GitHub pull requests.' });
    return;
  }
  if (parsed.platform === 'ado' && !req.session.adoPat && !body.adoPat) {
    res.status(401).json({ error: 'Azure DevOps PAT is required.' });
    return;
  }

  // Switch to SSE mode
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  try {
    // 1. Fetch PR
    sendSSE(res, { type: 'stateChange', state: 'fetching' });

    let prInfo;
    if (parsed.platform === 'github') {
      prInfo = await githubService.fetchPR(parsed, req.session.githubToken!);
    } else {
      const pat = req.session.adoPat ?? body.adoPat!;
      prInfo = await adoService.fetchPR(parsed, pat);
    }

    // 2. Review
    sendSSE(res, { type: 'stateChange', state: 'reviewing' });

    const aiConfig = resolveAiConfig(req);

    if (!aiConfig.apiKey) {
      sendSSE(res, {
        type: 'error',
        message:
          'AI credentials are not configured. Sign in with GitHub — your OAuth token is used automatically for the Copilot API.',
      });
      res.end();
      return;
    }

    const client = new OpenAI({
      apiKey: aiConfig.apiKey,
      ...(aiConfig.baseURL ? { baseURL: aiConfig.baseURL } : {}),
    });

    const orchestrator = new OrchestratorAgent(client, aiConfig.model);

    const onAgentUpdate = (status: AgentStatus) => {
      sendSSE(res, { type: 'agentUpdate', agent: status });
    };

    const findings: ReviewFinding[] = await orchestrator.review(
      prInfo,
      onAgentUpdate,
      abortController.signal
    );

    // 3. Generate AI executive summary
    let summary: string;
    try {
      const summaryPrompt =
        `You are a tech lead. Write a 2-3 sentence executive summary of this PR review.\n\n` +
        `PR: "${prInfo.title}" by @${prInfo.author}\n` +
        `Changed files: ${prInfo.changedFiles.length}\n` +
        `Languages: ${[...new Set(prInfo.changedFiles.map((f) => LANGUAGE_LABELS[f.language]))].join(', ')}\n` +
        `Total findings: ${findings.length} ` +
        `(${findings.filter((f) => f.severity === 'high').length} high, ` +
        `${findings.filter((f) => f.severity === 'medium').length} medium, ` +
        `${findings.filter((f) => f.severity === 'low').length} low)\n\n` +
        `Be concise, actionable, and mention the most critical concerns if any.`;

      const summaryResp = await client.chat.completions.create(
        { model: aiConfig.model, messages: [{ role: 'user', content: summaryPrompt }], temperature: 0.3 },
        { signal: abortController.signal }
      );
      summary = summaryResp.choices[0]?.message?.content?.trim() ?? ReportComposer.generateFallbackSummary(findings);
    } catch {
      summary = ReportComposer.generateFallbackSummary(findings);
    }

    // 4. Compose report
    const languages = [...new Set(prInfo.changedFiles.map((f) => LANGUAGE_LABELS[f.language]))];
    const markdown = ReportComposer.compose({
      prTitle: prInfo.title,
      prUrl: prInfo.url,
      author: prInfo.author,
      changedFileCount: prInfo.changedFiles.length,
      languages,
      findings,
      summary,
      model: aiConfig.model,
    });

    sendSSE(res, { type: 'report', findings, markdown });
    res.end();
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      res.end();
      return;
    }
    const message = err instanceof Error ? err.message : 'Review failed.';
    sendSSE(res, { type: 'error', message });
    res.end();
  }
});
