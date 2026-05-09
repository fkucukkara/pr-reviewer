import Anthropic from '@anthropic-ai/sdk';
import {
  LANGUAGE_LABELS,
  type ParsedPRUrl,
  type PRMetadata,
  type ReviewFinding,
  type AgentStatus,
  type Language,
} from '../../../shared/types';
import { FileReviewAgent, LMAccessError } from './FileReviewAgent';
import { SummaryAgent } from './SummaryAgent';
import { ReportComposer } from '../utils/ReportComposer';
import { GitHubPRService } from '../services/GitHubPRService';
import { ADOPRService } from '../services/ADOPRService';

/**
 * Deterministic orchestrator in the multi-agent review pipeline.
 *
 * This class makes no LLM calls itself — it coordinates the pipeline:
 *   1. Fetch PR metadata and diffs (GitHub / ADO REST APIs)
 *   2. Fan-out to FileReviewAgent per language, in parallel
 *   3. Generate executive summary via SummaryAgent
 *   4. Compose the final markdown report
 *
 * A deterministic orchestrator that delegates AI reasoning to sub-agents is a
 * standard pattern in multi-agent systems (CrewAI, AutoGen, LangGraph). The
 * "Agent" suffix reflects its role as the top-level coordinator, not that it
 * performs inference itself.
 */
export class OrchestratorAgent {
  private readonly githubService = new GitHubPRService();
  private readonly adoService = new ADOPRService();
  private readonly fileReviewAgent: FileReviewAgent;
  private readonly summaryAgent: SummaryAgent;

  constructor(client: Anthropic, private readonly model: string) {
    this.fileReviewAgent = new FileReviewAgent(client, model);
    this.summaryAgent    = new SummaryAgent(client, model);
  }

  /**
   * Full review pipeline:
   * 1. Fetch PR metadata and diffs
   * 2. Fan out to FileReviewAgent per language (parallel)
   * 3. Generate executive summary via SummaryAgent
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
    const findings = await this.runFileReviewAgents(prInfo, onAgentUpdate, signal);

    const summary = await this.summaryAgent.run(prInfo, findings, signal);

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

  private async runFileReviewAgents(
    prInfo: PRMetadata,
    onAgentUpdate: (status: AgentStatus) => void,
    signal?: AbortSignal
  ): Promise<ReviewFinding[]> {
    const reviewable = prInfo.changedFiles.filter((f) => f.patch.trim().length > 0);

    if (reviewable.length === 0) {
      throw new Error(
        'No reviewable file changes found in this pull request (binary files or empty diffs only).'
      );
    }

    const groups = this.groupByLanguage(reviewable);
    const languages = Object.keys(groups) as Language[];

    for (const lang of languages) {
      onAgentUpdate({
        language: lang,
        label: LANGUAGE_LABELS[lang],
        status: 'pending',
        fileCount: groups[lang].length,
      });
    }

    let agentErrorCount = 0;
    const results = await Promise.all(
      languages.map(async (lang) => {
        onAgentUpdate({
          language: lang,
          label: LANGUAGE_LABELS[lang],
          status: 'running',
          fileCount: groups[lang].length,
        });

        try {
          const findings = await this.fileReviewAgent.review(lang, groups[lang], signal);

          onAgentUpdate({
            language: lang,
            label: LANGUAGE_LABELS[lang],
            status: 'complete',
            fileCount: groups[lang].length,
            findingCount: findings.length,
          });

          return findings;
        } catch (err) {
          if ((err as Error).name === 'AbortError') throw err;
          if (err instanceof LMAccessError) throw err;
          agentErrorCount++;
          console.error(`[OrchestratorAgent] FileReviewAgent error for ${lang}:`, err);
          onAgentUpdate({
            language: lang,
            label: LANGUAGE_LABELS[lang],
            status: 'error',
            fileCount: groups[lang].length,
            findingCount: 0,
          });
          return [];
        }
      })
    );

    const findings = results.flat();
    if (findings.length === 0 && agentErrorCount > 0 && agentErrorCount === languages.length) {
      throw new Error(
        'The AI review failed — all language reviews encountered errors. ' +
        'Verify your ANTHROPIC_API_KEY is correct and your network can reach api.anthropic.com.'
      );
    }
    return findings;
  }

  private groupByLanguage(
    files: PRMetadata['changedFiles']
  ): Record<Language, PRMetadata['changedFiles']> {
    return files.reduce<Record<string, PRMetadata['changedFiles']>>((acc, file) => {
      const lang = file.language;
      if (!acc[lang]) acc[lang] = [];
      acc[lang].push(file);
      return acc;
    }, {});
  }
}
