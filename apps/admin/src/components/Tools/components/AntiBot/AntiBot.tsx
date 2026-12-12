import React, { FC, useEffect, useRef, useState } from 'react';
import { Block } from '../Block';
import { requestAntiBot } from './api';
import { filterAccounts, signalLabels } from './model';
import type { AntiBotAccount, AntiBotSettings, AntiBotState } from '../../../../../../server/types/IAntiBot';
import * as s from './AntiBot.module.scss';

const date = (time: number) => new Date(time).toLocaleString('ru-RU');
const message = (cause: unknown) => cause instanceof Error ? cause.message : 'Не удалось выполнить запрос.';
const term = (value: true | number | false | undefined) => value === true ? 'Бессрочно' : typeof value === 'number' && value > Date.now() ? `До ${date(value)}` : 'Нет';
const tabs = { suspects: 'На проверку', restricted: 'Ограничены', dismissed: 'Исключены', all: 'Все', groups: 'Связи', audit: 'Действия' };

export const AntiBot: FC<{ onHighlightPixel?: (point: { x: number; y: number } | null) => void }> = ({ onHighlightPixel }) => {
    const [opened, setOpened] = useState(false);
    const [state, setState] = useState<AntiBotState | null>(null);
    const [draft, setDraft] = useState<AntiBotSettings | null>(null);
    const [error, setError] = useState('');
    const [feedback, setFeedback] = useState('');
    const [busy, setBusy] = useState(false);
    const [query, setQuery] = useState('');
    const [tab, setTab] = useState<keyof typeof tabs>('suspects');
    const [limit, setLimit] = useState(30);
    const [minutes, setMinutes] = useState(15);
    const pending = useRef(false);
    const version = useRef(0);

    useEffect(() => {
        if (!opened) return;
        const controller = new AbortController();
        const refresh = async () => {
            if (pending.current) return;
            const requestVersion = ++version.current;
            try {
                const data = await requestAntiBot(undefined, controller.signal);
                if (!controller.signal.aborted && requestVersion === version.current) { setState(data); setDraft(previous => previous || data.settings); setError(''); }
            } catch (cause) { if (!controller.signal.aborted && requestVersion === version.current) setError(message(cause)); }
        };
        void refresh();
        const timer = setInterval(() => { void refresh(); }, 15_000);
        return () => { controller.abort(); clearInterval(timer); };
    }, [opened]);

    const command = async (payload: Record<string, unknown>, success: string) => {
        if (pending.current) return;
        ++version.current;
        pending.current = true; setBusy(true); setError(''); setFeedback('');
        try {
            const data = await requestAntiBot(payload);
            setState(data);
            if (payload.command === 'settings') setDraft(data.settings);
            setFeedback(success);
        } catch (cause) { setError(message(cause)); }
        finally { pending.current = false; setBusy(false); }
    };
    const moderate = (row: AntiBotAccount, action: string) => void command({ command: 'moderate', id: row.id, action, minutes },
        action === 'unban' ? 'Бан учётки снят. IP-ограничения снимаются отдельно в разделе «Баны».' :
            action === 'dismiss' ? 'Запись исключена из автоматики на 24 часа.' : action === 'restore' ? 'Запись возвращена на проверку.' : 'Ограничение применено.');
    const rows = filterAccounts(state?.report?.accounts || [], tab, query);
    const change = <K extends keyof AntiBotSettings>(key: K, value: AntiBotSettings[K]) => setDraft(previous => previous && ({ ...previous, [key]: value }));
    const validMinutes = Number.isInteger(minutes) && minutes >= 1 && minutes <= 10080;

    return <Block id="antibot" title="🛡 Антибот" onToggle={setOpened}>
        <div className={s.root}>
            <p className={s.intro}>Поведенческие признаки помогают найти автоматизацию. Балл — сила сочетания признаков, а не вероятность нарушения.</p>
            {draft && <form className={s.settings} onSubmit={event => { event.preventDefault(); void command({ command: 'settings', settings: draft }, 'Настройки сохранены.'); }}>
                <strong>Автоматические ограничения</strong>
                <label><input type="checkbox" checked={draft.enabled} onChange={event => change('enabled', event.target.checked)} />Включить автоматику</label>
                <label>Действие<select value={draft.action} onChange={event => change('action', event.target.value as AntiBotSettings['action'])}><option value="timeout">Временный бан</option><option value="ban">Бессрочный бан</option></select></label>
                <label><input type="checkbox" checked={draft.blockIP} onChange={event => change('blockIP', event.target.checked)} />Ограничивать IP вместе с учёткой</label>
                <div className={s.fields}>
                    <label>Таймаут, мин<input type="number" min={1} max={10080} required value={draft.timeoutMinutes} onChange={event => change('timeoutMinutes', Number(event.target.value))} /></label>
                    <label>Балл от<input type="number" min={50} max={100} required value={draft.minScore} onChange={event => change('minScore', Number(event.target.value))} /></label>
                    <label>Пикселей от<input type="number" min={20} max={1000} required value={draft.minPixels} onChange={event => change('minPixels', Number(event.target.value))} /></label>
                    <label>Окно, мин<input type="number" min={5} max={60} required value={draft.windowMinutes} onChange={event => change('windowMinutes', Number(event.target.value))} /></label>
                </div>
                <p className={s.muted}>Автоматика требует сочетания ритма и рисунка либо синхронности и совместной линии. Общий IP сам по себе не вызывает бан. IP-бан затронет и других игроков за этим адресом.</p>
                <button type="submit" disabled={busy}>Сохранить настройки</button>
                <span className={s.status}>Сейчас: {state?.settings.enabled ? state.settings.action === 'ban' ? 'автобан' : 'автотаймаут' : 'только наблюдение'}</span>
            </form>}
            <div className={s.toolbar}>
                <button type="button" disabled={busy || state?.running} onClick={() => void command({ command: 'analyze' }, 'Анализ обновлён.')}>{busy || state?.running ? 'Анализ / запрос…' : 'Пересчитать'}</button>
                <span className={s.muted}>{state?.report ? `${date(state.report.generatedAt)} · ${state.report.events} пикселей` : 'Отчёт ещё не готов'}</span>
            </div>
            {error && <p role="alert" className={s.error}>{error}</p>}
            {state?.error && <p role="alert" className={s.error}>{state.error} Обработка прервана; проверьте время отчёта, журнал действий и ограничения.</p>}
            {feedback && <p role="status">{feedback}</p>}
            {state?.report?.truncated && <p role="alert" className={s.error}>В окне больше 20 000 пикселей. Отчёт неполный, автоматические действия отключены для этого расчёта. Уменьшите окно.</p>}
            <div className={s.tabs} role="group" aria-label="Список антибота">{(Object.keys(tabs) as Array<keyof typeof tabs>).map(key => <button type="button" key={key} aria-pressed={tab === key} onClick={() => { setTab(key); setLimit(30); }}>{tabs[key]}</button>)}</div>
            {tab === 'groups' ? <div>
                <p className={s.muted}>Повторная синхронность на соседних клетках одного цвета, сравнённая с контрольным временным диапазоном.</p>
                {(state?.report?.groups || []).slice(0, limit).map((group, index) => <article className={s.card} key={index}>
                    <strong>{group.matches} совпадений · {group.windows} минутных окон · lift {group.lift.toFixed(1)}</strong>
                    {group.ids.map(id => <button type="button" key={id} onClick={() => { setQuery(id); setTab('all'); }}>{id}</button>)}
                </article>)}
                {!state?.report?.groups.length && <p className={s.empty}>Повторных связей не обнаружено.</p>}
                {(state?.report?.groups.length || 0) > limit && <button type="button" onClick={() => setLimit(value => value + 30)}>Показать ещё 30</button>}
            </div> : tab === 'audit' ? <div>{state?.audit.map((item, index) => <article className={s.card} key={index}>
                <strong>{item.action} · {item.id}</strong><div>{date(item.at)} · {item.actor}</div>
                <div>Срок: {term(item.until)} · балл {item.score}</div><div>{item.ips.join(', ')}</div>
                <div>{item.signals.map(signal => signalLabels[signal] || signal).join(', ')}</div>
            </article>)}{!state?.audit.length && <p className={s.empty}>Действий ещё нет.</p>}</div> : <>
                <label className={s.search}>Поиск по нику, ID, IP или признаку<input value={query} onChange={event => { setQuery(event.target.value); setLimit(30); }} /></label>
                <label className={s.timeout}>Ручной таймаут, минут<input type="number" min={1} max={10080} value={minutes} onChange={event => setMinutes(Number(event.target.value))} /></label>
                <p className={s.muted}>Найдено: {rows.length}. Старые строки журнала не содержат ID учётки: они помечены как сессии и не участвуют в автоматических санкциях.</p>
                {rows.slice(0, limit).map(row => <article className={s.card} key={row.id}>
                    <div className={s.cardHeader}><strong>{row.nicknames.join(', ') || row.id}</strong><span className={row.score >= 80 ? s.high : s.score}>{row.score} / 100</span></div>
                    <code>{row.accountId || row.id}</code>
                    <div className={s.tags}>{row.signals.map(signal => <span key={signal}>{signalLabels[signal] || signal}</span>)}</div>
                    <div>{row.pixels} пикселей · {row.tokens.length} сессий · {date(row.lastTimestamp)}</div>
                    <div>IP: {row.ips.join(', ') || 'неизвестен'}</div>
                    <div>Бан {row.accountId ? 'учётки' : 'сессии'}: {term(row.restriction)}</div>
                    {Object.entries(row.ipRestrictions || {}).map(([ip, value]) => <div key={ip}>IP {ip}: {term(value)}</div>)}
                    {row.protected && <p className={s.muted}>Администратор или локальная учётка: автоматика не применяется.</p>}
                    {(row.dismissedUntil || 0) > Date.now() && <p>Исключена до {date(row.dismissedUntil!)}</p>}
                    <details><summary>Основания и примеры</summary>
                        <div>Медиана интервала: {row.medianIntervalMs ?? '—'} мс · близких интервалов: {Math.round(row.matchingRatio * 100)}%</div>
                        <div>Интервалы &lt; 1 с: {row.rapidCount} · прямая: {row.straightPixels} пикс. · растр: {row.rasterRows} рядов</div>
                        {row.relatedAccounts.length > 0 && <div>Связанные: {row.relatedAccounts.join(', ')}</div>}
                        <div className={s.examples}>{row.examples.map((point, index) => <button type="button" key={index} disabled={!onHighlightPixel} onClick={() => onHighlightPixel?.({ x: point.x, y: point.y })}>{point.x}:{point.y} · {date(point.timestamp)}</button>)}</div>
                        <div>Сессии: {row.tokens.join(', ')}</div>
                    </details>
                    <div className={s.actions}>
                        <button type="button" disabled={busy || !validMinutes} onClick={() => moderate(row, 'timeout')}>Таймаут{state?.settings.blockIP ? ' + IP' : ''}</button>
                        <button type="button" className={s.danger} disabled={busy} onClick={() => moderate(row, 'ban')}>Бан{state?.settings.blockIP ? ' + IP' : ''}</button>
                        {row.restriction && <button type="button" disabled={busy} onClick={() => moderate(row, 'unban')}>Снять бан {row.accountId ? 'учётки' : 'сессии'}</button>}
                        <button type="button" disabled={busy} onClick={() => moderate(row, (row.dismissedUntil || 0) > Date.now() ? 'restore' : 'dismiss')}>{(row.dismissedUntil || 0) > Date.now() ? 'Вернуть на проверку' : 'Исключить на 24 ч'}</button>
                    </div>
                </article>)}
                {!rows.length && <p className={s.empty}>{state?.report ? 'Подходящих записей нет.' : 'Ожидание первого отчёта…'}</p>}
                {rows.length > limit && <button type="button" onClick={() => setLimit(value => value + 30)}>Показать ещё 30</button>}
            </>}
        </div>
    </Block>;
};
