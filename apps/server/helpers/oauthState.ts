import crypto from 'crypto';
import { IncomingMessage, ServerResponse } from 'http';
import { parseCookies } from './parseCookies';

const MAX_AGE = 600;
const STATE_LENGTH = 32;

const { server: { secure } } = require('../config.json');

const cookieName = (provider: string) => `oauth_state_${provider}`;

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
