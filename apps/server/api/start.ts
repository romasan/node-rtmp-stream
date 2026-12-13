import { v4 as uuid } from 'uuid';
import { IncomingMessage, ServerResponse } from 'http';
import { getIPAddress, getIPLimitKey } from '../helpers';
import {
	checkIPRateLimit,
	checkBan,
	checkSession,
	addSession,
	checkIsAdmin,
	Log,
	getToken,
} from '../utils';

const { server: { secure } } = require('../config.json');

const GUEST_WINDOW = 10 * 60_000;
const GUEST_LIMIT = 100;
const guestStarts = new Map<string, number[]>();

// Guests are outside the account limit, so new session files need their own per-IP bound.
const checkGuestStartLimit = (ip: string) => {
	const now = Date.now();
	const recent = (guestStarts.get(ip) || []).filter((time) => now - time < GUEST_WINDOW);

	if (recent.length >= GUEST_LIMIT) {
		guestStarts.set(ip, recent);

		return recent.length;
	}

	recent.push(now);
	guestStarts.set(ip, recent);

	if (guestStarts.size > 10_000) {
		guestStarts.forEach((times, key) => {
			if (!times.some((time) => now - time < GUEST_WINDOW)) {
				guestStarts.delete(key);
			}
		});
	}

	return 0;
};

export const start = (req: IncomingMessage, res: ServerResponse) => {
	const token = getToken(req);
	const ip = getIPAddress(req) || '';
	// const userAgent = req.headers['user-agent'];

	const IPRateLimit = checkIPRateLimit(req);

	if (IPRateLimit) {
		res.writeHead(200, { 'Content-Type': 'text/plain' });
		res.end('fail');

		Log(`Error: failed start session (IP account limit exceeded - ${IPRateLimit})`, token);

		return;
	}

	if (checkBan({ ip, token })) {
		res.writeHead(200, { 'Content-Type': 'text/plain' });
		res.end('ok');

		return;
	}

	if (checkSession(token)) {
		if (checkIsAdmin(token)) {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('qq');

			return;
		}

		addSession(token, ip);
	} else {
		const guestLimit = checkGuestStartLimit(getIPLimitKey(ip) || 'unknown');

		if (guestLimit) {
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			// The client waits longer on "busy" instead of retrying every few seconds.
			res.end('busy');

			Log(`Error: failed start session (guest limit exceeded - ${ip} ${guestLimit})`, token);

			return;
		}

		const newToken = uuid();

		if (secure) {
			res.setHeader('Set-Cookie', `token=${newToken}; Max-Age=31536000; Path=/; HttpOnly; Secure`);
		} else {
			res.setHeader('Set-Cookie', `token=${newToken}; Max-Age=31536000; Path=/; HttpOnly`);
		}

		addSession(newToken, ip);
	}

	res.writeHead(200, { 'Content-Type': 'text/plain' });
	res.end('ok');
};
