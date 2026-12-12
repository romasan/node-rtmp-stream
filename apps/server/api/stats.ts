import { IncomingMessage, ServerResponse } from 'http';
import {
	getTotalPixels,
	getTopLeaderboard,
	getUserData,
	getOnlineCountList,
	getToken,
	checkUserAuthByToken,
} from '../utils';

export const stats = (req: IncomingMessage, res: ServerResponse) => {
	const token = getToken(req);
	// getUserByToken also resolves raw account ids; only real sessions may answer.
	const user: any = checkUserAuthByToken(token) ? getUserData(token) : {};
	const total = getTotalPixels();
	const leaderboard = getTopLeaderboard(10, user.name, user.area);
	const { onlineCount, onlineList } = getOnlineCountList(100);

	res.writeHead(200, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify({
		total,
		leaderboard,
		onlineCount,
		onlineList,
	}));
};
