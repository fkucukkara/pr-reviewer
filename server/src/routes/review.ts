import { Router, Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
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

function resolveAiConfig() {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
  const model = process.env.AI_MODEL?.trim() || 'claude-sonnet-4-6';
  return { apiKey, model };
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

    const aiConfig = resolveAiConfig();

    if (!aiConfig.apiKey) {
      sendSSE(res, {
        type: 'error',
        message: 'AI credentials are not configured. Set ANTHROPIC_API_KEY in your .env file.',
      });
      res.end();
      return;
    }

    const client = new Anthropic({ apiKey: aiConfig.apiKey });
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

      const summaryResp = await client.messages.create(
        {
          model: aiConfig.model,
          max_tokens: 512,
          messages: [{ role: 'user', content: summaryPrompt }],
          temperature: 0.3,
        },
        { signal: abortController.signal }
      );
      summary =
        summaryResp.content[0]?.type === 'text'
          ? summaryResp.content[0].text.trim()
          : ReportComposer.generateFallbackSummary(findings);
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
