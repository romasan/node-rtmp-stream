export class Connection {
    constructor({ api, onFrame, onState, fetcher = fetch, Socket = WebSocket }) {
        Object.assign(this, { api, onFrame, onState, fetcher, Socket });
        this.epoch = 0; this.active = false; this.auth = null; this.retryDelay = 1000;
    }
    setAuth(auth) {
        if (auth.token === this.auth?.token) return;
        this.auth = auth;
        if (this.active) void this.connect();
    }
    open() { this.active = true; void this.connect(); }
    close() { this.active = false; this.stop(); this.onState('closed'); }
    stop() {
        ++this.epoch;
        clearTimeout(this.retry); clearTimeout(this.deadline); clearInterval(this.heartbeat);
        this.controller?.abort();
        const old = this.socket; this.socket = null; old?.close();
    }
    async request(path, options = {}) {
        const response = await this.fetcher.call(globalThis, this.api + path, { ...options, credentials: 'omit',
            headers: { ...options.headers, Authorization: `Bearer ${this.auth?.token || ''}` },
            signal: options.signal || AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response;
    }
    reconnect(epoch) {
        if (!this.active || epoch !== this.epoch) return;
        this.stop();
        this.onState('disconnected');
        const delay = this.retryDelay; this.retryDelay = Math.min(30000, delay * 2);
        this.retry = setTimeout(() => { if (this.active) void this.connect(); }, delay);
    }
    async connect() {
        this.stop();
        if (!this.active || !this.auth) { this.onState('waiting'); return; }
        const epoch = this.epoch;
        this.onState('connecting');
        this.controller = new AbortController();
        this.deadline = setTimeout(() => this.reconnect(epoch), 15000);
        try {
            const response = await this.request('/twitch/session', { method: 'POST',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: this.auth.token }),
                signal: this.controller.signal });
            const session = await response.json();
            if (epoch !== this.epoch || !this.active) return;
            if (!/^[a-f0-9]{64}$/.test(session.ticket)) throw new Error('Invalid session ticket');
            const socket = this.socket = new this.Socket(this.api.replace(/^http/, 'ws'), ['pixelbattle-twitch', session.ticket]);
            socket.binaryType = 'arraybuffer';
            let lastMessage = Date.now();
            socket.onmessage = event => {
                if (epoch !== this.epoch) return;
                lastMessage = Date.now();
                clearTimeout(this.deadline);
                this.retryDelay = 1000;
                this.onFrame(event.data);
            };
            socket.onopen = () => {
                if (epoch !== this.epoch) return;
                this.heartbeat = setInterval(() => {
                    if (Date.now() - lastMessage > 30000) this.reconnect(epoch);
                    else if (socket.readyState === 1) socket.send(new Uint8Array([6]));
                }, 10000);
            };
            socket.onclose = () => this.reconnect(epoch);
            socket.onerror = () => { if (epoch === this.epoch) socket.close(); };
        } catch (error) {
            if (epoch !== this.epoch) return;
            if (error.message === 'HTTP 401' || error.message === 'HTTP 403') {
                this.stop(); this.onState(error.message === 'HTTP 403' ? 'denied' : 'unauthorized');
            } else this.reconnect(epoch);
        }
    }
    send(bytes) {
        if (this.socket?.readyState !== 1) return false;
        this.socket.send(bytes); return true;
    }
}
