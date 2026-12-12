import { IncomingMessage } from 'http';
import { isIP } from 'net';

const { server: { proxyIp } } = require('../config.json');

const normalizeIP = (ip: string | undefined): string | undefined => {
	if (!ip || ip.includes('%') || !isIP(ip)) return undefined;
	if (isIP(ip) === 4) return ip;
	// URL canonicalizes IPv6 compression, casing and IPv4-mapped notation.
	const canonical = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
	if (canonical.startsWith('::ffff:')) {
		const parts = canonical.slice(7).split(':').map(part => parseInt(part, 16));
		return [parts[0] >> 8, parts[0] & 255, parts[1] >> 8, parts[1] & 255].join('.');
	}
	return canonical;
};

export const getIPAddress = (req: IncomingMessage) => {
	if (proxyIp) {
		const header = req.headers['x-forwarded-for'];
		const forwarded = Array.isArray(header) ? header.join(',') : header;
		// A trusted edge proxy must overwrite XFF or append its direct client's IP.
		const ip = normalizeIP(forwarded?.split(',').pop()?.trim());
		if (ip) return ip;
	}

	return normalizeIP(req.socket.remoteAddress);
};

const expandIPv6 = (ip: string) => {
	const [left, right] = ip.split('::');
	const leftGroups = left ? left.split(':') : [];
	const rightGroups = right === undefined ? [] : (right ? right.split(':') : []);
	const missing = 8 - leftGroups.length - rightGroups.length;
	const groups = right === undefined
		? leftGroups
		: [...leftGroups, ...Array(Math.max(missing, 0)).fill('0'), ...rightGroups];

	return groups.map((group) => parseInt(group || '0', 16));
};

/**
 * One subscriber usually owns a whole /64, so limiting per exact address
 * lets a single client rotate addresses and bypass every per-IP limit.
 */
export const getIPLimitKey = (ip?: string) => {
	if (!ip || isIP(ip) !== 6) {
		return ip || '';
	}

	const groups = expandIPv6(ip);

	if (groups.length !== 8 || groups.some((group) => Number.isNaN(group))) {
		return ip;
	}

	return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
};
