require('./register-typescript');
const fs = require('node:fs');
const path = require('node:path');
const { StateDatabase } = require('../apps/server/utils/db/state');
const defaultDirectory = path.resolve(__dirname, '../db');

function parseLogoutLog(source) {
    const events = [];
    for (const [index, line] of source.split(/\r?\n/).entries()) {
        if (!line.trim()) continue;
        const [time, token, area, ...name] = line.split(';');
        if (!/^\d+$/.test(time) || !Number.isSafeInteger(Number(time)) || !token || area === undefined || !name.length) {
            throw new Error(`Invalid logout.log record at line ${index + 1}`);
        }
        events.push({ time: Number(time), token, area, name: name.join(';') });
    }
    return events;
}

function migrateLogoutToDatabase(sourceDirectory = defaultDirectory, databaseFile = path.join(defaultDirectory, 'db.sqlite3')) {
    const events = parseLogoutLog(fs.readFileSync(path.join(sourceDirectory, 'logout.log'), 'utf8'));
    const database = new StateDatabase(databaseFile);
    try {
        const imported = database.migrateLogoutLog(events);
        console.log(`Imported logout events: ${imported}`);
        return imported;
    } finally {
        database.close();
    }
}

module.exports = { migrateLogoutToDatabase, parseLogoutLog };
if (require.main === module) migrateLogoutToDatabase(...process.argv.slice(2));
