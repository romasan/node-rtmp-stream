import { recoverCanvasCleanup } from './utils/canvasCleanupRecovery';
import './utils/db';
import {
    initStreamCanvas,
    saveCanvas,
    initStats,
    expandsInit,
    initServer,
    Log,
    pruneAbandonedTokens,
} from './utils';
import { webServerHandler } from './api';
import { initAntiBot } from './utils/antibot';

// A rejected route promise must not take the process down with it.
process.on('unhandledRejection', (reason) => {
    Log('Error: unhandled rejection', reason);
});

recoverCanvasCleanup();
initStreamCanvas();

initStats().then(initAntiBot);
expandsInit();

initServer(webServerHandler);

setInterval(saveCanvas, 60 * 1000);

// Abandoned sessions otherwise keep their tokens in the database forever.
const pruneTokens = () => {
    const removed = pruneAbandonedTokens();

    if (removed) {
        Log(`Removed ${removed} abandoned account tokens`);
    }
};

setTimeout(pruneTokens, 60 * 1000).unref();
setInterval(pruneTokens, 6 * 60 * 60 * 1000).unref();
