import fs from 'fs';
import path from 'path';
import { repoRoot } from '../repoRoot';

export const cleanupJournal = path.join(repoRoot, 'db/canvas-cleanup.pending.json');
export const recoverCanvasCleanup = () => {
    if (!fs.existsSync(cleanupJournal)) return;
    const journal = JSON.parse(fs.readFileSync(cleanupJournal, 'utf8'));
    const file = (name: string) => {
        if (typeof name !== 'string' || path.basename(name) !== name) throw new Error('Invalid canvas cleanup journal');
        return path.join(repoRoot, 'db', name);
    };
    for (const [backup, target] of [[journal.logBackup, 'pixels.log'], [journal.canvasBackup, 'inout.png']]) {
        const temp = file(target + '.restore');
        fs.copyFileSync(file(backup), temp);
        fs.renameSync(temp, file(target));
    }
    fs.unlinkSync(cleanupJournal);
    for (const name of [journal.logTemp, journal.canvasTemp]) fs.rmSync(file(name), { force: true });
};
