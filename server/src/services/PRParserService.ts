import { type Language, type ParsedPRUrl } from '../../../shared/types';

export class PRParserService {
  parse(url: string): ParsedPRUrl | null {
    const trimmed = url.trim();

    // GitHub: https://github.com/{owner}/{repo}/pull/{number}
    const githubMatch = trimmed.match(
      /github\.com\/([^/\s?#]+)\/([^/\s?#]+)\/pull\/(\d+)/i
    );
    if (githubMatch) {
      return {
        platform: 'github',
        url: trimmed,
        owner: githubMatch[1],
        repo: githubMatch[2],
        pullNumber: parseInt(githubMatch[3], 10),
      };
    }

    // ADO cloud: https://dev.azure.com/{org}/{project}/_git/{repo}/pullrequest/{id}
    const adoCloudMatch = trimmed.match(
      /dev\.azure\.com\/([^/\s?#]+)\/([^/\s?#]+)\/_git\/([^/\s?#]+)\/pullrequest\/(\d+)/i
    );
    if (adoCloudMatch) {
      return {
        platform: 'ado',
        url: trimmed,
        organization: adoCloudMatch[1],
        project: decodeURIComponent(adoCloudMatch[2]),
        repositoryId: adoCloudMatch[3],
        pullRequestId: parseInt(adoCloudMatch[4], 10),
      };
    }

    // ADO legacy: https://{org}.visualstudio.com/{project}/_git/{repo}/pullrequest/{id}
    const adoLegacyMatch = trimmed.match(
      /([^.\s/]+)\.visualstudio\.com\/([^/\s?#]+)\/_git\/([^/\s?#]+)\/pullrequest\/(\d+)/i
    );
    if (adoLegacyMatch) {
      return {
        platform: 'ado',
        url: trimmed,
        organization: adoLegacyMatch[1],
        project: decodeURIComponent(adoLegacyMatch[2]),
        repositoryId: adoLegacyMatch[3],
        pullRequestId: parseInt(adoLegacyMatch[4], 10),
      };
    }

    return null;
  }

  detectLanguage(filename: string, patch: string = ''): Language {
    const lower = filename.toLowerCase();
    const ext = lower.split('.').pop() ?? '';

    if ((ext === 'ts' || ext === 'html') && this.isAngularFile(filename, patch)) {
      return 'angular';
    }
    if (ext === 'tsx' || ext === 'jsx') {
      return 'react';
    }
    if (ext === 'ts') {
      return 'typescript';
    }
    if (ext === 'js' || ext === 'mjs' || ext === 'cjs') {
      return 'javascript';
    }
    if (ext === 'cs' || ext === 'csproj' || ext === 'sln' || ext === 'razor' || ext === 'cshtml') {
      return 'csharp';
    }
    if (ext === 'py' || ext === 'pyi' || ext === 'ipynb') {
      return 'python';
    }
    return 'other';
  }

  private isAngularFile(filename: string, patch: string): boolean {
    const angularFilePatterns = [
      '.component.ts', '.service.ts', '.module.ts', '.directive.ts',
      '.pipe.ts', '.guard.ts', '.interceptor.ts', '.resolver.ts',
      '.component.html', '.component.scss', '.component.css',
    ];
    if (angularFilePatterns.some((p) => filename.includes(p))) {
      return true;
    }
    const angularImportMarkers = [
      '@Component', '@Injectable', '@NgModule', '@Directive', '@Pipe',
      'HttpInterceptor', '@Input(', '@Output(', 'CanActivate', 'RouterModule',
    ];
    return angularImportMarkers.some((marker) => patch.includes(marker));
  }
}
