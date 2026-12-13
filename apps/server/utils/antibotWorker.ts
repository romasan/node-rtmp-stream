import { parentPort, workerData } from 'worker_threads';
import { buildSuspicions } from './antibotSuspicions';

if (!parentPort) throw new Error('Anti-bot analysis must run in a worker.');
parentPort.postMessage(buildSuspicions(workerData.events, workerData.settings));
