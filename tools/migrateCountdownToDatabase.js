const { migrate } = require('./migrateJsonToDatabase');
const migrateCountdownToDatabase = (sourceDirectory, databaseFile) => migrate(['countdown'], sourceDirectory, databaseFile);
module.exports = { migrateCountdownToDatabase };
if (require.main === module) migrateCountdownToDatabase(...process.argv.slice(2));
