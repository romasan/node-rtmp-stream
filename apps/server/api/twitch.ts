import { IncomingMessage, ServerResponse } from 'http';
import fetch from 'node-fetch';
import { v4 as uuid } from 'uuid';
import { getPostPayload, getIPAddress } from '../helpers';
import { addSession, authorizeUser, removeUser, getUserByToken, checkBan, checkSession } from '../utils';
import { issueTwitchTicket } from '../utils/twitchTransport';
import { pix } from './pix';

const { server } = require('../config.json');
const jwt = require('jsonwebtoken');
const sessions = new Map<string, { token: string; expires: number; user: string }>();
const profiles = new Map<string, { data: any; expires: number }>();
let appToken: { value: string; expires: number } | undefined;
let appTokenRequest: Promise<string> | undefined;

async function twitchAppToken(): Promise<string> {
	if (appToken && appToken.expires > Date.now()) return appToken.value;
	if (appTokenRequest) return appTokenRequest;
	appTokenRequest = (async () => {
		const response = await fetch('https://id.twitch.tv/oauth2/token', {
			method: 'POST',
			body: new URLSearchParams({ client_id: server.auth.twitch.clientId,
				client_secret: server.auth.twitch.clientSecret, grant_type: 'client_credentials' }),
			timeout: 10_000,
		});
		const data = await response.json();
		if (!response.ok || !data.access_token) throw new Error('Twitch token unavailable');
		appToken = { value: data.access_token, expires: Date.now() + Math.max(0, Number(data.expires_in) - 60) * 1000 };
		return appToken.value;
	})();
	try { return await appTokenRequest; } finally { appTokenRequest = undefined; }
}

async function profile(id: string) {
	const cached = profiles.get(id);
	if (cached && cached.expires > Date.now()) return cached.data;
	const response = await fetch(`https://api.twitch.tv/helix/users?id=${encodeURIComponent(id)}`, {
		headers: { 'Client-ID': server.auth.twitch.clientId, Authorization: `Bearer ${await twitchAppToken()}` },
		timeout: 10_000,
	});
	if (response.status === 401) appToken = undefined;
	const result = await response.json();
	if (!response.ok || result.data?.[0]?.id !== id || !result.data[0].display_name) throw new Error('Twitch profile unavailable');
	if (profiles.size >= 2000) profiles.clear();
	profiles.set(id, { data: result.data[0], expires: Date.now() + 5 * 60_000 });
	return result.data[0];
}

function verify(token: unknown) {
	const config = server.auth?.twitchExtension;
	if (!config?.extensionId || !config.jwtSecret) throw new Error('Twitch extension is not configured');
	if (typeof token !== 'string' || token.length > 8192) throw new Error('Invalid Twitch token');
	const claims = jwt.verify(token, Buffer.from(config.jwtSecret, 'base64'), { algorithms: ['HS256'] });
	if (typeof claims === 'string' || !Number.isFinite(claims.exp) || claims.exp! * 1000 <= Date.now()
		|| !['viewer', 'moderator', 'broadcaster'].includes(claims.role)
		|| !/^[AU][a-zA-Z0-9_-]+$/.test(claims.opaque_user_id || '')
		|| !/^\d+$/.test(claims.channel_id || '')
		|| (config.channelIds?.length && !config.channelIds.includes(claims.channel_id))) throw new Error('Invalid Twitch identity');
	return claims;
}

function reply(res: ServerResponse, status: number, data: object) {
	res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
	res.end(JSON.stringify(data));
}

export const twitchSession = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); reply(res, 405, { error: 'Method not allowed' }); return; }
	const origin = req.headers.origin;
	const config = server.auth?.twitchExtension;
	if (!origin || !(origin === `https://${config?.extensionId}.ext-twitch.tv` || server.originAlias?.includes(origin))) {
		reply(res, 403, { error: 'Origin not allowed' }); return;
	}
	let claims;
	try { claims = verify((await getPostPayload(req, 'json', 10 * 1024) as any)?.token); }
	catch { reply(res, 401, { error: 'Invalid Twitch authorization' }); return; }
	const key = `${claims.channel_id}:${claims.opaque_user_id}`;
	const user = /^\d+$/.test(claims.user_id || '') ? claims.user_id as string : '';
	const existing = sessions.get(key);
	// Bans must be checked before allocating a new session or consulting Helix.
	const ip = getIPAddress(req) || '';
	if (checkBan({ ip, token: existing?.token || '' })) { reply(res, 403, { error: 'Access denied' }); return; }
	try {
		const userProfile = user ? await profile(user) : undefined;
		for (const [sessionKey, entry] of sessions) {
			if (entry.expires <= Date.now()) { removeUser(entry.token); sessions.delete(sessionKey); }
		}
		if (!sessions.has(key) && sessions.size >= 10_000) { reply(res, 503, { error: 'Server busy' }); return; }
		let entry = sessions.get(key);
		if (!entry || entry.user !== user || !checkSession(entry.token)) {
			if (entry) removeUser(entry.token);
			entry = { token: uuid(), expires: claims.exp! * 1000, user };
			addSession(entry.token, ip);
			sessions.set(key, entry);
		}
		entry.expires = claims.exp! * 1000;
		if (userProfile) {
			// Preserve trusted fields (e.g. email) from the site's OAuth profile.
			const previous = getUserByToken(`twitch:${user}`)?.data?.[0] || {};
			authorizeUser(entry.token, { _authType: 'twitch', data: [{ ...previous, ...userProfile }] });
		}
		if (checkBan({ ip, token: entry.token })) { reply(res, 403, { error: 'Access denied' }); return; }
		reply(res, 200, { ticket: issueTwitchTicket(entry.token, origin, entry.expires), isAuthorized: Boolean(user), name: userProfile?.display_name || '' });
	} catch {
		reply(res, 503, { error: 'Twitch service unavailable' });
	}
};

export const twitchPixel = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); reply(res, 405, { error: 'Method not allowed' }); return; }
	try {
		const claims = verify(req.headers.authorization?.replace(/^Bearer /, ''));
		const entry = sessions.get(`${claims.channel_id}:${claims.opaque_user_id}`);
		if (!entry || entry.expires <= Date.now() || entry.user !== (claims.user_id || '')
			|| checkBan({ ip: getIPAddress(req), token: entry.token })) { reply(res, 403, { error: 'Access denied' }); return; }
		pix(req, res);
	} catch { reply(res, 401, { error: 'Invalid Twitch authorization' }); }
};
