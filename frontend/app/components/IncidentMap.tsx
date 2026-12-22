import { AudioWaveform, Box, CheckCircle2, CircleAlert, Globe, Network, Server } from "lucide-react";
import type { IncidentExampleId } from "../lib/examples";

type MapProps = {
  example: IncidentExampleId;
  active: number;
  fixed: boolean;
  inspect: (step: number) => void;
};

// The three faces share an isometric projection. Keep the edges continuous at
// every scale so the same physical parts can be used for each simulated node.
function Plate({ material, y, size = 1 }: { material: string; y: number; size?: number }) {
  return (
    <g transform={`translate(0 ${y}) scale(${size})`}>
      <use href="#plate-edge" fill={`url(#${material}-edge)`} />
      <use href="#plate-lid" fill={`url(#${material}-lid)`} />
      <path d="M-130 -1 Q-130 3 -123 7 L-10 70 Q0 75 10 70 L123 7 Q130 3 130 -1"
        stroke="white" strokeWidth="1.6" opacity=".78" fill="none" />
    </g>
  );
}

function Materials() {
  return (
    <defs>
      <path id="plate-lid" d="M-123 -7 L-10 -70 Q0 -75 10 -70 L123 -7 Q137 0 123 7 L10 70 Q0 75 -10 70 L-123 7 Q-137 0 -123 -7Z" />
      <path id="plate-edge" d="M-130 0V19 Q-130 24 -123 27 L-10 90 Q0 95 10 90 L123 27 Q130 24 130 19V0Z" />
      <linearGradient id="metal-edge">
        <stop stopColor="#8badd9"/><stop offset=".04" stopColor="#d5e6fc"/>
        <stop offset=".45" stopColor="#b1cbef"/><stop offset=".49" stopColor="#e7f3ff"/>
        <stop offset=".53" stopColor="#94b3df"/><stop offset=".95" stopColor="#789ace"/>
        <stop offset="1" stopColor="#bdd8ff"/>
      </linearGradient>
      <linearGradient id="metal-lid" x2=".45" y2="1">
        <stop stopColor="#e5f1ff"/><stop offset=".48" stopColor="#ffffff"/><stop offset="1" stopColor="#eaf3ff"/>
      </linearGradient>
      <linearGradient id="blue-lid" x1=".1" y1=".08" x2=".85" y2=".86">
        <stop stopColor="#5cc6ff"/><stop offset=".26" stopColor="#367aff"/>
        <stop offset=".63" stopColor="#1651ff"/><stop offset="1" stopColor="#002ee1"/>
      </linearGradient>
      <linearGradient id="blue-edge">
        <stop stopColor="#3579ff"/><stop offset=".05" stopColor="#104eff"/>
        <stop offset=".44" stopColor="#072dde"/><stop offset=".5" stopColor="#266bff"/>
        <stop offset=".55" stopColor="#0a24ba"/><stop offset=".95" stopColor="#061b9b"/><stop offset="1" stopColor="#265fff"/>
      </linearGradient>
      <linearGradient id="glass-edge">
        <stop stopColor="#72ddff"/><stop offset=".45" stopColor="#479bff"/><stop offset=".5" stopColor="#c6fbff"/>
        <stop offset=".56" stopColor="#1263ff"/><stop offset="1" stopColor="#17bcff"/>
      </linearGradient>
      <linearGradient id="glass-lid" x2="0" y2="1"><stop stopColor="#135aff"/><stop offset="1" stopColor="#92f6ff"/></linearGradient>
      <filter id="floor-shadow" x="-60%" y="-80%" width="220%" height="270%">
        <feGaussianBlur stdDeviation="13" />
      </filter>
      <pattern id="chip-dots" width="6" height="6" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r=".8" fill="#ffffff" />
      </pattern>
      <pattern id="circuit-grid" width="80" height="44" patternUnits="userSpaceOnUse">
        <path d="M0 0L80 44M80 0L0 44" fill="none" stroke="currentColor" strokeWidth=".65"/>
        <circle cx="40" cy="22" r="1.6" fill="currentColor" />
      </pattern>
      <radialGradient id="falloff"><stop offset=".48" stopColor="white"/><stop offset="1" stopColor="white" stopOpacity="0"/></radialGradient>
      <mask id="slope"><ellipse cx="360" cy="270" rx="430" ry="315" fill="url(#falloff)" /></mask>
    </defs>
  );
}

function Core() {
  return (
    <g transform="translate(360 257)">
      <use href="#plate-lid" transform="translate(2 68) scale(1.2)" filter="url(#floor-shadow)" fill="#1544ae" opacity=".32" />
      <Plate material="metal" size={1.12} y={34} />
      <Plate material="blue" size={1.04} y={24} />
      <Plate material="glass" size={1.04} y={17} />
      <Plate material="metal" size={1.1} y={-3} />
      <g transform="translate(0 -4)">
        <use href="#plate-lid" fill="#387ff6" opacity=".32" />
        <use href="#plate-lid" fill="none" stroke="#114be0" strokeWidth="2" transform="scale(.9)" />
        {[-1, 1].map(side => (
          <g key={side} transform={`scale(${side} 1)`}>
            {Array.from({length: 13}, (_, n) =>
              <path key={n} d="M0 0l8 -4" stroke="#4575c6" strokeWidth="2" transform={`translate(${n*7+21} ${66-n*3.9})`} />
            )}
            {Array.from({length: 7}, (_, n) =>
              <path key={n} d="M0 0v7" stroke="#34547e" strokeWidth="3" transform={`translate(${n*6+76} ${44-n*3.3})`} />
            )}
          </g>
        ))}
      </g>
      <g className="processor">
        <Plate material="glass" size={.93} y={-26} />
        <Plate material="blue" size={.99} y={-50} />
        <Plate material="glass" size={.99} y={-54} />
        <Plate material="blue" size={1.025} y={-75} />
        <g transform="translate(0 -75)">
          <use href="#plate-lid" fill="url(#chip-dots)" opacity=".32" />
          <use href="#plate-lid" transform="scale(.93)" fill="none" stroke="#a3efff" strokeWidth="1.2" opacity=".78" />
          <g transform="matrix(1 .555 -1 .555 0 -2)">
            <AudioWaveform x="-32" y="-32" width="64" height="64" color="white" strokeWidth={2.35} />
          </g>
        </g>
        <g fill="none" stroke="#95dfff" strokeWidth="2" opacity=".8">
          <path d="M-119 -60l111 62q8 4 16 0l111 -62" />
          <path d="M-116 -37l108 60q8 4 16 0l108 -60" />
        </g>
        {[0, 1, 2].map(n => <circle key={n} cx={-108+n*10} cy={-57+n*5.5} r="2.4" fill="#bffbff" />)}
      </g>
    </g>
  );
}

function Rack({ x, fault, pod }: { x: number; fault: boolean; pod: boolean }) {
  const Icon = pod ? Box : Network;
  return (
    <g transform={`translate(${x} 225) scale(.57)`}>
      <use href="#plate-lid" transform="translate(4 105) scale(1.1)" fill="#003a9c" filter="url(#floor-shadow)" opacity=".28" />
      <Plate material="metal" y={68} size={1.08} />
      <Plate material="blue" y={55} />
      <Plate material="metal" y={38} />
      <Plate material="blue" y={19} />
      <g className="rack-lid">
        <Plate material="metal" y={-2} />
        <g transform="matrix(1 .555 -1 .555 0 -5)">
          <Icon x="-31" y="-31" width="62" height="62" strokeWidth={2} color={fault ? "#df451e" : "#2256e6"} />
        </g>
        <use href="#plate-lid" transform="translate(0 -2) scale(.9)" fill="none" stroke={fault ? "#ff7046" : "#a5c8ff"} strokeWidth="2.2" />
      </g>
      {[0, 40].map(y => (
        <g key={y} transform={`translate(0 ${y})`}>
          <path d="M-111 37l83 46M28 83l83 -46" stroke="#081e58" strokeWidth="15" />
          <path d="M40 76l64 -35" stroke="#6f98ff" strokeDasharray="2 5" strokeWidth="8" />
          {[0,1,2].map(n => <circle key={n} cx={-100+12*n} cy={43+n*6.5} r="4.4" fill={fault ? "#ff774b" : "#37f5be"} />)}
        </g>
      ))}
    </g>
  );
}

function Connection({ d, alarm = false }: { d: string; alarm?: boolean }) {
  return (
    <g className={alarm ? "wire alarm" : "wire"} fill="none">
      <path d={d} stroke="currentColor" strokeWidth="11" opacity=".11"/>
      <path d={d} stroke="currentColor" strokeWidth="2.4" />
      <path d={d} className="packets" pathLength="100" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
      <path d={d} className="packets" pathLength="100" stroke="white" strokeWidth="2.6" strokeLinecap="round" />
    </g>
  );
}

export default function IncidentMap({ example, active, fixed, inspect }: MapProps) {
  const pod = example === "memory";
  const readings = pod
    ? [fixed ? "Available" : "Restart loop", "1 GiB", fixed ? "1 GiB" : "512 MiB", fixed ? "Recovered" : "OOMKilled"]
    : [fixed ? "Connected" : "TLS failure", "Renewed", fixed ? "Renewed" : "Expired", fixed ? "Recovered" : "Listener mismatch"];
  const labels = [pod ? "Checkout" : "Clients", pod ? "Old pods" : "Balancer A", pod ? "New pods" : "Balancer B", "Ops-Pilot"];
  return (
    <div className="network-map"
      onPointerMove={event => {
        if (event.pointerType !== "mouse") return;
        const map = event.currentTarget;
        const rect = map.getBoundingClientRect();
        map.style.setProperty("--turn", ((event.clientX - rect.left) / rect.width - .5) * 9 + "deg");
        map.style.setProperty("--tilt", (.5 - (event.clientY - rect.top) / rect.height) * 8 + "deg");
      }}
      onPointerLeave={event => {
        event.currentTarget.style.removeProperty("--turn");
        event.currentTarget.style.removeProperty("--tilt");
      }}
      data-active={active} data-fixed={fixed}>
      <svg viewBox="0 0 720 530" aria-hidden="true" className="circuit">
        <Materials />
        <g mask="url(#slope)">
          <rect x="-60" y="-36" width="840" height="620" fill="url(#circuit-grid)" />
          {[0,1].map(side => (
            <g key={side} transform={side ? "translate(720 0) scale(-1 1)" : undefined}>
              <g stroke="currentColor" strokeWidth="1.3" fill="none">
                <path d="M360 288L188 193V127L-20 12M360 303L169 198V143L-20 39M360 335L153 221L-32 323M235 417L39 309V252L-20 220M275 400L174 345V297L95 254M190 484L271 439L122 357L-8 429M307 163L228 120V73L300 33" />
                <path d="M-14 170L292 338L292 395L360 432M62 472L194 400M315 523L118 414L0 479M360 164L228 92L381 8" strokeDasharray="4 5"/>
              </g>
              {[[188,127],[39,309],[174,345],[235,417],[228,73],[292,395],[118,414]].map(([x,y]) =>
                <circle key={x} cx={x} cy={y} r="3.5" fill="var(--void)" stroke="currentColor" strokeWidth="2" />
              )}
            </g>
          ))}
        </g>
        <Connection d="M360 461L113 325Q104 320 104 309V270" />
        <Connection d="M360 461L607 325Q616 320 616 309V270" alarm={!fixed} />
        <Connection d="M104 270L173 232Q182 227 191 232L360 325" />
        <Connection d="M616 270L547 232Q538 227 529 232L360 325" alarm={!fixed} />
        <g className="good-rack"><Rack x={104} fault={false} pod={pod}/></g>
        <g className="bad-rack"><Rack x={616} fault={!fixed} pod={pod}/></g>
        <Core />
        <g transform="translate(360 437) scale(.52)">
          <use href="#plate-lid" transform="translate(0 39)" fill="#174fcb" filter="url(#floor-shadow)" opacity=".3"/>
          <Plate y={16} material="blue"/>
          <Plate y={-5} material="metal"/>
          <g transform="matrix(1 .555 -1 .555 0 -6)">
            {pod ? <Server x="-32" y="-32" width="64" height="64" color="#204ee6"/> : <Globe x="-32" y="-32" width="64" height="64" color="#204ee6" />}
          </g>
        </g>
      </svg>
      {labels.map((label, i) => {
        const alarm = i === 2 && !fixed;
        const Icon = alarm ? CircleAlert : i === 3 ? AudioWaveform : i === 0 ? (pod ? Server : Globe) : CheckCircle2;
        return (
          <button type="button" key={i} className={`map-node node-${i+1}${alarm ? " alarm" : ""}`}
            aria-label={label} aria-pressed={active === i+1} onClick={() => inspect(i+1)} aria-controls="trace-readout">
            <span className="node-tag" data-reading={readings[i]}><Icon aria-hidden="true" />{label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
