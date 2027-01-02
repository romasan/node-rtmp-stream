import fs from 'fs';
import path from 'path';
import { Worker } from 'worker_threads';
import { repoRoot } from '../repoRoot';
import { IPixel } from '../types';
import { AntiBotAccount, AntiBotAudit, AntiBotEvent, AntiBotReport, AntiBotSettings, AntiBotState } from '../types/IAntiBot';
import { getAuthID, checkIsAdmin } from './auth';
import { ban, unban, getBans } from './bans';
import { Log } from './log';

const file = path.join(repoRoot, 'db/antibot.json');
const MAX_EVENTS = 20_000;
const HOUR = 3_600_000;
export const defaultAntiBotSettings: AntiBotSettings = {
    enabled: false, action: 'timeout', blockIP: true, timeoutMinutes: 15,
    minScore: 80, minPixels: 40, windowMinutes: 30,
};
let settings = { ...defaultAntiBotSettings };
let audit: AntiBotAudit[] = [];
let dismissed: Record<string, number> = {};
let handled: Record<string, number> = {};
let events: AntiBotEvent[] = [];
let droppedAt = 0;
let report: AntiBotReport | null = null;
let running = false;
let error = '';
let revision = 0;
let started = false;

export const validateAntiBotSettings = (value: any): AntiBotSettings => {
    if (!value || typeof value.enabled !== 'boolean' || typeof value.blockIP !== 'boolean' ||
        !['timeout', 'ban'].includes(value.action)) throw new Error('Некорректные настройки автоматики.');
    for (const [key, min, max] of [['timeoutMinutes', 1, 10080], ['minScore', 50, 100], ['minPixels', 20, 1000], ['windowMinutes', 5, 60]] as const) {
        if (!Number.isInteger(value[key]) || value[key] < min || value[key] > max) throw new Error(`Недопустимое значение ${key}: ${min}–${max}.`);
    }
    return Object.fromEntries(Object.keys(defaultAntiBotSettings).map(key => [key, value[key]])) as unknown as AntiBotSettings;
};

try {
    if (fs.existsSync(file)) {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        settings = validateAntiBotSettings({ ...defaultAntiBotSettings, ...saved.settings });
        audit = Array.isArray(saved.audit) ? saved.audit.slice(0, 200) : [];
        dismissed = saved.dismissed || {};
        handled = saved.handled || {};
    }
} catch (cause) {
    settings = { ...defaultAntiBotSettings };
    error = 'Не удалось загрузить настройки антибота; автоматика выключена.';
    Log(error, cause);
}

const save = () => {
    const now = Date.now();
    dismissed = Object.fromEntries(Object.entries(dismissed).filter(([, until]) => until > now).slice(-2000));
    handled = Object.fromEntries(Object.entries(handled).slice(-2000));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ settings, audit: audit.slice(0, 200), dismissed, handled }, null, 2));
    fs.renameSync(file + '.tmp', file);
};

const active = (value: any): value is true | number => value === true || (typeof value === 'number' && value > Date.now());
const protectedAccount = (row: AntiBotAccount) => row.services.includes('local') || row.tokens.some(checkIsAdmin);

export const recordAntiBotPixel = (pixel: IPixel, live: boolean) => {
    const timestamp = pixel.time || 0;
    if (!Number.isSafeInteger(timestamp) || timestamp < Date.now() - HOUR || timestamp > Date.now() + 1000 ||
        !Number.isSafeInteger(pixel.x) || !Number.isSafeInteger(pixel.y) || !/^#[0-9a-f]{6}$/i.test(pixel.color) || !pixel.uuid || !pixel.area) return;
    // Legacy logs have no immutable account ID. Never infer it from today's login.
    events.push({ timestamp, service: pixel.area, x: pixel.x, y: pixel.y, color: pixel.color,
        uuid: pixel.uuid, ip: pixel.ip, nickname: pixel.nickname || '', accountId: live ? getAuthID(pixel.uuid) || null : null });
    if (events.length > MAX_EVENTS) {
        const removed = events.splice(0, events.length - MAX_EVENTS);
        droppedAt = Math.max(droppedAt, ...removed.map(event => event.timestamp));
    }
};

const restrict = (row: AntiBotAccount, action: 'ban' | 'timeout', minutes: number, actor: string, ips = row.ips) => {
    const until = action === 'ban' ? true : Date.now() + minutes * 60_000;
    const targets = row.accountId ? [['account', row.accountId]] : row.tokens.map(token => ['token', token]);
    if (settings.blockIP) ips.forEach(ip => targets.push(['ip', ip]));
    const current = getBans();
    for (const [type, value] of targets) {
        const previous = current[type]?.[value];
        // A short timeout must never replace an existing permanent/longer ban.
        if (previous === true || (typeof previous === 'number' && until !== true && previous >= until)) continue;
        ban(type, value, until === true ? 0 : until);
    }
    handled[row.id] = row.lastTimestamp;
    audit.unshift({ at: Date.now(), actor, id: row.id, action, until, ips: settings.blockIP ? ips : [], signals: row.signals, score: row.score });
    audit = audit.slice(0, 200);
    save();
};

export const getAntiBotState = (): AntiBotState => {
    const bans = getBans();
    return { settings: { ...settings }, running, error, audit: audit.slice(0, 200), report: report && {
        ...report, accounts: report.accounts.map(row => {
            const values = row.accountId ? [bans.account?.[row.accountId]] : row.tokens.map(token => bans.token?.[token]);
            const restriction = values.includes(true) ? true : Math.max(0, ...values.filter(value => typeof value === 'number' && active(value))) || false;
            return { ...row, restriction, ipRestrictions: Object.fromEntries(row.ips.filter(ip => active(bans.ip?.[ip])).map(ip => [ip, bans.ip[ip]])),
                dismissedUntil: dismissed[row.id] || 0, protected: protectedAccount(row) };
        }),
    } };
};

export const updateAntiBotSettings = (value: unknown, actor: string) => {
    const next = validateAntiBotSettings(value);
    const previous = settings;
    const previousAudit = audit;
    settings = next;
    revision++;
    audit = [{ at: Date.now(), actor, id: 'settings', action: next.enabled ? `auto-${next.action}` : 'auto-off', ips: [], signals: [], score: 0 }, ...audit].slice(0, 200);
    try { save(); } catch (cause) { settings = previous; audit = previousAudit; throw cause; }
};

export const moderateAntiBotAccount = (id: string, action: string, minutes: number, actor: string) => {
    const row = report?.accounts.find(item => item.id === id);
    if (!row) throw new Error('Запись отсутствует в текущем отчёте. Обновите список.');
    if (action === 'ban' || action === 'timeout') {
        if (action === 'timeout' && (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080)) throw new Error('Таймаут: от 1 до 10080 минут.');
        restrict(row, action, minutes, actor);
        return;
    }
    if (!['unban', 'dismiss', 'restore'].includes(action)) throw new Error('Неизвестное действие.');
    if (action === 'restore') delete dismissed[id];
    else dismissed[id] = Date.now() + 24 * HOUR;
    if (action === 'unban') {
        // IPs may also restrict other accounts. Manage those separately in Bans.
        if (row.accountId) unban('account', row.accountId);
        else row.tokens.forEach(token => unban('token', token));
    }
    handled[id] = row.lastTimestamp;
    audit.unshift({ at: Date.now(), actor, id, action, ips: [], signals: row.signals, score: row.score });
    audit = audit.slice(0, 200);
    save();
};

export const runAntiBotAnalysis = async () => {
    if (running) return;
    running = true;
    const runRevision = revision;
    const now = Date.now();
    const from = now - settings.windowMinutes * 60_000;
    events = events.filter(event => event.timestamp >= now - HOUR);
    const snapshot = events.filter(event => event.timestamp >= from);
    const truncated = droppedAt >= from;
    try {
        const result: Pick<AntiBotReport, 'accounts' | 'groups'> = await new Promise((resolve, reject) => {
            let responded = false;
            const source = __filename.endsWith('.ts');
            const worker = new Worker(path.join(__dirname, source ? 'antibotWorker.ts' : 'antibotWorker.js'), {
                ...(source ? { execArgv: ['-r', require.resolve('ts-node/register/transpile-only')],
                    env: { ...process.env, TS_NODE_PROJECT: path.join(__dirname, '../tsconfig.json') } } : {}),
                workerData: { events: snapshot, settings: { ...settings } }, resourceLimits: { maxOldGenerationSizeMb: 128 },
            });
            const timer = setTimeout(() => { responded = true; void worker.terminate(); reject(new Error('Анализ превысил лимит 15 секунд.')); }, 15_000);
            worker.once('message', result => { responded = true; clearTimeout(timer); resolve(result); });
            worker.once('error', cause => { responded = true; clearTimeout(timer); reject(cause); });
            worker.once('exit', code => { clearTimeout(timer); if (!responded) reject(new Error(`Поток анализа завершился без отчёта (код ${code}).`)); });
        });
        if (runRevision !== revision) return; // Never apply a report calculated with superseded settings.
        report = { ...result, generatedAt: now, from, events: snapshot.length, truncated };
        error = '';
        if (!settings.enabled || truncated) return;
        for (const row of report.accounts) {
            if (!row.autoEligible || protectedAccount(row) || dismissed[row.id] > Date.now() || handled[row.id] >= row.lastTimestamp) continue;
            if (row.accountId && active(getBans().account?.[row.accountId])) continue;
            restrict(row, settings.action, settings.timeoutMinutes, 'auto');
        }
    } catch (cause) {
        error = cause instanceof Error ? cause.message : 'Не удалось выполнить анализ.';
        Log('Anti-bot analysis failed', error);
    } finally { running = false; }
};

export const initAntiBot = () => {
    if (started) return;
    started = true;
    void runAntiBotAnalysis();
    setInterval(() => { void runAntiBotAnalysis(); }, 30_000).unref();
};

// Discard evidence and in-flight reports based on the removed pixel history.
export const resetAntiBotPixels = () => {
    revision++;
    events = [];
    report = null;
    droppedAt = 0;
};
