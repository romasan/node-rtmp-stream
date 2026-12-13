const { migrate } = require('./migrateJsonToDatabase');
const migrateAuthToDatabase = (sourceDirectory, databaseFile) => migrate(['auth'], sourceDirectory, databaseFile);
module.exports = { migrateAuthToDatabase };
if (require.main === module) migrateAuthToDatabase(...process.argv.slice(2));
