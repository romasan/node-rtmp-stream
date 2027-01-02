import { recordAdminAction } from '../../utils/adminActions';
import { IncomingMessage, ServerResponse } from 'http';
import { getPostPayload } from '../../helpers';
import { getAuthID, getUserData } from '../../utils/auth';
import { getToken } from '../../utils/sessions';
import { getAntiBotState, moderateAntiBotAccount, runAntiBotAnalysis, updateAntiBotSettings } from '../../utils/antibot';

export const antibot = async (req: IncomingMessage, res: ServerResponse) => {
	res.setHeader('Cache-Control', 'no-store');
	if (!['GET', 'PUT'].includes(req.method || '')) {
		res.writeHead(405, { Allow: 'GET, PUT' }); res.end(); return;
	}
	try {
		if (req.method === 'PUT') {
			const payload: any = await getPostPayload(req, 'json');
			const token = getToken(req);
			const actor = getAuthID(token) || (getUserData(token) as any)?.name || 'moderator';
			if (payload?.command === 'settings') updateAntiBotSettings(payload.settings, actor);
			else if (payload?.command === 'analyze') await runAntiBotAnalysis();
			else if (payload?.command === 'moderate' && typeof payload.id === 'string') {
				moderateAntiBotAccount(payload.id, payload.action, payload.minutes, actor);
			} else throw new Error('Некорректная команда.');
			recordAdminAction(req, 'antibot.' + payload.command, { id: payload.id, action: payload.action, minutes: payload.minutes, settings: payload.settings });
		}
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify(getAntiBotState()));
	} catch (cause) {
		res.writeHead(400, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: cause instanceof Error ? cause.message : 'Не удалось выполнить действие.' }));
	}
};
