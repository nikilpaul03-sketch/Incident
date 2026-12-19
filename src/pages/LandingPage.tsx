import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  BrainCircuit,
  Check,
  Database,
  Lock,
  Network,
  Play,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { MemoryNetworkVisual } from '../components/MemoryNetworkVisual.tsx';
import { NebulaCanvas } from '../components/NebulaCanvas.tsx';

const PREVIEW_STEPS = [
  {
    step: 1,
    tab: 'Overview',
    title: 'Interaction 1 · Cold Start',
    memoryCount: '0 memories recalled',
    confidence: '44% confidence',
    summary: 'Generic baseline diagnostics before any organization resolution history is stored.',
    recommendation:
      'Verify database network reachability, inspect pod CPU utilization, and review recent deploys for pool limit changes.',
    metrics: [
      { label: 'Recalled Matches', value: '0' },
      { label: 'Historical Context', value: 'Empty' },
      { label: 'Safety Gate', value: 'Human Approval' },
    ],
  },
  {
    step: 3,
    tab: 'Memory Recall',
    title: 'Interaction 3 · Resolution Retained',
    memoryCount: '2 memories stored (1 failed, 1 worked)',
    confidence: '81% confidence',
    summary: 'Hindsight separates failed attempts from verified fixes so teams stop repeating dead ends.',
    recommendation:
      'Warning: restarting app pods previously re-saturated the pool in 4m. Switching to PgBouncer transaction pooling stabilized traffic in 11m.',
    metrics: [
      { label: 'Recalled Matches', value: '2' },
      { label: 'Avoided Fix', value: 'Pod Restart' },
      { label: 'Safety Gate', value: 'Human Approval' },
    ],
  },
  {
    step: 5,
    tab: 'AI Investigator',
    title: 'Interaction 5 · Evidence-Backed Precision',
    memoryCount: '4 historical matches recalled',
    confidence: '94% confidence',
    summary: 'High-confidence RCA grounded in prior incident signatures, outcomes, and team runbooks.',
    recommendation:
      'Matched SQLSTATE 53300 pattern. Terminate idle-in-transaction locks > 30s and route reads via PgBouncer. Do not restart application pods.',
    metrics: [
      { label: 'Recalled Matches', value: '4' },
      { label: 'Storage Layer', value: 'Hindsight + SQL' },
      { label: 'Safety Gate', value: 'Read-Only Diag' },
    ],
  },
];

export function LandingPage() {
  const { firebaseUser, signIn, authError, authState, popupBlocked } = useAuth();
  const navigate = useNavigate();
  const reduceMotion = useReducedMotion();
  const [previewIdx, setPreviewIdx] = useState(2);
  const isAuthenticating = authState === 'authenticating';

  const activePreview = PREVIEW_STEPS[previewIdx];

  const handleEnterConsole = async () => {
    if (isAuthenticating) return;
    if (firebaseUser) {
      navigate('/app');
    } else {
      const ok = await signIn();
      // ok is true if sign-in completed, false if cancelled/error
      // onAuthStateChanged will hydrate profile and transition to 'authenticated'
      if (ok) {
        navigate('/app');
      }
    }
  };

  return (
    <div className="min-h-screen bg-[#070B14] text-[#F4F7FB]">
      {/* Exact 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#070B14]/88 backdrop-blur-md border-b border-slate-800/70">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <Link
            to="/"
            className="font-display text-base font-bold tracking-tight text-[#F4F7FB] whitespace-nowrap shrink-0"
          >
            Incident Intelligence AI
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#9BAEC5]">
            <a
              href="#preview"
              className="hover:text-[#F4F7FB] transition-colors whitespace-nowrap shrink-0"
            >
              Console Preview
            </a>
            <a
              href="#hindsight-memory"
              className="hover:text-[#F4F7FB] transition-colors whitespace-nowrap shrink-0"
            >
              Hindsight Memory
            </a>
            <a
              href="#workflow"
              className="hover:text-[#F4F7FB] transition-colors whitespace-nowrap shrink-0"
            >
              Pipeline
            </a>
            <a
              href="#security"
              className="hover:text-[#F4F7FB] transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              disabled={isAuthenticating}
              onClick={() => void handleEnterConsole()}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-[#22D3EE] text-[#070B14] hover:bg-cyan-300 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {firebaseUser ? 'Open Console' : isAuthenticating ? 'Signing In...' : 'Enter Console'}
            </button>
          </div>
        </div>
      </header>

      {/* Cinematic Full-Width Hero with Deterministic Nebula 3D Field */}
      <section className="relative overflow-hidden bg-[#070B14] border-b border-slate-800/60">
        <NebulaCanvas
          quality="hero"
          scrim="hero"
          opacity={0.88}
          intensity={1.0}
          gather={1.0}
          speed={0.45}
          className="absolute inset-0 z-0"
        />
        <div className="relative z-10 max-w-7xl mx-auto px-6 pt-14 pb-20 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6 flex flex-col justify-center space-y-6"
            >
              <p className="text-sm font-medium text-[#22D3EE]">
                Every Incident Teaches · Every Resolution Makes You Smarter
              </p>

              <h1
                className="font-display font-bold tracking-tight text-[#F4F7FB] leading-[1.06]"
                style={{ fontSize: 'clamp(2.35rem, 4.3vw, 3.85rem)', textWrap: 'balance' }}
              >
                Your incidents should never teach you the same lesson twice.
              </h1>

              <p className="text-base md:text-lg text-[#9BAEC5] leading-relaxed max-w-xl">
                An AI-powered incident response platform that remembers every failure, learns from
                every resolution, and helps engineering teams recover faster.
              </p>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <button
                  type="button"
                  disabled={isAuthenticating}
                  onClick={() => void handleEnterConsole()}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-3 rounded-lg bg-[#22D3EE] hover:bg-cyan-300 text-[#070B14] font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <span>
                    {isAuthenticating ? 'Opening Google Sign-In...' : 'Enter Operations Console'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <Link
                  to="/app/demo"
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-3 rounded-lg border border-slate-700 hover:border-[#22D3EE]/50 bg-[#0A1020]/70 text-[#F4F7FB] font-medium text-sm transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <span>Watch Your AI Get Smarter</span>
                </Link>
              </div>

              {authError && (
                <div className="text-xs text-red-200 bg-red-950/35 border border-red-500/35 rounded-lg px-3.5 py-2.5 max-w-md space-y-2">
                  <p>{authError}</p>
                  {popupBlocked && (
                    <button
                      type="button"
                      onClick={() => void signIn({ forceRedirect: true })}
                      className="underline text-[#22D3EE] hover:text-cyan-200 cursor-pointer"
                    >
                      Sign in using redirect instead
                    </button>
                  )}
                </div>
              )}
            </motion.div>

            <motion.div
              initial={reduceMotion ? false : { opacity: 0, scale: 0.985 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6"
            >
              <MemoryNetworkVisual />
            </motion.div>
          </div>

          {/* Architectural capability strip below hero */}
          <div className="mt-14 grid grid-cols-2 lg:grid-cols-4 gap-6 border-t border-slate-800/70 pt-8">
            <div>
              <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">4 Banks</p>
              <p className="text-xs text-[#9BAEC5] mt-1">
                Incident, Resolution, Pattern &amp; Organizational Memory
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">7 Stages</p>
              <p className="text-xs text-[#9BAEC5] mt-1">
                Detection through verified post-incident retention
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">Read-Only AI</p>
              <p className="text-xs text-[#9BAEC5] mt-1">
                Destructive changes always require human approval
              </p>
            </div>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#F4F7FB] tabular-nums">Org Isolated</p>
              <p className="text-xs text-[#9BAEC5] mt-1">
                Per-tenant Cloud SQL &amp; Hindsight bank boundaries
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Sophisticated Product Console Preview beneath Hero */}
      <section id="preview" className="max-w-7xl mx-auto px-6 py-20">
        <div className="space-y-4 mb-10 max-w-2xl">
          <p className="text-xs font-medium text-[#22D3EE]">Command Center Preview</p>
          <h2 className="font-display text-3xl font-bold tracking-tight text-[#F4F7FB]">
            See how recommendations sharpen as memory compounds
          </h2>
          <p className="text-sm text-[#9BAEC5] leading-relaxed">
            Switch through three illustrative stages from our live 5-step Hindsight sandbox. Real
            workspace execution runs against your authenticated PostgreSQL database and Hindsight
            Cloud bank.
          </p>
        </div>

        <div className="surface-elevated rounded-2xl overflow-hidden">
          {/* Mock window bar */}
          <div className="px-5 py-3 bg-[#0A1020] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs font-mono text-[#64748B]">
              <span>Scenario Preview</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#9BAEC5]">postgres-primary / SQLSTATE 53300</span>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070B14] border border-slate-800/80">
              {PREVIEW_STEPS.map((item, idx) => (
                <button
                  key={item.step}
                  type="button"
                  onClick={() => setPreviewIdx(idx)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    previewIdx === idx
                      ? 'bg-[#142033] text-[#22D3EE]'
                      : 'text-[#9BAEC5] hover:text-[#F4F7FB]'
                  }`}
                >
                  Step {item.step}: {item.tab}
                </button>
              ))}
            </div>
          </div>

          <div className="p-6 md:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-5 space-y-5">
              <div className="space-y-2">
                <p className="font-mono text-xs text-[#22D3EE] tabular-nums">
                  {activePreview.memoryCount} · {activePreview.confidence}
                </p>
                <h3 className="font-display text-xl font-bold text-[#F4F7FB]">
                  {activePreview.title}
                </h3>
                <p className="text-sm text-[#9BAEC5] leading-relaxed">{activePreview.summary}</p>
              </div>

              <div className="grid grid-cols-3 gap-4 border-t border-slate-800/80 pt-4">
                {activePreview.metrics.map((m) => (
                  <div key={m.label}>
                    <p className="text-[11px] text-[#64748B]">{m.label}</p>
                    <p className="font-mono text-sm font-semibold text-[#F4F7FB] mt-1 tabular-nums">
                      {m.value}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-4">
              <div className="surface-recessed rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#64748B]">
                  <span className="flex items-center gap-1.5 text-[#9BAEC5]">
                    <BrainCircuit className="w-3.5 h-3.5 text-[#22D3EE]" />
                    <span>Agent Recommendation Output</span>
                  </span>
                  <span className="font-mono">Illustrative scenario</span>
                </div>
                <p className="font-mono text-sm text-[#F4F7FB] leading-relaxed">
                  {activePreview.recommendation}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-[#64748B]">
                  Execute the real sequence against live embeddings inside the sandbox.
                </span>
                <Link
                  to="/app/demo"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#22D3EE] hover:text-cyan-300 whitespace-nowrap"
                >
                  <span>Run Live 5-Step Demo</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Hindsight Memory Architecture */}
      <section id="hindsight-memory" className="max-w-7xl mx-auto px-6 py-20 border-t border-slate-800/60">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-5">
            <div className="rounded-2xl overflow-hidden border border-slate-700/40 bg-[#0A1020] aspect-[4/3] relative">
              <img
                src="/src/assets/images/hindsight_memory_mesh_1797581425513.jpg"
                alt="Hindsight persistent memory graph connecting incident signatures and verified fixes"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#070B14]/80 via-transparent to-transparent" />
              <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between text-[11px] font-mono text-[#9BAEC5]">
                <span className="inline-flex items-center gap-1.5">
                  <Network className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <span>Hindsight Cloud</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-[#2DD4BF]" />
                  <span>PostgreSQL Vector Mirror</span>
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-8">
            <div className="space-y-3">
              <p className="text-xs font-medium text-[#22D3EE]">Persistent Agent Memory</p>
              <h2 className="font-display text-3xl font-bold tracking-tight text-[#F4F7FB]">
                Four memory layers engineered for operational reliability
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              {[
                {
                  title: '01. Incident Memory',
                  body: 'Retains canonical error signatures, affected services, timestamps, root causes, and exact recovery durations across outages.',
                },
                {
                  title: '02. Resolution Memory',
                  body: 'Separates proven fixes from failed attempts, capturing side effects, rollback paths, and verified engineer feedback.',
                },
                {
                  title: '03. Pattern Memory',
                  body: 'Surfaces recurring failure signatures, cascading service dependencies, and repeated regressions before they escalate.',
                },
                {
                  title: '04. Organizational Memory',
                  body: 'Grounds every recommendation in team runbooks, service ownership boundaries, and internal operational policies.',
                },
              ].map((layer) => (
                <div key={layer.title} className="border-t border-slate-800/80 pt-4 space-y-1.5">
                  <h3 className="font-display text-base font-semibold text-[#F4F7FB]">
                    {layer.title}
                  </h3>
                  <p className="text-sm text-[#9BAEC5] leading-relaxed">{layer.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Multi-Stage Investigation Pipeline */}
      <section id="workflow" className="max-w-7xl mx-auto px-6 py-20 border-t border-slate-800/60">
        <div className="max-w-2xl space-y-3 mb-12">
          <p className="text-xs font-medium text-[#22D3EE]">Investigation Pipeline</p>
          <h2 className="font-display text-3xl font-bold tracking-tight text-[#F4F7FB]">
            Structured reasoning from alert ingestion to verified learning
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            {
              num: '01',
              title: 'Ingest & Redact',
              body: 'Captures incidents, raw logs, and structured JSON payloads while automatically stripping secrets and tokens.',
            },
            {
              num: '02',
              title: 'Hindsight Recall',
              body: 'Searches external Hindsight Cloud and PostgreSQL vector memory for matching signatures and past outcomes.',
            },
            {
              num: '03',
              title: 'Ranked RCA',
              body: 'Produces evidence-backed hypotheses, uncertainty notes, read-only diagnostics, and rollback instructions.',
            },
            {
              num: '04',
              title: 'Approve & Retain',
              body: 'Enforces human sign-off before changes, then stores verified outcomes back into your organization memory bank.',
            },
          ].map((stage) => (
            <div key={stage.num} className="surface-panel rounded-xl p-6 space-y-3">
              <span className="font-mono text-xs text-[#22D3EE] tabular-nums">{stage.num}</span>
              <h3 className="font-display text-base font-semibold text-[#F4F7FB]">
                {stage.title}
              </h3>
              <p className="text-sm text-[#9BAEC5] leading-relaxed">{stage.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Security & Isolation */}
      <section id="security" className="max-w-7xl mx-auto px-6 py-20 border-t border-slate-800/60">
        <div className="surface-panel rounded-2xl p-8 md:p-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-4">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#22D3EE]">
              <ShieldCheck className="w-4 h-4" />
              <span>Enterprise Safeguards</span>
            </div>
            <h2 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-[#F4F7FB]">
              Human-in-the-loop control with strict tenant isolation
            </h2>
            <p className="text-sm text-[#9BAEC5] leading-relaxed">
              Credentials stay strictly server-side behind explicit origin allowlists and rate
              limits. AI diagnostics remain read-only until an authorized engineer approves the
              plan.
            </p>
          </div>

          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm text-[#F4F7FB]">
            {[
              'Server-verified Firebase Auth & 4-tier RBAC',
              'Organization-scoped PostgreSQL isolation',
              'Immutable audit logging for approvals',
              'SHA-256 memory deduplication',
              'Origin-locked REST & WebSocket streams',
              'Secret redaction & upload validation',
            ].map((item) => (
              <div key={item} className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#34D399] shrink-0 mt-0.5" />
                <span className="text-[#9BAEC5]">{item}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-800/70 py-10 px-6 bg-[#070B14]">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#64748B]">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-[#64748B]" />
            <span>Incident Intelligence AI · Persistent Hindsight Memory Platform</span>
          </div>
          <div className="flex items-center gap-6">
            <Link to="/app" className="hover:text-[#F4F7FB] transition-colors">
              Operations Console
            </Link>
            <Link to="/app/demo" className="hover:text-[#F4F7FB] transition-colors">
              Memory Demo
            </Link>
            <Link to="/app/memory" className="hover:text-[#F4F7FB] transition-colors">
              Memory Explorer
            </Link>
            <Link to="/app/security" className="hover:text-[#F4F7FB] transition-colors">
              Security
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
