// Manual tooling wrapper; the server implementation lives in apps/server.
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../apps/server/tsconfig.json'), transpileOnly: true });
module.exports = require('../apps/server/utils/antibotSynchronization.ts').analyzeSynchronization;
