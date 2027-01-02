import { moderationBlocks, ModerationBlock } from '../constants/moderation';
/**
 * управление авторизированными пользователми
 */

import fs from 'fs';
import { validateToken, getPathByToken } from '../helpers';
import { IUsers, IParsedUser } from '../types';
import { checkSession } from './sessions';
import { Log } from './log';
import { getStateDatabase } from './db/state';

const {
	adminEmail,
	moderatorNicks,
	moderatorIds,
} = require('../config.json');

const database = getStateDatabase();

let users: IUsers = {
	sessions: {},
	accounts: {},
	authorized: {},
	nicknames: {
		discord: {},
		twitch: {},
		steam: {},
		telegram: {},
		vk: {},
		local: {},
	},
};

const getAllUsers = () => {
	users = database.read('auth');

	if (!users.sessions) {
		users.sessions = {};
	}

	if (!users.authorized) {
		users.authorized = {};
	}

	if (!users.accounts) {
		users.accounts = {};
	}

	if (!users.nicknames) {
		users.nicknames = {
			discord: {},
			twitch: {},
			steam: {},
			telegram: {},
			vk: {},
			local: {},
		};
	}

	if (!users.nicknames.discord) {
		users.nicknames.discord = {};
	}

	if (!users.nicknames.twitch) {
		users.nicknames.twitch = {};
	}

	if (!users.nicknames.steam) {
		users.nicknames.steam = {};
	}

	if (!users.nicknames.telegram) {
		users.nicknames.telegram = {};
	}

	if (!users.nicknames.vk) {
		users.nicknames.vk = {};
	}

	if (!users.nicknames.local) {
		users.nicknames.local = {};
	}
};

getAllUsers();

const saveUsers = () => {
	database.write('auth', users);
};

const MAX_ACCOUNT_TOKENS = 10;
const SESSION_TTL = 30 * 24 * 60 * 60_000;
const PRUNE_BATCH = 200;

export const authorizeUser = (token: string, data: any) => {
	// Bind only tokens that belong to a session this server actually issued.
	if (!validateToken(token) || !checkSession(token)) {
		return;
	}

	const user = _parseUserData(data);

	if (!user || !user.id || !user.name) {
		return;
	}

	const authId = `${user.area}:${user.id}`;

	users.authorized[authId] = data;
	users.sessions[token] = authId;
	users.accounts[authId] = [
		...(users.accounts[authId]?.filter((value: string) => value !== token) || []),
		token,
	];

	// Abandoned browser sessions must not grow the auth tables without bound.
	while (users.accounts[authId].length > MAX_ACCOUNT_TOKENS) {
		const evicted = users.accounts[authId].shift() as string;

		delete users.sessions[evicted];
	}

	users.nicknames[user.area][user.name] = authId;

	saveUsers();
};

export const checkUserAuthByToken = (token: string) => {
	return token in users.sessions;
};

const _moderators = (moderatorNicks || '').split(',');
const _moderatorIds = String(moderatorIds || '')
	.split(',')
	.map((id: string) => id.trim())
	.filter(Boolean);

if (_moderators.some(Boolean) && !_moderatorIds.length) {
	Log('Warning: moderatorNicks matches a mutable Twitch display name; set moderatorIds instead');
}

export const checkIsAdministrator = (token: string) => {
	const user = getUserByToken(token);
	return Boolean(user && (
		(adminEmail && user._authType === 'twitch' && user.data?.[0]?.email === adminEmail) ||
		(user._authType === 'local' && user.role === 'admin')
	));
};

export const getModeratorEntries = (): Record<string, { name: string; permissions: ModerationBlock[]; disabled?: boolean }> => {
	const legacy: Record<string, { name: string; permissions: ModerationBlock[] }> = Object.create(null);
	for (const id of _moderatorIds) legacy[`twitch:${id}`] = { name: `twitch:${id}`, permissions: Object.keys(moderationBlocks) as ModerationBlock[] };
	for (const [id, raw] of Object.entries(users.authorized)) {
		const user = _parseUserData(raw);
		if (user?.area === 'twitch' && (_moderatorIds.includes(String(user.id)) || _moderators.includes(user.name))) {
			legacy[id] = { name: user.name, permissions: Object.keys(moderationBlocks) as ModerationBlock[] };
		}
	}
	return { ...legacy, ...database.read('moderation').accounts };
};

export const getAdminAccess = (token: string): { administrator: boolean; permissions: ModerationBlock[] } => {
	if (checkIsAdministrator(token)) return { administrator: true, permissions: Object.keys(moderationBlocks) as ModerationBlock[] };
	const user = _parseUserData(getUserByToken(token));
	const id = user && `${user.area}:${user.id}`;
	const entries = database.read('moderation').accounts || {};
	if (id && Object.prototype.hasOwnProperty.call(entries, id)) {
		return { administrator: false, permissions: entries[id].disabled ? [] : entries[id].permissions };
	}
	const legacy = user?.area === 'twitch' && (_moderatorIds.includes(String(user.id)) || _moderators.includes(user.name));
	return { administrator: false, permissions: legacy ? Object.keys(moderationBlocks) as ModerationBlock[] : [] };
};

export const checkIsAdmin = (token: string) => {
	const access = getAdminAccess(token);
	return access.administrator || access.permissions.length > 0;
};

export const getModerationUsers = () => Object.entries(users.authorized).flatMap(([id, raw]) => {
	const user = _parseUserData(raw);
	return user ? [{ id, name: user.name }] : [];
});

export const getUserByToken = (token: string) => {
	const authId = users.sessions[token] || token;

	return users.authorized[authId];
};

export const _parseUserData = (raw: any): IParsedUser | null => {
	if (raw?._authType === 'twitch') {
		return {
			id: raw?.data?.[0]?.id,
			name: raw?.data?.[0]?.display_name,
			avatar: raw?.data?.[0]?.profile_image_url,
			area: 'twitch',
		};
	}

	if (raw?._authType === 'steam') {
		return {
			id: raw?.response?.players?.[0]?.steamid,
			name: raw?.response?.players?.[0]?.personaname,
			avatar: raw?.response?.players?.[0]?.avatar,
			area: 'steam',
		};
	}

	if (raw?._authType === 'discord') {
		return {
			id: raw?.id,
			name: raw?.username,
			avatar: `https://cdn.discordapp.com/avatars/${raw?.id}/${raw?.avatar}.webp?size=64`,
			area: 'discord',
		};
	}

	if (raw?._authType === 'telegram') {
		return {
			id: raw?.id,
			name: raw?.username || raw?.first_name,
			avatar: raw?.photo_url,
			area: 'telegram',
		};
	}

	if (raw?._authType === 'vk') {
		return {
			id: raw?.user_id,
			name: `${raw?.first_name}${raw.last_name ? ' ' : ''}${raw?.last_name || ''}`,
			avatar: raw?.avatar,
			area: 'vk',
		};
	}

	if (raw?._authType === 'local') {
		return {
			id: raw?.id,
			name: raw?.name,
			avatar: raw?.avatar || '',
			area: 'local',
		};
	}

	return null;
};

export const getUserData = (token: string) => {
	const user = getUserByToken(token);

	const data = _parseUserData(user);

	return data || {};
};

export const removeUser = (token: string) => {
	const user = getUserByToken(token);

	// console.log('Error remove user authorization:', token);

	if (!user) {
		return;
	}

	const data: IParsedUser | null = _parseUserData(user);

	const authId = users.sessions[token];

	delete users.sessions[token];

	if (authId) {
		const hasMoreSessions = Object.values(users.sessions).some((id) => id === authId);
	
		if (!hasMoreSessions) {
			delete users.authorized[authId];
		}

		users.accounts[authId] = users.accounts[authId]?.filter((value) => value !== token);

		if (!users.accounts[authId]?.length) {
			delete users.accounts[authId];
			if (data?.area) {
				delete users.nicknames[data.area][data.name];
			}
		}
	}

	database.saveLogout(users, {
		time: Date.now(),
		token,
		area: user?._authType || '',
		name: data?.name || '',
	});
};

export const getAuthID = (token: string) => {
	return users.sessions[token];
};

export const getAccoutntTokens = (token: string) => {
	const authId = getAuthID(token);

	return users.accounts[authId] || [token];
};

export const getSessionsByNick = (nick: string): string[] => {
	const authIDs = [
		users.nicknames.steam[nick],
		users.nicknames.discord[nick],
		users.nicknames.twitch[nick],
	].filter(Boolean);

	return authIDs.reduce((list, authId) => [
		...list,
		...(users.accounts[authId] || []),
	] as any, []);
};

/**
 * Drops tokens whose session file has not been touched for a month.
 * Runs in a bounded batch so a large account list never blocks the event loop.
 */
export const pruneAbandonedTokens = (batch = PRUNE_BATCH) => {
	const now = Date.now();
	let removed = 0;

	Object.keys(users.accounts).forEach((authId) => {
		const tokens = users.accounts[authId];

		if (!Array.isArray(tokens)) {
			delete users.accounts[authId];

			return;
		}

		users.accounts[authId] = tokens.filter((token) => {
			if (removed >= batch) {
				return true;
			}

			const filePath = getPathByToken(token);
			let abandoned = false;

			try {
				abandoned = !filePath || (now - fs.statSync(filePath).mtimeMs) > SESSION_TTL;
			} catch (error) {
				// A missing session file can never authenticate again; other errors are transient.
				abandoned = (error as { code?: string })?.code === 'ENOENT';
			}

			if (!abandoned) {
				return true;
			}

			delete users.sessions[token];
			removed++;

			return false;
		});

		if (!users.accounts[authId].length) {
			delete users.accounts[authId];
			delete users.authorized[authId];
		}
	});

	const nicknames = users.nicknames as unknown as Record<string, Record<string, string>>;

	Object.keys(nicknames).forEach((area) => {
		Object.entries(nicknames[area]).forEach(([name, authId]) => {
			if (!users.accounts[authId]) {
				delete nicknames[area][name];
			}
		});
	});

	if (removed) {
		saveUsers();
	}

	return removed;
};
