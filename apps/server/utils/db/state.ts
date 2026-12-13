import fs from 'fs';
import path from 'path';
import { repoRoot } from '../../repoRoot';

// Node 24 provides synchronous SQLite without an additional native dependency.
// Keep synchronous auth/ban checks and commit writes before returning to callers.
const { DatabaseSync } = require('node:sqlite');
export type StateName = 'auth' | 'countdown' | 'bans';
type Row = { section: string; key: string; value: string };
const tables = { auth: 'auth_entries', countdown: 'countdown_ranges', bans: 'bans' };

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
        this.database.exec('CREATE TABLE IF NOT EXISTS json_migrations (name TEXT PRIMARY KEY)');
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

    private replace(name: StateName, rows: Row[]) {
        const previous = new Map(this.rows(name).map(row => [JSON.stringify([row.section, row.key]), row]));
        const upsert = this.database.prepare(`INSERT INTO ${tables[name]} (section, key, value) VALUES (?, ?, ?)
            ON CONFLICT(section, key) DO UPDATE SET value = excluded.value`);
        for (const row of rows) {
            const id = JSON.stringify([row.section, row.key]);
            if (previous.get(id)?.value !== row.value) upsert.run(row.section, row.key, row.value);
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

    close() { this.database.close(); }
}

let database: StateDatabase | undefined;
export const getStateDatabase = () => database ||= new StateDatabase(path.join(repoRoot, 'db/db.sqlite3'));
