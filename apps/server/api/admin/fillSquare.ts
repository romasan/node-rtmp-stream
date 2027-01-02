import { recordAdminAction } from '../../utils/adminActions';
import { IncomingMessage, ServerResponse } from 'http';
import {
	drawPix,
	getExpand,
	Log,
	getToken,
} from '../../utils';
import { getPostPayload } from '../../helpers';

export const fillSquare = async (req: IncomingMessage, res: ServerResponse) => {
	if (req.method === 'PUT') {
		const token = getToken(req);
		const payload: any = await getPostPayload(req, 'json');

		try {
			const { from, to, color } = payload;
			const bounds = getExpand();
			if (![from?.x, from?.y, to?.x, to?.y].every(Number.isSafeInteger) ||
				typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid fill area or color');
			const [startX, endX] = from.x < to.x ? [from.x, to.x] : [to.x, from.x];
			const [startY, endY] = from.y < to.y ? [from.y, to.y] : [to.y, from.y];

			if (startX === endX || startY === endY || startX < -bounds.shiftX || startY < -bounds.shiftY ||
				endX > bounds.width - bounds.shiftX || endY > bounds.height - bounds.shiftY) throw new Error('Fill area is outside the canvas');

			for (let x = startX; x < endX; x++) {
				for (let y = startY; y < endY; y++) {
					drawPix({
						color: color,
						x: Math.floor(x),
						y: Math.floor(y),
						nickname: 'Admin',
						area: '',
						uuid: token,
					});
				}
			}

			recordAdminAction(req, 'canvas.fill', { from, to, color, pixels: (endX - startX) * (endY - startY) });
			res.writeHead(200, { 'Content-Type': 'text/plain' });
			res.end('ok');
			return;
		} catch (error) {
			Log('Error: fill square failed.', error);
		}
	}

	res.writeHead(400, { 'Content-Type': 'text/plain' });
	res.end('fail');
};
