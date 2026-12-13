# Run Ops-Pilot alongside Agent Matrix

Use the existing OCI VM and HTTPS proxy. Agent Matrix uses its existing Gemma runtime. Ops-Pilot runs its own Liquid LFM3 server on a private Docker network, with a separate API key and accounts volume. Both apps still share the VM's CPU, memory, and disk. [Docker Compose networking](https://docs.docker.com/compose/how-tos/networking/)

This deployment includes the website, sign-in, Quick Reply, and Analysis. It uses SQLite for Ops-Pilot accounts. For the agents, document uploads and persistent history, use the [full-stack deployment](full-instance.md).

## 1. Check the VM

SSH into the VM you already use for Agent Matrix. The commands below assume Docker Engine with Compose available to the same Linux user who manages containers on that host.

```bash
uname -m
nproc
free -h
df -h "$HOME" /var/lib/docker
docker compose version
docker ps --format 'table {{.Names}}\t{{.Ports}}'
sudo ss -ltnp | grep -E ':(80|443|3100)\b'
```

If Docker or Compose is missing and your VM runs Ubuntu, follow the [Docker Engine and Compose installation guide](https://docs.docker.com/engine/install/ubuntu/). Check which proxy serves ports 80 and 443 and whether 3100 is free. If 3100 is in use, choose a free loopback port and set `OPS_PILOT_PORT` in `.oracle.env`. On a 1-OCPU, 6-GB VM, both apps may fit, and both will compete for CPU during concurrent generation. Judge whether it meets your needs with the test in step 5.

## 2. Upload the source and choose a hostname

Copy `ops-pilot-oracle-shared.tar.gz` to the VM. From Windows PowerShell, replace the SSH key path, bundle path, and VM address with your own values. Use the same SSH username you use for Agent Matrix.

```powershell
scp -i "PATH_TO_SSH_KEY" "PATH_TO_BUNDLE" ubuntu@YOUR_VM_IP:~/
ssh -i "PATH_TO_SSH_KEY" ubuntu@YOUR_VM_IP
```

On the VM, extract the bundle into its own folder. You can also use a checkout that includes the shared deployment files.

```bash
mkdir -p ~/ops-pilot
tar -xzf ~/ops-pilot-oracle-shared.tar.gz -C ~/ops-pilot
cd ~/ops-pilot

if [ ! -e .oracle.env ]; then
  (umask 077; printf 'APP_DOMAIN=%s\nLLM_API_KEY=%s\n' \
    'ops-pilot.example.com' "$(openssl rand -hex 32)" > .oracle.env)
fi
nano .oracle.env
```

Set `APP_DOMAIN` to the new Ops-Pilot hostname, such as `ops-pilot.yourdomain.com`, without `https://`. Point its DNS record to the same public IP as Agent Matrix. Keep the generated key in `.oracle.env`. The default model is `lfm3:1.7b-q4_K_M` in both response modes.

## 3. Start only Ops-Pilot and Liquid

Download and verify the model checkpoint. The checksum is published in the [Liquid AI model file metadata](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/blob/main/LFM3-1.7B-Q4_K_M.gguf).

```bash
mkdir -p models
curl -fL --retry 3 -o models/LFM3-1.7B-Q4_K_M.gguf.part \
  'https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF/resolve/main/LFM3-1.7B-Q4_K_M.gguf' &&
printf '%s  %s\n' \
  '3793e1e6e2266919d6e015287221b41100175a98eddaba92e111aed3b05c93c4' \
  'models/LFM3-1.7B-Q4_K_M.gguf.part' | sha256sum -c - &&
mv models/LFM3-1.7B-Q4_K_M.gguf.part models/LFM3-1.7B-Q4_K_M.gguf
```

Start the services after the checksum reports `OK`. Use the `ops` function below for subsequent commands from this directory.

```bash
ops() {
  docker compose --project-name ops-pilot-oracle --env-file .oracle.env \
    -f compose.oracle.yml -f compose.oracle.shared.yml "$@"
}
ops config --quiet && ops up -d --build app model
ops ps
curl -fsS http://127.0.0.1:3100/api/demo/chat
```

The loopback URL uses the port selected in step 1. The build and model load can take time. Check the model endpoint from the app container after startup. The command prints the selected model ID while reading its key inside the container.

```bash
ops exec -T app node -e 'fetch(process.env.LLM_BASE_URL + "/v1/models", {
  headers: {Authorization: "Bearer " + process.env.LLM_API_KEY}
}).then(async response => {
  if (!response.ok) throw Error("Model endpoint HTTP " + response.status);
  const models = (await response.json()).data;
  if (!models.some(model => model.id === process.env.LLM_MODEL)) throw Error("Unexpected model");
  console.log(process.env.LLM_MODEL);
}).catch(error => { console.error(error.message); process.exitCode = 1; })'
```

If the model is still loading, check `ops logs --tail=80 model` and repeat the command. Expect `lfm3:1.7b-q4_K_M`.

## 4. Add the Ops-Pilot hostname to the existing HTTPS proxy

If Caddy runs on the host, add this block to its existing Caddyfile. Replace the example hostname and port as needed.

```caddyfile
ops-pilot.yourdomain.com {
    reverse_proxy 127.0.0.1:3100
}
```

Validate and reload the existing Caddy service. If it uses a Caddyfile outside `/etc/caddy/Caddyfile`, use its actual path. [Caddy reverse proxy and reload](https://caddyserver.com/docs/quick-starts/reverse-proxy)

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
sudo systemctl reload caddy
```

If your existing proxy runs inside a Docker bridge network, its loopback address refers to that proxy container. Connect the proxy to the Ops-Pilot edge network and use `ops-pilot-app:3000` as the upstream. Replace `YOUR_PROXY_CONTAINER` with the actual proxy container name from `docker ps`. [Docker network connect](https://docs.docker.com/reference/cli/docker/network/connect/)

```bash
docker network connect ops-pilot-oracle_edge YOUR_PROXY_CONTAINER
```

Add the external network `ops-pilot-oracle_edge` to the proxy's Compose configuration when you want the attachment to survive container recreation. Preserve its existing network attachments. In its Caddyfile, the new hostname block uses `reverse_proxy ops-pilot-app:3000`. Validate and reload it with your existing proxy service commands. For Nginx or another proxy, use the same upstream address for the applicable host or container setup and provision HTTPS through its existing workflow.

Ops-Pilot's model port 8080 is reachable only on its internal network. The web app's port 3100 is bound to loopback. Public requests enter through the existing HTTPS proxy. [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)

## 5. Test both apps at the same time

1. Open Ops-Pilot at the new HTTPS hostname, create an account, and open Settings. Confirm the model shows `lfm3:1.7b-q4_K_M`.
2. Ask one Quick Reply and one Analysis question in Ops-Pilot. Send a chat request to Agent Matrix during Analysis and verify its Gemma reply still completes.
3. Check elapsed times, memory and whether containers restart. Test with short and typical real questions. The local GPU timings do not establish the VM's 5-second Quick Reply or 10-second Analysis targets.

```bash
docker stats --no-stream
free -h
ops ps
ops logs --tail=60 app model
for container in $(ops ps -q app model); do
  docker inspect --format '{{.Name}} OOMKilled={{.State.OOMKilled}} Restarts={{.RestartCount}}' "$container"
done
```

If coexistence is too slow or a service runs out of memory, stop Ops-Pilot while you review host capacity. This preserves its accounts volume.

```bash
ops stop app model
```
