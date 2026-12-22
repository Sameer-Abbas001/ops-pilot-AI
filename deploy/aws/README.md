# Deploy Ops-Pilot manually on AWS EC2

This deployment runs the frontend, API, Celery, PostgreSQL, Neo4j, Redis, and Ollama on one Ubuntu EC2 instance. Caddy serves HTTPS, proxies browser API requests and incident streams on the same origin, and restricts access to the operator IPs you configure. Ollama runs the main agents and the CrewAI incident analysis locally on the instance.

## 1. Launch the EC2 instance

In the AWS EC2 console, launch an x86-64 Ubuntu 24.04 LTS instance in a public subnet with an internet gateway. For a CPU trial with the default `gemma3:270m` model, start with 4 vCPUs and 16 GiB of RAM. Full incident runs can take several minutes on a CPU. For a GPU deployment, a `g5.xlarge` is a starting point. Confirm instance availability and pricing in your Region. Use an encrypted gp3 EBS root volume with at least 80 GiB for the images, database volumes, and model files. Require IMDSv2 and use a metadata response hop limit of 1.

Create a security group with these inbound rules. Keep outbound internet access for packages, model downloads, and TLS certificate issuance.

| Protocol and port | Source |
| --- | --- |
| TCP 22 | Your public IP as a `/32` |
| TCP 80 and 443 | `0.0.0.0/0` for public certificate validation. Caddy uses `APP_ALLOWED_CIDRS` to restrict app requests. |

Associate an Elastic IP and point the DNS A record for your app hostname to it. Use a DNS-only record if your DNS provider also offers an HTTP proxy. Connect via SSH.

```bash
ssh -i /path/to/key.pem ubuntu@YOUR_ELASTIC_IP
```

See [EC2 security groups](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-rules-reference.html), [Elastic IP addresses](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/elastic-ip-addresses-eip.html), and [EC2 GPU instance specifications](https://docs.aws.amazon.com/ec2/latest/instancetypes/ac.html).

## 2. Install Docker and configure the app

Install Docker Engine, Buildx, and the Compose plugin using the [Docker instructions for Ubuntu](https://docs.docker.com/engine/install/ubuntu/). Check the installation with `sudo docker compose version`. The optional GPU override requires Compose 2.30 or later.

Put a checkout of the revision containing these deployment files on the instance. Use an SSH deploy key with read access if the repository is private. From the checkout root, create the environment file once.

```bash
install -m 600 deploy/aws/.env.example .aws.env
nano .aws.env
```

Set `APP_DOMAIN` to your DNS hostname, such as `ops.example.com`. Set `APP_ALLOWED_CIDRS` to a space-separated list of operator IPs or CIDRs in quotes, such as `"203.0.113.20/32 198.51.100.12/32"`. Use four separate outputs of `openssl rand -hex 32` for `POSTGRES_PASSWORD`, `NEO4J_PASSWORD`, `SECRET_KEY`, and `APP_SECRETS_KEY`. Keep the file with encrypted backups. PostgreSQL and Neo4j initialize their passwords on fresh volumes. Changing the file later requires rotating the password in the corresponding database too.

`LLM_MODEL` defaults to `gemma3:270m`. Pick a locally runnable Ollama model with structured output and tool support if you override it. `OLLAMA_CONTEXT_LENGTH` defaults to 8192 tokens. The backend and CrewAI share one model and endpoint. Document conversion and PII scrubbing run locally in MarkItDown and Presidio. Optional search, OAuth, and infrastructure integrations use their respective external services. [Ollama model card](https://ollama.com/library/gemma3:270m) · [Ollama configuration](https://docs.ollama.com/faq)

Email and password sign-in works with the base configuration. To enable OAuth, set the relevant client ID and secret and register the exact callback URL with its provider.

| Provider | Callback |
| --- | --- |
| GitHub | `https://YOUR_APP_DOMAIN/auth/callback?provider=github` |
| Google | `https://YOUR_APP_DOMAIN/auth/callback?provider=google` |

GitHub and Terraform credentials are optional and managed on the server. Use credentials scoped to read the repositories or workspaces needed by this deployment.

## 3. Start the stack

For CPU, define this helper in the current shell.

```bash
dca() { sudo docker compose --env-file .aws.env -f compose.aws.yml "$@"; }
```

For NVIDIA GPU, install the appropriate driver and the NVIDIA Container Toolkit on the host. Verify the driver with `nvidia-smi`, then configure the toolkit and replace the helper with the GPU version. [AWS NVIDIA drivers](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/install-nvidia-driver.html) · [Ollama Docker GPU setup](https://docs.ollama.com/docker)

```bash
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
dca() { sudo docker compose --env-file .aws.env -f compose.aws.yml -f compose.aws.gpu.yml "$@"; }
```

Validate and start the stack with the helper you chose. The first build needs outbound access to package registries and Google Fonts. Compose runs the database migrations and downloads the selected model before starting the API. The first model download can take several minutes.

```bash
dca config --quiet
dca run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile
dca up --build -d --wait --wait-timeout 1800
dca ps -a
```

`migrate` and `ollama-model` should exit with code 0. The other services should remain running.

## 4. Verify the deployment

From an allowed operator IP, open `https://YOUR_APP_DOMAIN` and check the health endpoint. Sign in, check the active model in **Settings**, and send a test incident in **Chat** to verify the stream delivers updates and a final response.

```bash
curl -fsS https://YOUR_APP_DOMAIN/health
```

On the instance, verify both model clients can complete requests through Ollama.

```bash
dca exec -T backend python - <<'PY'
from pydantic import BaseModel

from app.agents.crew.incident_crew import get_crew_llm
from app.core.llm import get_llm

class SmokeResult(BaseModel):
    ready: bool

model = get_llm(streaming=False)
result = model.with_structured_output(SmokeResult, method="json_schema").invoke(
    "Return JSON with ready set to true."
)
if not result.ready:
    raise SystemExit("Ollama structured-output check failed.")

if not get_crew_llm().call("Reply with OK.").strip():
    raise SystemExit("CrewAI Ollama check failed.")

print("Both Ollama clients returned a response.")
PY
```

After an inference request, the GPU deployment can confirm offload by running `dca exec ollama ollama ps` and checking the processor column. For startup issues, inspect `dca logs --tail=100 caddy migrate ollama-model backend ollama`. A 403 from Caddy means the connecting IP is outside `APP_ALLOWED_CIDRS`.

Before sharing an interview link, add the reviewer’s public IP or approved network to `APP_ALLOWED_CIDRS` and recreate Caddy after validating the revised configuration. Have them open `https://YOUR_APP_DOMAIN/chat?example=tls`. In a private browser window on an allowed network, verify that a new account can sign in, the sample question is prefilled, and **Send** returns an answer. Keep inference on a private network. Check **Settings** on the deployed site to confirm the model the reviewer will actually use. This Compose setup uses Ollama by default. A Bonsai deployment needs an accessible private llama.cpp endpoint configured for the backend.

The graph starts empty. For a disposable demo, run `dca exec backend python -m app.db.neo4j_seed` only against a fresh, empty Neo4j database. The seed command refuses to run against a nonempty graph.

## 5. Update and back up

Before an update, take a backup and keep the previous revision and environment file available. Check out the new revision, recreate the shell helper, and repeat `dca up --build -d --wait --wait-timeout 1800` and the verification checks. If you change `LLM_MODEL`, the same command installs the new model and recreates the backend with that selection.

Keep PostgreSQL dumps off the instance. Run the example from the checkout root and copy the resulting file to your backup storage.

```bash
umask 077
dca exec -T postgres pg_dump -U opspilot -d opspilot -Fc > "opspilot-$(date +%F).dump"
```

For a backup of all local Docker volumes, stop the stack with `dca stop`, create an EBS snapshot of the volume that holds Docker's data, then start the stack again with the command in step 3. The single instance and its volumes are one failure domain. Rehearse restoring backups to a separate instance before relying on them. [Create Amazon EBS snapshots](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-creating-snapshot.html)
