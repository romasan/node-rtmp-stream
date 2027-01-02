import { repoRoot } from '../repoRoot';
import fs from 'fs';
import { IPixel } from '../types';

export const pixelsPath = repoRoot + '/db/pixels.log';
fs.mkdirSync(repoRoot + '/db', { recursive: true });
// Startup statistics need an existing log, but no open writer may survive recovery.
fs.closeSync(fs.openSync(pixelsPath, 'a'));
let pixelsFile: fs.WriteStream | undefined;
let failure: Error | undefined;
const writer = () => {
    if (!pixelsFile) {
        failure = undefined;
        pixelsFile = fs.createWriteStream(pixelsPath, { flags: 'a' });
        pixelsFile.on('error', error => { failure = error; });
    }
    if (failure) throw failure;
    return pixelsFile;
};
export const pixelsLog = ({ x, y, color, area, uuid, ip, nickname }: IPixel) => {
    writer().write([Date.now(), area, x, y, color, uuid, ip, nickname].join(';') + '\n');
};
export const flushPixelsLog = () => new Promise<void>((resolve, reject) => {
    const stream = writer();
    stream.write('', error => error ? reject(error) : resolve());
});
export const closePixelsLog = async () => {
    await flushPixelsLog();
    const stream = pixelsFile!;
    await new Promise<void>((resolve, reject) => {
        stream.once('error', reject);
        stream.end(() => { stream.close(error => error ? reject(error) : resolve()); });
    });
    pixelsFile = undefined;
};
export const reopenPixelsLog = () => { writer(); };
