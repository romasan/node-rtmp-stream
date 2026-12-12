import url from 'url';
import fetch from 'node-fetch';
import { IncomingMessage, ServerResponse } from 'http';
import { getPostPayload } from '../../helpers';
import {
	authorizeUser,
	ensureSession,
	Log,
} from '../../utils';

const {
	server: {
		host,
	},
} = require('../../config.json');

const vk = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.url?.startsWith('/auth/vk')) {
		try {
			const query: any = url.parse(req.url, true).query;
			const params = req.method === 'POST'
				? new URLSearchParams((await getPostPayload(req)) as string)
				: new URLSearchParams();
			const accessToken = params.get('access_token');
			// Keep the old ID-token callback working for already deployed login pages.
			const idToken = typeof query.token === 'string' && query.token !== 'undefined' ? query.token : '';

			if (!accessToken && !idToken) {
				Log('VK auth error: empty token');

				res.writeHead(200, {'Content-Type': 'text/html'});
				res.end(`Ошибка, <a href="${new URL('/login/?vk', host).href}">попробуйте ещё раз</a>`);

				return true;
			}

			const urlEncoded = new URLSearchParams();

			urlEncoded.append(accessToken ? 'access_token' : 'id_token', accessToken || idToken);

			const endpoint = accessToken ? 'user_info' : 'public_info';
			const resp = await fetch(`https://id.vk.com/oauth2/${endpoint}?client_id=52936975`, {
				method: 'POST',
				body: urlEncoded,
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
				},
			});
			const { user } = await resp.json();

			if (!resp.ok || !user?.user_id || !user.first_name) {
				Log('VK auth error: empty user data');

				res.writeHead(200, {'Content-Type': 'text/html'});
				res.end(`Ошибка, <a href="${new URL('/login/?vk', host).href}">попробуйте ещё раз</a>`);

				return true;
			}

			authorizeUser(ensureSession(req, res), {
				...user,
				_authType: 'vk',
			});

			res.writeHead(302, { Location: host });
			res.end();
		} catch (error) {
			Log('VK auth error:', error);

			res.writeHead(200, {'Content-Type': 'text/html'});
			res.end(`Ошибка, <a href="${new URL('/login/?vk', host).href}">попробуйте ещё раз</a>`);
		}

		return true;
	}

	return false;
};

export default vk;
