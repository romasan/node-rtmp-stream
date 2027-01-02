// Shared identifiers for server authorization and the admin menu.
export const moderationBlocks = {
    stats: 'Статистика', audience: 'Аудитория', metrics: 'Метрики', stream: 'Стрим', pixel: 'Информация о пикселе',
    maps: 'Карты активности', fill: 'Заливка области', bans: 'Баны', antibot: 'Антибот',
    chat: 'Чат', countdown: 'Кулдаун', expand: 'Полотно и палитра', rollback: 'Откат полотна', history: 'Лог действий',
};
export type ModerationBlock = keyof typeof moderationBlocks;
export const adminRouteBlocks: Record<string, ModerationBlock> = {
    stats: 'stats', onlineList: 'audience', user: 'audience', history: 'metrics',
    streamSettings: 'stream', updateFreezedFrame: 'stream', pixel: 'pixel',
    'heatmap.png': 'maps', 'newestmap.png': 'maps', 'newestmapByIndex.png': 'maps',
    'usersmap.png': 'maps', 'lastPixels.png': 'maps', 'byIP.png': 'maps', 'byTime.png': 'maps',
    fillSquare: 'fill', ban: 'bans', unban: 'bans', getBans: 'bans', antibot: 'antibot',
    chat: 'chat', countdown: 'countdown', expand: 'expand', pause: 'rollback', rollback: 'rollback', 'rollback.png': 'rollback', actions: 'history',
};
