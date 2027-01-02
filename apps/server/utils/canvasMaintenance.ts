let busy = false;
let writes = 0;
export const isCanvasMaintenance = () => busy;
export const beginAdminWrite = () => {
    if (busy) throw new Error('Полотно обновляется. Дождитесь завершения.');
    writes++;
    return () => { writes--; };
};
export const beginCanvasMaintenance = () => {
    if (busy || writes) throw new Error('Есть незавершённые изменения. Повторите запрос после их завершения.');
    busy = true;
    return () => { busy = false; };
};
