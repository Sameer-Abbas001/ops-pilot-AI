# Ops-Pilot on the existing AgentMatrix Oracle VM

Use one of the two packages. Both connect to AgentMatrix's private Ollama service at `http://ollama:11434` and use `gemma3:270m`. Neither starts a new model server, pulls weights, changes the existing model or publishes a host port. The apps share compute and the inference queue. They do not share accounts, uploads, prompts or chat history. Project-specific behavior comes from prompts, validation and incident rules. No weights were trained.

| Package | What runs | What to expect |
| --- | --- | --- |
| **full** | Web, API, PostgreSQL, Neo4j, Redis, Celery worker and scheduler | Choose this for saved history, document uploads, Full Analysis, graph and optional connectors. Higher memory and disk use. The 1 CPU / 6 GB VM needs a load test. |
| **lite** | One Next.js service with SQLite accounts | Smallest install. Includes the website, registration, login, Quick Reply, Analysis and numbered text/Markdown question lists. Chat clears on reload. Contact opens the visitor's email app. No full pipeline, database history, office/PDF uploads or external integrations. |

The packages are source archives. Docker downloads dependencies and builds images on the server. Build one package at a time. The two modes have separate account stores and do not migrate data from earlier deployments.

### Shared machines with 1 GB of RAM

Use **Lite** only for a measured trial. The app uses the existing private Ollama service and requests `gemma3:270m`. Limit the model server to one loaded model and one generation at a time if both applications can tolerate queuing. The app requests a 2,048-token context and one CPU thread for this model. Its 352 MiB container limit excludes Ollama, AgentMatrix and the OS. Sign-in uses temporary memory for password hashing.

Build the web image on a separate machine matching the target architecture. The `start` action below builds locally on the host, which can exhaust a small VM. For a prebuilt image, after init and check, use the following from the source root on a build machine with Docker.

```sh
docker build --platform linux/amd64 --build-arg NEXT_PUBLIC_CHAT_ONLY=true -t ops-pilot-gemma-lite-app -f deploy/oracle/frontend.Dockerfile frontend
docker save ops-pilot-gemma-lite-app | gzip > ops-pilot-lite-image.tar.gz
```

Transfer the archive privately to the x86-64 VM. In the initialized Lite folder run these commands instead of the build step.

```sh
sudo docker load -i ops-pilot-lite-image.tar.gz
sudo docker compose -p ops-pilot-gemma-lite --env-file .gemma-lite.env -f compose.gemma.yml up -d --no-build --wait
sudo sh deploy/oracle/gemma.sh lite verify
```

Before publishing, check memory, swap activity, sign-in and both applications under concurrent requests. Stop Lite with `sudo sh deploy/oracle/gemma.sh lite stop` if AgentMatrix slows down, available memory runs low or either service restarts. A 1 GB server may still be too small.

## 1. Upload one package

Point a new Ops-Pilot hostname at the same public IP. Keep the existing AgentMatrix hostname unchanged. From PowerShell in the folder with the archive, replace the key path, SSH user and VM address. Use the SSH login that already works for AgentMatrix.

```powershell
scp -i "PATH_TO_VM_KEY" .\ops-pilot-gemma-full.tar.gz ubuntu@VM_IP:~/
ssh -i "PATH_TO_VM_KEY" ubuntu@VM_IP
```

## 2. Check and start

Use Docker Compose v2.39.4 or a compatible recent version. The full overlay uses `!override`. This assumes the original AgentMatrix Compose services named `agentmatrix`, `ollama` and `caddy` share one Docker network. Use a fresh folder on first install. Replace the example hostname below. For Lite, replace `full` with `lite` in the upload filename and the mode variable.

```sh
mode=full
mkdir -p "$HOME/ops-pilot-gemma-$mode"
cd "$HOME/ops-pilot-gemma-$mode"
tar -xzf "$HOME/ops-pilot-gemma-$mode.tar.gz"
sudo docker compose version
sudo sh deploy/oracle/gemma.sh "$mode" init ops-pilot.example.com
sudo sh deploy/oracle/gemma.sh "$mode" check
```

The check verifies the existing model and prints the network, host memory, disk and service list. Stop if Gemma, Caddy or the AgentMatrix API is missing. Review free space and memory before the build. Do not run the old Liquid or AWS startup commands alongside this setup.

For Full, `sudo nano .gemma-full.env` lets you add optional settings. Preserve the generated database passwords and application keys. Use `CONTACT_SMTP_HOST`, `CONTACT_SMTP_PORT`, `CONTACT_SMTP_SECURITY`, `CONTACT_SMTP_USERNAME`, `CONTACT_SMTP_PASSWORD`, `CONTACT_EMAIL_FROM` and `CONTACT_EMAIL_TO` for mail. OAuth needs the provider client IDs, secrets and correct callback URLs. GitHub and Terraform require working read-only MCP connectors, scoped `GITHUB_TOKEN`, `TERRAFORM_CLOUD_TOKEN`, `TERRAFORM_WORKSPACE` and authorized account IDs in `LIVE_EVIDENCE_USER_IDS`. Only enable `NEO4J_LIVE_EVIDENCE` with a verified live graph. Service health without a provider remains unavailable. Keep credentials off GitHub.

```sh
sudo sh deploy/oracle/gemma.sh "$mode" start
```

Start builds sequentially and checks app reachability through Caddy's network, the configured model, and a real timed Ollama response. It prints a Caddy block. It does not edit the proxy. Subsequent checks use `verify` instead of `start`. Avoid running both packages at once.

## 3. Add only the new site to the existing Caddyfile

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

## 4. Verify before sharing

1. Open your new HTTPS site. Register, sign out, sign back in, and confirm Settings shows Ollama and `gemma3:270m`.
2. Try both examples, then ask a new question that requires generation. Test both modes. A playbook hit does not measure Gemma speed.
3. Download `/sample-incident-questions.txt` from your new hostname and upload it in Chat. Check the certificate, memory limit and DNS comparisons. For Full, reload a saved conversation, test a small PDF and Full Analysis, then exercise each configured integration. The shared profile limits converted documents to 4,000 characters. Use shorter extracts for dense logs and code. Small models can miss information or fail a complex structured task. Verify important conclusions against the original evidence.
4. While Ops-Pilot is busy, ask AgentMatrix a question. Check response times, restarts, free memory and swap. Queued requests can be slow or return busy. Repeat the check with realistic concurrent traffic.

```sh
cd "$HOME/ops-pilot-gemma-$mode"
sudo sh deploy/oracle/gemma.sh "$mode" verify
sudo docker stats --no-stream
free -h
sudo docker ps -a --filter "label=com.docker.compose.project=ops-pilot-gemma-$mode"
```

If the VM struggles, remove the new Caddy block and repeat validation and reload. Then run `sudo sh deploy/oracle/gemma.sh "$mode" stop` from the Ops-Pilot folder. This preserves its volumes and leaves AgentMatrix running. Keep the environment file with the corresponding data backups. To switch modes, use a separate directory and update the new site's proxy block.

Reference guides for [Ollama chat](https://docs.ollama.com/api/chat), [Next.js standalone output](https://nextjs.org/docs/15/app/api-reference/config/next-config-js/output) and [Compose networking](https://docs.docker.com/compose/how-tos/networking/).
