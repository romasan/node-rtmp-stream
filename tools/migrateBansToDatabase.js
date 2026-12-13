const { migrate } = require('./migrateJsonToDatabase');
const migrateBansToDatabase = (sourceDirectory, databaseFile) => migrate(['bans'], sourceDirectory, databaseFile);
module.exports = { migrateBansToDatabase };
if (require.main === module) migrateBansToDatabase(...process.argv.slice(2));
