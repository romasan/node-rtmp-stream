require('./register-typescript');
const fs = require('node:fs');
const path = require('node:path');
const { StateDatabase } = require('../apps/server/utils/db/state');

const defaultDirectory = path.resolve(__dirname, '../db');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function validate(name, data) {
    const fail = () => { throw new Error(`Invalid ${name}.json structure`); };
    if (!object(data)) fail();
    if (name === 'auth') {
        const sections = ['sessions', 'accounts', 'authorized', 'nicknames'];
        if (!object(data.sessions) || !object(data.authorized)) fail();
        for (const [section, entries] of Object.entries(data)) {
            if (!sections.includes(section) || !object(entries)) fail();
        }
        if (Object.values(data.sessions).some(id => typeof id !== 'string')) fail();
        if (Object.values(data.accounts || {}).some(tokens => !Array.isArray(tokens) || tokens.some(token => typeof token !== 'string'))) fail();
        if (Object.values(data.authorized).some(user => !object(user))) fail();
        if (Object.values(data.nicknames || {}).some(names => !object(names) || Object.values(names).some(id => typeof id !== 'string'))) fail();
    } else if (name === 'bans') {
        for (const [type, entries] of Object.entries(data)) {
            if (!['account', 'token', 'ip', 'nick', 'mute'].includes(type) || !object(entries)) fail();
            if (Object.values(entries).some(term => typeof term !== 'boolean' && !(typeof term === 'number' && Number.isFinite(term)))) fail();
        }
    } else {
        for (const [type, ranges] of Object.entries(data)) {
            if (!['authorized', 'guest'].includes(type) || !Array.isArray(ranges)) fail();
            if (ranges.some(range => !Array.isArray(range) || range.length !== 3 ||
                typeof range[0] !== 'number' || (range[1] !== null && typeof range[1] !== 'number') ||
                typeof range[2] !== 'number')) fail();
        }
    }
    return data;
}

function migrate(names, sourceDirectory = defaultDirectory, databaseFile = path.join(defaultDirectory, 'db.sqlite3')) {
    // Parse every requested file before opening or modifying the destination.
    const values = Object.fromEntries(names.map(name => [name,
        validate(name, JSON.parse(fs.readFileSync(path.join(sourceDirectory, `${name}.json`), 'utf8'))),
    ]));
    const database = new StateDatabase(databaseFile);
    try {
        const imported = database.migrate(values);
        console.log(`Imported: ${imported.join(', ') || 'none (already migrated)'}`);
        return imported;
    } finally {
        database.close();
    }
}

const migrateJsonToDatabase = (sourceDirectory, databaseFile) => migrate(['auth', 'countdown', 'bans'], sourceDirectory, databaseFile);
module.exports = { migrate, migrateJsonToDatabase };
if (require.main === module) migrateJsonToDatabase(...process.argv.slice(2));
