import React, { FC, useState, useEffect, useRef } from 'react';

import { Block } from '../Block';

import { formatTime } from '../../../../helpers';
import { banPixelAuthor, loadPixel, PixelBanMode } from './api';
import * as s from './PixelStats.module.scss';

interface Props {
	canBan?: boolean;
	coord: {
		x: number;
		y: number;
	};
	administrator: boolean;
}

export const PixelStats: FC<Props> = ({ coord, canBan = false, administrator }) => {
	const [opened, setOpened] = useState(false);
	const [stats, setStats] = useState<any>({});

    const [loading, setLoading] = useState(false);
    const [banning, setBanning] = useState(false);
    const [feedback, setFeedback] = useState<{ error: boolean; text: string } | null>(null);
    const requestInProgress = useRef(false);
	const { x, y } = coord || {};
    const selection = useRef('');
    selection.current = `${opened}:${x}:${y}`;
    const currentPixel = Number(stats.x) === x && Number(stats.y) === y && Boolean(stats.uuid);

	const sortedLogins = stats.logins
		? stats.logins.sort(([a]: [number], [b]: [number]) => a > b ? 1 : 0)
		: [];

	const ip = stats && stats.ip;
	const time = sortedLogins[0] ? formatTime(Date.now() - sortedLogins[0][0]) : '...';

    useEffect(() => {
        let active = true;
        setStats({}); setFeedback(null);
        if (!opened || typeof x !== 'number' || typeof y !== 'number') { setLoading(false); return; }
        setLoading(true);
        const controller = new AbortController();
        loadPixel(x, y, controller.signal)
            .then(data => { if (active) setStats(data); })
            .catch(() => { if (active) setFeedback({ error: true, text: 'Не удалось загрузить сведения о пикселе.' }); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; controller.abort(); };
    }, [x, y, opened]);

    const banAuthor = async (mode: PixelBanMode) => {
        if (!canBan || !currentPixel || loading || requestInProgress.current) return;
        requestInProgress.current = true;
        setBanning(true); setFeedback(null);
        // Capture the displayed author so selecting another pixel cannot change the targets mid-request.
        const name = stats.name, address = ip, targetSelection = selection.current;
        try {
            const results = await banPixelAuthor(mode, name, address);
            const text = results.map(result => {
                const label = result.type === 'nick' ? 'Бан по нику' : 'Бан по IP';
                return result.error ? `${label} (${result.value}) не выполнен: ${result.error}` : `${label} (${result.value}) применён бессрочно.`;
            }).join(' ');
            setFeedback({ error: results.some(result => Boolean(result.error)), text });
            if (selection.current === targetSelection) {
                const applied = results.filter(result => !result.error);
                setStats((previous: any) => ({ ...previous, bans: { ...previous.bans, ...Object.fromEntries(applied.map(result => [result.type, true])) } }));
                try {
                    const updated = await loadPixel(x, y);
                    if (selection.current === targetSelection) setStats(updated);
                } catch {
                    if (selection.current === targetSelection) setFeedback({ error: true, text: `${text} Не удалось обновить сведения о пикселе.` });
                }
            }
        } catch (error) {
            setFeedback({ error: true, text: error instanceof Error ? error.message : 'Не удалось применить бан.' });
        } finally { requestInProgress.current = false; setBanning(false); }
    };
    const unavailable = !canBan || !currentPixel || loading || banning;
    const hasNick = currentPixel && typeof stats.name === 'string' && Boolean(stats.name.trim());
    const hasIP = currentPixel && typeof ip === 'string' && Boolean(ip.trim());

	/*
	const backup = async () => {
		let data: any = {};

		let i = 0;
		let c = 0;

		for (let x = 0; x < 720; x++) {
			for (let y = 0; y < 720; y++) {
				i++;
				console.log('==== fetch', x, y);

				const resp = await fetch(`${APIhost}/pix?x=${x}&y=${y}`, {
					credentials: 'include',
				});
				const json = await resp.json();
				const key = `${x}:${y}`;

				if (json.time < 0) {
					console.log('==== skip', key);
					continue;
				}

				try {
					const json = await get(getQuery('pixel', { x, y }));

					delete json.logins;
					delete json.user.id;
					delete json.user.avatar;

					data[key] = json;

					if (i % 10_000 === 0) {
						saveToFile(JSON.stringify(data), `backup-${++c}.json`);
						data = {};
					}
				} catch (e) {
					console.log('==== error', x, y, e);
				}
			}
		}

		saveToFile(JSON.stringify(data), `backup-${++c}.json`);
	};
	*/

	const getContent = () => {
		if (typeof x === 'undefined') return 'Не выбран пиксель';
		if (!stats?.time) return 'Пустой пиксель';
		return (
			<>
				{stats.errors && stats.errors.length && stats.errors.map((text: string) => (
					<div key={text}>{text}</div>
				))}
				<div className={s.row}>
					Пиксель: {x}:{y} {stats.color || '...'} (X слоёв TODO)
				</div>
				<div className={s.row}>
					{formatTime(Date.now() - stats.time)} назад
				</div>
				<div className={s.row}>
					<span>Ник: &quot;{(currentPixel && stats.name) || '...'}&quot;</span>
					<button type="button" disabled={unavailable || !hasNick} onClick={() => { void banAuthor('nick'); }}>Бан по нику</button>
				</div>
				{Boolean(administrator) && (
					<div className={s.row}>
						Сессия: {stats.uuid || '...'}
					</div>
				)}
				<div className={s.row}>
					Первый вход: {time} назад
				</div>
				<div className={s.row}>
					<span>IP: {ip || '...'} (Geo TODO)</span>
					<button type="button" disabled={unavailable || !hasIP} onClick={() => { void banAuthor('ip'); }}>Бан по IP</button>
				</div>
				<div className={s.row}>
					<button type="button" disabled={unavailable || !hasNick || !hasIP} onClick={() => { void banAuthor('both'); }}>Бан по IP и по нику</button>
				</div>
				{!canBan && <p>Для блокировки нужно право «Баны».</p>}
				{banning && <p role="status">Применение бана…</p>}
				{feedback && <p role={feedback.error ? 'alert' : 'status'} className={s.feedback}>{feedback.text}</p>}
				<div aria-live="polite">
					<div>Статус по нику: {!hasNick ? 'нет данных' : typeof stats.bans?.nick !== 'boolean' ? 'недоступен' : stats.bans.nick ? 'забанен' : 'не забанен'}</div>
					<div>Статус по IP: {!hasIP ? 'нет данных' : typeof stats.bans?.ip !== 'boolean' ? 'недоступен' : stats.bans.ip ? 'забанен' : 'не забанен'}</div>
				</div>
				<div>
					<button disabled>Все сессии этого юзера TODO</button>
				</div>
				<div>
					<button disabled>Все IP этой сессии TODO</button>
				</div>
				<div>
					<button disabled>Все IP этого юзера TODO</button>
				</div>
				<div>
					<button disabled>Сессии с этим IP TODO</button>
				</div>
				<div>
					<button disabled>Заблокировать по сессии TODO</button>
				</div>
				<div>
					<button disabled>Таймаут TODO</button>
					<select>
						<option>полчаса</option>
						<option>час</option>
						<option>3 часа</option>
						<option>сутки</option>
						<option>неделя</option>
					</select>
				</div>
				<div>
					<button disabled>Выставить КД</button>
					<input size={6} />
				</div>
			</>
		);
	};

	return (
		<Block title="❓ Чей пиксель" onToggle={setOpened}>
			{getContent()}
			{/* <hr /> */}
			{/* <button onClick={backup}>BACKUP</button> */}
		</Block>
	);
};
