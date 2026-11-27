export interface ResourcePayload {
	mime: string;
	base64: string;
}

interface CacheEntry {
	url: string;
	refs: number;
	timer: number | null;
}

const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<string>>();
let reading = 0;
const waiting: Array<() => void> = [];

function takeSlot(): Promise<void> {
	if (reading < 4) {
		reading += 1;
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		waiting.push(() => {
			reading += 1;
			resolve();
		});
	});
}

function freeSlot() {
	reading -= 1;
	const next = waiting.shift();
	if (next) next();
}

function post(message: any): Promise<any> {
	const api = (window as any).webviewApi;
	if (!api || typeof api.postMessage !== 'function') {
		return Promise.reject(new Error('不在 Joplin 窗口里，读不到附件。'));
	}
	return api.postMessage(message);
}

function revokeLater(id: string, entry: CacheEntry) {
	if (entry.timer != null) window.clearTimeout(entry.timer);
	entry.timer = window.setTimeout(() => {
		if (entry.refs > 0) return;
		URL.revokeObjectURL(entry.url);
		cache.delete(id);
	}, 15000);
}

export async function retainResource(id: string): Promise<string> {
	const existing = cache.get(id);
	if (existing) {
		existing.refs += 1;
		if (existing.timer != null) {
			window.clearTimeout(existing.timer);
			existing.timer = null;
		}
		return existing.url;
	}
	let pending = inflight.get(id);
	if (!pending) {
		pending = takeSlot().then(() => post({ type: 'readResource', id: id })).then((payload: ResourcePayload) => {
			if (!payload || typeof payload.base64 !== 'string' || !payload.base64) {
				throw new Error(payload && (payload as { error?: string }).error ? String((payload as { error?: string }).error) : '附件文件不在');
			}
			const binary = atob(payload.base64);
			const bytes = new Uint8Array(binary.length);
			for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
			const blob = new Blob([bytes], { type: payload.mime || 'application/octet-stream' });
			return URL.createObjectURL(blob);
		}).finally(() => {
			freeSlot();
		});
		inflight.set(id, pending);
	}
	try {
		const url = await pending;
		const entry = cache.get(id) || { url: url, refs: 0, timer: null };
		entry.refs += 1;
		cache.set(id, entry);
		return url;
	} finally {
		inflight.delete(id);
	}
}

export function releaseResource(id: string) {
	const entry = cache.get(id);
	if (!entry) return;
	entry.refs -= 1;
	if (entry.refs <= 0) {
		entry.refs = 0;
		revokeLater(id, entry);
	}
}

export function resourceIdFromSrc(src: string): string {
	const match = String(src || '').match(/:\/([0-9a-fA-F]{32})/);
	return match ? match[1] : '';
}
