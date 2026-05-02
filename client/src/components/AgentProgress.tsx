import { CheckCircle, XCircle, Loader, Clock, X } from "lucide-react";
import type { AgentStatus } from "../types";

interface Props {
  view: "fetching" | "reviewing";
  agents: AgentStatus[];
  onCancel: () => void;
}

const LANGUAGE_COLORS: Record<string, string> = {
  csharp: "#9b4993",
  python: "#3572a5",
  angular: "#e23237",
  react: "#61dafb",
  typescript: "#3178c6",
  javascript: "#f1e05a",
  other: "#888",
};

function StatusIcon({ status }: { status: AgentStatus["status"] }) {
  switch (status) {
    case "pending":  return <Clock size={14} className="text-gray-400" />;
    case "running":  return <Loader size={14} className="animate-spin text-blue-500" />;
    case "complete": return <CheckCircle size={14} className="text-green-500" />;
    case "error":    return <XCircle size={14} className="text-red-500" />;
  }
}

export default function AgentProgress({ view, agents, onCancel }: Props) {
  return (
    <div className="flex flex-col gap-4 max-w-2xl mx-auto mt-8">
      {/* Status header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader size={15} className="animate-spin text-blue-500" />
          {view === "fetching" ? "Fetching pull request…" : "Running parallel review agents…"}
        </div>
        <button
          onClick={onCancel}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-red-600 px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
        >
          <X size={14} />
          Cancel
        </button>
      </div>

      {/* Agent rows */}
      {agents.length > 0 && (
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 overflow-hidden divide-y divide-gray-100 dark:divide-gray-800">
          {agents.map((agent) => (
            <div
              key={agent.language}
              className="flex items-center gap-3 px-4 py-2.5 text-sm bg-white dark:bg-gray-900"
              style={{ opacity: agent.status === "error" ? 0.6 : 1 }}
            >
              <StatusIcon status={agent.status} />
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ background: LANGUAGE_COLORS[agent.language] ?? "#888" }}
              />
              <span className="flex-1 font-medium">{agent.label}</span>
              <span className="text-gray-400 text-xs">{agent.fileCount} file{agent.fileCount !== 1 ? "s" : ""}</span>
              {agent.findingCount !== undefined && (
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${
                  agent.findingCount > 0
                    ? "bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400"
                    : "bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400"
                }`}>
                  {agent.findingCount} finding{agent.findingCount !== 1 ? "s" : ""}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Hint */}
      <p className="text-xs text-gray-400 leading-relaxed">
        {view === "reviewing"
          ? "Each language group is reviewed in parallel across all 5 categories. Only changed lines (diff) are analyzed."
          : "Connecting to the repository API…"}
      </p>
    </div>
  );
}
