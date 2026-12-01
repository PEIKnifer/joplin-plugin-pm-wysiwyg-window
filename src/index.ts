import joplin from 'api';
import { MenuItemLocation, ToolbarButtonLocation } from 'api/types';
import { handleMediaMessage } from './mediaHost';
import { prepareDragWheel, setEditorDragHold } from './dragWheelHost';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath } from 'url';

const handles = new Set<string>();
const latest = new Map<string, { noteId: string; body: string }>();

interface EditPlace {
	anchor: number;
	head: number;
	scrollTop: number;
	hash: string;
	at: number;
}

const places = new Map<string, EditPlace>();
let placeFile = '';
let placeTimer: ReturnType<typeof setTimeout> | null = null;

function readPlace(id: string, value: any): EditPlace | null {
	if (!/^[0-9a-fA-F]{32}$/.test(id) || !value || typeof value !== 'object') return null;
	const anchor = Number(value.anchor);
	const head = Number(value.head);
	const scrollTop = Number(value.scrollTop);
	const hash = typeof value.hash === 'string' ? value.hash : '';
	if (!Number.isFinite(anchor) || !Number.isFinite(head) || !Number.isFinite(scrollTop)) return null;
	if (anchor < 0 || head < 0 || scrollTop < 0 || scrollTop > 5000000) return null;
	if (!/^[0-9a-f]+:\d{1,12}$/.test(hash)) return null;
	return { anchor: anchor, head: head, scrollTop: scrollTop, hash: hash, at: Number(value.at) || Date.now() };
}

async function loadPlaces() {
	try {
		const dir = await joplin.plugins.dataDir();
		placeFile = path.join(dir, 'edit-places.json');
		const raw = await fs.promises.readFile(placeFile, 'utf8');
		const parsed = JSON.parse(raw);
		const notes = parsed && parsed.notes;
		if (!notes || typeof notes !== 'object') return;
		Object.keys(notes).forEach((id) => {
			const item = readPlace(id, notes[id]);
			if (item) places.set(id.toLowerCase(), item);
		});
	} catch (_error) {
		/* 还没有位置记录 */
	}
}

let placeWriting: Promise<void> = Promise.resolve();

async function writePlaces() {
	if (!placeFile) return;
	if (places.size > 2000) {
		const ranked = Array.from(places.entries()).sort((a, b) => b[1].at - a[1].at).slice(0, 2000);
		places.clear();
		ranked.forEach(([id, item]) => places.set(id, item));
	}
	const notes: Record<string, EditPlace> = {};
	places.forEach((item, id) => {
		notes[id] = item;
	});
	const json = JSON.stringify({ version: 1, notes: notes });
	const tmp = placeFile + '.tmp';
	await fs.promises.writeFile(tmp, json, 'utf8');
	await fs.promises.copyFile(tmp, placeFile);
	await fs.promises.unlink(tmp).catch(() => undefined);
}

function rememberPlace(value: any) {
	const item = readPlace(String(value && value.noteId || ''), value);
	if (!item) return;
	places.set(String(value.noteId).toLowerCase(), item);
	if (placeTimer) clearTimeout(placeTimer);
	placeTimer = setTimeout(() => {
		placeTimer = null;
		placeWriting = placeWriting.then(writePlaces, writePlaces).catch(() => undefined);
	}, 400);
}

function placeFor(noteId: string): EditPlace | null {
	return places.get(noteId) || places.get(noteId.toLowerCase()) || null;
}

const SHELL = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body>
<div id="app">
	<div id="toolbar"></div>
	<div id="findbar" hidden>
		<div class="find-title" id="find-drag">查找和替换</div>
		<div class="find-row">
			<input id="find-q" placeholder="查找">
			<button id="find-prev" type="button" disabled>上一个</button>
			<button id="find-next" type="button" disabled>下一个</button>
		</div>
		<div class="find-row">
			<input id="find-r" placeholder="替换为">
		</div>
		<div id="find-alert" hidden>未找到搜索内容.</div>
		<div class="find-actions">
			<button id="find-options" type="button">首选项</button>
			<button id="find-go" type="button">查找</button>
			<button id="find-from-start" type="button">从头搜索</button>
			<button id="replace-one" type="button" disabled>替换</button>
			<button id="replace-all" type="button" disabled>全部替换</button>
			<button id="find-close" type="button">关闭</button>
		</div>
		<div id="find-option-menu" hidden>
			<label><input id="find-case" type="checkbox">区分大小写</label>
			<label><input id="find-word" type="checkbox">全字匹配</label>
			<label><input id="find-selection" type="checkbox">在选区中查找</label>
		</div>
	</div>
	<div id="editor"></div>
	<div id="status">正在连接…</div>
	<div id="overlay" hidden></div>
	<input id="file" type="file" multiple hidden>
</div>
</body>
</html>`;

function sniff(buf: Buffer): string {
	if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
	if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
	if (buf.length >= 6 && (buf.slice(0, 6).toString('ascii') === 'GIF87a' || buf.slice(0, 6).toString('ascii') === 'GIF89a')) return 'image/gif';
	if (buf.length >= 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
	return 'application/octet-stream';
}

function formatLocal(now: Date, format: string, locale: string): string {
	const tag = locale.replace(/_/g, '-');
	let weekday = '';
	let weekdayShort = '';
	let monthLong = '';
	let monthShort = '';
	try {
		weekday = new Intl.DateTimeFormat(tag, { weekday: 'long' }).format(now);
		weekdayShort = new Intl.DateTimeFormat(tag, { weekday: 'short' }).format(now);
		monthLong = new Intl.DateTimeFormat(tag, { month: 'long' }).format(now);
		monthShort = new Intl.DateTimeFormat(tag, { month: 'short' }).format(now);
	} catch (_error) {
		weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(now);
		weekdayShort = new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(now);
		monthLong = new Intl.DateTimeFormat('en-GB', { month: 'long' }).format(now);
		monthShort = new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(now);
	}
	const hours = now.getHours();
	const h12 = hours % 12 || 12;
	const pad = (value: number) => String(value).padStart(2, '0');
	const tokens: Record<string, string> = {
		YYYY: String(now.getFullYear()),
		YY: String(now.getFullYear()).slice(-2),
		MMMM: monthLong,
		MMM: monthShort,
		MM: pad(now.getMonth() + 1),
		DD: pad(now.getDate()),
		dddd: weekday,
		ddd: weekdayShort,
		HH: pad(hours),
		H: String(hours),
		hh: pad(h12),
		h: String(h12),
		mm: pad(now.getMinutes()),
		ss: pad(now.getSeconds()),
		A: hours < 12 ? 'AM' : 'PM',
		a: hours < 12 ? 'am' : 'pm',
	};
	return format.replace(/YYYY|YY|dddd|ddd|MMMM|MMM|HH|H|hh|h|mm|ss|MM|DD|A|a/g, (token) => tokens[token]);
}

function safeName(name: string): string {
	const base = path.basename(name || 'file').replace(/[^\w.\-\u4e00-\u9fff]+/g, '_');
	return base || 'file';
}

function resourceTitle(name: string): string {
	const base = path.basename(name || 'image').replace(/[\u0000-\u001f]/g, '').slice(0, 180);
	return base || 'image';
}

async function resourceFromFile(filePath: string, title: string) {
	const created: any = await joplin.data.post(['resources'], null, { title: resourceTitle(title) }, [{ path: filePath }]);
	if (!created || !created.id) return null;
	return created.id as string;
}

const IMAGE_MAX_DIMENSION = 1920;

function imagePixels(buf: Buffer): { w: number; h: number } | null {
	if (buf.length >= 24 && buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') {
		return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
	}
	if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
	let offset = 2;
	while (offset + 8 < buf.length) {
		if (buf[offset] !== 0xff) {
			offset += 1;
			continue;
		}
		const marker = buf[offset + 1];
		if (marker === 0xd8 || marker === 0xd9) {
			offset += 2;
			continue;
		}
		const size = buf.readUInt16BE(offset + 2);
		if (marker >= 0xc0 && marker <= 0xc3) {
			return { h: buf.readUInt16BE(offset + 5), w: buf.readUInt16BE(offset + 7) };
		}
		if (size < 2) break;
		offset += 2 + size;
	}
	return null;
}

async function resizeMode(): Promise<'alwaysAsk' | 'alwaysResize' | 'neverResize'> {
	try {
		const values = await joplin.settings.globalValues(['imageResizing']);
		const value = values && values[0];
		if (value === 'alwaysResize' || value === 'neverResize' || value === 'alwaysAsk') return value;
	} catch (_error) {
		/* 读不到时用官方默认：总是询问 */
	}
	return 'alwaysAsk';
}

let resizeDialog = '';

async function askResize(width: number, height: number): Promise<'yes' | 'no' | 'cancel'> {
	if (!resizeDialog) resizeDialog = await joplin.views.dialogs.create('wysiwygImageResize');
	await joplin.views.dialogs.setHtml(resizeDialog, '<p>正在尝试将大图片 (' + width + '×' + height + ' 像素) 添加到笔记中，是否需要将其缩小为 ' + IMAGE_MAX_DIMENSION + ' 像素后再添加？</p><p>（您可以在选项中禁用此提示）</p>');
	await joplin.views.dialogs.setButtons(resizeDialog, [
		{ id: 'yes', title: '是' },
		{ id: 'no', title: '否' },
		{ id: 'cancel', title: '取消' },
	]);
	const result = await joplin.views.dialogs.open(resizeDialog);
	const id = result && result.id;
	if (id === 'yes' || id === 'no') return id;
	return 'cancel';
}

async function shrinkToMax(bytes: Buffer, mime: string): Promise<Buffer> {
	const anyGlobal = globalThis as any;
	if (typeof anyGlobal.createImageBitmap === 'function' && typeof anyGlobal.OffscreenCanvas === 'function') {
		const bitmap = await anyGlobal.createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime }));
		try {
			let width = bitmap.width;
			let height = bitmap.height;
			if (width <= IMAGE_MAX_DIMENSION && height <= IMAGE_MAX_DIMENSION) return bytes;
			if (width >= height) {
				height = Math.max(1, Math.round(height * IMAGE_MAX_DIMENSION / width));
				width = IMAGE_MAX_DIMENSION;
			} else {
				width = Math.max(1, Math.round(width * IMAGE_MAX_DIMENSION / height));
				height = IMAGE_MAX_DIMENSION;
			}
			const canvas = new anyGlobal.OffscreenCanvas(width, height);
			const context = canvas.getContext('2d');
			if (!context) return bytes;
			context.drawImage(bitmap, 0, 0, width, height);
			const blob = await canvas.convertToBlob({ type: mime === 'image/png' ? 'image/png' : 'image/jpeg' });
			return Buffer.from(await blob.arrayBuffer());
		} finally {
			bitmap.close();
		}
	}
	return bytes;
}

async function decodedPixels(bytes: Buffer, mime: string): Promise<{ w: number; h: number } | null> {
	const anyGlobal = globalThis as any;
	if (typeof anyGlobal.createImageBitmap === 'function') {
		try {
			const bitmap = await anyGlobal.createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mime }));
			try {
				if (bitmap.width > 0 && bitmap.height > 0) return { w: bitmap.width, h: bitmap.height };
			} finally {
				bitmap.close();
			}
		} catch (_error) {
			/* 解不出来时再用文件头里的像素 */
		}
	}
	return imagePixels(bytes);
}

async function fitImageBytes(bytes: Buffer, mime: string): Promise<Buffer | null> {
	if (mime !== 'image/png' && mime !== 'image/jpeg') return bytes;
	const pixels = await decodedPixels(bytes, mime);
	if (!pixels || (pixels.w <= IMAGE_MAX_DIMENSION && pixels.h <= IMAGE_MAX_DIMENSION)) return bytes;
	const mode = await resizeMode();
	if (mode === 'neverResize') return bytes;
	if (mode === 'alwaysAsk') {
		const answer = await askResize(pixels.w, pixels.h);
		if (answer === 'cancel') return null;
		if (answer === 'no') return bytes;
	}
	try {
		return await shrinkToMax(bytes, mime);
	} catch (_error) {
		return bytes;
	}
}

function downloadHttp(urlString: string, redirects = 0): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		if (redirects > 5) {
			reject(new Error('redirect'));
			return;
		}
		const lib = /^https:/i.test(urlString) ? https : http;
		const request = lib.get(urlString, { timeout: 20000 }, (response) => {
			const status = response.statusCode || 0;
			const location = response.headers.location;
			if (status >= 300 && status < 400 && location) {
				response.resume();
				try {
					resolve(downloadHttp(new URL(location, urlString).href, redirects + 1));
				} catch (error) {
					reject(error);
				}
				return;
			}
			if (status < 200 || status >= 300) {
				response.resume();
				reject(new Error('status'));
				return;
			}
			const chunks: Buffer[] = [];
			let total = 0;
			response.on('data', (chunk: Buffer) => {
				total += chunk.length;
				if (total > 100 * 1024 * 1024) {
					request.destroy();
					reject(new Error('size'));
					return;
				}
				chunks.push(chunk);
			});
			response.on('end', () => resolve(Buffer.concat(chunks)));
		});
		request.on('error', reject);
		request.on('timeout', () => {
			request.destroy();
			reject(new Error('timeout'));
		});
	});
}

async function storeImageBytes(bytes: Buffer, title: string): Promise<{ id?: string; error?: string }> {
	const sniffed = sniff(bytes);
	if (sniffed.indexOf('image/') !== 0) return { error: '这张图没有导入。' };
	const fitted = await fitImageBytes(bytes, sniffed);
	if (!fitted) return { error: '已取消插入。' };
	const tmp = path.join(os.tmpdir(), 'joplin-wysiwyg-' + Date.now() + '-' + safeName(title));
	try {
		await fs.promises.writeFile(tmp, fitted);
		const id = await resourceFromFile(tmp, title);
		if (!id) return { error: 'Joplin 没有收下这个附件。' };
		return { id: id };
	} finally {
		await fs.promises.unlink(tmp).catch(() => undefined);
	}
}

async function currentNote(event?: { noteId?: string; newBody?: string }) {
	if (event && event.noteId && typeof event.newBody === 'string') {
		return { noteId: event.noteId, body: event.newBody };
	}
	const selected: any = await joplin.workspace.selectedNote();
	if (!selected || !selected.id) return null;
	if (typeof selected.body === 'string') return { noteId: selected.id, body: selected.body };
	const full: any = await joplin.data.get(['notes', selected.id], { fields: ['id', 'body'] });
	return { noteId: full.id, body: full.body || '' };
}

async function noteById(id: string) {
	if (!/^[0-9a-fA-F]{32}$/.test(id || '')) return null;
	const full: any = await joplin.data.get(['notes', id], { fields: ['id', 'body'] });
	if (!full || !full.id) return null;
	return { noteId: full.id, body: full.body || '' };
}

async function readAppearance() {
	try {
		const values = await joplin.settings.globalValues([
			'style.viewer.fontFamily',
			'style.editor.monospaceFontFamily',
			'markdown.plugin.softbreaks',
			'markdown.plugin.linkify',
			'markdown.plugin.katex',
			'editor.enableTextPatterns',
		]);
		const flag = (value: any, fallback: boolean) => typeof value === 'boolean' ? value : fallback;
		return {
			fontFamily: values && typeof values[0] === 'string' ? values[0] : '',
			monoFamily: values && typeof values[1] === 'string' ? values[1] : '',
			softbreaks: flag(values && values[2], false),
			linkify: flag(values && values[3], true),
			katex: flag(values && values[4], true),
			textPatterns: flag(values && values[5], true),
		};
	} catch (_error) {
		return { fontFamily: '', monoFamily: '', softbreaks: false, linkify: true, katex: true, textPatterns: true };
	}
}

async function publish(handle: string, note: { noteId: string; body: string }, source: 'selection' | 'update') {
	latest.set(handle, note);
	const appearance = await readAppearance();
	await joplin.views.editors.postMessage(handle, {
		type: 'note',
		source: source,
		noteId: note.noteId,
		body: note.body,
		fontFamily: appearance.fontFamily,
		monoFamily: appearance.monoFamily,
		softbreaks: appearance.softbreaks,
		linkify: appearance.linkify,
		katex: appearance.katex,
		textPatterns: appearance.textPatterns,
		place: placeFor(note.noteId),
	});
}

async function onMessage(handle: string, message: any) {
	if (!message || !message.type) return {};
	if (message.type === 'ready') {
		const note = latest.get(handle) || await currentNote();
		if (note) latest.set(handle, note);
		const appearance = await readAppearance();
		return {
			ok: Boolean(note),
			source: 'selection',
			noteId: note ? note.noteId : '',
			body: note ? note.body : '',
			fontFamily: appearance.fontFamily,
			monoFamily: appearance.monoFamily,
			softbreaks: appearance.softbreaks,
			linkify: appearance.linkify,
			katex: appearance.katex,
			textPatterns: appearance.textPatterns,
			place: note ? placeFor(note.noteId) : null,
		};
	}
	if (message.type === 'place') {
		rememberPlace(message);
		return { ok: true };
	}
	if (message.type === 'save') {
		if (!message.noteId || typeof message.body !== 'string') return { error: '保存内容不完整。' };
		const selected: any = await joplin.workspace.selectedNote();
		if (selected && selected.id && selected.id !== message.noteId) {
			await joplin.data.put(['notes', message.noteId], null, { body: message.body });
		} else {
			await joplin.views.editors.saveNote(handle, { noteId: message.noteId, body: message.body });
		}
		const known = latest.get(handle);
		if (known && known.noteId === message.noteId) known.body = message.body;
		return { ok: true };
	}
	if (message.type === 'saveDetached') {
		if (!/^[0-9a-fA-F]{32}$/.test(message.noteId || '') || typeof message.body !== 'string') return { error: '保存内容不完整。' };
		await joplin.data.put(['notes', message.noteId], null, { body: message.body });
		const known = latest.get(handle);
		if (known && known.noteId === message.noteId) known.body = message.body;
		return { ok: true };
	}
	if (message.type === 'readResource') {
		if (!/^[0-9a-fA-F]{32}$/.test(message.id || '')) return { error: '附件编号不对。' };
		try {
			const filePath = await joplin.data.resourcePath(message.id);
			const info = await fs.promises.stat(filePath);
			if (!info.isFile()) return { error: '附件文件不在' };
			if (info.size > 80 * 1024 * 1024) return { error: '这张图超过 80MB，没有解码。文件还在。' };
			const data = await fs.promises.readFile(filePath);
			return { mime: sniff(data), base64: data.toString('base64') };
		} catch (_error) {
			return { error: '附件文件不在' };
		}
	}
	if (message.type === 'createResource') {
		if (typeof message.base64 !== 'string' || !message.base64) return { error: '附件没有写进笔记。' };
		let bytes: Buffer;
		try {
			bytes = Buffer.from(message.base64, 'base64');
		} catch (_error) {
			return { error: '附件没有写进笔记。' };
		}
		if (bytes.length > 200 * 1024 * 1024) return { error: '超过 200MB 的附件会让程序崩溃，没有插入。' };
		if (sniff(bytes).indexOf('image/') === 0) return storeImageBytes(bytes, message.name || 'image');
		const tmp = path.join(os.tmpdir(), 'joplin-wysiwyg-' + Date.now() + '-' + safeName(message.name || 'file'));
		try {
			await fs.promises.writeFile(tmp, bytes);
			const id = await resourceFromFile(tmp, message.name || 'file');
			if (!id) return { error: 'Joplin 没有收下这个附件。' };
			return { id: id };
		} finally {
			await fs.promises.unlink(tmp).catch(() => undefined);
		}
	}
	if (message.type === 'importImageUrl') {
		const src = String(message.src || '');
		try {
			let bytes: Buffer | null = null;
			let title = 'image';
			if (/^file:/i.test(src)) {
				const filePath = fileURLToPath(src);
				const info = await fs.promises.stat(filePath);
				if (!info.isFile() || info.size > 100 * 1024 * 1024) return { error: '这张图没有导入。' };
				bytes = await fs.promises.readFile(filePath);
				title = path.basename(filePath);
			} else if (/^https?:\/\//i.test(src)) {
				bytes = await downloadHttp(src);
				try {
					title = path.basename(new URL(src).pathname) || 'image';
				} catch (_error) {
					title = 'image';
				}
			} else {
				return { error: '这张图没有导入。' };
			}
			if (!bytes) return { error: '这张图没有导入。' };
			return storeImageBytes(bytes, title);
		} catch (_error) {
			return { error: '这张图没有导入。' };
		}
	}
	if (message.type === 'formatNow') {
		let dateFormat = 'DD/MM/YYYY';
		let timeFormat = 'HH:mm';
		let locale = 'en_GB';
		try {
			const values = await joplin.settings.globalValues(['dateFormat', 'timeFormat', 'locale']);
			if (values && typeof values[0] === 'string' && values[0]) dateFormat = values[0];
			if (values && typeof values[1] === 'string' && values[1]) timeFormat = values[1];
			if (values && typeof values[2] === 'string' && values[2]) locale = values[2];
		} catch (_error) {
			/* 读不到设置时用 Joplin 默认的 DD/MM/YYYY HH:mm */
		}
		return { text: formatLocal(new Date(), dateFormat + ' ' + timeFormat, locale) };
	}
	if (message.type === 'openLink') {
		const href = String(message.href || '');
		if (!href || href.length > 4000) return { error: '打不开这个链接。' };
		try {
			await joplin.commands.execute('openItem', href);
			return { ok: true };
		} catch (_error) {
			return { error: '打不开这个链接。' };
		}
	}
	if (message.type === 'mediaMenu' || message.type === 'mediaAction' || message.type === 'writeSelectionClipboard') {
		return handleMediaMessage(handle, message);
	}
	if (message.type === 'dragHold') {
		void setEditorDragHold(handle, message.down === true);
		return { ok: true };
	}
	if (message.type === 'searchNotes') {
		const query = String(message.query || '').trim();
		if (!query) return { items: [] };
		const found: any = await joplin.data.get(['search'], { query: query, type: 'note', fields: ['id', 'title'], limit: 20 });
		const items = Array.isArray(found) ? found : (found && found.items) || [];
		return { items: items.map((item: any) => ({ id: item.id, title: item.title || '' })) };
	}
	return {};
}

joplin.plugins.register({
	onStart: async function() {
		await loadPlaces();
		void prepareDragWheel();
		await joplin.views.editors.register('wysiwygWindow', {
			onActivationCheck: async (event) => Boolean(event.noteId),
			onSetup: async (handle) => {
				handles.add(handle);
				// 必须先挂上消息，再加载脚本。脚本一执行就会发 ready，监听还没挂上时 Joplin 会把这条消息丢掉。
				await joplin.views.editors.onMessage(handle, (message: any) => onMessage(handle, message));
				await joplin.views.editors.onUpdate(handle, async (event) => {
					const note = await currentNote(event);
					if (!note) return;
					await publish(handle, note, 'update');
				});
				await joplin.views.editors.setHtml(handle, SHELL);
				await joplin.views.editors.addScript(handle, 'webview/editor.css');
				await joplin.views.editors.addScript(handle, 'webview/katex.min.css');
				await joplin.views.editors.addScript(handle, 'webview/editor.js');
			},
		});

		await joplin.commands.register({
			name: 'toggleWysiwygWindow',
			label: '所见即所得窗口',
			iconName: 'fas fa-edit',
			execute: async () => {
				let visible = false;
				for (const handle of handles) {
					if (await joplin.views.editors.isVisible(handle)) visible = true;
				}
				await joplin.commands.execute(visible ? 'toggleEditorPlugin' : 'showEditorPlugin');
			},
		});

		await joplin.views.toolbarButtons.create(
			'toggleWysiwygWindowButton',
			'toggleWysiwygWindow',
			ToolbarButtonLocation.NoteToolbar,
		);

		const tellEditor = async (action: 'copy' | 'cut' | 'paste') => {
			let visible = false;
			for (const handle of handles) {
				let shown = false;
				try {
					shown = await joplin.views.editors.isVisible(handle);
				} catch (_error) {
					shown = false;
				}
				if (!shown) continue;
				visible = true;
				try {
					await joplin.views.editors.postMessage(handle, { type: 'fullCopy', action: action });
				} catch (_error) {
					/* 这一页编辑器没接上 */
				}
			}
			if (!visible) {
				try {
					await joplin.views.dialogs.showMessageBox('请先打开所见即所得编辑器，再使用完整复制。');
				} catch (_error) {
					/* 对话框打不开时，命令就此停下 */
				}
			}
		};
		await joplin.commands.register({
			name: 'wysiwygFullCopy.copy',
			label: '完整复制: 复制选区',
			iconName: 'fas fa-copy',
			execute: async () => { await tellEditor('copy'); },
		});
		await joplin.commands.register({
			name: 'wysiwygFullCopy.cut',
			label: '完整复制: 剪切选区',
			iconName: 'fas fa-cut',
			execute: async () => { await tellEditor('cut'); },
		});
		await joplin.commands.register({
			name: 'wysiwygFullCopy.paste',
			label: '完整复制: 粘贴到光标',
			iconName: 'fas fa-paste',
			execute: async () => { await tellEditor('paste'); },
		});
		await joplin.views.menuItems.create('wysiwygFullCopy.menu.copy', 'wysiwygFullCopy.copy', MenuItemLocation.Tools, { accelerator: 'CmdOrCtrl+Shift+C' });
		await joplin.views.menuItems.create('wysiwygFullCopy.menu.cut', 'wysiwygFullCopy.cut', MenuItemLocation.Tools, { accelerator: 'CmdOrCtrl+Shift+X' });
		await joplin.views.menuItems.create('wysiwygFullCopy.menu.paste', 'wysiwygFullCopy.paste', MenuItemLocation.Tools, { accelerator: 'CmdOrCtrl+Shift+Q' });

		await joplin.workspace.onNoteSelectionChange(async (event: { value?: string[] }) => {
			const id = event && Array.isArray(event.value) ? event.value[0] : '';
			if (!id || handles.size === 0) return;
			const note = await noteById(id);
			if (!note) return;
			for (const handle of handles) {
				await publish(handle, note, 'selection');
			}
		});
	},
});
