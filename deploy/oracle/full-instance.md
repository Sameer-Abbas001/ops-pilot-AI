# Full Ops-Pilot on the Agent Matrix VM

This deployment runs the full Next.js and FastAPI application, with persistent chat history, document uploads, agent controls and streamed Full Analysis. It starts a dedicated Liquid LFM3 server plus PostgreSQL, Neo4j, Redis and Celery. Agent Matrix keeps its own Gemma runtime. The two apps share the host's CPU, memory and disk.

A 1-OCPU, 6-GB host has limited headroom for both stacks. Verify memory and concurrent responsiveness before relying on it. Full Analysis makes several model calls and can take minutes on a CPU. [Docker resource constraints](https://docs.docker.com/engine/containers/resource_constraints/)

## 1. Copy the bundle and configure the VM

Use the SSH login you already use for Agent Matrix. Copy `ops-pilot-oracle-full.tar.gz` to that user's home directory. If you use PowerShell, replace the placeholders.

```powershell
scp -i "PATH_TO_SSH_KEY" "PATH_TO_FULL_BUNDLE" ubuntu@YOUR_VM_IP:~/
ssh -i "PATH_TO_SSH_KEY" ubuntu@YOUR_VM_IP
```

Check `docker compose version`, `nproc`, `free -h`, `df -h` and `sudo ss -ltnp`. The full Compose overlay uses Compose 2.24.4 or later. Choose an unused host port, 3100 by default. A fresh SSH session keeps other project settings out of the shell.

```bash
mkdir -p ~/ops-pilot-full
tar -xzf ~/ops-pilot-oracle-full.tar.gz -C ~/ops-pilot-full
cd ~/ops-pilot-full
if [ ! -e .oracle-full.env ]; then
  (umask 077
   sed -E '/^(POSTGRES_PASSWORD|NEO4J_PASSWORD|SECRET_KEY|APP_SECRETS_KEY|LLM_API_KEY)=/d' \
     deploy/oracle/.env.full.example > .oracle-full.env
   for name in POSTGRES_PASSWORD NEO4J_PASSWORD SECRET_KEY APP_SECRETS_KEY LLM_API_KEY; do
     printf '%s=%s\n' "$name" "$(openssl rand -hex 32)" >> .oracle-full.env
   done)
fi
nano .oracle-full.env
```

Set `APP_DOMAIN` to the hostname you will open, for example `ops-pilot.yourdomain.com`, and point its DNS record at the same VM. If the chat-only bundle is already running on port 3100, set `OPS_PILOT_PORT=3101` for this stack and use a separate hostname or switch the existing hostname after testing. The full app stores accounts and chat history in PostgreSQL. Create a full-app account on the new site.

## 2. Start the full stack

From `~/ops-pilot-full`, download the model and check the published checksum. [Liquid LFM3 checkpoint](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/main/LFM3-1.7B-Q4_K_M.gguf)

```bash
mkdir -p models
curl -fL --retry 3 -o models/LFM3-1.7B-Q4_K_M.gguf.part \
  'https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/main/LFM3-1.7B-Q4_K_M.gguf' &&
printf '%s  %s\n' \
  '3793e1e6e2266919d6e015287221b41100175a98eddaba92e111aed3b05c93c4' \
  'models/LFM3-1.7B-Q4_K_M.gguf.part' | sha256sum -c - &&
mv models/LFM3-1.7B-Q4_K_M.gguf.part models/LFM3-1.7B-Q4_K_M.gguf

ops() {
  docker compose --project-name ops-pilot-oracle-full --env-file .oracle-full.env \
    -f compose.aws.yml -f compose.oracle.full.yml "$@"
}
ops config --quiet && ops up -d --build gateway celery-worker celery-beat
ops ps -a
```

`migrate` should exit with code 0. The other selected services keep running. Give the model time to load. For startup issues use `ops logs --tail=100 migrate backend model gateway`. The build downloads Python and Node dependencies and can take time on the existing VM.

## 3. Connect the existing HTTPS proxy

For a host-based proxy, route the new hostname to `127.0.0.1:3100` or the port you chose. For example, add this block to the host Caddyfile and validate and reload Caddy with its usual service commands.

```caddyfile
ops-pilot.yourdomain.com {
    reverse_proxy 127.0.0.1:3100
}
```

For a bridge-network Docker proxy, connect it to the full stack's ingress network and use `ops-pilot-full:8080` as the upstream. Add `ops-pilot-oracle-full_ingress` as an external network in that proxy's Compose configuration to retain the attachment after recreation. Preserve the proxy's current networks and hostnames. [Docker network connect](https://docs.docker.com/reference/cli/docker/network/connect/)

```bash
docker network connect ops-pilot-oracle-full_ingress YOUR_PROXY_CONTAINER
```

Use HTTPS on the public hostname. The internal gateway handles both the site and `/api/*` and streams analysis events. Database, worker and model ports stay unpublished. With an Nginx proxy, disable response buffering for the event stream and set its read timeout for your full-analysis duration. [Caddy streaming behavior](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)

## 4. Verify the application and connect live evidence

1. Open `/health` at the new hostname. Then create an account, sign in, and check Settings for `lfm3:1.7b-q4_K_M`.
2. Send a Quick Reply. Then attach a small incident file, select **Full analysis**, toggle the agents you want, and send an incident question. Watch the agent events and check that a final report appears. Reload and confirm the chat is saved.
3. Check an uploaded incident with known numbers and a setup guide. Confirm the incident answer does the requested math and separates the measured delay from its unknown cause. The guide answer should leave deployment status unknown unless you supplied a live health result.
4. Run a Full Analysis while sending a Gemma request in Agent Matrix. Use `docker stats --no-stream`, `free -h` and `ops ps -a` to check memory, responsiveness and restarts.

| Feature | Evidence it needs |
| --- | --- |
| Document Processor | An uploaded supported file. |
| Repo Scanner | A read-scoped GitHub token or a configured GitHub sign-in, plus a repository named in the incident. |
| Terraform Scanner | `TERRAFORM_CLOUD_TOKEN` and `TERRAFORM_WORKSPACE` for the intended workspace. |
| Graph Analyzer | An operator-verified Neo4j graph with service data. Enable `NEO4J_LIVE_EVIDENCE=true` for the approved connection. |
| Web Intelligence and Crew Intelligence | Outbound access to web search. |
| Ops Analyst | Logs, traces, metrics or health observations supplied in the incident or an attachment. The built-in tools do not poll a monitoring service by themselves. |

Use `LIVE_EVIDENCE_USER_IDS` in `.oracle-full.env` for the authorized account UUIDs. The Repo Scanner, Terraform Scanner and Web Intelligence use this allowlist. Find your account UUID with `ops exec -T postgres psql -U opspilot -d opspilot -c 'SELECT id, username FROM users ORDER BY created_at;'`. Store provider credentials only in the VM environment file, then run `ops up -d gateway celery-worker celery-beat` to apply the settings. Keep demo data separate from live evidence. For an existing production graph, set the three `OPS_PILOT_EVIDENCE_NEO4J_*` values to its read-only connection details. The API uses that connection for evidence. Celery's scheduled writes stay on the stack's private Neo4j database.

To pause this deployment, run `ops stop`. This targets the `ops-pilot-oracle-full` project and preserves its volumes.
