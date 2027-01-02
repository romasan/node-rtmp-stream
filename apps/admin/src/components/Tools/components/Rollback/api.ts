import { APIhost } from '../../helpers';

const request = async (command: string, method: string, signal?: AbortSignal) => {
    const response = await fetch(`${APIhost}/admin/${command}`, { method, credentials: 'include', cache: 'no-store', signal });
    if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Не удалось выполнить запрос. Попробуйте ещё раз.');
    }
    return response;
};
export const loadRollbackPreview = async (signal?: AbortSignal) => (await request('rollback.png', 'GET', signal)).blob();
export const cleanupBannedPixels = async (): Promise<{ removed: number; retained: number; backup: string }> =>
    (await request('rollback', 'POST')).json();
