import crypto from 'crypto';
import { IncomingMessage, ServerResponse } from 'http';
import { parseCookies } from './parseCookies';

const MAX_AGE = 600;
const STATE_LENGTH = 32;

const { server: { secure } } = require('../config.json');

const cookieName = (provider: string) => `oauth_state_${provider}`;

/** Issue state on the callback's loopback hostname so the browser returns its cookie. */
export const redirectOAuthToCallbackHost = (
	provider: string,
	req: IncomingMessage,
	res: ServerResponse,
	redirectUri: string,
) => {
	const callback = new URL(redirectUri);
	const loopback = ['localhost', '127.0.0.1', '[::1]'];

	if (!loopback.includes(callback.hostname) || !req.headers.host) {
		return false;
	}

	const requestHost = new URL(`http://${req.headers.host}`).hostname;

	if (!loopback.includes(requestHost) || requestHost === callback.hostname) {
		return false;
	}

	res.writeHead(302, { Location: new URL(`/auth/${provider}`, callback.origin).href });
	res.end();

	return true;
};

export const createOAuthState = (provider: string, res: ServerResponse) => {
	const state = crypto.randomBytes(16).toString('hex');
	const flags = [
		`${cookieName(provider)}=${state}`,
		`Max-Age=${MAX_AGE}`,
		'Path=/',
		'HttpOnly',
		'SameSite=Lax',
	];

	if (secure) {
		flags.push('Secure');
	}

	res.setHeader('Set-Cookie', flags.join('; '));

	return state;
};

export const checkOAuthState = (provider: string, req: IncomingMessage, value: unknown) => {
	const expected = parseCookies(req.headers.cookie)[cookieName(provider)];

	return typeof expected === 'string' &&
		expected.length === STATE_LENGTH &&
		typeof value === 'string' &&
		expected.length === value.length &&
		crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(value));
};
