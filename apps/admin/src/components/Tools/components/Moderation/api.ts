import { APIhost } from '../../helpers';
export const moderationRequest = async (command: string, method = 'GET', payload?: unknown) => {
    const response = await fetch(`${APIhost}/admin/${command}`, {
        method, credentials: 'include', headers: { 'Content-Type': 'application/json' },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error || (response.status === 403 ? 'Недостаточно прав.' : 'Не удалось выполнить запрос.'));
    if (!result) throw new Error('Не удалось прочитать ответ сервера.');
    if (result.error) throw new Error(result.error);
    return result;
};
