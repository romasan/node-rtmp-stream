import './utils/db';
import {
    initStreamCanvas,
    saveCanvas,
    initStats,
    expandsInit,
    initServer,
} from './utils';
import { webServerHandler } from './api';
import { initAntiBot } from './utils/antibot';

initStreamCanvas();

initStats().then(initAntiBot);
expandsInit();

initServer(webServerHandler);

setInterval(saveCanvas, 60 * 1000);
