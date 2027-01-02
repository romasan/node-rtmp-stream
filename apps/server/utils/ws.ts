/**
 * веб / вебсокет сервер
 */

import WebSocket from 'ws';
import fs from 'fs';
import https from 'https';
import http, { IncomingMessage, ServerResponse } from 'http';
import { getCountdown } from './countdown';
import { getIPAddress, getIPLimitKey } from '../helpers';
import { checkSession, getToken } from './sessions';
import {
	checkUserAuthByToken,
	getUserData,
	getAccoutntTokens,
	getAuthID,
} from './auth';
import { getExpand } from './expands';
import { getValue } from './values';
import { placePixel } from './placePixel';
import { Log } from './log';
import { encodeWsMessage, decodeWsMessage } from './wsProtocol';
import { consumeTwitchTicket, isTwitchOrigin } from './twitchTransport';

const {
	server: {
		port,
		origin,
		host,
		originAlias = [],
		secure,
		activityDuration,
		maxConnectionsWithOneIP,
		maxSocketsWithOneIP = 50,
	},
	finishTimeStamp,
	finishText,
} = require('../config.json');

const siteOrigin = host ? new URL(host).origin : undefined;

let webServer = null;
let wss: WebSocket.Server | null = null;

export const send = (token: string, event: string, payload: any) => {
	const binaryMessage = encodeWsMessage(event, payload);
	const message = binaryMessage || JSON.stringify({ event, payload });

	wss?.clients.forEach((ws: WebSocket) => {
		if (ws.readyState === WebSocket.OPEN && (ws as any)._token === token) {
			ws.send(message);
		}
	});
};

export const spam = (data: any) => {
	// if online > N use waveSpam
	const binaryMessage = encodeWsMessage(data.event, data.payload);
	const message = binaryMessage || JSON.stringify(data);

	wss?.clients.forEach((ws) => {
		if (ws.readyState === WebSocket.OPEN) {
			ws.send(message);
		}
	});
};

const broadcastOnline = () => {
	updatedCacheTime = 0;
	spam({ event: 'online', payload: getOnlineCountUniqUUID() });
};

// const delay = (t = 100) => new Promise((resolve) => setTimeout(resolve, t));

// const waveSpam = async (data) => {
// 	const message = JSON.stringify(data);
// 	let count = 0;
//
// 	for (const ws of wss.clients) {
// 		if (ws.readyState === WebSocket.OPEN) {
// 			count++;
// 			if (count % 100 === 0) {
// 				await delay();
// 			}
// 			ws.send(message);
// 		}
// 	}
// };

export const updateClientCountdown = (token: string) => {
	const onlineCount = getOnlineCountUniqUUID();
	const countdown = getCountdown(token, onlineCount, false, true) * 1000;

	const tokens = getAccoutntTokens(token);

	tokens.forEach((_token) => {
		send(_token, 'countdown', countdown);
	});
};

export const getOnlineCountRaw = () => {
	let count = 0;
	let openedCount = 0;
	let countByActivity = 0;

	wss?.clients.forEach((ws) => {
		count++;

		if (ws.readyState === WebSocket.OPEN) {
			openedCount++;
		}

		if ((ws as any)._lastActivity && (Date.now() - (ws as any)._lastActivity) <= activityDuration) {
			countByActivity++;
		}
	});

	return [openedCount, count, countByActivity];
};

let updatedCacheTime = 0;
let cachedOnline = 0;

export const getOnlineCountUniqUUID = (): number => {
	if (Date.now() - updatedCacheTime < 5_000) {
		return cachedOnline;
	}

	updatedCacheTime = Date.now();

	const list: string[] = [];

	wss?.clients.forEach((ws) => {
		if (ws.readyState === WebSocket.OPEN) {
			if (!list.includes((ws as any)._token)) {
				list.push((ws as any)._token);
			}
		}
	});

	cachedOnline = list.length;

	return cachedOnline;
};

export const getOnlineCountListWS = () => {
	const list: Array<{
		uuid: string;
		active: boolean;
		lastActivity: number;
	}> = [];

	wss?.clients.forEach((ws: WebSocket) => {
		if (ws.readyState === WebSocket.OPEN) {
			const uuid = (ws as any)._token;
			const lastActivity = (ws as any)._lastActivity;

			list.push({
				uuid,
				active: (Date.now() - lastActivity) <= Number(activityDuration),
				lastActivity,
			});
		}
	});

	return list;
};

export const uptateActiveTime = (token: string) => {
	wss?.clients.forEach((ws: WebSocket) => {
		if ((ws as any)._token === token) {
			(ws as any)._lastActivity = Date.now();
		}
	});
};

export const checkHasWSConnect = (token: string) => {
	let has = false;

	wss?.clients.forEach((ws: WebSocket) => {
		if ((ws as any)._token === token) {
			has = true;
		}
	});

	return has;
};

// Keep socket references by token, but reserve IP capacity by authorized account.
const ipConnections = new Map<string, Map<string, number>>();
const ipAccounts = new Map<string, Set<string>>();
const ipSocketCount = new Map<string, number>();

const getIPAccounts = (ip: string) => {
	const activeAccounts = new Set<string>();
	// Resolve authorization live: login, logout and account switching can happen
	// while a socket stays open.
	for (const token of ipConnections.get(ip)?.keys() || []) {
		const account = getAuthID(token);
		if (account) activeAccounts.add(account);
	}

	const admitted = ipAccounts.get(ip) || new Set<string>();
	for (const account of admitted) {
		if (!activeAccounts.has(account)) admitted.delete(account);
	}
	// Retain admitted accounts so a guest logging in cannot displace a player.
	for (const account of activeAccounts) {
		if (admitted.size >= maxConnectionsWithOneIP) break;
		admitted.add(account);
	}
	if (admitted.size) {
		ipAccounts.set(ip, admitted);
	} else {
		ipAccounts.delete(ip);
	}
	return admitted;
};

export const checkIPRateLimit = (req: IncomingMessage) => {
	const account = getAuthID(getToken(req));
	// Guests must be able to create a session and log into an existing account.
	// Pixel placement separately requires authorization.
	if (!account) return false;
	const ip = getIPLimitKey(getIPAddress(req));
	const accounts = getIPAccounts(ip);
	if (accounts.has(account)) return false;
	const count = accounts.size;
	return count < maxConnectionsWithOneIP ? false : `${ip} (${count})`;
};

// Функция для добавления нового соединения
export const addIPConnection = (ip: string, token: string) => {
	let ipTokens = ipConnections.get(ip);
	if (!ipTokens) {
		ipTokens = new Map<string, number>();
		ipConnections.set(ip, ipTokens);
	}
	ipTokens.set(token, (ipTokens.get(token) || 0) + 1);
	getIPAccounts(ip);
};

// Функция для удаления соединения
export const removeIPConnection = (ip: string, token: string) => {
	const ipTokens = ipConnections.get(ip);
	if (ipTokens) {
		const count = ipTokens.get(token) || 0;
		if (count > 1) {
			ipTokens.set(token, count - 1);
		} else {
			ipTokens.delete(token);
		}
		// Удаляем IP если нет активных соединений
		if (ipTokens.size === 0) {
			ipConnections.delete(ip);
		}
		getIPAccounts(ip);
	}
};

const certFiles = {
	privateKey: '../ssl-cert/privkey.pem',
	certificate: '../ssl-cert/fullchain.pem',
};

export const initServer = (callback: (req: IncomingMessage, res: ServerResponse) => void) => {
	if (secure && fs.existsSync(certFiles.privateKey) && fs.existsSync(certFiles.certificate)) {
		const privateKey = fs.readFileSync(certFiles.privateKey, 'utf8');
		const certificate = fs.readFileSync(certFiles.certificate, 'utf8');
		const credentials = { key: privateKey, cert: certificate };

		webServer = https.createServer(credentials, callback);
	} else {
		webServer = http.createServer(callback);
	}

	webServer.on('error', error => {
		console.error('Server error:', error);
		throw error;
	});

	webServer.listen(port, 'localhost');

	wss = new WebSocket.Server({ server: webServer, maxPayload: 16 * 1024,
		handleProtocols: protocols => protocols.has('pixelbattle-twitch') ? 'pixelbattle-twitch' : (protocols.values().next().value || false),
	});

	wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
		const twitchTicket = consumeTwitchTicket(req);
		if (twitchTicket === null) {
			ws.close(1008, 'Invalid Twitch ticket');
			return;
		}
		const token = getToken(req);
		const requestOrigin = req.headers.origin;
		if (requestOrigin && requestOrigin !== origin && requestOrigin !== siteOrigin && !originAlias.includes(requestOrigin) && !isTwitchOrigin(requestOrigin)) {
			Log('Error: WebSocket origin not allowed', requestOrigin);
			ws.close(1008, 'Origin not allowed');
			return;
		}

		if (!checkSession(token, true)) {
			Log('Error: WebSocket session rejected', { origin: requestOrigin, hasToken: Boolean(token) });
			ws.close(1008, 'Invalid session');

			return;
		}

		const ip = getIPAddress(req);
		const ipKey = getIPLimitKey(ip);
		const rateLimit = checkIPRateLimit(req);
		if (rateLimit) {
			Log(`Error: WebSocket IP connection limit exceeded - ${rateLimit}`);
			ws.close(1008, 'IP connection limit exceeded');
			return;
		}
		// Account limits do not bound guests, so every socket counts against the IP.
		const sockets = ipKey ? (ipSocketCount.get(ipKey) || 0) : 0;
		if (ipKey && sockets >= maxSocketsWithOneIP) {
			Log(`Error: WebSocket IP socket limit exceeded - ${ipKey} (${sockets})`);
			ws.close(1008, 'IP socket limit exceeded');
			return;
		}
		if (ipKey) {
			ipSocketCount.set(ipKey, sockets + 1);
		}
		const onlineCount = getOnlineCountUniqUUID();
		const countdown = getCountdown(token, onlineCount) * 1000;
		const isAuthorized = checkUserAuthByToken(token);
		const user = getUserData(token);

		(ws as any)._ip = ip;
		(ws as any)._token = token;
		(ws as any)._lastActivity = Date.now();
		const twitchExpiry = twitchTicket ? setTimeout(() => ws.close(1008, 'Twitch authorization expired'),
			Math.min(2_147_483_647, Math.max(0, twitchTicket.authExpires - Date.now()))) : undefined;

		// Добавляем соединение в систему отслеживания IP
		if (ipKey) {
			addIPConnection(ipKey, token);
		}

		send(token, 'init', {
			...user,
			countdown,
			isAuthorized,
			canvas: getExpand(),
			finish: finishTimeStamp ? new Date(finishTimeStamp).getTime() - Date.now() : 'newer',
			finishText: finishText || 'TIMEOUT',
			needAuthorize: true,
			paused: getValue('paused'),
		});

		ws.on('close', () => {
			if (twitchExpiry) clearTimeout(twitchExpiry);
			// Удаляем соединение при закрытии
			if (ipKey) {
				removeIPConnection(ipKey, token);

				const left = (ipSocketCount.get(ipKey) || 1) - 1;

				if (left > 0) {
					ipSocketCount.set(ipKey, left);
				} else {
					ipSocketCount.delete(ipKey);
				}
			}

			broadcastOnline();
		});

		broadcastOnline();

		ws.on('message', (buf: Buffer, isBinary: boolean) => {
			if (twitchTicket && Date.now() >= twitchTicket.authExpires) {
				ws.close(1008, 'Twitch authorization expired');
				return;
			}
			if (isBinary && buf.length === 1 && buf[0] === 6) {
				ws.send(Buffer.from([7]));

				return;
			}
			if (!isBinary) return;
			try {
				const message = decodeWsMessage(buf);
				// Server broadcast events can never be used as drawing commands.
				if (message?.event !== 'placePixel') return;
				const { requestId } = message.payload;
				const status = placePixel(req, token, message.payload);
				ws.send(encodeWsMessage('placePixelResult', { requestId, status })!);
			} catch (error) {
				Log('Error: invalid pixel WebSocket command', error);
				ws.close(1007, 'Invalid pixel command');
			}
		});
	});
};
