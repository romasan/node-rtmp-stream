import React, { FC, FormEvent, useCallback, useContext, useEffect, useRef, useState } from 'react';
import cn from 'classnames';
import { Block } from '../Block';
import { ToolsContext } from '../../context';
import { findSessions, loadOnline } from './api';
import { filterSessions, formatDuration, groupSessions, OnlineConnection } from './model';
import * as s from './Stats.module.scss';

interface Props { userInfo: (userId: string, filter?: string, event?: any) => void; }
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось обновить данные.';
const ageLabel = (value: number | null) => value === null ? 'Нет данных об активности' : value < 1000 ? 'Только что' : `${formatDuration(value)} назад`;

export const Audience: FC<Props> = ({ userInfo }) => {
	const { opened } = useContext(ToolsContext);
	const active = opened === 'audience';
	const activeRef = useRef(active);
	activeRef.current = active;
	const [now, setNow] = useState(Date.now());
	const [autoRefresh, setAutoRefresh] = useState(true);
	const [onlineOpen, setOnlineOpen] = useState(false);
	const onlineOpenRef = useRef(false);
	const [online, setOnline] = useState<OnlineConnection[] | null>(null);
	const [onlineLoading, setOnlineLoading] = useState(false);
	const [onlineError, setOnlineError] = useState('');
	const [onlineUpdatedAt, setOnlineUpdatedAt] = useState<number | null>(null);
	const [query, setQuery] = useState('');
	const [activeOnly, setActiveOnly] = useState(false);
	const [copyNotice, setCopyNotice] = useState('');
	const [copyError, setCopyError] = useState('');
	const [nick, setNick] = useState('');
	const [found, setFound] = useState<{ query: string; uuids: string[] } | null>(null);
	const [lookupLoading, setLookupLoading] = useState(false);
	const [lookupError, setLookupError] = useState('');
	const onlineRequest = useRef<AbortController | null>(null);
	const lookupRequest = useRef<AbortController | null>(null);

	const refreshOnline = useCallback(async () => {
		if (!activeRef.current || !onlineOpenRef.current || onlineRequest.current) return;
		const controller = new AbortController();
		onlineRequest.current = controller;
		setOnlineLoading(true);
		try {
			const rows = await loadOnline(controller.signal);
			if (!controller.signal.aborted && activeRef.current && onlineOpenRef.current) {
				setOnline(rows); setOnlineUpdatedAt(Date.now()); setNow(Date.now()); setOnlineError('');
			}
		} catch (error) {
			if (!controller.signal.aborted && activeRef.current && onlineOpenRef.current) setOnlineError(errorMessage(error));
		} finally {
			if (!controller.signal.aborted) setOnlineLoading(false);
			if (onlineRequest.current === controller) onlineRequest.current = null;
		}
	}, []);
	const refresh = refreshOnline;

	useEffect(() => {
		if (active) { setNow(Date.now()); refresh(); }
		else { setOnlineLoading(false); setLookupLoading(false); setCopyNotice(''); setCopyError(''); }
		return () => {
			[onlineRequest, lookupRequest].forEach(ref => { ref.current?.abort(); ref.current = null; });
		};
	}, [active, refresh]);
	useEffect(() => {
		if (!active) return;
		const clock = window.setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 1000);
		const poll = autoRefresh ? window.setInterval(() => { if (!document.hidden) refresh(); }, 10000) : null;
		const onVisible = () => { if (!document.hidden) { setNow(Date.now()); if (autoRefresh) refresh(); } };
		document.addEventListener('visibilitychange', onVisible);
		return () => { clearInterval(clock); if (poll !== null) clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); };
	}, [active, autoRefresh, refresh]);
	const toggleOnline = () => {
		const next = !onlineOpen;
		onlineOpenRef.current = next;
		setOnlineOpen(next);
		if (next) void refreshOnline();
		else { onlineRequest.current?.abort(); onlineRequest.current = null; setOnlineLoading(false); }
	};
	const copy = async (value: string) => {
		setCopyNotice(''); setCopyError('');
		try { await navigator.clipboard.writeText(value); setCopyNotice('Токен скопирован.'); }
		catch { setCopyError('Не удалось скопировать. Полный токен доступен при наведении на строку.'); }
	};
	const search = async (event: FormEvent) => {
		event.preventDefault();
		if (!nick.trim() || lookupRequest.current) return;
		const controller = new AbortController();
		lookupRequest.current = controller;
		setLookupLoading(true); setLookupError('');
		const requestedNick = nick;
		try {
			const uuids = await findSessions(requestedNick, controller.signal);
			if (!controller.signal.aborted) setFound({ query: requestedNick, uuids });
		} catch (error) { if (!controller.signal.aborted) setLookupError(errorMessage(error)); }
		finally { if (!controller.signal.aborted) setLookupLoading(false); if (lookupRequest.current === controller) lookupRequest.current = null; }
	};

	const groups = groupSessions(online || []);
	const filtered = filterSessions(groups, query, activeOnly);

	return <Block id="audience" title="👥 Аудитория">
		<div className={s.root}>
			<div className={s.toolbar}><label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />Автообновление · 10 с</label></div>
			<button type="button" className={s.onlineToggle} aria-expanded={onlineOpen} aria-controls="audience-online" onClick={toggleOnline}>{onlineOpen ? '▾' : '▸'} Кто онлайн{online ? ` · ${groups.length}` : ''}</button>
			{onlineOpen && <section id="audience-online" className={s.onlinePanel} aria-label="Сессии онлайн">
				<label className={s.searchLabel} htmlFor="audience-query">Поиск в списке<input id="audience-query" type="search" aria-label="Поиск сессии онлайн" placeholder="Ник или токен…" value={query} onChange={event => setQuery(event.target.value)} /></label>
				<div className={s.onlineFilters}><label><input type="checkbox" checked={activeOnly} onChange={event => setActiveOnly(event.target.checked)} />Только активные</label><button type="button" disabled={onlineLoading} onClick={() => void refreshOnline()}>{onlineLoading ? 'Загрузка…' : 'Обновить список'}</button></div>
				{onlineError && <div className={s.error} role="alert">{onlineError}</div>}
				<div className={s.freshness}>{onlineUpdatedAt === null ? 'Список ещё не загружен' : `${filtered.length} из ${groups.length} сессий · обновлено ${formatDuration(Math.max(0, now - onlineUpdatedAt))} назад`}</div>
				<div className={s.list} aria-busy={onlineLoading}>
					{!online ? <p className={s.empty}>{onlineLoading ? 'Загрузка сессий…' : 'Не удалось загрузить список.'}</p> : !filtered.length ? <p className={s.empty}>{query.trim() || activeOnly ? 'Нет сессий по выбранному фильтру.' : 'Подключённых сессий пока нет.'}</p>
						: filtered.map(session => <div key={session.key} className={s.session}>
							<div className={s.sessionHeader}><button type="button" disabled={!session.uuid} onClick={event => session.uuid && userInfo(session.uuid, 'token', event)} aria-label={`Открыть сессию ${session.name || 'без имени'}`}>{session.name || 'Без имени'}</button><span className={cn(s.activity, { [s.active]: session.active })}>{session.active ? 'Активна' : 'Неактивна'}</span></div>
							<div className={s.tokenLine}><code title={session.uuid || ''}>{session.uuid || 'Токен не указан'}</code>{session.uuid && <button type="button" onClick={() => void copy(session.uuid!)} aria-label={`Копировать токен ${session.name || 'сессии'}`}>Копировать</button>}</div>
							<div className={s.sessionMeta}><span>{ageLabel(session.lastActivity === null ? null : Math.max(0, now - session.lastActivity))}</span><span>{session.connections} подкл.</span></div>
						</div>)}
				</div>
			</section>}
			{copyNotice && <p className={s.hint} role="status">{copyNotice}</p>}{copyError && <div className={s.error} role="alert">{copyError}</div>}
			<details className={s.lookup}><summary>Найти сессии по нику</summary><form onSubmit={event => void search(event)}><label htmlFor="audience-nick">Точный никнейм<input id="audience-nick" aria-label="Никнейм для поиска сессий" value={nick} disabled={lookupLoading} onChange={event => { setNick(event.target.value); setFound(null); }} /></label><button type="submit" disabled={!nick.trim() || lookupLoading}>{lookupLoading ? 'Поиск…' : 'Найти'}</button></form>{lookupError && <div className={s.error} role="alert">{lookupError}</div>}{found && <div className={s.found}><p className={s.hint}>Сессии «{found.query}»: {found.uuids.length}</p>{found.uuids.map(uuid => <button type="button" key={uuid} title={uuid} onClick={event => userInfo(uuid, 'token', event)}>{uuid}</button>)}</div>}</details>
		</div>
	</Block>;
};
