import { Moderation } from './components/Moderation/Moderation';
import { ActionLog } from './components/Moderation/ActionLog';
import { moderationRequest } from './components/Moderation/api';
import { ModerationBlock } from '../../../../server/constants/moderation';
import React, { FC, useState, useRef, useContext, useEffect } from 'react';

import cn from 'classnames';

import { useMobileLayout } from '../../hooks/useMobileLayout';
import { useDraggable } from '../../hooks/useDraggable';
import { useWindows } from '../../hooks/useWindow';

import { EMode } from '../Canvas';
import { CanvasPoint } from '../Canvas/marker';

import { ToolsContext } from './context';

import {
	Block,
	Stats,
	Stream,
	PixelStats,
	FillSquare,
	Maps,
	Bans,
	AntiBot,
	Metrics,
	Chat,
	Countdown,
	Expand,
	Final,
	UserContent,
} from './components';

import * as s from './Tools.module.scss';

export const Content = () => {
	const { renderRef, opened } = useContext(ToolsContext);
	const [render, setRender] = useState(null);

	renderRef.current = setRender;

	return (
		<div className={cn('wideWindow', s.rightSide)}>{opened ? render : <span className={s.empty}>Выберите раздел</span>}</div>
	);
};

interface Props {
	canvas: any;
	coord: any;
	range: any;
	color: string;
	expand?: {
		width: number;
		height: number;
		shiftX: number;
		shiftY: number;
		colorScheme: string;
	}
	onHighlightPixel?: (point: CanvasPoint | null) => void;
	setCanvasMode: (value: EMode) => void;
}

export const Tools: FC<Props> = ({
	canvas,
	coord,
	range,
	color,
	expand,
	setCanvasMode,
	onHighlightPixel,
}) => {
	const isMobile = useMobileLayout();
	const { anchorRef, draggableRef } = useDraggable({ x: 2, y: 55, hoisting: false });

	const [access, setAccess] = useState<{ administrator: boolean; permissions: ModerationBlock[] }>({ administrator: false, permissions: [] });
	const [accessError, setAccessError] = useState('');
	useEffect(() => {
		let active = true;
		const refresh = async () => {
			try {
				const rights = await moderationRequest('access');
				if (active) { setAccess(rights); setAccessError(''); }
			} catch {
				if (active) { setAccess({ administrator: false, permissions: [] }); setAccessError('Не удалось проверить права доступа.'); }
			}
		};
		void refresh();
		const timer = setInterval(refresh, 15000);
		return () => { active = false; clearInterval(timer); };
	}, []);
	const allowed = (block: ModerationBlock) => access.administrator || access.permissions.includes(block);
	const [opened, setOpened] = useState('stats');
	useEffect(() => { setOpened(''); }, [JSON.stringify(access)]);
	const [expandWindow, setExpandWindow] = useState(true);
	const [wideWindow, setWideWindow] = useState(!isMobile);
	const renderRef = useRef(null);

	const {
		newWindow,
		windowsRender,
	} = useWindows();

	const userInfo = (query: string, filter = 'token', event?: any) => {
		const { clientX, clientY } = event || {};

		newWindow({
			x: clientX,
			y: clientY,
			height: '',
			content: <UserContent query={query} filter={filter} />,
		});
	};

	const onToggle = () => {
		setExpandWindow((value) => !value);
	};

	const onWide = () => {
		setWideWindow((value) => !value);
	};

	return (
		<>
			<ToolsContext.Provider value={{
				opened,
				wideWindow,
				setOpened,
				renderRef,
			}}>
				<div className={cn(s.root, { [s.expanded]: expandWindow, [s.widePanel]: wideWindow })} ref={draggableRef}>
					<div className={s.draggable} ref={anchorRef}>
						<span className={s.heading}>Управление</span>
						<button type="button" className={cn(s.wide, { [s.wided]: !wideWindow })} onClick={onWide} aria-label="Развернуть раздел сбоку" aria-pressed={wideWindow} title="Раздел сбоку">
							<span aria-hidden="true">↔</span>
						</button>
						<button type="button" className={cn(s.close, { [s.toggled]: !expandWindow })} onClick={onToggle} aria-label={expandWindow ? 'Свернуть панель' : 'Развернуть панель'} aria-expanded={expandWindow}>
							<span aria-hidden="true">▾</span>
						</button>
					</div>
					<div className={s.content}>
						{expandWindow && (
							<div className={s.columns}>
								<div className={s.leftSide}>
									{accessError && <p role="alert">{accessError}</p>}
									{allowed('stats') && <Stats userInfo={userInfo} onHighlightPixel={onHighlightPixel} />}
									{allowed('metrics') && <Metrics />}
									{allowed('stream') && <Stream />}
									{allowed('pixel') && <PixelStats coord={coord} />}
									{allowed('maps') && <Maps canvas={canvas} />}
									{allowed('fill') && <FillSquare
										canvas={canvas}
										expand={expand}
										range={range}
										color={color}
										setCanvasMode={setCanvasMode}
									/>}
									{allowed('bans') && <Bans />}
									{allowed('antibot') && <AntiBot onHighlightPixel={onHighlightPixel} />}
									{allowed('chat') && <Chat />}
									{allowed('countdown') && <Countdown />}
									{allowed('expand') && <Expand />}
									{access.administrator && <Moderation />}
									{allowed('history') && <ActionLog />}
									{access.administrator && <Block title="🚧 Откат полотна к состоянию">
										<div>[TODO]</div>
										<div>
											<label>
												<input type="checkbox" />
												lock canvas
											</label>
										</div>
										<div>
											<button>Предпросмотр без забаненных</button>
										</div>
										<div>
											<button>RELOAD ALL (WAWE)</button>
										</div>
									</Block>}
									{access.administrator && <Final />}
								</div>
								{wideWindow && (
									<Content />
								)}
							</div>
						)}
					</div>
				</div>
			</ToolsContext.Provider>
			{windowsRender()}
		</>
	);
};
