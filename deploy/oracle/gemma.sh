#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
family=${OPS_PILOT_FAMILY:-gemma}
case "$family" in
  qwen)
    export OPS_MODEL=qwen3:1.7b OPS_GEMMA=false OPS_QWEN=true
    export OPS_QUICK_MS=75000 OPS_ANALYSIS_MS=165000 OPS_QUICK_TOKENS=240
    export OPS_QUICK_SECONDS=75 OPS_TIMEOUT_SECONDS=165 ;;
  gemma)
    export OPS_MODEL=gemma3:270m OPS_GEMMA=true OPS_QWEN=false
    export OPS_QUICK_MS=20000 OPS_ANALYSIS_MS=45000 OPS_QUICK_TOKENS=112
    export OPS_QUICK_SECONDS=20 OPS_TIMEOUT_SECONDS=60 ;;
  *) echo "Unknown model profile" >&2; exit 1 ;;
esac
mode=${1:-}
action=${2:-}
case "$mode" in
  lite) files="-f compose.gemma.yml"; web=app; alias=ops-pilot-app ;;
  full) files="-f compose.aws.yml -f compose.gemma.full.yml"; web=frontend; alias=ops-pilot-web ;;
  *) echo "Use sh deploy/oracle/$family.sh lite|full init|check|pull|start|verify|stop [hostname]" >&2; exit 1 ;;
esac
envfile=.gemma-$mode.env
ops() {
  # files contains only the fixed Compose filenames above.
  docker compose --project-name "ops-pilot-gemma-$mode" --env-file "$envfile" $files "$@"
}
if [ "$action" = init ]; then
  domain=${3:-}
  echo "$domain" | grep -Eq '^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[A-Za-z]{2,}$' || { echo "Supply your new Ops-Pilot hostname."; exit 1; }
  [ "$domain" != agent-matrix.duckdns.org ] || { echo "Use a separate hostname for Ops-Pilot."; exit 1; }
  [ ! -e "$envfile" ] || { echo "$envfile already exists. Keep its keys and edit it directly."; exit 1; }
  set -- $(docker ps -q --filter label=com.docker.compose.service=agentmatrix)
  [ "$#" = 1 ] || { echo "Expected one running AgentMatrix Compose service."; exit 1; }
  network=$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$1")
  [ "$(echo "$network" | wc -l)" = 1 ] || { echo "Multiple networks found. Check the AgentMatrix network manually."; exit 1; }
  umask 077
  set -C
  {
    printf 'APP_DOMAIN=%s\nAGENTMATRIX_NETWORK=%s\n' "$domain" "$network"
    if [ "$mode" = full ]; then
      echo APP_ALLOWED_CIDRS=127.0.0.1/32
      for key in SECRET_KEY APP_SECRETS_KEY POSTGRES_PASSWORD NEO4J_PASSWORD; do
        value=$(openssl rand -hex 32)
        printf '%s=%s\n' "$key" "$value"
      done
    fi
  } > "$envfile"
  echo "Created $envfile. Keep it private and back it up."
  exit
fi
[ -f "$envfile" ] || { echo "Run init first."; exit 1; }
if [ "$action" = stop ]; then ops stop; exit; fi
case "$action" in check|pull|start|verify) ;; *) echo "Choose init, check, start, verify or stop."; exit 1 ;; esac
ops config --quiet
network=$(sed -n 's/^AGENTMATRIX_NETWORK=//p' "$envfile")
domain=$(sed -n 's/^APP_DOMAIN=//p' "$envfile")
service() {
  set -- $(docker ps -q --filter network="$network" --filter label=com.docker.compose.service="$1")
  [ "$#" = 1 ] || { echo "Expected a unique running service on $network." >&2; exit 1; }
  echo "$1"
}
agent=$(service agentmatrix)
ollama=$(service ollama)
proxy=$(service caddy)
docker exec "$agent" python -c 'import json,urllib.request
r=json.load(urllib.request.urlopen("http://127.0.0.1:8000/ready",timeout=10))
if r.get("status")!="ready" or r.get("model")!="gemma3:270m" or r.get("mode")!="ollama": raise SystemExit("Check AgentMatrix model and readiness")
print("AgentMatrix ready with",r["model"])'
docker exec "$ollama" ollama show gemma3:270m >/dev/null
echo "AgentMatrix network: $network. Caddy container: $proxy"
free -h
df -h .
ops config --services
echo "Ops-Pilot model: $OPS_MODEL"
if [ "$action" = pull ]; then
  [ "$family" = qwen ] || { echo "Pull is only for the Qwen profile."; exit 1; }
  docker exec "$ollama" ollama pull "$OPS_MODEL"
fi
if ! docker exec "$ollama" ollama show "$OPS_MODEL" >/dev/null 2>&1; then
  echo "Missing $OPS_MODEL. Run sudo sh deploy/oracle/$family.sh $mode pull after checking disk space." >&2
  exit 1
fi
if [ "$action" = check ] || [ "$action" = pull ]; then exit; fi
if [ "$action" = start ]; then
  export COMPOSE_PARALLEL_LIMIT=1
  ops build "$web"
  if [ "$mode" = full ]; then ops build backend; fi
  ops up -d --no-build --wait --wait-timeout 420
fi
ops ps
if [ "$mode" = full ]; then
  docker exec "$proxy" wget -qO- http://ops-pilot-api:8000/health
  echo
  docker exec "$proxy" wget -qO- http://ops-pilot-api:8000/api/v1/settings/ | grep -Fq "$OPS_MODEL"
else
  docker exec "$proxy" wget -qO- http://ops-pilot-app:3000/api/demo/chat | grep -Fq "$OPS_MODEL"
fi
docker exec "$proxy" wget -q -O /dev/null "http://$alias:3000/"
ops exec -T -e OPS_MODEL="$OPS_MODEL" "$web" node - <<'NODE'
(async () => {
  const start = Date.now();
  const qwen = process.env.OPS_MODEL === "qwen3:1.7b";
  const r = await fetch("http://ollama:11434/api/chat", {
    method: "POST", signal: AbortSignal.timeout(75000),
    headers: {"Content-Type":"application/json"},
    body: JSON.stringify({model:process.env.OPS_MODEL,stream:false,think:false,
      format:qwen ? {type:"object",required:["check"],properties:{check:{type:"string"}},additionalProperties:false} : undefined,
      options:{num_ctx:qwen?4096:2048,temperature:0,num_predict:96},
      messages:[{role:"user",content:qwen ? "Return JSON with a check field. Give one short read-only check for API latency." : "Define request latency in one short sentence."}]})
  });
  if (!r.ok) throw Error("Ollama HTTP " + r.status);
  const data = await r.json();
  if (!data.done || !data.message?.content?.trim() || data.done_reason==="length") throw Error("Incomplete model reply");
  if (qwen && !JSON.parse(data.message.content).check?.trim()) throw Error("Ollama schema check failed");
  console.log("Ollama smoke test in " + (Date.now()-start) + " ms", data.message.content);
})().catch(e => {console.error(e.message); process.exitCode=1});
NODE
docker stats --no-stream
echo "Add this block once to the existing AgentMatrix Caddyfile:"
echo "$domain {"
echo '    encode gzip'
if [ "$mode" = full ]; then
  echo '    @api path /api/* /health'
  echo '    reverse_proxy @api ops-pilot-api:8000'
fi
echo "    reverse_proxy $alias:3000"
echo '}'
