import { IncomingMessage, ServerResponse } from 'http';
import { getPostPayload } from '../../helpers';
import { getAdminAccess, getModeratorEntries, getModerationUsers } from '../../utils/auth';
import { getToken } from '../../utils/sessions';
import { getStateDatabase } from '../../utils/db/state';
import { recordAdminAction } from '../../utils/adminActions';
import { moderationBlocks, ModerationBlock } from '../../constants/moderation';

export const access = (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(getAdminAccess(getToken(req))));
};

export const moderation = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        if (!['GET', 'PUT', 'DELETE'].includes(req.method || '')) {
            res.writeHead(405); res.end(); return;
        }
        if (req.method !== 'GET') {
            const payload: any = await getPostPayload(req, 'json');
            if (typeof payload?.id !== 'string' || !/^(twitch|discord|steam|telegram|vk|local):[^:\s]+$/.test(payload.id)) throw new Error('Укажите ID учётной записи вида twitch:123.');
            if (req.method === 'PUT' && (!Array.isArray(payload.permissions) || !payload.permissions.every((key: string) => Object.prototype.hasOwnProperty.call(moderationBlocks, key)))) throw new Error('Некорректные права.');
            const entries = getStateDatabase().read('moderation').accounts || {};
            const before = getModeratorEntries()[payload.id] || null;
            const name = getModerationUsers().find(user => user.id === payload.id)?.name || before?.name || payload.id;
            entries[payload.id] = { name, permissions: req.method === 'DELETE' ? [] : [...new Set(payload.permissions)] as ModerationBlock[], disabled: req.method === 'DELETE' };
            getStateDatabase().write('moderation', { accounts: entries });
            recordAdminAction(req, req.method === 'DELETE' ? 'moderator.remove' : 'moderator.save', { id: payload.id, before, after: entries[payload.id] });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ accounts: getModeratorEntries(), users: getModerationUsers(), blocks: moderationBlocks }));
    } catch (error) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Ошибка сохранения.' }));
    }
};

export const actions = (req: IncomingMessage, res: ServerResponse) => {
    const before = Number(new URL(req.url!, 'http://localhost').searchParams.get('before') || Number.MAX_SAFE_INTEGER);
    res.setHeader('Cache-Control', 'no-store');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(getStateDatabase().getAdminActions(Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER)));
};
