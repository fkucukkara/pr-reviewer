import { useState } from "react";
import { Search, AlertCircle, GitPullRequest } from "lucide-react";

function isADOUrl(url: string) {
  return url.includes("dev.azure.com") || url.includes(".visualstudio.com");
}

interface Props {
  initialUrl: string;
  hasGitHubPat: boolean;
  hasAdoPat: boolean;
  onSubmit: (url: string, adoPat?: string) => void;
  onOpenGitHubModal: () => void;
  onOpenAdoModal: () => void;
  error?: string;
}

export default function PRInput({
  initialUrl,
  hasGitHubPat,
  hasAdoPat,
  onSubmit,
  onOpenGitHubModal,
  onOpenAdoModal,
  error,
}: Props) {
  const [url, setUrl] = useState(initialUrl);
  const isAdo = isADOUrl(url);
  const needsAuth = !hasGitHubPat && !isAdo;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = url.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <div className="flex flex-col gap-6 max-w-2xl mx-auto mt-8">
      {/* Hero */}
      <div className="text-center">
        <div className="flex justify-center mb-4">
          <div className="w-14 h-14 bg-blue-100 dark:bg-blue-900/30 rounded-2xl flex items-center justify-center">
            <GitPullRequest size={28} className="text-blue-600 dark:text-blue-400" />
          </div>
        </div>
        <h1 className="text-2xl font-bold mb-2">AI Pull Request Reviewer</h1>
        <p className="text-gray-500 dark:text-gray-400 text-sm">
          Get AI-powered code review across Security, Performance, Scale, Reliability, and Maintainability.
        </p>
      </div>

      {/* Auth nudges */}
      {!hasGitHubPat && !isAdo && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
          <span>Configure a GitHub PAT to review GitHub pull requests.</span>
          <button
            onClick={onOpenGitHubModal}
            className="shrink-0 text-xs font-semibold underline underline-offset-2 hover:no-underline"
          >
            Add PAT
          </button>
        </div>
      )}

      {isAdo && !hasAdoPat && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 px-4 py-3 text-sm text-amber-800 dark:text-amber-300 flex items-center justify-between gap-3">
          <span>An Azure DevOps PAT is required to fetch this PR.</span>
          <button
            onClick={onOpenAdoModal}
            className="shrink-0 text-xs font-semibold underline underline-offset-2 hover:no-underline"
          >
            Add PAT
          </button>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div className="flex gap-2">
          <input
            type="url"
            className="flex-1 border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 rounded-lg px-4 py-2.5 text-sm placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/owner/repo/pull/123"
            autoFocus
            spellCheck={false}
          />
          <button
            type="submit"
            disabled={!url.trim() || needsAuth || (isAdo && !hasAdoPat)}
            className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <Search size={15} />
            Review
          </button>
        </div>

        {/* Error */}
        {error && (
          <div className="flex gap-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 py-2.5 text-sm text-red-700 dark:text-red-400">
            <AlertCircle size={16} className="shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </form>

      {/* Info cards */}
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-4">
          <p className="font-semibold mb-2">Supported Platforms</p>
          <ul className="text-gray-500 dark:text-gray-400 space-y-1 text-xs">
            <li><span className="font-medium text-gray-700 dark:text-gray-300">GitHub</span> — github.com/…/pull/N</li>
            <li><span className="font-medium text-gray-700 dark:text-gray-300">Azure DevOps</span> — dev.azure.com/…/pullrequest/N</li>
          </ul>
        </div>
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 p-4">
          <p className="font-semibold mb-2">Review Categories</p>
          <div className="flex flex-wrap gap-1.5">
            {["Security", "Performance", "Scale", "Reliability", "Maintainability"].map((c) => (
              <span key={c} className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">
                {c}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
