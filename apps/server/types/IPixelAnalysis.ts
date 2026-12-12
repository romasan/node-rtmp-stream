export interface AnalysisEvent {
    timestamp: number;
    x: number;
    y: number;
    color: string;
    uuid: string;
    service?: string;
    ip?: string;
    nickname?: string;
    line?: number;
}
export type AnalysisPoint = Pick<AnalysisEvent, 'timestamp' | 'x' | 'y' | 'line'>;
export interface AnalysisAccount {
    uuid: string;
    pixels: number;
    events: AnalysisEvent[];
    services: Set<string>;
    nicknames: Set<string>;
    ips: Set<string>;
}
export interface AnalysisEpisode {
    pixels: number;
    start: AnalysisPoint;
    end: AnalysisPoint;
}
export interface StraightRun extends AnalysisEpisode { dx: number; dy: number; }
export interface RasterScan extends AnalysisEpisode {
    rows: number;
    bounds: { minX: number; maxX: number; minY: number; maxY: number };
}
export interface CoordinatedPath extends AnalysisEpisode {
    color: string;
    dx: number;
    dy: number;
    accountSwitches: number;
    accounts: Array<{ uuid: string; pixels: number; nicknames: string[] }>;
    placements: Array<AnalysisPoint & { uuid: string }>;
}
export interface SynchronizationEdge {
    uuids: [string, string];
    matches: number;
    controlMatches: number;
    activeWindows: number;
    lift: number;
    examples: Array<{ delayMs: number; color: string; pixels: Array<AnalysisPoint & { uuid: string }> }>;
}
export interface SynchronizationCluster {
    uuids: string[];
    relatedPathIndexes: number[];
    edgeCount: number;
    density: number;
    accounts: Array<{ uuid: string; nicknames: string[] }>;
    evidence: string;
}
