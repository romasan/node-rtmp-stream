import { APIhost } from '../../helpers';
import { addBan } from '../Bans/api';

export type PixelBanMode = 'nick' | 'ip' | 'both';
export type PixelBanResult = { type: 'nick' | 'ip'; value: string; error?: string };

export const banPixelAuthor = async (mode: PixelBanMode, name: unknown, address: unknown): Promise<PixelBanResult[]> => {
    const nick = typeof name === 'string' ? name : '';
    const ip = typeof address === 'string' ? address.split(',').map(value => value.trim()).filter(Boolean).join(', ') : '';
    const targets: PixelBanResult[] = mode === 'nick' ? [{ type: 'nick', value: nick }]
        : mode === 'ip' ? [{ type: 'ip', value: ip }]
            : [{ type: 'ip', value: ip }, { type: 'nick', value: nick }];
    if (targets.some(target => !target.value.trim())) throw new Error('У выбранного пикселя нет нужного ника или IP.');
    return Promise.all(targets.map(async target => {
        try { await addBan(target.type, target.value); return target; }
        catch (error) { return { ...target, error: error instanceof Error ? error.message : 'Не удалось применить бан.' }; }
    }));
};

export const loadPixel = async (x: number, y: number, signal?: AbortSignal): Promise<any> => {
    const response = await fetch(`${APIhost}/admin/pixel?x=${x}&y=${y}`, { credentials: 'include', cache: 'no-store', signal });
    if (!response.ok) throw new Error('Не удалось загрузить сведения о пикселе.');
    const data = await response.json();
    if (!data || Number(data.x) !== x || Number(data.y) !== y || data.error) throw new Error('Сервер вернул некорректные сведения о пикселе.');
    return data;
};
