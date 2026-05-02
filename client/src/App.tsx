import { useEffect, useReducer, useRef, useState } from "react";
import { Settings } from "lucide-react";
import type { AppState, AgentStatus, AuthStatus } from "./types";
import {
  fetchAuthStatus,
  loginWithGitHub,
  setAdoPat,
  logout,
  startReview,
} from "./hooks/useApi";
import PRInput from "./components/PRInput";
import AgentProgress from "./components/AgentProgress";
import ReviewReport from "./components/ReviewReport";

// ─── State Machine ────────────────────────────────────────────────────────────

const initialState: AppState = {
  view: "idle",
  prUrl: "",
  agents: [],
  findings: [],
  markdown: "",
  errorMessage: "",
  severityFilter: "all",
  categoryFilter: "all",
};

type Action =
  | { type: "SET_URL"; url: string }
  | { type: "STATE_CHANGE"; state: AppState["view"] }
  | { type: "AGENT_UPDATE"; agent: AgentStatus }
  | { type: "REPORT"; findings: AppState["findings"]; markdown: string }
  | { type: "ERROR"; message: string }
  | { type: "SET_SEVERITY_FILTER"; filter: AppState["severityFilter"] }
  | { type: "SET_CATEGORY_FILTER"; filter: AppState["categoryFilter"] }
  | { type: "RESET" };

function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "SET_URL":
      return { ...state, prUrl: action.url };
    case "STATE_CHANGE":
      return {
        ...state,
        view: action.state,
        ...(action.state === "fetching" || action.state === "reviewing"
          ? { agents: [], findings: [], markdown: "", errorMessage: "" }
          : {}),
      };
    case "AGENT_UPDATE": {
      const agents = state.agents.filter((a) => a.language !== action.agent.language);
      return { ...state, agents: [...agents, action.agent] };
    }
    case "REPORT":
      return {
        ...state,
        view: "complete",
        findings: action.findings,
        markdown: action.markdown,
        severityFilter: "all",
        categoryFilter: "all",
      };
    case "ERROR":
      return { ...state, view: "error", errorMessage: action.message };
    case "SET_SEVERITY_FILTER":
      return { ...state, severityFilter: action.filter };
    case "SET_CATEGORY_FILTER":
      return { ...state, categoryFilter: action.filter };
    case "RESET":
      return { ...initialState, prUrl: state.prUrl };
    default:
      return state;
  }
}

// ─── ADO PAT Modal ────────────────────────────────────────────────────────────

function AdoPATModal({ onSave, onClose }: { onSave: (pat: string) => Promise<void>; onClose: () => void }) {
  const [pat, setPat] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSave = async () => {
    if (!pat.trim()) return;
    setSaving(true);
    try {
      await onSave(pat.trim());
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-900 rounded-lg shadow-xl w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Azure DevOps PAT</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <span aria-hidden>✕</span>
          </button>
        </div>
        <p className="text-sm text-gray-500 mb-4">
          Enter a Personal Access Token with <strong>Code (Read)</strong> scope for Azure DevOps.
          The token is stored server-side in your session only.
        </p>
        <input
          type="password"
          className="w-full border rounded px-3 py-2 text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder="Paste your PAT here"
          value={pat}
          onChange={(e) => setPat(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleSave()}
          autoFocus
        />
        {error && <p className="text-red-500 text-sm mb-3">{error}</p>}
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm rounded border hover:bg-gray-50 dark:hover:bg-gray-800">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={!pat.trim() || saving}
            className="px-4 py-2 text-sm rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save PAT"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── App ──────────────────────────────────────────────────────────────────────

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [auth, setAuth] = useState<AuthStatus>({ github: false });
  const [showAdoModal, setShowAdoModal] = useState(false);
  const [hasAdoPat, setHasAdoPat] = useState(false);
  const [oauthError, setOauthError] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);

  // Load auth status on mount; also detect OAuth error redirect
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("auth_error")) {
      setOauthError(true);
      window.history.replaceState({}, "", window.location.pathname);
    }
    fetchAuthStatus()
      .then(setAuth)
      .catch(console.error);
  }, []);

  const handleStartReview = (url: string, adoPat?: string) => {
    dispatch({ type: "SET_URL", url });
    cancelRef.current?.();
    const cancel = startReview(url, adoPat, {
      onStateChange: (s) => dispatch({ type: "STATE_CHANGE", state: s }),
      onAgentUpdate: (agent) => dispatch({ type: "AGENT_UPDATE", agent }),
      onReport: (findings, markdown) => dispatch({ type: "REPORT", findings, markdown }),
      onError: (message) => dispatch({ type: "ERROR", message }),
    });
    cancelRef.current = cancel;
  };

  const handleCancel = () => {
    cancelRef.current?.();
    cancelRef.current = null;
    dispatch({ type: "RESET" });
  };

  const handleSaveAdoPat = async (pat: string) => {
    await setAdoPat(pat);
    setHasAdoPat(true);
  };

  const handleLogout = async () => {
    await logout();
    setAuth({ github: false });
    setHasAdoPat(false);
    dispatch({ type: "RESET" });
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100">
      {/* Header */}
      <header className="border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none"
              stroke="#2563eb" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="18" cy="18" r="3" />
              <circle cx="6" cy="6" r="3" />
              <path d="M6 21V9a9 9 0 0 0 9 9" />
            </svg>
            <span className="text-lg font-bold tracking-tight">PR Reviewer</span>
            <span className="text-xs text-gray-400 hidden sm:block">
              AI-powered code review for GitHub &amp; Azure DevOps
            </span>
          </div>

          <div className="flex items-center gap-3">
            {/* ADO settings */}
            <button
              onClick={() => setShowAdoModal(true)}
              title="Azure DevOps PAT settings"
              className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 dark:hover:text-gray-300 px-2 py-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <Settings size={16} />
              <span className="hidden sm:inline">ADO PAT{hasAdoPat ? " ✓" : ""}</span>
            </button>

            {/* GitHub OAuth */}
            {auth.github ? (
              <div className="flex items-center gap-2">
                <span className="text-sm text-green-600 dark:text-green-400 font-medium">
                  @{auth.githubUser}
                </span>
                <button
                  onClick={handleLogout}
                  className="text-xs text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 underline"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                onClick={loginWithGitHub}
                className="flex items-center gap-2 px-3 py-1.5 text-sm bg-gray-900 dark:bg-white text-white dark:text-gray-900 rounded-md hover:bg-gray-700 dark:hover:bg-gray-100 font-medium"
              >
                <svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden>
                  <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
                </svg>
                Sign in with GitHub
              </button>
            )}
          </div>
        </div>
      </header>

      {/* OAuth error banner */}
      {oauthError && (
        <div className="bg-red-50 dark:bg-red-900/20 border-b border-red-200 dark:border-red-800 px-6 py-3 text-sm text-red-700 dark:text-red-300 flex items-center justify-between">
          <span>GitHub sign-in failed. Please try again.</span>
          <button onClick={() => setOauthError(false)} className="ml-4 underline text-xs">Dismiss</button>
        </div>
      )}

      {/* Main */}
      <main className="max-w-5xl mx-auto px-6 py-8">
        {(state.view === "idle" || state.view === "error") && (
          <PRInput
            initialUrl={state.prUrl}
            hasGitHubPat={auth.github}
            hasAdoPat={hasAdoPat}
            onSubmit={handleStartReview}
            onOpenGitHubModal={loginWithGitHub}
            onOpenAdoModal={() => setShowAdoModal(true)}
            error={state.view === "error" ? state.errorMessage : undefined}
          />
        )}

        {(state.view === "fetching" || state.view === "reviewing") && (
          <AgentProgress
            view={state.view}
            agents={state.agents}
            onCancel={handleCancel}
          />
        )}

        {state.view === "complete" && (
          <ReviewReport
            findings={state.findings}
            markdown={state.markdown}
            severityFilter={state.severityFilter}
            categoryFilter={state.categoryFilter}
            onSeverityFilter={(f) => dispatch({ type: "SET_SEVERITY_FILTER", filter: f })}
            onCategoryFilter={(f) => dispatch({ type: "SET_CATEGORY_FILTER", filter: f })}
            onNewReview={() => dispatch({ type: "RESET" })}
          />
        )}
      </main>

      {showAdoModal && (
        <AdoPATModal
          onSave={handleSaveAdoPat}
          onClose={() => setShowAdoModal(false)}
        />
      )}
    </div>
  );
}
