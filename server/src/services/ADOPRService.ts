import { type ParsedPRUrl, type PRMetadata, type ChangedFile } from '../../../shared/types';
import { PRParserService } from './PRParserService';

const ADO_API_VERSION = '7.1';
const MAX_FILES = 500;

export class ADOPRService {
  private readonly parser = new PRParserService();

  async fetchPR(parsed: ParsedPRUrl, token: string): Promise<PRMetadata> {
    const { organization, project, repositoryId, pullRequestId } = parsed;
    const encodedProject = encodeURIComponent(project!);
    const baseUrl = `https://dev.azure.com/${organization}/${encodedProject}/_apis/git`;
    const headers = this.buildHeaders(token);

    const pr = await this.request<Record<string, unknown>>(
      `${baseUrl}/repositories/${repositoryId}/pullrequests/${pullRequestId}?api-version=${ADO_API_VERSION}`,
      headers
    );

    const iterationsResp = await this.request<{ value: Record<string, unknown>[] }>(
      `${baseUrl}/repositories/${repositoryId}/pullrequests/${pullRequestId}/iterations?api-version=${ADO_API_VERSION}`,
      headers
    );
    const iterations = iterationsResp.value ?? [];
    if (iterations.length === 0) throw new Error('No iterations found for this pull request.');

    const latestIteration = iterations[iterations.length - 1];
    const iterationId = latestIteration['id'];

    const changesResp = await this.request<{ changeEntries: Record<string, unknown>[] }>(
      `${baseUrl}/repositories/${repositoryId}/pullrequests/${pullRequestId}/iterations/${iterationId}/changes?api-version=${ADO_API_VERSION}`,
      headers
    );
    const changeEntries = (changesResp.changeEntries ?? []).slice(0, MAX_FILES);

    const changedFiles = await this.buildChangedFiles(baseUrl, repositoryId!, pr, changeEntries, headers);
    const createdBy = pr['createdBy'] as Record<string, unknown>;

    return {
      platform: 'ado',
      url: parsed.url,
      title: String(pr['title'] ?? ''),
      description: String(pr['description'] ?? ''),
      author: String(createdBy?.['displayName'] ?? 'unknown'),
      sourceBranch: String(pr['sourceRefName'] ?? '').replace('refs/heads/', ''),
      targetBranch: String(pr['targetRefName'] ?? '').replace('refs/heads/', ''),
      isDraft: Boolean(pr['isDraft']),
      changedFiles,
    };
  }

  private async buildChangedFiles(
    baseUrl: string,
    repositoryId: string,
    pr: Record<string, unknown>,
    entries: Record<string, unknown>[],
    headers: Record<string, string>
  ): Promise<ChangedFile[]> {
    const head = pr['lastMergeSourceCommit'] as Record<string, unknown>;
    const base = pr['lastMergeTargetCommit'] as Record<string, unknown>;

    const blobEntries = entries.filter((entry) => {
      const item = entry['item'] as Record<string, unknown> | undefined;
      return item && item['gitObjectType'] === 'blob';
    });

    const CONCURRENCY = 5;
    const results: ChangedFile[] = [];

    for (let i = 0; i < blobEntries.length; i += CONCURRENCY) {
      const batch = blobEntries.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map(async (entry) => {
          const item = entry['item'] as Record<string, unknown>;
          const filename = String(item['path'] ?? '').replace(/^\//, '');
          const changeType = String(entry['changeType'] ?? 'edit');
          let patch = '';

          try {
            const filePath = encodeURIComponent(String(item['path'] ?? ''));
            const diff = await this.request<Record<string, unknown>>(
              `${baseUrl}/repositories/${repositoryId}/diffs/commits?api-version=${ADO_API_VERSION}` +
                `&baseVersionType=commit&baseVersion=${base?.['commitId']}` +
                `&targetVersionType=commit&targetVersion=${head?.['commitId']}` +
                `&path=${filePath}`,
              headers
            );
            patch = this.convertDiffToPatch(diff);
          } catch {
            // Skip files whose diff cannot be retrieved
          }

          return {
            filename,
            status: this.mapChangeType(changeType),
            patch,
            additions: 0,
            deletions: 0,
            language: this.parser.detectLanguage(filename, patch),
          } satisfies ChangedFile;
        })
      );
      results.push(...batchResults);
    }

    return results;
  }

  private convertDiffToPatch(diff: Record<string, unknown>): string {
    const blocks = diff['blocks'] as Record<string, unknown>[] | undefined;
    if (!blocks) return '';

    const lines: string[] = [];
    for (const block of blocks) {
      const oLine = Number(block['oLine'] ?? 0);
      const mLine = Number(block['mLine'] ?? 0);
      const oCount = Number(block['oLinesCount'] ?? 0);
      const mCount = Number(block['mLinesCount'] ?? 0);
      lines.push(`@@ -${oLine},${oCount} +${mLine},${mCount} @@`);
      for (const line of (block['oLines'] as string[] | undefined) ?? []) lines.push(`-${line}`);
      for (const line of (block['mLines'] as string[] | undefined) ?? []) lines.push(`+${line}`);
    }
    return lines.join('\n');
  }

  private async request<T>(url: string, headers: Record<string, string>): Promise<T> {
    const response = await fetch(url, { headers });
    if (response.status === 401) throw new Error('Azure DevOps authentication failed. Please check your PAT.');
    if (response.status === 403) throw new Error('Access denied. Ensure your PAT has "Code (Read)" scope.');
    if (response.status === 404) throw new Error('Pull request not found. Check the URL, organization name, and project.');
    if (!response.ok) throw new Error(`Azure DevOps API error: ${response.status} ${response.statusText}`);
    return response.json() as Promise<T>;
  }

  private buildHeaders(token: string): Record<string, string> {
    const encoded = Buffer.from(`:${token}`).toString('base64');
    return {
      Authorization: `Basic ${encoded}`,
      'Content-Type': 'application/json',
      'User-Agent': 'pr-reviewer/1.0',
    };
  }

  private mapChangeType(changeType: string): ChangedFile['status'] {
    const lower = changeType.toLowerCase();
    const map: Record<string, ChangedFile['status']> = {
      add: 'added', edit: 'modified', delete: 'removed', rename: 'renamed',
    };
    return map[lower] ?? 'modified';
  }
}
