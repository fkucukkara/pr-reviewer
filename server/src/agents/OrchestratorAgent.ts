import Anthropic from '@anthropic-ai/sdk';
import { type PRMetadata, type ReviewFinding, type Language, type AgentStatus } from '../../../shared/types';
import { FileReviewAgent, LMAccessError } from './FileReviewAgent';

const LANGUAGE_LABELS: Record<Language, string> = {
  csharp: 'C# / .NET',
  python: 'Python',
  angular: 'Angular',
  react: 'React',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  other: 'Other',
};

export class OrchestratorAgent {
  private readonly fileReviewAgent: FileReviewAgent;

  constructor(client: Anthropic, model: string) {
    this.fileReviewAgent = new FileReviewAgent(client, model);
  }

  async review(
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

    // Announce all agents as pending
    for (const lang of languages) {
      onAgentUpdate({
        language: lang,
        label: LANGUAGE_LABELS[lang],
        status: 'pending',
        fileCount: groups[lang].length,
      });
    }

    // Dispatch all language groups in parallel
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
          console.error(`[OrchestratorAgent] Agent error for ${lang}:`, err);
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
        'The AI review failed — all agents encountered errors. ' +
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
