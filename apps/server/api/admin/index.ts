import { rollback, previewRollback } from './rollback';
import { beginAdminWrite, isCanvasMaintenance } from '../../utils/canvasMaintenance';
import { access, moderation, actions } from './moderation';
import { getAdminAccess } from '../../utils/auth';
import { adminRouteBlocks } from '../../constants/moderation';
import { IncomingMessage, ServerResponse } from 'http';
import {
	getStats,
	checkSession,
	checkIsAdmin,
	getToken,
} from '../../utils';
import { stats } from './stats';
import { streamSettings } from './streamSettings';
import { updateFreezedFrame } from './updateFreezedFrame';
import { fillSquare } from './fillSquare';
import { onlineList } from './onlineList';
import { pixel } from './pixel';
import { ban } from './ban';
import { unban } from './unban';
import { getBans } from './getBans';
import {
	heatmap,
	newestmap,
	newestmapByIndex,
	usersmap,
	lastPixels,
	byIP,
	byTime,
} from './maps';
import { chat } from './chat';
import { countdown } from './countdown';
import { user } from './user';
import { expand } from './expand';
import { pause } from './pause';
import { antibot } from './antibot';

const getHistory = (req: IncomingMessage, res: ServerResponse) => {
	res.writeHead(200, { 'Content-Type': 'application/json' });
	res.end(JSON.stringify(getStats().history));
};

const routes: Record<string, any> = {
	access, moderation, actions, rollback, 'rollback.png': previewRollback,
	'antibot': antibot,
	'stats': stats,
	'streamSettings': streamSettings,
	'updateFreezedFrame': updateFreezedFrame,
	'fillSquare': fillSquare,
	'onlineList': onlineList,
	'pixel': pixel,
	'ban': ban,
	'unban': unban,
	'getBans': getBans,
	'heatmap.png': heatmap,
	'newestmap.png': newestmap,
	'newestmapByIndex.png': newestmapByIndex,
	'usersmap.png': usersmap,
	'lastPixels.png': lastPixels,
	'byIP.png': byIP,
	'byTime.png': byTime,
	'history': getHistory,
	'chat': chat,
	'countdown': countdown,
	'user': user,
	'expand': expand,
	'pause': pause,
};

// routes = Object.entries(routes).reduce((list, [key, callback]) => ({
// 	...list,
// 	[`/admin/${key}`]: callback,
// }), {});

const index = async (req: IncomingMessage, res: ServerResponse, {
	getInfo,
}: {
	getInfo: (req: IncomingMessage, res: ServerResponse) => void;
}) => {
	const token = getToken(req);

	if (!checkSession(token)) {
		res.writeHead(401, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'Сессия истекла.' }));
		return;
	}
	if (!checkIsAdmin(token) && req.url?.split('?')[0] !== '/admin/access') {
		res.writeHead(403, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'Нет доступа к админке.' }));
		return;
	}

	const reqUrl = req.url
		?.replace('/admin/', '')
		?.split(/[?\/]+/ig)[0] as string;

	const rights = getAdminAccess(token);
	const block = adminRouteBlocks[reqUrl];
	const readDependency = req.method === 'GET' && (
		(reqUrl === 'expand' && rights.permissions.some(key => ['stats', 'fill', 'maps'].includes(key))) ||
		(reqUrl === 'user' && rights.permissions.some(key => ['stats', 'pixel', 'antibot', 'bans'].includes(key)))
	);
	const adminOnlyChat = reqUrl === 'chat' && req.method !== 'GET' && req.method !== 'DELETE';
	if (adminOnlyChat && !rights.administrator) {
		res.writeHead(403, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'Отправлять и изменять сообщения может только администратор.' }));
		return;
	}
	if (reqUrl !== 'access' && !rights.administrator && !readDependency && (!block || !rights.permissions.includes(block))) {
		res.writeHead(403, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ error: 'Нет доступа к разделу.' }));
		return;
	}

	if (Object.prototype.hasOwnProperty.call(routes, reqUrl)) {
        const mutation = req.method !== 'GET' && reqUrl !== 'rollback';
        if (isCanvasMaintenance() && req.method !== 'GET') {
            res.writeHead(409, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Полотно обновляется. Дождитесь завершения.' }));
            return;
        }
        const release = mutation ? beginAdminWrite() : () => {};
        try { await routes[reqUrl](req, res); } finally { release(); }

		return;
	}

	res.writeHead(404, { 'Content-Type': 'application/json' });
	res.end();
};

export default index;
