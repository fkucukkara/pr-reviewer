import Anthropic from '@anthropic-ai/sdk';
import {
  LANGUAGE_LABELS,
  type ParsedPRUrl,
  type PRMetadata,
  type ReviewFinding,
  type AgentStatus,
} from '../../../shared/types';
import { ReviewCollector } from '../services/ReviewCollector';
import { ReportComposer } from '../utils/ReportComposer';
import { GitHubPRService } from '../services/GitHubPRService';
import { ADOPRService } from '../services/ADOPRService';

/** Strips control characters and quote/escape chars to prevent prompt injection. */
function sanitizeForPrompt(input: string): string {
  return input
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/[`"'\\]/g, '')
    .slice(0, 200)
    .trim();
}

export class OrchestratorAgent {
  private readonly githubService = new GitHubPRService();
  private readonly adoService = new ADOPRService();
  private readonly collector: ReviewCollector;

  constructor(private readonly client: Anthropic, private readonly model: string) {
    this.collector = new ReviewCollector(client, model);
  }

  /**
   * Full review pipeline:
   * 1. Fetch PR metadata and diffs
   * 2. Collect findings via FileReviewAgents (one per language)
   * 3. Generate AI executive summary
   * 4. Compose markdown report
   */
  async run(
    parsed: ParsedPRUrl,
    githubToken: string | undefined,
    adoPat: string | undefined,
    onStateChange: (state: 'fetching' | 'reviewing') => void,
    onAgentUpdate: (status: AgentStatus) => void,
    signal?: AbortSignal
  ): Promise<{ findings: ReviewFinding[]; markdown: string }> {
    onStateChange('fetching');
    const prInfo = parsed.platform === 'github'
      ? await this.githubService.fetchPR(parsed, githubToken!)
      : await this.adoService.fetchPR(parsed, adoPat!);

    onStateChange('reviewing');
    const findings = await this.collector.collect(prInfo, onAgentUpdate, signal);

    const summary = await this.generateSummary(prInfo, findings, signal);

    const languages = [...new Set(prInfo.changedFiles.map((f) => LANGUAGE_LABELS[f.language]))];
    const markdown = ReportComposer.compose({
      prTitle: prInfo.title,
      prUrl: prInfo.url,
      author: prInfo.author,
      changedFileCount: prInfo.changedFiles.length,
      languages,
      findings,
      summary,
      model: this.model,
    });

    return { findings, markdown };
  }

  private async generateSummary(
    prInfo: PRMetadata,
    findings: ReviewFinding[],
    signal?: AbortSignal
  ): Promise<string> {
    try {
      const safePrTitle = sanitizeForPrompt(prInfo.title);
      const safeAuthor  = sanitizeForPrompt(prInfo.author);
      const summaryPrompt =
        `You are a tech lead. Write a 2-3 sentence executive summary of this PR review.\n\n` +
        `PR: "${safePrTitle}" by @${safeAuthor}\n` +
        `Changed files: ${prInfo.changedFiles.length}\n` +
        `Languages: ${[...new Set(prInfo.changedFiles.map((f) => LANGUAGE_LABELS[f.language]))].join(', ')}\n` +
        `Total findings: ${findings.length} ` +
        `(${findings.filter((f) => f.severity === 'high').length} high, ` +
        `${findings.filter((f) => f.severity === 'medium').length} medium, ` +
        `${findings.filter((f) => f.severity === 'low').length} low)\n\n` +
        `Be concise, actionable, and mention the most critical concerns if any.`;

      const resp = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: 512,
          messages: [{ role: 'user', content: summaryPrompt }],
          temperature: 0.3,
        },
        { signal }
      );

      return resp.content[0]?.type === 'text'
        ? resp.content[0].text.trim()
        : ReportComposer.generateFallbackSummary(findings, prInfo.title, prInfo.author);
    } catch {
      return ReportComposer.generateFallbackSummary(findings, prInfo.title, prInfo.author);
    }
  }
}
