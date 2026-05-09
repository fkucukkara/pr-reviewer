import Anthropic from '@anthropic-ai/sdk';
import { LANGUAGE_LABELS, type PRMetadata, type ReviewFinding } from '../../../shared/types';
import { ReportComposer } from '../utils/ReportComposer';

function sanitizeForPrompt(input: string): string {
  return input
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/[`"'\\]/g, '')
    .slice(0, 200)
    .trim();
}

export class SummaryAgent {
  constructor(private readonly client: Anthropic, private readonly model: string) {}

  async run(prInfo: PRMetadata, findings: ReviewFinding[], signal?: AbortSignal): Promise<string> {
    try {
      const safePrTitle = sanitizeForPrompt(prInfo.title);
      const safeAuthor  = sanitizeForPrompt(prInfo.author);
      const languages   = [...new Set(prInfo.changedFiles.map((f) => LANGUAGE_LABELS[f.language]))];

      const prompt =
        `You are a Staff Engineer. Write a 2-3 sentence executive summary of this PR review.\n\n` +
        `PR: "${safePrTitle}" by @${safeAuthor}\n` +
        `Changed files: ${prInfo.changedFiles.length}\n` +
        `Languages: ${languages.join(', ')}\n` +
        `Total findings: ${findings.length} ` +
        `(${findings.filter((f) => f.severity === 'high').length} high, ` +
        `${findings.filter((f) => f.severity === 'medium').length} medium, ` +
        `${findings.filter((f) => f.severity === 'low').length} low)\n\n` +
        `Be concise, actionable, and mention the most critical concerns if any.`;

      const resp = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: 512,
          messages: [{ role: 'user', content: prompt }],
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
