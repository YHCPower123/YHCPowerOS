export interface Topology { parts: [string, string][]; lines: [string, string, string, string][]; main?: string }
export interface Drawing { width: number; height: number }
export const LINE_KINDS: Record<string, [string, string]>;
export function layoutDevice(graph: Topology): Drawing;
export function layoutSection(section: { cores: readonly number[]; armoured?: boolean }): Drawing;
export function drawTopology(holder: Element, drawing: Drawing,
  options?: { title?: string; pick?: (id: string) => void; can?: (id: string) => boolean; chosen?: string | null; flows?: Record<string, number> | null }): void;
export function layoutSite(graph: { nodes: [string, string, string, number, number, number?][]; lines: [string, string, string, string, string?][]; gap?: number }): Drawing;
