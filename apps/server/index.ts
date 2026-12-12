import './utils/db';
import {
    initStreamCanvas,
    saveCanvas,
    initStats,
    expandsInit,
    initServer,
    Log,
} from './utils';
import { webServerHandler } from './api';
import { initAntiBot } from './utils/antibot';

// A rejected route promise must not take the process down with it.
process.on('unhandledRejection', (reason) => {
    Log('Error: unhandled rejection', reason);
});

initStreamCanvas();

initStats().then(initAntiBot);
expandsInit();

initServer(webServerHandler);

setInterval(saveCanvas, 60 * 1000);
