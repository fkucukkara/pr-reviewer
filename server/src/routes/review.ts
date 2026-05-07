import { Router, Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { PRParserService } from '../services/PRParserService';
import { OrchestratorAgent } from '../agents/OrchestratorAgent';
import type { ReviewRequest, SSEEvent, AgentStatus, ReviewFinding } from '../../../shared/types';

export const reviewRouter = Router();

const parser = new PRParserService();

function sendSSE(res: Response, event: SSEEvent) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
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

  if (parsed.platform === 'github' && !req.session.githubToken) {
    res.status(401).json({ error: 'Sign in with GitHub to review GitHub pull requests.' });
    return;
  }
  if (parsed.platform === 'ado' && !req.session.adoPat && !body.adoPat) {
    res.status(401).json({ error: 'Azure DevOps PAT is required.' });
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? '';
  const model  = process.env.AI_MODEL?.trim() || 'claude-sonnet-4-6';

  if (!apiKey) {
    res.status(500).json({ error: 'AI credentials are not configured. Set ANTHROPIC_API_KEY in your .env file.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const abortController = new AbortController();
  req.on('close', () => abortController.abort());

  try {
    const orchestrator = new OrchestratorAgent(new Anthropic({ apiKey }), model);

    const { findings, markdown } = await orchestrator.run(
      parsed,
      req.session.githubToken,
      body.adoPat ?? req.session.adoPat,
      (state) => sendSSE(res, { type: 'stateChange', state }),
      (agent: AgentStatus) => sendSSE(res, { type: 'agentUpdate', agent }),
      abortController.signal
    );

    sendSSE(res, { type: 'report', findings: findings as ReviewFinding[], markdown });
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
