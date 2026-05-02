import { type ParsedPRUrl, type PRMetadata, type ChangedFile } from '../../../shared/types';
import { PRParserService } from './PRParserService';

const GITHUB_API_BASE = 'https://api.github.com';
const MAX_FILES = 500;
const FILES_PER_PAGE = 100;

export class GitHubPRService {
  private readonly parser = new PRParserService();

  async fetchPR(parsed: ParsedPRUrl, token: string): Promise<PRMetadata> {
    const { owner, repo, pullNumber } = parsed;
    const headers = this.buildHeaders(token);

    const [pr, rawFiles] = await Promise.all([
      this.request<Record<string, unknown>>(
        `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}`,
        headers
      ),
      this.fetchAllFiles(owner!, repo!, pullNumber!, headers),
    ]);

    const changedFiles: ChangedFile[] = rawFiles.map((f: Record<string, unknown>) => ({
      filename: String(f['filename'] ?? ''),
      status: this.mapStatus(String(f['status'] ?? 'modified')),
      patch: String(f['patch'] ?? ''),
      additions: Number(f['additions'] ?? 0),
      deletions: Number(f['deletions'] ?? 0),
      language: this.parser.detectLanguage(
        String(f['filename'] ?? ''),
        String(f['patch'] ?? '')
      ),
    }));

    return {
      platform: 'github',
      url: parsed.url,
      title: String((pr['title'] as string | undefined) ?? ''),
      description: String((pr['body'] as string | undefined) ?? ''),
      author: String(((pr['user'] as Record<string, unknown>)?.['login'] as string | undefined) ?? 'unknown'),
      sourceBranch: String(((pr['head'] as Record<string, unknown>)?.['ref'] as string | undefined) ?? ''),
      targetBranch: String(((pr['base'] as Record<string, unknown>)?.['ref'] as string | undefined) ?? ''),
      isDraft: Boolean(pr['draft']),
      changedFiles,
    };
  }

  private async fetchAllFiles(
    owner: string,
    repo: string,
    pullNumber: number,
    headers: Record<string, string>
  ): Promise<Record<string, unknown>[]> {
    const files: Record<string, unknown>[] = [];
    let page = 1;

    while (files.length < MAX_FILES) {
      const batch = await this.request<Record<string, unknown>[]>(
        `${GITHUB_API_BASE}/repos/${owner}/${repo}/pulls/${pullNumber}/files?per_page=${FILES_PER_PAGE}&page=${page}`,
        headers
      );
      if (!Array.isArray(batch) || batch.length === 0) break;
      files.push(...batch);
      if (batch.length < FILES_PER_PAGE) break;
      page++;
    }

    return files.slice(0, MAX_FILES);
  }

  private async request<T>(url: string, headers: Record<string, string>): Promise<T> {
    const response = await fetch(url, { headers });

    if (response.status === 401) throw new Error('GitHub authentication failed. Please sign in again.');
    if (response.status === 403) {
      const remaining = response.headers.get('x-ratelimit-remaining');
      const reset = response.headers.get('x-ratelimit-reset');
      if (remaining === '0') {
        const resetTime = reset ? new Date(parseInt(reset, 10) * 1000).toLocaleTimeString() : 'soon';
        throw new Error(`GitHub API rate limit exceeded. Resets at ${resetTime}.`);
      }
      throw new Error('GitHub API access denied. Check your token permissions.');
    }
    if (response.status === 404) throw new Error('Pull request not found. Check the URL and your repository access permissions.');
    if (!response.ok) throw new Error(`GitHub API error: ${response.status} ${response.statusText}`);

    return response.json() as Promise<T>;
  }

  private buildHeaders(token: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'pr-reviewer/1.0',
    };
  }

  private mapStatus(status: string): ChangedFile['status'] {
    const map: Record<string, ChangedFile['status']> = {
      added: 'added', modified: 'modified', removed: 'removed', renamed: 'renamed', copied: 'copied',
    };
    return map[status] ?? 'modified';
  }
}
