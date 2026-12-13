import ee from './ee';
import { decodeWsMessage } from './wsProtocol';

let ws: WebSocket | null = null;

const reduceMessage = ({ data }: MessageEvent) => {
	if (data instanceof ArrayBuffer && data.byteLength === 1 && new Uint8Array(data)[0] === 7) {
		return;
	}

	let json: any = null;
	if (typeof data === 'string') {
		try {
			json = JSON.parse(data);
		} catch (e) {/* */}
	} else if (data instanceof ArrayBuffer) {
		try {
			json = decodeWsMessage(new Uint8Array(data));
		} catch (e) {/* */}
	}

	const { event, payload } = json || {};

	if (event && typeof payload !== 'undefined') {
		ee.emit(`ws:${event}`, payload);
	}
};

const ping = () => {
	if (ws) {
		ws.send(Uint8Array.of(6));
	}
};

let timer: number = -1;

const { hostname, protocol, hash } = document.location;
const isLocalhost = (hostname === 'localhost' || hostname === '127.0.0.1');
export const WSHost = `${isLocalhost ? '' : 'api.'}${isLocalhost ? 'localhost' : hostname.replace('www.', '').replace('tg.', '')}${isLocalhost ? ':8080' : ''}`;
const WSProtocol = (protocol === 'https:' || hash === '#secured') ? 'wss' : 'ws';

export const connect = (status?: string) => {
	const proxy = isLocalhost && (document.location.port === '1234' || document.location.port === '1420');
	ws = new WebSocket(proxy ? `${WSProtocol}://${document.location.host}/__ws` : `${WSProtocol}://${WSHost}`);
	ws.binaryType = 'arraybuffer';

	ws.onerror = console.error;

	ws.onopen = () => {
		clearInterval(timer);
		timer = Number(setInterval(ping, 10_000));

		ee.emit('ws:connect', status || true);
	};

	ws.onmessage = reduceMessage;

	ws.onclose = () => {
		clearInterval(timer);
		setTimeout(connect, 10_000);

		ee.emit('ws:connect', false);
	};
};
