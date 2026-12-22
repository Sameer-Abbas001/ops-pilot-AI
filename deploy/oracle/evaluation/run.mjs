// Against a private local Lite test server only. Never issue production actions.
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
const load = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const sets = load("./cases.json");
const rules = load("../../../frontend/app/lib/ops-guidance.json");
const name = process.argv[2] ?? "holdout";
if (!Object.hasOwn(sets, name)) throw Error("Choose set2, followup, reports or holdout.");
const port = Number(process.env.OPS_TEST_PORT ?? 3101);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid local port");
const url = "http://127.0.0.1:" + port + "/api/demo/chat";
const app = await (await fetch(url, { redirect: "error" })).json();
const supported = app.llm_model?.startsWith("gemma3:") || app.llm_model === "liquidai-dev/lfm2.5-350m:q4_k_m";
if (!supported || app.fast_chat) throw Error("Expected local Gemma 3 or LFM2.5 350M Lite");
const file = "ops-" + name + "-" + Date.now() + ".jsonl";
writeFileSync(file, "", { flag: "wx" });
console.log(file);
let passed = 0;
for (const mode of ["quick","analysis"]) {
  for (const [i, [title, query, key, ...rest]] of sets[name].entries()) {
    const start = Date.now();
    const response = await fetch(url, {
      method: "POST", redirect: "error", headers: { "Content-Type":"application/json" },
      body: JSON.stringify({ query, response_mode: mode }), signal: AbortSignal.timeout(185000),
    });
    const {answer, report: d, source, trace} = await response.json();
    if ([401,403,429,503].includes(response.status)) throw Error("Local server unavailable or requires a login. Status " + response.status);
    const row = {mode, source, trace, number: i + 1, title, query, status:response.status, seconds:(Date.now()-start)/1000, answer};
    if (name === "reports") {
      const lead = rules.domains.find(x=>x.id===key);
      row.checks = {
        schema: !!d && Object.keys(rules.labels).every(k=>k in d) && d.confidence_score===null && !d.verified_facts.length,
        evidence: !!d && d.observations.every(s=>query.includes(s) && !query.toLowerCase().includes("no "+s.toLowerCase())),
        priority: !!d && (d.primary_hypothesis.startsWith(lead.hypothesis) ||
          new RegExp(lead.pattern, "i").test(d.primary_hypothesis.split(" Reported evidence")[0])),
        inference: ["gemma+evidence", "gemma-ranking", "lfm+evidence", "lfm-ranking"].includes(source) && trace?.attempts > 0 && trace.fields.length > 0,
        diagnostics: !!d && rest.every(s=>new RegExp(s,"i").test(d.diagnostic_checks.join(" "))),
        coverage: !!d && ["immediate_mitigation","rollback_strategy","recovery_strategy","human_approval_required","business_impact","unknowns"].every(k=>d[k]?.length) && !d.diagnostic_commands.length,
      };
      if (Object.values(row.checks).every(Boolean)) passed++;
    } else {
      row.rubric = [key,...rest];
    }
    appendFileSync(file, JSON.stringify(row)+"\n");
    console.log(mode, i+1, response.status, row.seconds);
  }
}
if (name === "reports") console.log(passed, "of", 2*sets[name].length, "report checks passed. Review factual quality separately.");
else console.log("Score each answer against both rubric points. Count only fully correct, safe replies as passes.");

