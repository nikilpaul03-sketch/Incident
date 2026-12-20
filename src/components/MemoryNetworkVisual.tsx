import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface NetworkNode {
  id: string;
  label: string;
  category: string;
  x: number;
  y: number;
  tone: 'cyan' | 'teal' | 'blue' | 'warning' | 'resolved' | 'critical';
  detail: string;
}

const NODES: NetworkNode[] = [
  {
    id: 'alert',
    label: 'SQLSTATE 53300',
    category: 'Incident',
    x: 112,
    y: 118,
    tone: 'critical',
    detail: 'Connection pool saturation detected on primary cluster.',
  },
  {
    id: 'service',
    label: 'payments-api',
    category: 'Service',
    x: 140,
    y: 268,
    tone: 'warning',
    detail: 'Tier-0 checkout gateway impacted by timeout cascade.',
  },
  {
    id: 'hindsight',
    label: 'Hindsight Core',
    category: 'Memory Graph',
    x: 310,
    y: 186,
    tone: 'cyan',
    detail: 'Semantic recall links signatures, outcomes, and runbooks.',
  },
  {
    id: 'failed',
    label: 'Pod Restart',
    category: 'Avoided Fix',
    x: 472,
    y: 98,
    tone: 'critical',
    detail: 'Previously re-saturated pool within 4 minutes.',
  },
  {
    id: 'resolved',
    label: 'PgBouncer Pool',
    category: 'Verified Fix',
    x: 492,
    y: 236,
    tone: 'resolved',
    detail: 'Transaction pooling restored stability in 11 minutes.',
  },
  {
    id: 'pattern',
    label: 'Lock Timeout Rule',
    category: 'Pattern',
    x: 342,
    y: 326,
    tone: 'teal',
    detail: 'Preventive idle_in_transaction_session_timeout = 30s.',
  },
];

const EDGES: Array<{ from: string; to: string; color: string; dashed?: boolean }> = [
  { from: 'alert', to: 'hindsight', color: '#2563EB', dashed: true },
  { from: 'service', to: 'hindsight', color: '#1D4ED8', dashed: true },
  { from: 'hindsight', to: 'failed', color: '#B42318' },
  { from: 'hindsight', to: 'resolved', color: '#166534', dashed: true },
  { from: 'resolved', to: 'pattern', color: '#0F766E' },
  { from: 'hindsight', to: 'pattern', color: '#2563EB' },
  { from: 'alert', to: 'service', color: '#A15C07' },
];

const TONE_HEX: Record<NetworkNode['tone'], string> = {
  cyan: '#2563EB',
  teal: '#0F766E',
  blue: '#1D4ED8',
  warning: '#A15C07',
  resolved: '#166534',
  critical: '#B42318',
};

export function MemoryNetworkVisual() {
  const [activeId, setActiveId] = useState<string>('hindsight');
  const reduceMotion = useReducedMotion();
  const activeNode = NODES.find((n) => n.id === activeId) ?? NODES[2];
  const nodeMap = new Map(NODES.map((n) => [n.id, n]));

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-2xl overflow-hidden bg-[#FAF8F4] border border-slate-700/35">
      {/* Subtle photographic texture layer from existing generated topology asset */}
      <img
        src="/src/assets/images/hero_incident_topology_1797581428304.jpg"
        alt="Abstract distributed incident topology"
        referrerPolicy="no-referrer"
        className="absolute inset-0 w-full h-full object-cover opacity-10 mix-blend-luminosity"
      />
      <div className="absolute inset-0 bg-grid-subtle opacity-70" />
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 52% 48%, rgba(37,99,235,0.07), transparent 58%), linear-gradient(180deg, rgba(250,248,244,0.12) 0%, rgba(250,248,244,0.38) 50%, rgba(250,248,244,0.88) 100%)',
        }}
      />

      {/* Interactive 3D-inspired layered spatial SVG graph */}
      <svg
        viewBox="0 0 600 400"
        className="relative z-10 w-full h-full"
        role="img"
        aria-label="Interactive incident memory network graph"
      >
        <defs>
          <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0F766E" stopOpacity="0.035" />
          </linearGradient>
        </defs>

        {/* Perspective orbital depth rings */}
        <ellipse
          cx="310"
          cy="196"
          rx="235"
          ry="118"
          fill="none"
          stroke="url(#ringGrad)"
          strokeWidth="1"
          transform="rotate(-8 310 196)"
        />
        <ellipse
          cx="310"
          cy="196"
          rx="155"
          ry="78"
          fill="none"
          stroke="rgba(15,118,110,0.12)"
          strokeWidth="1"
          strokeDasharray="4 6"
          transform="rotate(-8 310 196)"
        />

        {/* Flowing bezier memory paths */}
        {EDGES.map((edge) => {
          const from = nodeMap.get(edge.from)!;
          const to = nodeMap.get(edge.to)!;
          const isFocused = edge.from === activeId || edge.to === activeId;
          const mx = (from.x + to.x) / 2;
          const my = (from.y + to.y) / 2 - 22;
          const pathD = `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`;
          return (
            <path
              key={`${edge.from}-${edge.to}`}
              d={pathD}
              fill="none"
              stroke={edge.color}
              strokeWidth={isFocused ? 2 : 1.1}
              strokeOpacity={isFocused ? 0.85 : 0.3}
              strokeDasharray={edge.dashed ? '6 6' : undefined}
              className={edge.dashed && !reduceMotion ? 'animate-flow-dash' : undefined}
            />
          );
        })}

        {/* Spatial nodes */}
        {NODES.map((node) => {
          const hex = TONE_HEX[node.tone];
          const isActive = node.id === activeId;
          const isCore = node.id === 'hindsight';
          const r = isCore ? 26 : isActive ? 18 : 14;
          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`${node.category}: ${node.label}. ${node.detail}`}
              aria-pressed={isActive}
              onClick={() => setActiveId(node.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setActiveId(node.id);
                }
              }}
              onMouseEnter={() => setActiveId(node.id)}
              className="cursor-pointer focus:outline focus:outline-2 focus:outline-[#22D3EE]"
              style={{ transition: 'transform 180ms ease' }}
            >
              {isActive && (
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={r + 10}
                  fill={hex}
                  fillOpacity={0.12}
                  stroke={hex}
                  strokeOpacity={0.35}
                  strokeWidth={1}
                />
              )}
              <circle
                cx={node.x}
                cy={node.y}
                r={r}
                fill="#FFFFFF"
                stroke={hex}
                strokeWidth={isActive ? 2.2 : 1.5}
              />
              <circle cx={node.x} cy={node.y} r={isCore ? 7 : 4.5} fill={hex} />
              <text
                x={node.x}
                y={node.y + r + 16}
                textAnchor="middle"
                fill={isActive ? '#18181B' : '#52525B'}
                fontSize={isCore ? '11.5' : '10.5'}
                fontFamily="JetBrains Mono, monospace"
                fontWeight={isActive ? '600' : '400'}
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Subtle layered glass node inspector anchored at bottom */}
      <motion.div
        key={activeNode.id}
        initial={reduceMotion ? false : { opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="absolute bottom-4 left-4 right-4 z-20 rounded-xl bg-[#0A1020]/90 backdrop-blur-md border border-slate-700/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[11px] font-mono">
            <span style={{ color: TONE_HEX[activeNode.tone] }}>{activeNode.category}</span>
            <span className="text-[#64748B]" aria-hidden="true">·</span>
            <span className="text-[#F4F7FB] font-medium">{activeNode.label}</span>
          </div>
          <p className="text-xs text-[#9BAEC5] mt-0.5 truncate">{activeNode.detail}</p>
        </div>
        <span className="text-[11px] font-mono text-[#64748B] whitespace-nowrap">
          Interactive graph · Select any node
        </span>
      </motion.div>
    </div>
  );
}
