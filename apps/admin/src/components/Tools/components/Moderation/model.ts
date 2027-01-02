import { moderationBlocks, ModerationBlock } from '../../../../../../server/constants/moderation';

const targets: Record<string, string> = { account: 'Учётка', token: 'Сессия', ip: 'IP', nick: 'Ник', mute: 'Мут' };
const point = (value: any) => `${value?.x ?? '?'}:${value?.y ?? '?'}`;
const ranges = (value: any) => Array.isArray(value)
    ? value.map(([from, to, seconds]: any[]) => `${from}–${to ?? '∞'} онлайн: ${seconds} с`).join('; ') : '—';
const blocks = (entry: any) => Array.isArray(entry?.permissions)
    ? entry.permissions.map((key: ModerationBlock) => moderationBlocks[key] || key).join(', ') || 'без доступа' : 'без доступа';

export const describeAction = (action: string, value: unknown): string => {
    const details = value as any;
    if (!details || typeof details !== 'object') return '—';
    switch (action) {
        case 'ban': return `${targets[details.type] || details.type}: ${details.value}; ${details.duration ? `на ${details.duration / 1000} с` : 'бессрочно'}`;
        case 'unban': return `${targets[details.type] || details.type}: ${details.value}`;
        case 'canvas.cleanup': return `Удалено записей: ${details.removed}; осталось: ${details.retained}; копия: ${details.backup}`;
        case 'canvas.fill': return `${point(details.from)} → ${point(details.to)}; цвет ${details.color}; ${details.pixels} пикс.`;
        case 'canvas.expand': return [
            `Размер: ${details.before?.width}×${details.before?.height} → ${details.after?.width}×${details.after?.height}`,
            `Сдвиг: ${details.before?.shiftX}:${details.before?.shiftY} → ${details.after?.shiftX}:${details.after?.shiftY}`,
            `Палитра: ${details.before?.colorScheme} → ${details.after?.colorScheme}`,
        ].join('\n');
        case 'canvas.pause': return details.paused ? 'Постановка пикселей приостановлена' : 'Постановка пикселей возобновлена';
        case 'countdown': return `Авторизованные: ${ranges(details.before?.authorized)} → ${ranges(details.after?.authorized)}\nГости: ${ranges(details.before?.guest)} → ${ranges(details.after?.guest)}`;
        case 'moderator.save': return `${details.id}\nПрава: ${blocks(details.before)} → ${blocks(details.after)}`;
        case 'moderator.remove': return `${details.id}; доступ отозван`;
        case 'chat.send': return String(details.text ?? '');
        case 'chat.edit': return `Сообщение ${details.id}: ${details.text}`;
        case 'chat.delete': return `Сообщение ${details.id}`;
        case 'chat.deleteByNick': return `Автор: ${details.nick}`;
        case 'stream.settings': return details.freezed ? 'Кадр заморожен' : 'Кадр разморожен';
        case 'stream.frame': return 'Обновлён замороженный кадр';
        default: return JSON.stringify(details, null, 2);
    }
};
