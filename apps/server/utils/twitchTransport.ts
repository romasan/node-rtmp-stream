import { randomBytes } from 'crypto';
import { IncomingMessage } from 'http';

const { server } = require('../config.json');
const tickets = new Map<string, { token: string; origin: string; expires: number; authExpires: number }>();

export const isTwitchOrigin = (origin?: string) => {
	const id = server.auth?.twitchExtension?.extensionId;
	return Boolean(id && origin === `https://${id}.ext-twitch.tv`);
};

// One-use, short-lived WebSocket credentials: neither JWTs nor game sessions go in URLs.
export const issueTwitchTicket = (token: string, origin: string, authExpires: number) => {
	for (const [key, value] of tickets) {
		if (value.expires <= Date.now()) tickets.delete(key);
	}
	if (tickets.size >= 10_000) throw new Error('Too many pending Twitch connections');
	const ticket = randomBytes(32).toString('hex');
	tickets.set(ticket, { token, origin, authExpires, expires: Math.min(authExpires, Date.now() + 30_000) });
	return ticket;
};

export const consumeTwitchTicket = (req: IncomingMessage) => {
	const protocols = String(req.headers['sec-websocket-protocol'] || '').split(',').map(value => value.trim());
	if (!protocols.includes('pixelbattle-twitch')) return undefined;
	const key = protocols.find(value => /^[a-f0-9]{64}$/.test(value)) || '';
	const ticket = tickets.get(key);
	if (!ticket || ticket.origin !== req.headers.origin || ticket.expires <= Date.now()) return null;
	tickets.delete(key);
	// The request is extension-specific; ignore any unrelated first-party cookie.
	delete req.headers.cookie;
	req.headers.authorization = `Bearer ${ticket.token}`;
	return ticket;
};
