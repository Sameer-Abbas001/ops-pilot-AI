"use client";

import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Cpu } from "lucide-react";
import NavBar from "../components/NavBar";
import PageFooter from "../components/PageFooter";
import { getRuntimeSettings, type RuntimeSettings } from "../lib/apis";

export default function SettingsPage() {
  const [runtime, setRuntime] = useState<RuntimeSettings | null>(null);
  const [runtimeError, setRuntimeError] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    getRuntimeSettings().then(setRuntime).catch(() => setRuntimeError(true));
    setMounted(true);
  }, []);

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
            View the active AI model and integration settings.
          </p>

          <div className="space-y-8">
            <section className="bg-surface-1 border border-border-1 rounded-xl p-6">
              <h2 className="flex items-center gap-3 font-display font-semibold text-chrome text-sm">
                <Cpu size={16} className="text-plasma" />
                AI model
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
              {runtime && (
                <p className="text-chrome-dim text-xs font-mono mt-2">
                  Runtime — {runtime.llm_provider === "ollama" ? "Ollama" : "llama.cpp"}
                </p>
              )}
              {runtime?.llm_quick_model && runtime.llm_quick_model !== runtime.llm_model && (
                <p className="text-chrome-dim text-xs font-mono mt-2">
                  Quick reply model — {runtime.llm_quick_model}
                </p>
              )}
            </section>

            <div id="integrations" className="scroll-mt-24" />
            {runtime && (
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

          </div>
        </motion.div>
      </div>
      <PageFooter />
    </div>
  );
}
