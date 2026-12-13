import { IncomingMessage, ServerResponse } from 'http';
import { checkStillTime, getSearch, isNumber } from '../helpers';
import { getPixelColor, getPixelAuthor } from '../utils';

export const pix = (req: IncomingMessage, res: ServerResponse) => {
	if (req.method !== 'GET') {
		res.writeHead(405, { Allow: 'GET', 'Content-Type': 'text/plain' });
		res.end('fail');
		return;
	}

	const { x, y } = getSearch(req.url as string) as any;
	const { area, nickname, time } = getPixelAuthor(x, y);
	const color = getPixelColor(x, y);

	const finished = !checkStillTime();

	const _time = finished
		? time
		: (Date.now() - time);

	if (isNumber(x) && isNumber(y)) {
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({
			x: Number(x),
			y: Number(y),
			time: time ? _time : -1,
			...(color && {
				color,
				area,
				name: nickname,
			}),
		}));

		return;
	}

	res.writeHead(200, { 'Content-Type': 'text/plain' });
	res.end('fail');
};
