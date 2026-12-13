import { IncomingMessage, ServerResponse } from 'http';
import { removeUser, getToken } from '../utils';

const { server: { host } } = require('../config.json');

// POST only: a top-level GET navigation must not be able to log the user out.
export const logout = (req: IncomingMessage, res: ServerResponse) => {
	if (req.method !== 'POST') {
		res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'POST' });
		res.end('fail');

		return;
	}

	const token = getToken(req);

	removeUser(token);

	res.setHeader('Set-Cookie', 'token=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/');
	res.writeHead(302, { Location: host });
	res.end();
};
