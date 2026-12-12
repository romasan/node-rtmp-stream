import fs from 'fs';
import { getPathByToken } from './getPathByToken';

export const getAllSessions = (uuid: string) => {
    if (typeof uuid !== 'string') {
        return [];
    }

    const filePath = getPathByToken(uuid);

    if (!filePath) {
        return [];
    }

    let table: string[][] = [];

    try {
        const file = fs.readFileSync(filePath).toString();

        table = file
            .split('\n')
            .filter(Boolean)
            .map((line) => line.split(';'));
    } catch (ignore) {
        console.log(`Error read file: ${filePath}`);
    }

    return table;
};
