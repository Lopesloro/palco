export type NodeType = 'terminal' | 'note' | 'portal' | 'band' | 'drawing' | 'device';

export interface TerminalData {
  name: string;
  command: string;
  cwd: string;
  agentType: AgentType;
  presetId?: string;
  roleId?: string;
  color: string;
  icon?: string;
  chat: boolean;
  maestro?: boolean;
  ombro?: boolean;
}

export interface NoteData {
  name: string;
  color: string;
  locked: boolean;
  stack?: string;
  preview: boolean;
}

export interface PortalData {
  name: string;
  url: string;
  viewport: { width: number; height: number };
  ua?: 'desktop' | 'ios' | 'android';
}

export interface DeviceData {
  name: string;
  platform: 'android' | 'ios';
  deviceId?: string;
}

export interface BandData {
  name: string;
  members: string[];
  color: string;
  icon?: string;
}

export interface DrawingData {
  kind: 'pen' | 'arrow' | 'rect' | 'ellipse' | 'text';
  points: [number, number][];
  color: string;
  width: number;
  text?: string;
}

export interface PalcoNode<T = unknown> {
  id: string;
  type: NodeType;
  floorId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  data: T;
  createdAt: string;
}

/** Where a rope is tied on a card: a side and how far along it (0 = top/left end, 1 = bottom/right end). */
export interface Anchor {
  side: 't' | 'r' | 'b' | 'l';
  at: number;
}

export interface Edge {
  id: string;
  a: string;
  b: string;
  /** Missing anchors float: the rope leaves from the side that faces the other card. */
  anchorA?: Anchor;
  anchorB?: Anchor;
  createdAt: string;
}

export type FloorState = 'working' | 'blocked' | 'review' | 'done';

export interface Floor {
  id: string;
  name: string;
  dir: string;
  ground: boolean;
  git: boolean;
  branch?: string;
  baseBranch?: string;
  unloaded?: boolean;
  status?: { text: string; state?: FloorState; progress?: string; updatedAt: string };
  createdAt: string;
}

export type AgentType = 'claude_code' | 'codex' | 'opencode' | 'gemini' | 'muse' | 'shell' | 'custom';

export interface Preset {
  id: string;
  name: string;
  command: string;
  agentType: AgentType;
  chat: boolean;
  quickStart: boolean;
  maestro: boolean;
  color: string;
  /** Role every terminal created from this preset starts with (e.g. Muse as the critic). */
  roleId?: string;
}

/** How hard a task is; the orchestrator sends each level to the preset chosen in Settings. */
export type Tier = 'easy' | 'standard' | 'hard' | 'review';

export interface NvidiaStatus {
  hasKey: boolean;
  model: string;
}

/** A shell command suggested by the NVIDIA model. It only runs after the human approves this exact text. */
export interface Proposal {
  id: string;
  nodeId: string;
  /** What the human asked for, in their words. */
  goal: string;
  /** 1 for the first command of a goal, 2 for the follow-up, and so on. */
  step: number;
  /** thinking: waiting for the model; pending: waiting for the human; running: approved, output not settled yet. */
  status: 'thinking' | 'pending' | 'running' | 'done' | 'rejected' | 'failed';
  command: string;
  explain: string;
  risk: 'low' | 'medium' | 'high';
  /** Why the risk is not low, in one line. */
  riskNote?: string;
  /** What a second model said against the command; null when none answered. safe goes from 0 to 1. */
  duel?: { safe: number; why?: string; model: string } | null;
  /** Keep proposing the next step from the command's output (sends that output to NVIDIA). */
  follow: boolean;
  /** Final answer when the goal is finished, or the error message when it failed. */
  message?: string;
  model: string;
  at: string;
}

export interface Role {
  id: string;
  name: string;
  prompt: string;
  scope: 'global' | 'workspace';
}

export interface RoutineSchedule {
  cron?: string;
  every?: string;
  at?: string;
  once?: string;
}

export interface Routine {
  id: string;
  name: string;
  kind: 'command' | 'prompt' | 'reminder';
  target?: string;
  command: string;
  schedule: RoutineSchedule;
  enabled: boolean;
  skipIfBusy: boolean;
  lastRunAt?: string;
  lastResult?: string;
}

export interface PartituraItem {
  ref: string;
  type: NodeType;
  dx: number;
  dy: number;
  w: number;
  h: number;
  data: unknown;
  note?: string;
}

export interface Partitura {
  id: string;
  name: string;
  items: PartituraItem[];
  edges: [string, string][];
  createdAt: string;
}

export interface Workspace {
  id: string;
  name: string;
  dir: string;
  createdAt: string;
  lastOpenedAt: string;
  floors: Floor[];
  nodes: PalcoNode[];
  edges: Edge[];
  viewport: Record<string, { x: number; y: number; zoom: number }>;
  roles: Role[];
  routines: Routine[];
  unloaded?: boolean;
}

export interface Config {
  version: 1;
  token: string;
  port: number;
  presets: Preset[];
  roles: Role[];
  partituras: Partitura[];
  workspaceOrder: string[];
  settings: {
    idleMs: number;
    terminalFontSize: number;
    theme: 'system' | 'dark' | 'light';
    notifications: boolean;
    ombro?: boolean;
    /** rope: braided, sags and swings; cable: smooth curve; straight: direct line. */
    ropeStyle?: 'rope' | 'cable' | 'straight';
    /** Preset id per task level. */
    tiers?: Partial<Record<Tier, string>>;
    nvidiaModel?: string;
  };
  /** One-time upgrades already applied to this file. */
  migrations?: string[];
}

export interface ChatEntry {
  id: string;
  ts: string;
  from: 'user' | 'agent' | 'peer' | 'system';
  name?: string;
  text: string;
  attachments?: string[];
}
