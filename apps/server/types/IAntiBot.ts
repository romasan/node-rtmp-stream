export interface AntiBotSettings {
    enabled: boolean;
    action: 'timeout' | 'ban';
    blockIP: boolean;
    timeoutMinutes: number;
    minScore: number;
    minPixels: number;
    windowMinutes: number;
}

export interface AntiBotEvent {
    timestamp: number;
    service: string;
    x: number;
    y: number;
    color: string;
    uuid: string;
    ip?: string;
    nickname: string;
    accountId: string | null;
}

export interface AntiBotAccount {
    id: string;
    accountId: string | null;
    tokens: string[];
    nicknames: string[];
    services: string[];
    ips: string[];
    pixels: number;
    firstTimestamp: number;
    lastTimestamp: number;
    signals: string[];
    score: number;
    autoEligible: boolean;
    medianIntervalMs: number | null;
    matchingRatio: number;
    rapidCount: number;
    straightPixels: number;
    rasterRows: number;
    relatedAccounts: string[];
    examples: Array<{ timestamp: number; x: number; y: number }>;
    restriction?: true | number | false;
    ipRestrictions?: Record<string, true | number>;
    dismissedUntil?: number;
    protected?: boolean;
}

export interface AntiBotReport {
    generatedAt: number;
    from: number;
    events: number;
    truncated: boolean;
    accounts: AntiBotAccount[];
    groups: Array<{ ids: string[]; matches: number; windows: number; lift: number }>;
}

export interface AntiBotAudit {
    at: number;
    actor: string;
    id: string;
    action: string;
    until?: true | number;
    ips: string[];
    signals: string[];
    score: number;
}

export interface AntiBotState {
    settings: AntiBotSettings;
    report: AntiBotReport | null;
    running: boolean;
    error: string;
    audit: AntiBotAudit[];
}
