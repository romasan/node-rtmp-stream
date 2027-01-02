import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { randomUUID } from 'crypto';
import { createCanvas } from 'canvas';
import { repoRoot } from '../repoRoot';
import { IPixel } from '../types';
import { getBans } from './bans';
import { getStateDatabase } from './db/state';
import { getExpand } from './expands';
import { getValue } from './values';
import { getCanvas, prepareCanvasReplacement } from './canvas';
import { accumulatePixel, createStatsAccumulator, installStatsAccumulator, getStatus } from './stats';
import { pixelsPath, flushPixelsLog, closePixelsLog, reopenPixelsLog } from './pixels';
import { beginCanvasMaintenance, isCanvasMaintenance } from './canvasMaintenance';
import { cleanupJournal, recoverCanvasCleanup } from './canvasCleanupRecovery';
import { resetAntiBotPixels } from './antibot';
import { spam } from './ws';

// Preserve semicolons in names and administrator fills with an empty provider.
export const parseHistoryPixel = (line: string, lineNumber: number): IPixel => {
    const [time, area, x, y, color, uuid, ip = '', ...name] = line.split(';');
    if (!/^\d+$/.test(time) || !Number.isSafeInteger(Number(time)) ||
        !/^-?\d+$/.test(x) || !/^-?\d+$/.test(y) || !Number.isSafeInteger(Number(x)) || !Number.isSafeInteger(Number(y)) ||
        !/^#[0-9a-f]{6}$/i.test(color) || !uuid) throw new Error(`Некорректная строка pixels.log: ${lineNumber}. Очистка отменена.`);
    return { time: Number(time), area, x: Number(x), y: Number(y), color, uuid, ip, nickname: name.join(';') };
};

export const bannedPixelMatcher = (bans: any, accounts: Record<string, { since: number; account: string }[]>, now = Date.now()) => {
    const active = (section: string, value?: string) => {
        const term = value && bans[section]?.[value];
        return term === true || (typeof term === 'number' && term > now);
    };
    return (pixel: IPixel) => {
        const history = accounts[pixel.uuid] || [];
        let account: string | undefined;
        for (const entry of history) { if (entry.since <= (pixel.time || 0)) account = entry.account; else break; }
        return active('account', account) || active('token', pixel.uuid) || active('nick', pixel.nickname) ||
            Boolean(pixel.ip?.split(',').some(ip => active('ip', ip.trim())));
    };
};

const durableWrite = (filename: string, data: string | Buffer) => {
    const fd = fs.openSync(filename, 'wx');
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
};

export const buildFilteredCanvas = async (source: string, size: number, geometry: ReturnType<typeof getExpand>,
    banned: (pixel: IPixel) => boolean, output?: string) => {
    const canvas = createCanvas(geometry.width, geometry.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const stats = output ? createStatsAccumulator() : undefined;
    const fd = output ? fs.openSync(output, 'wx') : undefined;
    let removed = 0, retained = 0, lineNumber = 0, buffer = '';
    const flush = () => { if (fd !== undefined && buffer) { fs.writeFileSync(fd, buffer); buffer = ''; } };
    try {
        if (size > 0) {
            const input = fs.createReadStream(source, { end: size - 1 });
            const lines = readline.createInterface({ input, crlfDelay: Infinity });
            // Propagate file errors through the async iterator.
            try {
                for await (const line of lines) {
                    lineNumber++;
                    if (!line.trim()) continue;
                    const pixel = parseHistoryPixel(line, lineNumber);
                    if (banned(pixel)) { removed++; continue; }
                    retained++;
                    if (fd !== undefined) {
                        buffer += line + '\n';
                        if (buffer.length >= 65536) flush();
                        accumulatePixel(stats!, pixel);
                    }
                    const x = pixel.x + geometry.shiftX, y = pixel.y + geometry.shiftY;
                    if (x >= 0 && y >= 0 && x < canvas.width && y < canvas.height) {
                        ctx.fillStyle = pixel.color; ctx.fillRect(x, y, 1, 1);
                    }
                }
                if (input.errored) throw input.errored;
            } finally { lines.close(); input.destroy(); }
        }
        flush();
        if (fd !== undefined) fs.fsyncSync(fd);
        return { canvas, stats, removed, retained };
    } finally { if (fd !== undefined) fs.closeSync(fd); }
};

export const previewWithoutBanned = async () => {
    if (isCanvasMaintenance()) throw new Error('Полотно обновляется. Дождитесь завершения.');
    const banned = bannedPixelMatcher(JSON.parse(JSON.stringify(getBans())), getStateDatabase().getPixelAccountIDs());
    const geometry = { ...getExpand() };
    await flushPixelsLog();
    return buildFilteredCanvas(pixelsPath, fs.statSync(pixelsPath).size, geometry, banned);
};

export const removeBannedPixels = async () => {
    if (!getValue('paused')) throw new Error('Сначала приостановите рисование.');
    if (!getStatus()) throw new Error('История ещё загружается. Повторите запрос позже.');
    const release = beginCanvasMaintenance();
    const id = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`;
    const logBackup = pixelsPath + `.backup-${id}`;
    const canvasBackup = logBackup + '.png';
    const logTemp = pixelsPath + `.cleanup-${id}.tmp`;
    const canvasTemp = logTemp + '.png';
    const journalTemp = logTemp + '.journal';
    let closed = false;
    try {
        const geometry = { ...getExpand() };
        const banned = bannedPixelMatcher(JSON.parse(JSON.stringify(getBans())), getStateDatabase().getPixelAccountIDs());
        await flushPixelsLog();
        await fs.promises.copyFile(pixelsPath, logBackup, fs.constants.COPYFILE_EXCL);
        // Sync the backup before touching the source.
        const backupFD = fs.openSync(logBackup, 'r');
        try { fs.fsyncSync(backupFD); } finally { fs.closeSync(backupFD); }
        const result = await buildFilteredCanvas(logBackup, fs.statSync(logBackup).size, geometry, banned, logTemp);
        durableWrite(canvasTemp, result.canvas.toBuffer());
        durableWrite(canvasBackup, getCanvas().toBuffer());
        const installCanvas = prepareCanvasReplacement(result.canvas);
        await closePixelsLog(); closed = true;
        durableWrite(journalTemp, JSON.stringify({
            logBackup: path.basename(logBackup), canvasBackup: path.basename(canvasBackup),
            logTemp: path.basename(logTemp), canvasTemp: path.basename(canvasTemp),
        }));
        fs.renameSync(journalTemp, cleanupJournal);
        try {
            fs.renameSync(logTemp, pixelsPath);
            fs.renameSync(canvasTemp, path.join(repoRoot, 'db/inout.png'));
            fs.unlinkSync(cleanupJournal);
        } catch (error) { recoverCanvasCleanup(); throw error; }
        // These assignments commit the already prepared in-memory state synchronously.
        installCanvas();
        installStatsAccumulator(result.stats!);
        resetAntiBotPixels();
        reopenPixelsLog(); closed = false;
        spam({ event: 'reloadCanvas', payload: geometry });
        return { removed: result.removed, retained: result.retained, backup: path.basename(logBackup) };
    } finally {
        const needsRecovery = fs.existsSync(cleanupJournal);
        try {
            if (closed && !needsRecovery) reopenPixelsLog();
            if (!needsRecovery) {
                fs.rmSync(journalTemp, { force: true });
                fs.rmSync(logTemp, { force: true });
                fs.rmSync(canvasTemp, { force: true });
                fs.rmSync(canvasBackup, { force: true });
            }
        } finally { if (!needsRecovery) release(); }
    }
};
