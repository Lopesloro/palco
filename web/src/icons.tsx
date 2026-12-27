import {
  Asterisk, Bot, Braces, Eye, Gem, Globe, Hexagon, PenLine, Smartphone, SquareTerminal, StickyNote, Users, type LucideIcon,
} from 'lucide-react';
import type { AgentType, NodeType, PalcoNode, TerminalData } from './types';

export const AGENT_ICON: Record<AgentType, LucideIcon> = {
  claude_code: Asterisk, codex: Hexagon, opencode: Braces, gemini: Gem, muse: Eye, shell: SquareTerminal, custom: Bot,
};
export const NODE_ICON: Record<NodeType, LucideIcon> = {
  terminal: SquareTerminal, note: StickyNote, portal: Globe, band: Users, drawing: PenLine, device: Smartphone,
};
export const iconOf = (n: PalcoNode): LucideIcon => (n.type === 'terminal' ? AGENT_ICON[(n.data as TerminalData).agentType] ?? Bot : NODE_ICON[n.type]);

/** The colored tile that identifies a card everywhere: header, sidebar, palette, menus. */
export function Tile({ icon: I, color, emoji, size = 20 }: { icon: LucideIcon; color: string; emoji?: string; size?: number }) {
  return (
    <span className="tile" style={{ ['--c' as string]: color, width: size, height: size }}>
      {emoji ? <span className="tile-emoji">{emoji}</span> : <I size={Math.round(size * 0.62)} strokeWidth={2.2} />}
    </span>
  );
}
