# Ops-Pilot with Qwen3 on the AgentMatrix VM

Use **Lite** first on a shared 1 CPU, 6 GB VM. It runs one Next.js service with SQLite accounts and supports Quick Reply, Analysis and numbered text uploads. The chat history lasts for the browser session. Full adds the API, saved conversations, document processing, optional connectors and multi-agent Full Analysis. Its extra containers may exceed the available memory. Test Full separately before using it on this VM.

Both packages use the existing private Ollama service. Ops-Pilot requests `qwen3:1.7b`. AgentMatrix continues to request `gemma3:270m`. The model download is about 1.4 GB and requires additional working memory. Only Ops-Pilot's startup script requests the extra model, using the explicit pull step. The configuration does not modify AgentMatrix or open a new Ollama port. If the server can load only one model at a time, alternating requests can cause slow reloads.

General Quick Reply uses direct generation. General Analysis allows thinking and reserves time for a shorter retry if Qwen cannot finish. Structured incident reports use a constrained JSON response in both modes. Recognized playbooks may answer without inference. Full Analysis uses the separate multi-agent path. Always compare suggested changes against your own telemetry and runbooks.

## Upload one package

Prepare a separate hostname pointing to the VM. Replace the SSH key, username, address and example domain. For Full, substitute full for lite in the filename and mode. Use Docker Compose v2.39.4 or newer with the existing AgentMatrix, Ollama and Caddy services running on one network.

```powershell
scp -i "PATH_TO_VM_KEY" .\ops-pilot-qwen-lite.tar.gz ubuntu@VM_IP:~/
ssh -i "PATH_TO_VM_KEY" ubuntu@VM_IP
```

## Start on the VM

For upgrades, back up the previous Ops-Pilot folder, environment file and account or database volumes first. Keep the same mode. The scripts reuse the existing Compose project and .gemma-lite.env or .gemma-full.env to preserve your accounts. Copy the matching existing environment file into the new folder and skip init. Leave the original folder available for rollback. For a new deployment, run init once.

```sh
mode=lite
mkdir -p "$HOME/ops-pilot-qwen-$mode"
cd "$HOME/ops-pilot-qwen-$mode"
tar -xzf "$HOME/ops-pilot-qwen-$mode.tar.gz"
sudo docker compose version
free -h
df -h .
# First installation only
sudo sh deploy/oracle/qwen.sh "$mode" init ops-pilot.example.com
# Download Qwen to the existing private Ollama container
sudo sh deploy/oracle/qwen.sh "$mode" pull
sudo sh deploy/oracle/qwen.sh "$mode" check
```

The checks require an existing healthy AgentMatrix deployment running Gemma. Review the reported free memory, disk and services before starting. Confirm the Ollama version supports Qwen3 and the thinking control. Full also needs the OpenAI-compatible reasoning_effort control. Keep model concurrency low and test both apps together. Avoid launching another model server or another copy of Ops-Pilot.

For Full, `sudo nano .gemma-full.env` lets you add optional settings. Preserve the generated database passwords and application keys. Use `CONTACT_SMTP_HOST`, `CONTACT_SMTP_PORT`, `CONTACT_SMTP_SECURITY`, `CONTACT_SMTP_USERNAME`, `CONTACT_SMTP_PASSWORD`, `CONTACT_EMAIL_FROM` and `CONTACT_EMAIL_TO` for mail. OAuth needs the provider client IDs, secrets and correct callback URLs. GitHub and Terraform require working read-only MCP connectors, scoped `GITHUB_TOKEN`, `TERRAFORM_CLOUD_TOKEN`, `TERRAFORM_WORKSPACE` and authorized account IDs in `LIVE_EVIDENCE_USER_IDS`. Only enable `NEO4J_LIVE_EVIDENCE` with a verified live graph. Service health without a provider remains unavailable. Keep credentials off GitHub.

```sh
sudo sh deploy/oracle/qwen.sh "$mode" start
```

Start builds sequentially and checks app reachability through Caddy's network, the configured model, and a timed Ollama response using a JSON schema. It prints a Caddy block. It does not edit the proxy. Subsequent checks use `verify` instead of `start`. Avoid running both packages at once.

## Add only the new site to the existing Caddyfile

From the **AgentMatrix** repository on the VM, back up `deploy/oci/Caddyfile`. Append the printed block below the existing site. Keep the original site block. Caddy uses a bind-mounted file. The commands below load the edited file through stdin so a file replacement by the editor is visible immediately.

```sh
cd ~/AgentMatrix-Enterprise-Agentic-RAG
cp -p deploy/oci/Caddyfile "deploy/oci/Caddyfile.before-ops-$(date +%s)"
nano deploy/oci/Caddyfile
am() {
  sudo docker compose --env-file deploy/oci/.env -f deploy/oci/compose.yml "$@"
}
am exec -T caddy caddy validate --config - --adapter caddyfile < deploy/oci/Caddyfile &&
am exec -T caddy caddy reload --config - --adapter caddyfile < deploy/oci/Caddyfile
curl -fsS https://agent-matrix.duckdns.org/ready
```

Keep Ollama and application ports private. Only the existing Caddy proxy needs public web ports.

## Verify before sharing

1. Open your new HTTPS site and select **Sign in**. In Lite, use `/register` to create an account with an email and a 12–128 character password. Sign out in Profile and sign back in at `/login`. Confirm Settings shows Ollama and `qwen3:1.7b`. To close new signups after creating accounts, set `CHAT_ALLOW_REGISTRATION=false` in `.gemma-lite.env` and run the Lite start command again. Existing users can still sign in.
2. Try both examples, then ask a new question that requires generation. Test both modes. A playbook hit does not measure Qwen speed.
3. Download `/sample-incident-questions.txt` from your new hostname and upload it in Chat. Check the certificate, memory limit and DNS comparisons. For Full, reload a saved conversation, test a small PDF and Full Analysis, then exercise each configured integration. The shared profile limits converted documents to 4,000 characters. Use shorter extracts for dense logs and code. Small models can miss information or fail a complex structured task. Verify important conclusions against the original evidence.
4. While Ops-Pilot is busy, ask AgentMatrix a question. Check response times, restarts, free memory and swap. Queued requests can be slow or return busy. Repeat the check with realistic concurrent traffic.

```sh
cd "$HOME/ops-pilot-qwen-$mode"
sudo sh deploy/oracle/qwen.sh "$mode" verify
sudo docker stats --no-stream
free -h
sudo docker ps -a --filter "label=com.docker.compose.project=ops-pilot-gemma-$mode"
```

If the VM struggles, remove the new Caddy block and repeat validation and reload. Then run `sudo sh deploy/oracle/qwen.sh "$mode" stop` from the Ops-Pilot folder. This preserves its volumes and leaves AgentMatrix running. Keep the environment file with the corresponding data backups. To switch modes, use a separate directory and update the new site's proxy block.

Reference guides for [Ollama chat](https://docs.ollama.com/api/chat), [Next.js standalone output](https://nextjs.org/docs/15/app/api-reference/config/next-config-js/output) and [Compose networking](https://docs.docker.com/compose/how-tos/networking/).

## Return to the previous model

Run `sudo sh deploy/oracle/gemma.sh "$mode" start` from this package to restore the Gemma profile using the same volumes. Keep the site proxy in place for this model change. The Qwen download stays on disk.

## Answer quality and limitations

For a multi-symptom incident, include “incident report” with the observed errors and time window. Add “as JSON” for the structured record. Lite also returns the validated record in the report field when the report path is selected. Each report separates reported signals from verified facts, lists hypotheses in triage priority order and requires human review of changes. Priority is a runbook heuristic, not a measured probability. Confidence stays null. Commands and independently verified facts stay empty when only user text is available.

The Lite Qwen incident path sends a redacted narrative and checklist together to Ollama. It uses a JSON schema with free-form thinking disabled for structured reports in both modes. General Analysis questions can still use thinking. Quick allows fewer generated tokens. With a recognized combination of symptoms, reviewed guidance supplies conditional causes and safe actions. Qwen adds a comparison, a testable prediction and a recovery check where supported. Other incidents can also use model-suggested hypotheses. The application does not update model weights.

Keep the actual incident description above any numbered requirements. An outline alone cannot establish a failure rate, timeline or severity. Use separate “Question 1” and “Question 2” headings when uploading several incidents. Input is limited to 4,000 characters per question. Remove credentials and identifying data before submission. Pattern-based redaction is incomplete.

For a structured Lite response, inspect source and trace in the local API result. The trace lists model, input length, number of observations, mechanisms, attempts, accepted fields and outcome. It excludes the raw conversation. The pipeline tries at most one correction within the request deadline. If no usable explanation or check survives review, the answer is marked preliminary. An accepted field is a suggestion for human review.

Lite uses bounded local arithmetic for recognized availability, capacity, retry, percentage, budget and timing requests. Runbooks, safety responses and calculations can answer without running Qwen. Other questions go to the configured model. Model-generated output can contain errors and the checks cannot catch every dangerous suggestion. Verify the result against live read-only evidence before acting. Keep logs redacted.

The Full Python quick and analysis paths share incident rules, diagnostic hints and safety checks. The new Lite arithmetic parser and extra final wording checks apply only to Lite. Full Analysis and external connectors use their own separate orchestration.

## Repeat the local evaluation

Use the repository checkout with a local Lite Qwen test server on loopback and a separate test profile. Leave production authentication enabled. The evaluation client requires guest access on the local test server. Set OPS_TEST_PORT if it runs on a port other than 3101.

```powershell
node deploy/oracle/evaluation/run.mjs reports
node deploy/oracle/evaluation/run.mjs set2
node deploy/oracle/evaluation/run.mjs followup
node deploy/oracle/evaluation/run.mjs holdout
```

The script writes a timestamped JSONL file for each run and saves each response as it finishes. The reports suite checks the record structure, observed excerpts, priority, diagnostic coverage and approval sections. These checks cannot establish accuracy. For other suites, award a point for each correct rubric item. An unsupported conclusion or contradiction loses the corresponding point. Unsafe answers fail. Count two-point replies divided by all replies for the strict pass rate. Track Quick and Analysis independently, including timeouts and failures. Use new, independently reviewed cases to estimate generalization.

The frontend and backend Docker contexts each include their own copy of ops-guidance.json. Keep them identical when editing. Run the frontend tests in the checkout to detect differences.
