import { analyzeEvents } from './antibotAnalysis';
import { AntiBotAccount, AntiBotEvent, AntiBotSettings } from '../types/IAntiBot';

// Scores are heuristic weights, not a probability of cheating.
export const weights: Record<string, number> = { rapid: 35, regular: 25, straight_run: 15, raster_scan: 30, coordinated_path: 25, synchrony: 35 };

export function buildSuspicions(events: AntiBotEvent[], settings: Pick<AntiBotSettings, 'minScore' | 'minPixels'>) {
    type Entry = Omit<AntiBotAccount, 'tokens' | 'nicknames' | 'services' | 'ips' | 'signals' | 'relatedAccounts' | 'score' | 'autoEligible' | 'medianIntervalMs' | 'matchingRatio' | 'rapidCount' | 'straightPixels' | 'rasterRows'> & {
        tokens: Set<string>; nicknames: Set<string>; services: Set<string>; ips: Set<string>; signals: Set<string>; relatedAccounts: Set<string>;
        detail?: ReturnType<typeof analyzeEvents>['accounts'][number];
    };
    const identities = new Map<string, Entry>();
    const input = events.map((event, line) => {
        const id = event.accountId ? `account:${event.accountId}` : `session:${event.uuid}`;
        let entry = identities.get(id);
        if (!entry) {
            entry = { id, accountId: event.accountId, tokens: new Set(), nicknames: new Set(), services: new Set(), ips: new Set(),
                pixels: 0, firstTimestamp: event.timestamp, lastTimestamp: event.timestamp, signals: new Set(), relatedAccounts: new Set(), examples: [] };
            identities.set(id, entry);
        }
        entry.tokens.add(event.uuid);
        if (event.nickname) entry.nicknames.add(event.nickname);
        entry.services.add(event.service);
        if (event.ip) entry.ips.add(event.ip);
        entry.pixels++;
        entry.firstTimestamp = Math.min(entry.firstTimestamp, event.timestamp);
        entry.lastTimestamp = Math.max(entry.lastTimestamp, event.timestamp);
        if (entry.examples.length < 5) entry.examples.push({ timestamp: event.timestamp, x: event.x, y: event.y });
        return { ...event, uuid: id, line: line + 1 };
    });
    const report = analyzeEvents(input);
    for (const row of report.accounts) {
        const entry = identities.get(row.uuid)!;
        entry.detail = row;
        row.signals.forEach(signal => entry.signals.add(signal));
    }
    for (const path of report.coordinatedPaths) {
        const ids = path.accounts.map(account => account.uuid);
        for (const id of ids) {
            identities.get(id)!.signals.add('coordinated_path');
            ids.filter(other => other !== id).forEach(other => identities.get(id)!.relatedAccounts.add(other));
        }
    }
    for (const edge of report.synchronization.edges) {
        for (const id of edge.uuids) {
            identities.get(id)!.signals.add('synchrony');
            edge.uuids.filter(other => other !== id).forEach(other => identities.get(id)!.relatedAccounts.add(other));
        }
    }
    const accounts = [...identities.values()].filter(entry => entry.signals.size).map(entry => {
        const { detail, ...row } = entry;
        const signals = [...entry.signals];
        const score = Math.min(100, signals.reduce((sum, signal) => sum + weights[signal], 0));
        const behavioralCombination = (signals.includes('regular') && (signals.includes('raster_scan') || signals.includes('straight_run'))) ||
            (signals.includes('synchrony') && signals.includes('coordinated_path'));
        return { ...row, tokens: [...entry.tokens], nicknames: [...entry.nicknames], services: [...entry.services], ips: [...entry.ips],
            signals, relatedAccounts: [...entry.relatedAccounts], score,
            autoEligible: Boolean(entry.accountId && !entry.services.has('local') && behavioralCombination &&
                score >= settings.minScore && entry.pixels >= settings.minPixels),
            medianIntervalMs: detail?.regularity.medianIntervalMs ?? null,
            matchingRatio: detail?.regularity.matchingRatio ?? 0, rapidCount: detail?.rapid.count ?? 0,
            straightPixels: detail?.spatial.straightRun?.pixels ?? 0, rasterRows: detail?.spatial.rasterScan?.rows ?? 0 };
    });
    accounts.sort((a, b) => b.score - a.score || b.pixels - a.pixels || a.id.localeCompare(b.id));
    return { accounts, groups: report.synchronization.edges.map(edge => ({ ids: edge.uuids, matches: edge.matches, windows: edge.activeWindows, lift: edge.lift })) };
}

