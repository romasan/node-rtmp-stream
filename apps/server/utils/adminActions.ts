import { IncomingMessage } from 'http';
import { getToken } from './sessions';
import { getAuthID, getUserData, checkIsAdministrator } from './auth';
import { getStateDatabase } from './db/state';

export const recordAdminAction = (req: IncomingMessage, action: string, details: any) => {
    const token = getToken(req);
    const user: any = getUserData(token);
    getStateDatabase().addAdminAction({ id: getAuthID(token), name: user.name || '', area: user.area || '',
        role: checkIsAdministrator(token) ? 'admin' : 'moderator' }, action, details);
};
