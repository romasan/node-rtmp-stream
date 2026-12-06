import { IncomingMessage } from 'http';
import { checkStillTime, getIPAddress } from '../helpers';
import {
	checkSession, checkUserAuthByToken, checkHasWSConnect, checkIPRateLimit,
	getStatus, getValue, checkBan, getUserData, getExpiration, getExpand,
	getPixelColor, drawPix, updateClientCountdown, uptateActiveTime, Log,
} from '../utils';
import { colorSchemes } from '../constants/colorSchemes';

export type PixelResult = 'ok' | 'fail' | 'skip' | 'await' | 'paused' | 'timeout';

// Keep validation, drawing and cooldown synchronous: another command must see the new cooldown.
export const placePixel = (req: IncomingMessage, token: string, payload: any): PixelResult => {
	const ip = getIPAddress(req);
	if (!getStatus() || !checkSession(token) || checkBan({ token, ip })) {
		return 'fail';
	}
	if (!checkStillTime()) return 'timeout';
	if (getValue('paused')) return 'paused';
	if (!checkUserAuthByToken(token) || !checkHasWSConnect(token)) return 'fail';

	const rateLimit = checkIPRateLimit(req);
	if (rateLimit) {
		Log(`Error: failed on add pixel (too many requests from one ip - ${rateLimit})`);
		return 'fail';
	}
	uptateActiveTime(token);
	const user: any = getUserData(token);
	if (checkBan({ nick: user?.name })) return 'fail';
	if (!payload || !Number.isInteger(payload.x) || !Number.isInteger(payload.y) || typeof payload.color !== 'string') {
		return 'fail';
	}
	if (Date.now() < getExpiration(token)) return 'await';

	const { width, height, shiftX, shiftY, colorScheme } = getExpand();
	if (payload.x < -shiftX || payload.y < -shiftY || payload.x >= width - shiftX || payload.y >= height - shiftY) {
		return 'fail';
	}
	const palette = (colorSchemes as any)[colorScheme];
	const paletteColor = palette && Object.prototype.hasOwnProperty.call(palette, payload.color)
		? palette[payload.color] : undefined;
	const rawColor = paletteColor || (colorScheme === 'truecolor' ? payload.color : undefined);
	if (typeof rawColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(rawColor)) return 'skip';
	const color = rawColor.toLowerCase();
	if (getPixelColor(payload.x, payload.y)?.toLowerCase() === color) return 'skip';

	drawPix({ x: payload.x, y: payload.y, color, nickname: user?.name || '', area: user?.area || '', uuid: token, ip });
	updateClientCountdown(token);
	return 'ok';
};
