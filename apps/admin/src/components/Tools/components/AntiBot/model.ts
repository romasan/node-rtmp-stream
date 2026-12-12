import type { AntiBotAccount } from '../../../../../../server/types/IAntiBot';

export const signalLabels: Record<string, string> = {
    rapid: 'Интервалы короче секунды', regular: 'Ровный ритм', straight_run: 'Длинная прямая',
    raster_scan: 'Заполнение строк', coordinated_path: 'Совместная линия', synchrony: 'Повторная синхронность',
};
export const filterAccounts = (rows: AntiBotAccount[], tab: string, query: string, now = Date.now()) => {
    const search = query.trim().toLocaleLowerCase();
    return rows.filter(row => {
        const restricted = row.restriction === true || (typeof row.restriction === 'number' && row.restriction > now) ||
            Object.values(row.ipRestrictions || {}).some(value => value === true || value > now);
        const dismissed = (row.dismissedUntil || 0) > now;
        if (tab !== 'all' && (tab === 'restricted' ? !restricted : tab === 'dismissed' ? !dismissed : dismissed || restricted)) return false;
        return !search || [row.id, ...row.nicknames, ...row.ips, ...row.signals.map(signal => signalLabels[signal] || signal)].join(' ').toLocaleLowerCase().includes(search);
    });
};
