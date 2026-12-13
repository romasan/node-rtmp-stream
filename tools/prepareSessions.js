require('./register-typescript');
const { getStateDatabase } = require('../apps/server/utils/db/state');

const prepareSessions = () => {
	const whiteList = {};

	const auth = getStateDatabase().read('auth');

	Object.keys(auth.sessions || {}).forEach((uuid) => {
		whiteList[uuid] = (whiteList[uuid] || 0) + 1;
	});

	getStateDatabase().getLogoutTokens().forEach((uuid) => {
		whiteList[uuid] = (whiteList[uuid] || 0) + 1;
	});

	console.log('====', Object.keys(whiteList).length);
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
