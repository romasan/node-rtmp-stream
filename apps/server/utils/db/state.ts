import fs from 'fs';
import path from 'path';
import { repoRoot } from '../../repoRoot';

// Node 24 provides synchronous SQLite without an additional native dependency.
// Keep synchronous auth/ban checks and commit writes before returning to callers.
const { DatabaseSync } = require('node:sqlite');
export type StateName = 'auth' | 'countdown' | 'bans' | 'moderation';
export type LogoutEvent = { time: number; token: string; area: string; name: string };
type Row = { section: string; key: string; value: string };
const tables = { auth: 'auth_entries', countdown: 'countdown_ranges', bans: 'bans', moderation: 'moderation' };

export class StateDatabase {
    private database: any;

    constructor(filename: string) {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        this.database = new DatabaseSync(filename);
        this.database.exec('PRAGMA busy_timeout = 5000');
        for (const table of Object.values(tables)) {
            this.database.exec(`CREATE TABLE IF NOT EXISTS ${table} (
                section TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
                PRIMARY KEY (section, key)
            )`);
        }
        this.database.exec(`CREATE TABLE IF NOT EXISTS admin_actions (
            id INTEGER PRIMARY KEY, time INTEGER NOT NULL, actor TEXT NOT NULL,
            action TEXT NOT NULL, details TEXT NOT NULL
        )`);
        this.database.exec('CREATE TABLE IF NOT EXISTS pixel_accounts (token TEXT NOT NULL, since INTEGER NOT NULL, account TEXT NOT NULL, PRIMARY KEY(token, since))');
        this.migratePixelAccounts();
        this.transaction(() => this.rememberPixelAccounts(this.rows('auth'), true));
        this.database.exec('CREATE TABLE IF NOT EXISTS json_migrations (name TEXT PRIMARY KEY)');
        this.database.exec(`CREATE TABLE IF NOT EXISTS logout_events (
            id INTEGER PRIMARY KEY, time INTEGER NOT NULL, token TEXT NOT NULL,
            area TEXT NOT NULL, name TEXT NOT NULL
        )`);
    }

    private rows(name: StateName): Row[] {
        return this.database.prepare(`SELECT section, key, value FROM ${tables[name]}`).all();
    }

    read(name: StateName): any {
        const result: any = {};
        for (const { section, key, value } of this.rows(name)) {
            if (name === 'countdown') {
                Object.defineProperty(result, key, { value: JSON.parse(value), enumerable: true, writable: true, configurable: true });
            } else {
                result[section] ||= Object.create(null);
                result[section][key] = JSON.parse(value);
            }
        }
        return result;
    }

    private entries(name: StateName, value: any): Row[] {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${name} data`);
        if (name === 'countdown') {
            return Object.entries(value).map(([key, data]) => ({ section: '', key, value: JSON.stringify(data) }));
        }
        return Object.entries(value).flatMap(([section, data]) => {
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`Invalid ${name}.${section} data`);
            return Object.entries(data).map(([key, item]) => ({ section, key, value: JSON.stringify(item) }));
        });
    }

    // Older databases stored a single account per token; move them to the
    // versioned history table without losing the known links.
    private migratePixelAccounts() {
        const columns = this.database.prepare('PRAGMA table_info(pixel_accounts)').all()
            .map((column: { name: string }) => column.name);
        if (columns.includes('since')) return;
        this.transaction(() => {
            this.database.exec('ALTER TABLE pixel_accounts RENAME TO pixel_accounts_legacy');
            this.database.exec('CREATE TABLE pixel_accounts (token TEXT NOT NULL, since INTEGER NOT NULL, account TEXT NOT NULL, PRIMARY KEY(token, since))');
            this.database.exec('INSERT INTO pixel_accounts (token, since, account) SELECT token, 0, account FROM pixel_accounts_legacy');
            this.database.exec('DROP TABLE pixel_accounts_legacy');
        });
    }

    private rememberPixelAccounts(rows: Row[], initial = false) {
        const latest = this.database.prepare('SELECT account FROM pixel_accounts WHERE token = ? ORDER BY since DESC LIMIT 1');
        const put = this.database.prepare('INSERT INTO pixel_accounts (token, since, account) VALUES (?, ?, ?) ON CONFLICT(token, since) DO UPDATE SET account = excluded.account');
        for (const row of rows) {
            if (row.section === 'accounts') for (const token of JSON.parse(row.value)) {
                if (!latest.get(token)) put.run(token, 0, row.key);
            }
            if (row.section === 'sessions') {
                const account = JSON.parse(row.value);
                const previous = latest.get(row.key);
                if (previous?.account !== account) put.run(row.key, !previous || initial ? 0 : Date.now(), account);
            }
        }
    }

    getPixelAccountIDs(): Record<string, { since: number; account: string }[]> {
        const result: Record<string, { since: number; account: string }[]> = Object.create(null);
        for (const row of this.database.prepare('SELECT token, since, account FROM pixel_accounts ORDER BY since').all()) {
            (result[row.token] ||= []).push({ since: row.since, account: row.account });
        }
        return result;
    }

    private replace(name: StateName, rows: Row[]) {
        const previous = new Map(this.rows(name).map(row => [JSON.stringify([row.section, row.key]), row]));
        const upsert = this.database.prepare(`INSERT INTO ${tables[name]} (section, key, value) VALUES (?, ?, ?)
            ON CONFLICT(section, key) DO UPDATE SET value = excluded.value`);
        for (const row of rows) {
            const id = JSON.stringify([row.section, row.key]);
            if (previous.get(id)?.value !== row.value) {
                upsert.run(row.section, row.key, row.value);
                if (name === 'auth') this.rememberPixelAccounts([row]);
            }
            previous.delete(id);
        }
        const remove = this.database.prepare(`DELETE FROM ${tables[name]} WHERE section = ? AND key = ?`);
        for (const row of previous.values()) remove.run(row.section, row.key);
    }

    private transaction(action: () => void) {
        this.database.exec('BEGIN IMMEDIATE');
        try {
            action();
            this.database.exec('COMMIT');
        } catch (error) {
            this.database.exec('ROLLBACK');
            throw error;
        }
    }

    write(name: StateName, value: any) {
        const rows = this.entries(name, value);
        this.transaction(() => this.replace(name, rows));
    }

    // A marker prevents a repeated import from resurrecting logged-out sessions or removed bans.
    migrate(values: Partial<Record<StateName, any>>): StateName[] {
        const entries = Object.entries(values).map(([name, value]) => ({
            name: name as StateName, rows: this.entries(name as StateName, value),
        }));
        const imported: StateName[] = [];
        this.transaction(() => {
            for (const { name, rows } of entries) {
                if (this.database.prepare('SELECT name FROM json_migrations WHERE name = ?').get(name)) continue;
                if (this.rows(name).length) throw new Error(`${name}: database already contains records; import refused`);
                this.replace(name, rows);
                this.database.prepare('INSERT INTO json_migrations (name) VALUES (?)').run(name);
                imported.push(name);
            }
        });
        return imported;
    }

    // Commit the audit event and removal of the session together.
    saveLogout(auth: any, event: LogoutEvent) {
        const rows = this.entries('auth', auth);
        this.transaction(() => {
            this.replace('auth', rows);
            this.database.prepare('INSERT INTO logout_events (time, token, area, name) VALUES (?, ?, ?, ?)')
                .run(event.time, event.token, event.area, event.name);
        });
    }

    getLogoutTokens(): string[] {
        return this.database.prepare('SELECT DISTINCT token FROM logout_events').all()
            .map((row: { token: string }) => row.token);
    }

    migrateLogoutLog(events: LogoutEvent[]): number {
        let imported = 0;
        this.transaction(() => {
            if (this.database.prepare('SELECT name FROM json_migrations WHERE name = ?').get('logout_log')) return;
            const insert = this.database.prepare('INSERT INTO logout_events (time, token, area, name) VALUES (?, ?, ?, ?)');
            for (const event of events) {
                insert.run(event.time, event.token, event.area, event.name);
                imported++;
            }
            this.database.prepare('INSERT INTO json_migrations (name) VALUES (?)').run('logout_log');
        });
        return imported;
    }

    addAdminAction(actor: any, action: string, details: any) {
        this.database.prepare('INSERT INTO admin_actions (time, actor, action, details) VALUES (?, ?, ?, ?)')
            .run(Date.now(), JSON.stringify(actor), action, JSON.stringify(details));
    }

    getAdminActions(before = Number.MAX_SAFE_INTEGER) {
        return this.database.prepare('SELECT * FROM admin_actions WHERE id < ? ORDER BY id DESC LIMIT 100').all(before)
            .map((row: any) => ({ ...row, actor: JSON.parse(row.actor), details: JSON.parse(row.details) }));
    }

    close() { this.database.close(); }
}

let database: StateDatabase | undefined;
export const getStateDatabase = () => database ||= new StateDatabase(path.join(repoRoot, 'db/db.sqlite3'));
