import React, { FC, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Block } from '../Block';
import { ToolsContext } from '../../context';
import { CanvasGeometry, CanvasPoint, getMarkerPosition } from '../../../Canvas/marker';
import { loadGeometry, loadStats, OverviewStats } from './api';
import { formatDuration, getCoverage } from './model';
import * as s from './Stats.module.scss';

interface Props {
	userInfo: (userId: string, filter?: string, event?: any) => void;
	onHighlightPixel?: (point: CanvasPoint | null) => void;
}
const number = new Intl.NumberFormat('ru-RU');
const percentage = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const count = (value: number | null | undefined) => value == null ? '—' : number.format(value);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось обновить данные.';
const ageLabel = (value: number | null) => value === null ? 'Нет данных об активности' : value < 1000 ? 'Только что' : `${formatDuration(value)} назад`;

export const Stats: FC<Props> = ({ userInfo, onHighlightPixel }) => {
	const { opened } = useContext(ToolsContext);
	const active = opened === 'stats';
	const activeRef = useRef(active);
	activeRef.current = active;
	const [stats, setStats] = useState<OverviewStats | null>(null);
	const [geometry, setGeometry] = useState<CanvasGeometry | null>(null);
	const [updatedAt, setUpdatedAt] = useState<number | null>(null);
	const [now, setNow] = useState(Date.now());
	const [loading, setLoading] = useState(false);
	const [statsError, setStatsError] = useState('');
	const [geometryError, setGeometryError] = useState('');
	const [autoRefresh, setAutoRefresh] = useState(true);
	const [highlighted, setHighlighted] = useState<CanvasPoint | null>(null);
	const [copyNotice, setCopyNotice] = useState('');
	const [copyError, setCopyError] = useState('');
	const overviewRequest = useRef<AbortController | null>(null);

	const refreshOverview = useCallback(async () => {
		if (!activeRef.current || overviewRequest.current) return;
		const controller = new AbortController();
		overviewRequest.current = controller;
		setLoading(true);
		const [summary, size] = await Promise.allSettled([loadStats(controller.signal), loadGeometry(controller.signal)]);
		if (!controller.signal.aborted && activeRef.current) {
			if (summary.status === 'fulfilled') {
				setStats(summary.value); setUpdatedAt(Date.now()); setNow(Date.now()); setStatsError('');
			} else setStatsError(errorMessage(summary.reason));
			if (size.status === 'fulfilled') { setGeometry(size.value); setGeometryError(''); }
			else setGeometryError(errorMessage(size.reason));
			setLoading(false);
		}
		if (overviewRequest.current === controller) overviewRequest.current = null;
	}, []);
	const refresh = refreshOverview;

	useEffect(() => {
		if (active) { setNow(Date.now()); refresh(); }
		else { setLoading(false); setHighlighted(null); setCopyNotice(''); setCopyError(''); }
		return () => {
			[overviewRequest].forEach(ref => { ref.current?.abort(); ref.current = null; });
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
	useEffect(() => {
		if (!active) onHighlightPixel?.(null);
		return () => onHighlightPixel?.(null);
	}, [active, onHighlightPixel]);

	const copy = async (value: string) => {
		setCopyNotice(''); setCopyError('');
		try { await navigator.clipboard.writeText(value); setCopyNotice('Токен скопирован.'); }
		catch { setCopyError('Не удалось скопировать. Полный токен доступен при наведении на строку.'); }
	};
	const elapsed = updatedAt === null ? 0 : Math.max(0, now - updatedAt);
	const last = stats?.lastPixel;
	const lastAge = last?.age == null ? null : last.age + elapsed;
	const coverage = stats && geometry && !geometryError && !statsError ? getCoverage(stats.empty, geometry) : null;
	const markerAvailable = Boolean(last && geometry && !geometryError && !statsError && getMarkerPosition(last, geometry) && onHighlightPixel);

	return <Block id="stats" title="📋 Обзор">
		<div className={s.root}>
			<div className={s.toolbar}><label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />Автообновление · 10 с</label><button type="button" onClick={refresh} disabled={loading}>{loading ? 'Загрузка…' : 'Обновить'}</button></div>
			<div className={s.freshness}>{updatedAt === null ? 'Данные ещё не загружены' : `Сводка обновлена ${formatDuration(elapsed)} назад`}{statsError && ' · данные устарели'}</div>
			{statsError && <div className={s.error} role="alert">{statsError}</div>}
			<div className={s.metrics}>
				<div><span>Онлайн</span><strong>{count(stats?.online.unique)}</strong><small>уникальных сессий</small></div>
				<div><span>За минуту</span><strong>{count(stats?.perMin)}</strong><small>поставлено пикселей</small></div>
				<div><span>За час</span><strong>{count(stats?.perHour)}</strong><small>поставлено пикселей</small></div>
				<div><span>Всего поставлено</span><strong>{count(stats?.total)}</strong><small>включая повторную закраску</small></div>
			</div>
			<div className={s.connectionCounts}>Подключений: {count(stats?.online.open)} · активных: {count(stats?.online.active)}<span>Всего соединений: {count(stats?.online.all)}</span></div>
			<section className={s.section} aria-label="Последний пиксель">
				<h3>Последний пиксель</h3>
				{last ? <>
					<div className={s.lastAuthor}><button type="button" disabled={!last.uuid} onClick={event => last.uuid && userInfo(last.uuid, 'token', event)} title="Открыть сессию автора">{last.name || 'Автор не указан'}</button><span>{ageLabel(lastAge)}</span></div>
					<div className={s.pixelDetails}><span className={s.swatch} style={{ backgroundColor: last.color || 'transparent' }} aria-hidden="true" /><code>{last.color || 'Цвет не указан'}</code><span>[{last.x}, {last.y}]</span></div>
					<div className={s.actions}><button type="button" disabled={!markerAvailable} onClick={() => { const point = { x: last.x, y: last.y }; setHighlighted(point); onHighlightPixel?.(point); }}>Показать на полотне</button>{highlighted && <button type="button" onClick={() => { setHighlighted(null); onHighlightPixel?.(null); }}>Убрать маркер</button>}</div>
					{highlighted && <p className={s.hint}>Выделено: [{highlighted.x}, {highlighted.y}]</p>}
					<details className={s.details}><summary>Детали сессии</summary><div className={s.tokenLine}><code title={last.uuid || ''}>{last.uuid || 'Токен не указан'}</code>{last.uuid && <button type="button" onClick={() => void copy(last.uuid!)} aria-label="Копировать токен последнего автора">Копировать</button>}</div><p className={s.hint}>IP: {last.ip || 'не указан'}</p></details>
				</> : <p className={s.hint}>{loading && !stats ? 'Загрузка активности…' : 'Данных о последнем пикселе пока нет.'}</p>}
				{!last && highlighted && <div className={s.actions}><button type="button" onClick={() => { setHighlighted(null); onHighlightPixel?.(null); }}>Убрать маркер</button><span className={s.hint}>Выделено: [{highlighted.x}, {highlighted.y}]</span></div>}
			</section>
			<section className={s.section} aria-label="Заполнение полотна">
				<h3>Заполнение полотна</h3>
				{coverage ? <><div className={s.coverageHeading}><strong>{percentage.format(coverage.percent)}%</strong><span>{count(geometry?.width)} × {count(geometry?.height)} px</span></div><progress value={coverage.occupied} max={coverage.capacity} aria-label="Доля занятых клеток" /><div className={s.coverageCounts}><span>Занято: {count(coverage.occupied)}</span><span>Свободно: {count(coverage.free)}</span></div></> : <p className={s.hint}>{geometryError || (loading && !stats ? 'Загрузка размеров…' : 'Данные о заполнении недоступны.')}</p>}
			</section>
			{copyNotice && <p className={s.hint} role="status">{copyNotice}</p>}{copyError && <div className={s.error} role="alert">{copyError}</div>}
			<div className={s.uptime}>Сервер работает: {formatDuration(stats?.uptime == null ? null : stats.uptime + elapsed)}</div>
		</div>
	</Block>;
};
