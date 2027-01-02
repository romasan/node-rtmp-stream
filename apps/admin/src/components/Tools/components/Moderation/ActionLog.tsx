import React, { useState } from 'react';
import { Block } from '../Block';
import { moderationRequest } from './api';
import { describeAction } from './model';
import * as s from './Moderation.module.scss';

type Action = { id: number; time: number; actor: { name: string; id: string; role: string }; action: string; details: unknown };
const titles: Record<string, string> = {
    'canvas.cleanup': 'Удаление пикселей забаненных',
    ban: 'Бан / мут', unban: 'Снятие бана / мута', countdown: 'Изменение КД',
    'canvas.expand': 'Изменение полотна', 'canvas.fill': 'Заливка области', 'canvas.pause': 'Пауза полотна',
    'moderator.save': 'Права модератора', 'moderator.remove': 'Удаление модератора',
    'chat.send': 'Системное сообщение', 'chat.edit': 'Изменение сообщения', 'chat.delete': 'Удаление сообщения',
    'chat.deleteByNick': 'Удаление сообщений пользователя', 'stream.settings': 'Настройки стрима', 'stream.frame': 'Обновление кадра',
    'antibot.settings': 'Настройки антибота', 'antibot.moderate': 'Санкции антибота', 'antibot.analyze': 'Анализ антибота',
};
export const ActionLog = () => {
    const [rows, setRows] = useState<Action[]>([]);
    const [busy, setBusy] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [more, setMore] = useState(false);
    const [error, setError] = useState('');
    const load = async (append = false) => {
        setBusy(true); setError('');
        try {
            const result: Action[] = await moderationRequest(`actions${append && rows.length ? `?before=${rows[rows.length - 1].id}` : ''}`);
            setRows(previous => append ? [...previous, ...result] : result);
            setMore(result.length === 100); setLoaded(true);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка загрузки.'); }
        finally { setBusy(false); }
    };
    return <Block id="actions" title="📝 Лог действий" onOpen={() => { void load(); }}>
        <div className={s.root}>
            <button disabled={busy} onClick={() => { void load(); }}>Обновить</button>
            {busy && <p role="status">Загрузка…</p>}
            {error && <p role="alert">{error}</p>}
            {loaded && rows.length === 0 && <p>Действий пока нет.</p>}
            {rows.length > 0 && <table><thead><tr><th>Автор</th><th>Действие</th><th>Подробности</th><th>Время</th></tr></thead>
                <tbody>{rows.map(row => <tr key={row.id}>
                    <td>{row.actor.role === 'admin' ? '👑' : '👷'} {row.actor.name}<br />{row.actor.id}</td>
                    <td>{titles[row.action] || row.action}</td>
                    <td><pre>{describeAction(row.action, row.details)}</pre></td>
                    <td>{new Date(row.time).toLocaleString('ru-RU')}</td>
                </tr>)}</tbody></table>}
            {more && <button disabled={busy} onClick={() => { void load(true); }}>Показать ещё</button>}
        </div>
    </Block>;
};
