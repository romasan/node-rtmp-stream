require('./register-typescript');
const { getStateDatabase } = require('../apps/server/utils/db/state');
const { _parseUserData } = require('../apps/server/utils/auth');

const checkSessions = () => {
    const auth = getStateDatabase().read('auth');
    const counts = new Map();
    let empty = 0;
    for (const id of Object.values(auth.sessions || {})) {
        const user = _parseUserData(auth.authorized?.[id]);
        if (user?.name) counts.set(user.name, (counts.get(user.name) || 0) + 1);
        else empty++;
    }
    for (const [name, count] of [...counts].sort((a, b) => a[1] - b[1])) console.log(`"${name}": ${count}`);
    console.log(`total: ${Object.keys(auth.sessions || {}).length}\nunique: ${counts.size}\nempty: ${empty}`);
};

// Rebuild derived indexes from the current account profiles and session bindings.
const rebuildIndexes = auth => {
    auth.accounts = {};
    auth.nicknames = Object.fromEntries(['discord', 'twitch', 'steam', 'telegram', 'vk', 'local'].map(area => [area, {}]));
    for (const [token, id] of Object.entries(auth.sessions || {})) {
        const user = _parseUserData(auth.authorized?.[id]);
        if (!user?.id || !user?.name) continue;
        (auth.accounts[id] ||= []).push(token);
        auth.nicknames[user.area][user.name] = id;
    }
};

const mergeSessions = () => {
    const database = getStateDatabase();
    const auth = database.read('auth');
    rebuildIndexes(auth);
    database.write('auth', auth);
};

const clearEmpty = () => {
    const database = getStateDatabase();
    const auth = database.read('auth');
    for (const [token, id] of Object.entries(auth.sessions || {})) {
        const user = _parseUserData(auth.authorized?.[id]);
        if (!user?.id || !user?.name || token === 'undefined') delete auth.sessions[token];
    }
    const ids = new Set(Object.values(auth.sessions || {}));
    for (const id of Object.keys(auth.authorized || {})) {
        if (!ids.has(id)) delete auth.authorized[id];
    }
    rebuildIndexes(auth);
    database.write('auth', auth);
};

module.exports = { fixSessionByNickName: mergeSessions, checkSessions, clearEmpty, mergeSessions };
