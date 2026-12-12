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
