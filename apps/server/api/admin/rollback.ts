import { IncomingMessage, ServerResponse } from 'http';
import { previewWithoutBanned, removeBannedPixels } from '../../utils/canvasCleanup';
import { recordAdminAction } from '../../utils/adminActions';

export const previewRollback = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
    try {
        const result = await previewWithoutBanned();
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(result.canvas.toBuffer());
    } catch (error) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Не удалось построить предпросмотр.' }));
    }
};
export const rollback = async (req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
    try {
        const result = await removeBannedPixels();
        recordAdminAction(req, 'canvas.cleanup', result);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
    } catch (error) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Не удалось обновить полотно.' }));
    }
};
