import { IncomingMessage } from 'http';

export const MAX_BODY_SIZE = 64 * 1024;

export class PayloadTooLargeError extends Error {
	statusCode = 413;
}

export const getPostPayload = (req: IncomingMessage, type = 'text', limit = MAX_BODY_SIZE) => {
	return new Promise((resolve, reject) => {
		let body = '';
		let size = 0;
		let settled = false;

		const fail = (error: any) => {
			if (settled) {
				return;
			}

			settled = true;
			reject(error);
		};

		req.on('data', (chunk: Buffer | string) => {
			if (settled) {
				return;
			}

			size += typeof chunk === 'string' ? Buffer.byteLength(chunk) : chunk.length;

			if (size > limit) {
				fail(new PayloadTooLargeError('Payload too large'));
				req.destroy();

				return;
			}

			body += chunk.toString();
		});

		req.on('end', () => {
			if (settled) {
				return;
			}

			settled = true;

			if (type === 'json') {
				let json = {};

				try {
					json = JSON.parse(body);
				} catch (ignore) {/* */}

				resolve(json);

				return;
			}

			resolve(body);
		});

		req.on('error', () => {
			fail(new Error('Request failed'));
		});
	});
};
