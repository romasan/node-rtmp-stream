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
	server: {
		host,
		auth: {
			steam: { key, redirectUri },
		},
	},
} = require('../../config.json');

const STEAM_LOGIN = 'https://steamcommunity.com/openid/login';
const STEAM_ID_PREFIX = 'https://steamcommunity.com/openid/id/';
const STATE_PROVIDER = 'steam';

const getQuery = (reqUrl: string) => url.parse(reqUrl, true).query as Record<string, unknown>;

const getString = (value: unknown) => typeof value === 'string' ? value : '';

/**
 * OpenID 2.0 assertions are unsigned claims until Steam confirms them.
 * Asking the provider back is the only way to know the response was not forged.
 */
const verifyAssertion = async (reqUrl: string): Promise<string | null> => {
	const query = getQuery(reqUrl);

	if (getString(query['openid.mode']) !== 'id_res') {
		return null;
	}

	if (getString(query['openid.op_endpoint']) !== STEAM_LOGIN) {
		return null;
	}

	const claimedId = getString(query['openid.claimed_id']);

	if (!claimedId.startsWith(STEAM_ID_PREFIX)) {
		return null;
	}

	const signed = getString(query['openid.signed']).split(',');

	if (!['claimed_id', 'identity', 'return_to'].every((field) => signed.includes(field))) {
		return null;
	}

	const expectedReturnTo = new URL(redirectUri);
	const returnTo = getString(query['openid.return_to']);

	if (!returnTo) {
		return null;
	}

	let returned: URL;

	try {
		returned = new URL(returnTo);
	} catch (error) {
		return null;
	}

	if (
		returned.origin !== expectedReturnTo.origin ||
		returned.pathname !== expectedReturnTo.pathname
	) {
		return null;
	}

	const params = new URLSearchParams();

	Object.entries(query).forEach(([param, value]) => {
		if (param.startsWith('openid.') && typeof value === 'string') {
			params.append(param, value);
		}
	});

	params.set('openid.mode', 'check_authentication');

	const response = await fetch(STEAM_LOGIN, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/x-www-form-urlencoded',
		},
		body: params,
	});
	const body = await response.text();

	if (!/^is_valid:true$/m.test(body)) {
		return null;
	}

	return claimedId.slice(STEAM_ID_PREFIX.length);
};

const steam = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.url?.startsWith('/auth/steam')) {
		if (req.url.startsWith('/auth/steam/callback')) {
			try {
				const query = getQuery(req.url);

				if (!checkOAuthState(STATE_PROVIDER, req, query.state)) {
					throw new Error('Steam auth state mismatch');
				}

				const steamID = await verifyAssertion(req.url);

				if (!steamID) {
					throw new Error('Steam assertion rejected');
				}

				const urlEncoded = new URLSearchParams();

				urlEncoded.append('key', key);
				urlEncoded.append('steamids', steamID);

				const respUserInfo = await fetch(`https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?${urlEncoded}`);
				const jsonUserInfo = await respUserInfo.json();

				if (!jsonUserInfo.response.players[0]) {
					throw new Error('Error: failed GetPlayerSummaries');
				}

				authorizeUser(ensureSession(req, res), {
					...jsonUserInfo,
					_authType: 'steam',
				});

				res.writeHead(302, { Location: host });
				res.end();
			} catch (error) {
				Log('Steam auth error:', error);

				res.writeHead(200, {'Content-Type': 'text/html'});
				res.end('Ошибка, <a href="/auth/steam">попробуйте ещё раз</a>');
			}

		} else {
			if (redirectOAuthToCallbackHost(STATE_PROVIDER, req, res, redirectUri)) {
				return true;
			}

			const urlEncoded = new URLSearchParams();
			const state = createOAuthState(STATE_PROVIDER, res);
			const returnTo = new URL(redirectUri);

			returnTo.searchParams.set('state', state);

			urlEncoded.append('openid.mode', 'checkid_setup');
			urlEncoded.append('openid.ns', 'http://specs.openid.net/auth/2.0');
			urlEncoded.append('openid.claimed_id', 'http://specs.openid.net/auth/2.0/identifier_select');
			urlEncoded.append('openid.identity', 'http://specs.openid.net/auth/2.0/identifier_select');
			urlEncoded.append('openid.return_to', returnTo.href);

			const url = `${STEAM_LOGIN}?${urlEncoded}`;

			res.writeHead(302, { Location: url });
			res.end();
		}

		return true;
	}

	return false;
};

export default steam;
