const yargs = require('yargs/yargs');
const hideBin = require('yargs/helpers').hideBin;

const argv = yargs(hideBin(process.argv)).argv?._ || [];
const libs = [
	'recover',
	'upscale',
	'drawDiffMask',
	'checkLog',
	'drawEpisode',
	'episodeAnimation',
	'filterByUUID',
	'getDirectoriesRecursive',
	'expand',
	'debugStream',
	'prepareTimelapse',
	'collectIPAdresses',
	'debugServer',
	'debugTwitch',

	'fixSessionByNickName',
	'filterByIP',
	'calcSessionsWithOneIP',
	'prepareDatabase',
	'migrateJsonToDatabase',
	'migrateAuthToDatabase',
	'migrateCountdownToDatabase',
	'migrateBansToDatabase',
	'migrateLogoutToDatabase',
	'filterByBlocked',
	'prepareSessions',
	'geoip',
];

const getLib = (key) => {
	const lib = require(`./${key}`);

	return lib[key] || lib;
};

const [command, ...attrs] = argv;

if (libs.indexOf(command) >= 0) {
	getLib(command)(...(command === 'episodeAnimation' ? hideBin(process.argv).slice(1) : attrs));
}

module.exports = libs;
