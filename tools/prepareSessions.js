require('./register-typescript');
const { getStateDatabase } = require('../apps/server/utils/db/state');
const fs = require('fs');
const readline = require('readline');

const prepareSessions = () => {
	const whiteList = {};

	const auth = getStateDatabase().read('auth');

	Object.keys(auth.sessions || {}).forEach((uuid) => {
		whiteList[uuid] = (whiteList[uuid] || 0) + 1;
	});

	const rl = readline.createInterface({
		input: fs.createReadStream(__dirname + '/../db/logout.log'),
		crlfDelay: Infinity
	});

	rl.on('line', (line) => {
		const [, uuid] = line.split(';');

		whiteList[uuid] = (whiteList[uuid] || 0) + 1;
	});

	rl.on('close', () => {
		console.log('====', Object.keys(whiteList).length);
	});
};

const unlinkOldEmptySessions = () => {
	// TODO
};

const addNicknameList = () => {
	require('./fixSessionByNickName').mergeSessions();
};

module.exports = {
	prepareSessions,
	addNicknameList,
};
