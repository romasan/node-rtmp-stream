import { repoRoot } from '../../repoRoot';
import fetch from 'node-fetch';
import url from 'url';
import { IncomingMessage, ServerResponse } from 'http';
import {
	authorizeUser,
	ensureSession,
	Log,
} from '../../utils';
import {
	checkOAuthState,
	createOAuthState,
	redirectOAuthToCallbackHost,
} from '../../helpers';

const {
	discord: {
		protocol: hoopProtocol,
		host: hoopHost,
		port: hoopPort,
	}
} = require(repoRoot + '/hoops/config.json');

const {
	server: {
		host,
		auth: {
			discord: { clientId, clientSecret, redirectUri },
		},
	},
} = require('../../config.json');

if (hoopProtocol !== 'https' && !['localhost', '127.0.0.1', '::1'].includes(hoopHost)) {
	Log('Warning: Discord auth service is reached over plain HTTP; secrets and tokens are not encrypted in transit');
}

const discord = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.url?.startsWith('/auth/discord')) {
		if (req.url.startsWith('/auth/discord/callback')) {
			try {
				const query: any = url.parse(req.url, true).query;
				const urlEncoded = new URLSearchParams();

				if (!checkOAuthState('discord', req, query.state)) {
					throw new Error('Discord auth state mismatch');
				}

				urlEncoded.append('client_id', clientId);
				urlEncoded.append('client_secret', clientSecret);
				urlEncoded.append('code', query.code);
				urlEncoded.append('grant_type', 'authorization_code');
				urlEncoded.append('redirect_uri', redirectUri);
				urlEncoded.append('scope', 'identify+email');

				const respToken = await fetch(`${hoopProtocol}://${hoopHost}:${hoopPort}/auth/discord/callback`, {
					method: 'POST',
					body: JSON.stringify({
						clientId,
						clientSecret,
						code: query.code,
						redirectUri,
					}),
				});

				const jsonToken = await respToken.json();

				if (!jsonToken?.access_token) {
					throw new Error('Error: failed exchange discord code');
				}

				// Never carry the access token in a query string: proxies and access logs keep it.
				const respUserInfo = await fetch(`${hoopProtocol}://${hoopHost}:${hoopPort}/auth/discord/api/users/@me`, {
					headers: {
						Authorization: `${jsonToken.token_type || 'Bearer'} ${jsonToken.access_token}`,
					},
				});

				const jsonUserInfo = await respUserInfo.json();

				if (!jsonUserInfo.id) {
					throw new Error('Error: failed load user info');
				}

				authorizeUser(ensureSession(req, res), {
					...jsonUserInfo,
					_authType: 'discord',
				});

				res.writeHead(302, { Location: host });
				res.end();
			} catch (error) {
				Log('Discord auth error:', error);

				res.writeHead(200, {'Content-Type': 'text/html'});
				res.end('Ошибка, <a href="/auth/discord">попробуйте ещё раз</a>');
			}

		} else {
			if (redirectOAuthToCallbackHost('discord', req, res, redirectUri)) {
				return true;
			}

			const urlEncoded = new URLSearchParams();
			const state = createOAuthState('discord', res);

			urlEncoded.append('client_id', clientId);
			urlEncoded.append('response_type', 'code');
			urlEncoded.append('redirect_uri', redirectUri);
			urlEncoded.append('state', state);

			const url = `https://discord.com/oauth2/authorize?${urlEncoded}&scope=identify+email`;

			res.writeHead(302, { Location: url });
			res.end();
		}

		return true;
	}

	return false;
};

export default discord;
