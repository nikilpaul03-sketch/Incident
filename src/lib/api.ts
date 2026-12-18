import { authFetch } from './firebase.ts';

export interface WorkspaceProfile {
  user: {
    id: number;
    uid: string;
    email: string;
    displayName: string;
    role: string;
    title: string;
    avatarInitials: string;
  };
  organization: {
    id: number;
    name: string;
    slug: string;
    hindsightBankId: string;
    aiModel: string;
    memoryRetentionDays: number;
    autoInvestigate: boolean;
    requireHumanApproval: boolean;
  };
  membership: {
    id: number;
    role: 'owner' | 'admin' | 'engineer' | 'member';
  };
  capabilities: {
    geminiConfigured: boolean;
    externalHindsightConfigured: boolean;
  };
}

export interface IncidentRecord {
  id: number;
  incidentKey: string;
  title: string;
  description: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'investigating' | 'mitigated' | 'resolved';
  category: string;
  errorSignature: string;
  affectedServicesJson: string[];
  assigneeUserId: number | null;
  isDemo: boolean;
  demoScenarioStep: number | null;
  resolvedAt: string | null;
  recoveryMinutes: number | null;
  finalOutcome: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HypothesisRecord {
  id: number;
  rank: number;
  title: string;
  explanation: string;
  uncertaintyNote: string;
  confidence: number;
  supportingEvidenceJson: string[];
  supportingMemoryIdsJson: number[];
  status: string;
}

export interface RecommendationRecord {
  id: number;
  title: string;
  summary: string;
  stepsJson: string[];
  diagnosticCommandsJson: string[];
  expectedResult: string;
  riskLevel: 'low' | 'medium' | 'high';
  confidence: number;
  rollbackInstructions: string;
  supportingIncidentIdsJson: number[];
  supportingMemoryIdsJson: number[];
  approvalStatus: 'pending_approval' | 'approved' | 'rejected' | 'executed';
  approvedAt: string | null;
}

export interface MemoryRecord {
  id: number;
  bankId: string;
  memoryType: 'incident' | 'resolution' | 'pattern' | 'organizational';
  sourceIncidentId: number | null;
  title: string;
  content: string;
  outcome: 'worked' | 'failed' | 'neutral';
  confidence: number;
  storageBackend: string;
  externalMemoryId: string | null;
  isDemo: boolean;
  createdAt: string;
}

export const api = {
  getMe: async (): Promise<WorkspaceProfile> => {
    const res = await authFetch('/api/auth/me');
    return res.json();
  },
  updateProfile: async (data: { displayName?: string; title?: string }) => {
    const res = await authFetch('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  getDashboardOverview: async () => {
    const res = await authFetch('/api/dashboard/overview');
    return res.json();
  },
  getServices: async () => {
    const res = await authFetch('/api/services');
    return res.json();
  },
  createService: async (data: { name: string; tier: string; escalationChannel: string; ownerUserId?: number | null }) => {
    const res = await authFetch('/api/services', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  updateService: async (id: number, data: Record<string, unknown>) => {
    const res = await authFetch(`/api/services/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  deleteService: async (id: number) => {
    const res = await authFetch(`/api/services/${id}`, {
      method: 'DELETE',
    });
    return res.json();
  },
  getIncidents: async (): Promise<{ incidents: IncidentRecord[] }> => {
    const res = await authFetch('/api/incidents');
    return res.json();
  },
  createIncident: async (data: {
    title: string;
    description: string;
    severity: string;
    category: string;
    affectedServices: string[];
    rawLogs?: string;
  }) => {
    const res = await authFetch('/api/incidents', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  getIncidentDetail: async (id: number) => {
    const res = await authFetch(`/api/incidents/${id}`);
    return res.json();
  },
  updateIncident: async (id: number, data: Record<string, unknown>) => {
    const res = await authFetch(`/api/incidents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  deleteIncident: async (id: number) => {
    const res = await authFetch(`/api/incidents/${id}`, {
      method: 'DELETE',
    });
    return res.json();
  },
  addIncidentLog: async (id: number, data: { source: string; logLevel: string; rawContent: string }) => {
    const res = await authFetch(`/api/incidents/${id}/logs`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  uploadIncidentLog: async (
    id: number,
    data: { filename: string; mimeType: string; contentBase64: string; logLevel?: string },
  ) => {
    const res = await authFetch(`/api/incidents/${id}/logs/upload`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  assignIncident: async (id: number, userId: number, role: 'commander' | 'responder' = 'responder') => {
    const res = await authFetch(`/api/incidents/${id}/assign`, {
      method: 'POST',
      body: JSON.stringify({ userId, role }),
    });
    return res.json();
  },
  addIncidentNote: async (id: number, note: string) => {
    const res = await authFetch(`/api/incidents/${id}/notes`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
    return res.json();
  },
  resolveIncident: async (
    id: number,
    data: {
      actionTaken: string;
      outcome: 'worked' | 'failed' | 'partial';
      recoveryMinutes: number;
      actualRootCause: string;
      sideEffects: string;
      preventiveMeasures: string;
      rating: 'helpful' | 'partially_helpful' | 'not_helpful';
    },
  ) => {
    const res = await authFetch(`/api/incidents/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  investigateIncident: async (incidentId: number) => {
    const res = await authFetch('/api/ai/investigate', {
      method: 'POST',
      body: JSON.stringify({ incidentId }),
    });
    return res.json();
  },
  analyzeLogs: async (rawLogs: string) => {
    const res = await authFetch('/api/ai/analyze-logs', {
      method: 'POST',
      body: JSON.stringify({ rawLogs }),
    });
    return res.json();
  },
  investigatorChat: async (data: {
    incidentId: number;
    question: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
  }) => {
    const res = await authFetch('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  approveRecommendation: async (recId: number, decision: 'approved' | 'rejected') => {
    const res = await authFetch(`/api/ai/recommendations/${recId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    return res.json();
  },
  generatePostmortem: async (incidentId: number) => {
    const res = await authFetch(`/api/ai/postmortem/${incidentId}`, {
      method: 'POST',
    });
    return res.json();
  },
  getMemoryStatus: async () => {
    const res = await authFetch('/api/memory/status');
    return res.json();
  },
  getMemoryHistory: async () => {
    const res = await authFetch('/api/memory/history');
    return res.json();
  },
  retainMemory: async (data: {
    memoryType: string;
    title: string;
    content: string;
    outcome: string;
    confidence: number;
  }) => {
    const res = await authFetch('/api/memory/retain', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  recallMemory: async (query: string) => {
    const res = await authFetch('/api/memory/recall', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    return res.json();
  },
  reflectMemory: async (query: string) => {
    const res = await authFetch('/api/memory/reflect', {
      method: 'POST',
      body: JSON.stringify({ query }),
    });
    return res.json();
  },
  getRunbooks: async () => {
    const res = await authFetch('/api/runbooks');
    return res.json();
  },
  createRunbook: async (data: {
    title: string;
    category: string;
    summary: string;
    contentMarkdown: string;
    tags: string[];
  }) => {
    const res = await authFetch('/api/runbooks', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  updateRunbook: async (
    id: number,
    data: {
      title?: string;
      category?: string;
      summary?: string;
      contentMarkdown?: string;
      tags?: string[];
      changeSummary?: string;
    },
  ) => {
    const res = await authFetch(`/api/runbooks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  deleteRunbook: async (id: number) => {
    const res = await authFetch(`/api/runbooks/${id}`, { method: 'DELETE' });
    return res.json();
  },
  uploadRunbook: async (data: {
    filename: string;
    mimeType: string;
    contentBase64: string;
    title?: string;
    category?: string;
  }) => {
    const res = await authFetch('/api/runbooks/upload', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  getRunbookVersions: async (id: number) => {
    const res = await authFetch(`/api/runbooks/${id}/versions`);
    return res.json();
  },
  getAnalyticsOverview: async () => {
    const res = await authFetch('/api/analytics/overview');
    return res.json();
  },
  getTeam: async () => {
    const res = await authFetch('/api/team');
    return res.json();
  },
  updateMemberRole: async (userId: number, role: 'owner' | 'admin' | 'engineer' | 'member') => {
    const res = await authFetch(`/api/team/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
    return res.json();
  },
  getInvitations: async () => {
    const res = await authFetch('/api/team/invitations');
    return res.json();
  },
  createInvitation: async (data: { email: string; role: 'admin' | 'engineer' | 'member'; expiresInDays?: number }) => {
    const res = await authFetch('/api/team/invitations', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  revokeInvitation: async (id: number) => {
    const res = await authFetch(`/api/team/invitations/${id}`, {
      method: 'DELETE',
    });
    return res.json();
  },
  getSettings: async () => {
    const res = await authFetch('/api/settings');
    return res.json();
  },
  updateSettings: async (data: Record<string, unknown>) => {
    const res = await authFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
    return res.json();
  },
  getDemoState: async () => {
    const res = await authFetch('/api/demo/state');
    return res.json();
  },
  resetDemo: async () => {
    const res = await authFetch('/api/demo/reset', { method: 'POST' });
    return res.json();
  },
  runDemoStep: async (step: number) => {
    const res = await authFetch('/api/demo/step', {
      method: 'POST',
      body: JSON.stringify({ step }),
    });
    return res.json();
  },
  createWsTicket: async (): Promise<{ ticket: string; expiresInMs: number }> => {
    const res = await authFetch('/api/ws/ticket', { method: 'POST' });
    return res.json();
  },
};
