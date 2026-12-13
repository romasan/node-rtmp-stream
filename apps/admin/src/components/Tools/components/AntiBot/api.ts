import { APIhost } from '../../helpers';
import type { AntiBotState } from '../../../../../../server/types/IAntiBot';

export const requestAntiBot = async (command?: Record<string, unknown>, signal?: AbortSignal): Promise<AntiBotState> => {
    const response = await fetch(`${APIhost}/admin/antibot`, {
        credentials: 'include', signal, ...(command ? {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
        } : {}),
    });
    let data;
    try { data = await response.json(); } catch { throw new Error('Не удалось загрузить антибот. Проверьте вход в админку.'); }
    if (!response.ok) throw new Error(data?.error || 'Сервер не подтвердил действие.');
    if (!data?.settings || typeof data.running !== 'boolean' || !Array.isArray(data.audit) ||
        (data.report !== null && !Array.isArray(data.report?.accounts))) throw new Error('Сервер вернул некорректный отчёт.');
    return data;
};
