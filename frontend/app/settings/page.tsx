"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  Save,
  Github,
  Cpu,
  CheckCircle,
  AlertCircle,
  Eye,
  EyeOff,
  Wrench,
} from "lucide-react";
import NavBar from "../components/NavBar";
import PageFooter from "../components/PageFooter";
import { getRuntimeSettings, type RuntimeSettings } from "../lib/apis";

interface TerraformConfig {
  terraform_token: string;
  terraform_workspace: string;
}

interface GitHubConfig {
  github_token: string;
  github_repo: string;
}

type SaveStatus = "idle" | "saving" | "saved" | "error";

// ── Storage helpers (localStorage, safe) ──────────────────────────────────

function loadGitHubConfig(): GitHubConfig {
  if (typeof window === "undefined") return defaultGitHub();
  try {
    const raw = localStorage.getItem("ops_pilot_github_config");
    return raw ? { ...defaultGitHub(), ...JSON.parse(raw) } : defaultGitHub();
  } catch {
    return defaultGitHub();
  }
}

function loadTerraformConfig(): TerraformConfig {
  if (typeof window === "undefined") return defaultTerraform();
  try {
    const raw = localStorage.getItem("ops_pilot_terraform_config");
    return raw
      ? { ...defaultTerraform(), ...JSON.parse(raw) }
      : defaultTerraform();
  } catch {
    return defaultTerraform();
  }
}

function defaultGitHub(): GitHubConfig {
  return { github_token: "", github_repo: "" };
}

function defaultTerraform(): TerraformConfig {
  return { terraform_token: "", terraform_workspace: "" };
}

function FieldLabel({
  label,
  required,
  optional,
}: {
  label: string;
  required?: boolean;
  optional?: boolean;
}) {
  return (
    <label className="block text-xs font-mono text-chrome-dim mb-1.5">
      {label}
      {required && <span className="text-ember ml-1">*</span>}
      {optional && (
        <span className="text-chrome-dim ml-1 opacity-50">(optional)</span>
      )}
    </label>
  );
}

function Input({
  value,
  onChange,
  placeholder,
  type = "text",
  disabled,
}: {
  value: string | number;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <input
      type={type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      disabled={disabled}
      className="w-full bg-surface-2 border border-border-1 rounded px-3 py-2 text-xs font-mono text-chrome placeholder:text-chrome-dim/50 focus:outline-none focus:border-plasma transition-colors disabled:opacity-40"
    />
  );
}

function SecretInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full bg-surface-2 border border-border-1 rounded px-3 py-2 pr-9 text-xs font-mono text-chrome placeholder:text-chrome-dim/50 focus:outline-none focus:border-plasma transition-colors"
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-chrome-dim hover:text-plasma transition-colors"
      >
        {show ? <EyeOff size={13} /> : <Eye size={13} />}
      </button>
    </div>
  );
}

export default function SettingsPage() {
  const [runtime, setRuntime] = useState<RuntimeSettings | null>(null);
  const [runtimeError, setRuntimeError] = useState(false);
  const [github, setGitHub] = useState<GitHubConfig>(defaultGitHub());
  const [terraform, setTerraform] =
    useState<TerraformConfig>(defaultTerraform());
  const [githubStatus, setGithubStatus] = useState<SaveStatus>("idle");
  const [terraformStatus, setTerraformStatus] = useState<SaveStatus>("idle");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    getRuntimeSettings().then(setRuntime).catch(() => setRuntimeError(true));
    setGitHub(loadGitHubConfig());
    setTerraform(loadTerraformConfig());
    setMounted(true);
  }, []);

  function updateGitHub<K extends keyof GitHubConfig>(
    key: K,
    value: GitHubConfig[K],
  ) {
    setGitHub((prev) => ({ ...prev, [key]: value }));
  }

  function updateTerraform<K extends keyof TerraformConfig>(
    key: K,
    value: TerraformConfig[K],
  ) {
    setTerraform((prev) => ({ ...prev, [key]: value }));
  }

  async function saveGitHubConfig() {
    setGithubStatus("saving");
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"}/api/v1/settings/github`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(github),
        },
      );
      if (!response.ok) throw new Error("Could not save integration settings");
      localStorage.setItem("ops_pilot_github_config", JSON.stringify(github));
      setGithubStatus("saved");
      setTimeout(() => setGithubStatus("idle"), 3000);
    } catch {
      setGithubStatus("error");
      setTimeout(() => setGithubStatus("idle"), 3000);
    }
  }

  async function saveTerraformConfig() {
    setTerraformStatus("saving");
    try {
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"}/api/v1/settings/terraform`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(terraform),
        },
      );
      if (!response.ok) throw new Error("Could not save integration settings");
      localStorage.setItem("ops_pilot_terraform_config", JSON.stringify(terraform));
      setTerraformStatus("saved");
      setTimeout(() => setTerraformStatus("idle"), 3000);
    } catch {
      setTerraformStatus("error");
      setTimeout(() => setTerraformStatus("idle"), 3000);
    }
  }

  function SaveButton({
    status,
    onClick,
  }: {
    status: SaveStatus;
    onClick: () => void;
  }) {
    return (
      <button
        onClick={onClick}
        disabled={status === "saving"}
        className="flex items-center gap-2 px-4 py-2 bg-plasma text-void font-mono font-semibold text-xs rounded hover:bg-plasma-dim transition-colors disabled:opacity-60"
      >
        {status === "saving" && <span className="animate-spin">⟳</span>}
        {status === "saved" && <CheckCircle size={13} />}
        {status === "error" && <AlertCircle size={13} />}
        {status === "idle" && <Save size={13} />}
        {status === "saving"
          ? "Saving…"
          : status === "saved"
            ? "Saved!"
            : status === "error"
              ? "Error"
              : "Save"}
      </button>
    );
  }

  if (!mounted) return null;

  return (
    <div className="min-h-screen bg-void">
      <NavBar variant="inner" />

      <div className="max-w-4xl mx-auto px-6 pt-24 pb-16">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
        >
          <h1 className="font-display text-2xl font-bold text-chrome mb-1">
            Settings
          </h1>
          <p className="text-chrome-dim text-xs font-mono mb-10">
            View the active Ollama model and integration settings.
          </p>

          <div className="space-y-8">
            <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
              <h2 className="flex items-center gap-3 font-display font-semibold text-chrome text-sm">
                <Cpu size={16} className="text-plasma" />
                Ollama
              </h2>
              <p className="text-chrome-dim text-xs font-mono mt-2">
                The server administrator configures the model for all agents.
              </p>
              <div className="text-chrome text-sm font-mono mt-4" aria-live="polite">
                {runtimeError
                  ? "Could not load the active model."
                  : runtime
                    ? `Active model — ${runtime.llm_model}`
                    : "Loading model…"}
              </div>
            </section>

            {runtime && !runtime.runtime_integration_settings && (
              <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
                <h2 className="font-display font-semibold text-chrome text-sm">Integrations</h2>
                <p className="text-chrome-dim text-xs font-mono mt-2">
                  GitHub and Terraform credentials are managed by the server administrator.
                </p>
                <ul className="text-chrome text-xs font-mono mt-4 space-y-2">
                  <li>GitHub token — {runtime.github_token_set ? "Configured" : "Unset"}</li>
                  <li>Terraform token — {runtime.terraform_token_set ? "Configured" : "Unset"}</li>
                </ul>
              </section>
            )}

            {runtime?.runtime_integration_settings && (
              <>
                {/* ── GitHub Integration ── */}
                <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
                  <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                      <Github size={16} className="text-plasma" />
                      <div>
                        <h2 className="font-display font-semibold text-chrome text-sm">
                          GitHub Integration
                        </h2>
                        <p className="text-chrome-dim text-xs font-mono mt-0.5">
                          Enable the repo-scouter agent to correlate incidents with
                          commits and PRs
                        </p>
                      </div>
                    </div>
                    <SaveButton status={githubStatus} onClick={saveGitHubConfig} />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Token */}
                    <div>
                      <FieldLabel label="Personal Access Token" optional />
                      <SecretInput
                        value={github.github_token}
                        onChange={(v) => updateGitHub("github_token", v)}
                        placeholder="ghp_..."
                      />
                      <p className="text-chrome-dim text-xs font-mono mt-1 opacity-60">
                        Requires: repo, read:org, read:user scopes
                      </p>
                    </div>

                    {/* Repo */}
                    <div>
                      <FieldLabel label="Default Repository" optional />
                      <Input
                        value={github.github_repo}
                        onChange={(v) => updateGitHub("github_repo", v)}
                        placeholder="owner/repo-name"
                      />
                      <p className="text-chrome-dim text-xs font-mono mt-1 opacity-60">
                        Used by repo-scouter for deployment correlation
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 p-3 bg-surface-2 border border-border-1 rounded text-xs font-mono text-chrome-dim">
                    <p className="text-plasma mb-1">How GitHub MCP works:</p>
                    <p>
                      The backend uses <code>mcp-server-github</code> via the MCP
                      stdio transport. The token set here is forwarded as{" "}
                      <code>GITHUB_TOKEN</code> to the MCP server process. The
                      repo-scouter agent uses it to fetch recent commits, PRs, and
                      releases for deployment correlation.
                    </p>
                  </div>
                </section>

                {/* ── Terraform Integration ── */}
                <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
                  <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-3">
                      <Wrench size={16} className="text-plasma" />
                      <div>
                        <h2 className="font-display font-semibold text-chrome text-sm">
                          Terraform Integration
                        </h2>
                        <p className="text-chrome-dim text-xs font-mono mt-0.5">
                          Enable Terraform Scanner to inspect workspaces, state,
                          drift, and IaC changes
                        </p>
                      </div>
                    </div>
                    <SaveButton
                      status={terraformStatus}
                      onClick={saveTerraformConfig}
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <FieldLabel label="Terraform Cloud Token" optional />
                      <SecretInput
                        value={terraform.terraform_token}
                        onChange={(v) => updateTerraform("terraform_token", v)}
                        placeholder="Terraform Cloud token"
                      />
                      <p className="text-chrome-dim text-xs font-mono mt-1 opacity-60">
                        Used as TERRAFORM_CLOUD_TOKEN and TF_TOKEN_app_terraform_io.
                      </p>
                    </div>

                    <div>
                      <FieldLabel label="Workspace" optional />
                      <Input
                        value={terraform.terraform_workspace}
                        onChange={(v) => updateTerraform("terraform_workspace", v)}
                        placeholder="prod-us"
                      />
                      <p className="text-chrome-dim text-xs font-mono mt-1 opacity-60">
                        Used by Terraform Scanner when requesting IaC context.
                      </p>
                    </div>
                  </div>
                </section>
              </>
            )}
          </div>
        </motion.div>
      </div>
      <PageFooter />
    </div>
  );
}
