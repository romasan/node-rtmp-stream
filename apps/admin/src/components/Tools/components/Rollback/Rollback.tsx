import React, { useEffect, useRef, useState } from 'react';
import { Block } from '../Block';
import { loadPaused, savePaused } from '../Expand/api';
import { cleanupBannedPixels, loadRollbackPreview } from './api';
import ee from '../../../../lib/ee';
import * as s from './Rollback.module.scss';

export const Rollback = ({ canvas }: { canvas: HTMLCanvasElement | null }) => {
    const [paused, setPaused] = useState<boolean | null>(null);
    const [opened, setOpened] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const running = useRef(false);
    const previewRequest = useRef<AbortController | null>(null);
    const clear = () => { previewRequest.current?.abort(); canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height); };
    useEffect(() => {
        const onPause = (value: boolean) => setPaused(value);
        ee.on('ws:pause', onPause);
        return () => { ee.off('ws:pause', onPause); };
    }, []);
    useEffect(() => {
        if (!opened) return;
        let active = true;
        const refresh = async () => {
            try { const value = await loadPaused(); if (active) setPaused(value); }
            catch { if (active) setPaused(null); }
        };
        void refresh();
        const timer = setInterval(refresh, 5000);
        return () => { active = false; clearInterval(timer); previewRequest.current?.abort(); };
    }, [opened]);
    useEffect(() => () => { previewRequest.current?.abort(); canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height); }, [canvas]);
    const run = async (action: 'pause' | 'preview' | 'cleanup') => {
        if (running.current) return;
        running.current = true; setBusy(true); setError(''); setNotice('');
        try {
            if (action === 'pause') {
                if (paused === null) throw new Error('Обновите состояние паузы.');
                await savePaused(!paused); setPaused(!paused);
            } else if (action === 'preview') {
                if (!canvas) throw new Error('Полотно ещё не загружено.');
                previewRequest.current?.abort();
                const controller = new AbortController(); previewRequest.current = controller;
                const blob = await loadRollbackPreview(controller.signal);
                const url = URL.createObjectURL(blob);
                try {
                    const image = new Image(); image.src = url; await image.decode();
                    if (!controller.signal.aborted) {
                        canvas.width = image.width; canvas.height = image.height;
                        canvas.getContext('2d')?.drawImage(image, 0, 0);
                        setNotice('Показан предпросмотр без пикселей забаненных пользователей.');
                    }
                } finally { URL.revokeObjectURL(url); }
            } else {
                if (paused !== true) throw new Error('Сначала приостановите рисование.');
                const result = await cleanupBannedPixels();
                clear();
                setNotice(`Полотно обновлено. Удалено записей: ${result.removed.toLocaleString('ru-RU')}. Копия истории: ${result.backup}`);
            }
        } catch (cause) {
            if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : 'Не удалось выполнить действие.');
            try { setPaused(await loadPaused()); } catch { setPaused(null); }
        } finally { running.current = false; setBusy(false); }
    };
    return <Block id="rollback" title="🧹 Откат полотна к состоянию" onToggle={setOpened} onClose={clear}>
        <div className={s.root}>
            <div className={s.status}>{paused === null ? 'Статус паузы недоступен' : paused ? 'Рисование приостановлено' : 'Рисование включено'}</div>
            <button disabled={busy || paused === null} onClick={() => { void run('pause'); }}>{paused ? 'Возобновить' : 'Приостановить'}</button>
            <button disabled={busy || !canvas} onClick={() => { void run('preview'); }}>Предпросмотр без забаненных</button>
            <button disabled={busy} onClick={clear}>Скрыть предпросмотр</button>
            <p>Очистка удалит из истории пиксели пользователей с действующим баном по учётке, сессии, IP или нику. Предыдущие разрешённые пиксели восстановятся. Мут чата не учитывается.</p>
            <p>Старая история без связи с учёткой проверяется по сессии, IP и нику.</p>
            <button className={s.remove} disabled={busy || paused !== true} onClick={() => { void run('cleanup'); }}>Удалить пиксели забаненных</button>
            <p>Перед очисткой сервер сохранит копию истории. После обновления рисование останется на паузе.</p>
            {busy && <p role="status">Выполняется…</p>}
            {error && <p role="alert" className={s.error}>{error}</p>}
            {notice && <p role="status">{notice}</p>}
        </div>
    </Block>;
};
