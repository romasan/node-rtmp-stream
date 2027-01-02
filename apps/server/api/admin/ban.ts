import { recordAdminAction } from '../../utils/adminActions';
import { IncomingMessage, ServerResponse } from 'http';
import { getPostPayload } from '../../helpers';
import { ban as banTool } from '../../utils/bans';

export const ban = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.method === 'PUT') {
		try {
		const payload: any = await getPostPayload(req, 'json');
		const { type, value, time } = payload;
		if (time !== undefined && (!Number.isFinite(time) || time < 0)) throw new Error('Invalid ban duration');

		banTool(type, value, time && (Date.now() + time));
		recordAdminAction(req, 'ban', { type, value, duration: time || null });

		res.writeHead(200, { 'Content-Type': 'text/plain' });
		res.end('ok');
		} catch {
			res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end('fail');
		}

		return;
	}

	res.writeHead(200, { 'Content-Type': 'text/plain' });
	res.end('fail');
};
