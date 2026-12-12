import { repoRoot } from '../repoRoot';
/**
 * управление банами
 */

import fs from 'fs';
import { dirname } from 'path';
import { getAuthID } from './auth';

const DBFileName = repoRoot + '/db/bans.json';

let bans: any = {
	account: {},
	token: {},
	ip: {},
	nick: {},
	mute: {},
};

// TODO use database
const getAllBans = () => {
	if (!fs.existsSync(DBFileName)) {
		fs.mkdirSync(dirname(DBFileName), { recursive: true});
		fs.writeFileSync(DBFileName, JSON.stringify(bans));
	} else {
		bans = require(DBFileName);
	}

	if (!bans.token) {
		bans.token = {};
	}
	if (!bans.account) bans.account = {};

	if (!bans.ip) {
		bans.ip = {};
	}

	if (!bans.nick) {
		bans.nick = {};
	}

	if (!bans.mute) {
		bans.mute = {};
	}
};

getAllBans();

const saveBans = () => {
	fs.writeFileSync(
		DBFileName,
		JSON.stringify(bans),
		// () => {},
	);
};

export const checkBan = ({ token, nick, ip, mute }: {
	token?: string;
	nick?: string;
	ip?: string | string[];
	mute?: boolean;
}) => {
	const isActive = (type: string, value?: string) => {
		if (!value || !bans[type]?.[value]) return false;
		const term = bans[type][value];
		if (typeof term === 'number' && Date.now() >= term) {
			unban(type, value);
			return false;
		}
		return true;
	};
	return Boolean((mute && isActive('mute', nick)) ||
		(token && (isActive('account', getAuthID(token)) || isActive('token', token))) ||
		isActive('nick', nick) || (ip && (Array.isArray(ip) ? ip : ip.split(', ')).some(value => isActive('ip', value))));
};

export const ban = (type: string, value: string, datetime: Date | number) => {
	if (!['account', 'token', 'ip', 'nick', 'mute'].includes(type) || typeof value !== 'string' || !value.trim()) throw new Error('Invalid ban target');
	if (type === 'ip') {
		const IPs = value.split(/\n|\,\ /g)
			.filter(Boolean)
			.map((item) => item.trim());

		IPs.forEach((_ip) => {
			bans.ip[_ip] = datetime ? Number(datetime) : true;
		});
	} else {
		bans[type][value] = datetime ? Number(datetime) : true;
	}
	saveBans();
};

export const unban = (type: string, value: string) => {
	if (!['account', 'token', 'ip', 'nick', 'mute'].includes(type) || typeof value !== 'string' || !value.trim()) throw new Error('Invalid ban target');
	delete bans[type][value];
	saveBans();
};

export const getBans = () => {
	return bans;
};
