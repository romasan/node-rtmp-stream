import { IncomingMessage, ServerResponse } from 'http';
import { v4 as uuid } from 'uuid';
import { getPostPayload } from '../helpers';
import {
	getUserData,
	checkBan,
	addMessage,
	Log,
	getValue,
	send,
	getToken,
} from '../utils';
import { getAuthID } from '../utils/auth';

const DEFAUL_COOLDOWN = 5_000;

const cache: any = {};

export const chat = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.method === 'PUT') {
		const token = getToken(req);
		const postPayload = await getPostPayload(req) as string;

		const user: any = getUserData(token);

		if (checkBan({ nick: user?.name, mute: true })) {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('fail');

			Log('Error: failed add message (banned/muted user)', token);

			return;
		}

		const cd = getValue('cooldown');
		// One account can hold many tokens; cooldown follows the account, not the cookie.
		const cacheKey = getAuthID(token) || token;

		if (
			cache[cacheKey] &&
			(Date.now() - cache[cacheKey].time) < (typeof cd === 'number' ? cd : DEFAUL_COOLDOWN)
		) {
			cache[cacheKey].time = Date.now();

			res.writeHead(429, { 'Content-Type': 'text/plain' });
			res.end('fail');

			send(token, 'chatMessage', {
				id: uuid(),
				time: Date.now(),
				text: 'слишком частые сообщения',
				name: 'Bot',
				area: 'system',
			});

			Log('Error: failed add message (cooldown)', token);

			return;
		}

		if (
			cache[cacheKey] &&
			cache[cacheKey].text === postPayload.slice(0, 100)
		) {
			cache[cacheKey].time = Date.now();

			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('fail');

			send(token, 'chatMessage', {
				id: uuid(),
				time: Date.now(),
				text: 'сообщение удалено из-за спама',
				name: 'Bot',
				area: 'system',
			});

			Log('Error: failed add message (duplicate messages)', token);

			return;
		}

		cache[cacheKey] = {
			time: Date.now(),
			text: postPayload.slice(0, 100),
		}

		if (typeof postPayload === 'string') {
			addMessage(token, postPayload);

			Log('Chat new message:', postPayload);

			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('ok');
		} else {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('fail');
		}
	} else {
		res.writeHead(200, { 'Content-Type': 'text/plain' });
		res.end('fail');
	}
};
