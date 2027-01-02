import React, { useState } from 'react';
import { Block } from '../Block';
import { moderationBlocks, ModerationBlock } from '../../../../../../server/constants/moderation';
import { moderationRequest } from './api';
import * as s from './Moderation.module.scss';

type Entry = { name: string; permissions: ModerationBlock[]; disabled?: boolean };
type State = { accounts: Record<string, Entry>; users: { id: string; name: string }[] };
export const Moderation = () => {
    const [state, setState] = useState<State>({ accounts: {}, users: [] });
    const [id, setId] = useState('');
    const [permissions, setPermissions] = useState<ModerationBlock[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const run = async (method = 'GET', target = id) => {
        setBusy(true); setError('');
        try {
            setState(await moderationRequest('moderation', method, method === 'GET' ? undefined : { id: target.trim(), permissions }));
            setLoaded(true);
            if (method !== 'GET') { setId(''); setPermissions([]); }
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка загрузки.'); }
        finally { setBusy(false); }
    };
    const select = (value: string) => {
        setId(value); setPermissions(state.accounts[value]?.permissions || []);
    };
    return <Block id="moderation" title="👮 Модерация" onOpen={() => { void run(); }}>
        <div className={s.root}>
            <p>Добавьте пользователя по учётной записи и выберите доступные блоки. Управление модераторами доступно только администратору.</p>
            <label>Учётная запись
                <input list="moderation-users" placeholder="twitch:123456" value={id} onChange={event => select(event.target.value)} disabled={busy} />
            </label>
            <datalist id="moderation-users">{state.users.map(user => <option key={user.id} value={user.id}>{user.name}</option>)}</datalist>
            <fieldset disabled={busy}><legend>Доступные блоки</legend>
                {Object.entries(moderationBlocks).map(([key, title]) => <label key={key}>
                    <input type="checkbox" checked={permissions.includes(key as ModerationBlock)} onChange={({ currentTarget: { checked } }) => setPermissions(previous => checked ? [...previous, key as ModerationBlock] : previous.filter(value => value !== key))} />{title}
                </label>)}
            </fieldset>
            <button disabled={busy || !id.trim()} onClick={() => { void run('PUT'); }}>Сохранить модератора</button>
            <button disabled={busy} onClick={() => { void run(); }}>Обновить</button>
            {error && <p role="alert">{error}</p>}
            {busy && <p role="status">Загрузка…</p>}
            {loaded && <ul>{Object.entries(state.accounts).filter(([, entry]) => !entry.disabled).map(([key, entry]) => <li key={key}>
                <strong>{entry.name}</strong> · {key}
                <p>{entry.permissions.map(value => moderationBlocks[value]).join(', ') || 'Нет доступных блоков'}</p>
                <button disabled={busy} onClick={() => select(key)}>Изменить права</button>
                <button disabled={busy} onClick={() => { void run('DELETE', key); }}>Удалить из модерации</button>
            </li>)}</ul>}
        </div>
    </Block>;
};
