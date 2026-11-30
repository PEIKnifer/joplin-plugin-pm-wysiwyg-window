import joplin from 'api';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

const { itemIdFromHref, labelsFor, menuEntries, ocrStatusText } = require('./mediaMenu');

declare const __non_webpack_require__: (id: string) => any;

// Joplin Server / Cloud / Server SAML。来自 builtInMetadata 的 sync.9、sync.10、sync.11。
const CLOUD_TARGETS = [9, 10, 11];
const HANDWRITING_MIME = ['image/png', 'image/jpg', 'image/jpeg', 'image/bmp'];

function loadElectron(): any {
	try {
		return __non_webpack_require__('electron');
	} catch (_error) {
		return null;
	}
}

function isItemId(value: string): boolean {
	return /^[0-9a-fA-F]{32}$/.test(value);
}

async function readLocale(): Promise<string> {
	try {
		const values = await joplin.settings.globalValues(['locale']);
		if (values && typeof values[0] === 'string' && values[0]) return values[0];
	} catch (_error) {
		/* 读不到语言时用英文原文 */
	}
	return 'en_GB';
}

async function tell(locale: string, text: string) {
	if (!text) return;
	try {
		await joplin.views.dialogs.showMessageBox(text);
	} catch (_error) {
		/* 对话框打不开时，动作就此停下 */
	}
}

async function resourceRecord(id: string): Promise<any | null> {
	try {
		const found = await joplin.data.get(['resources', id], {
			fields: ['id', 'title', 'filename', 'mime', 'ocr_status', 'ocr_text', 'encryption_blob_encrypted'],
		});
		if (found && found.id) return found;
	} catch (_error) {
		return null;
	}
	return null;
}

function resolveKind(kind: string): string {
	if (kind === 'image' || kind === 'link' || kind === 'resource') return kind;
	return '';
}

async function clipboardFlags(): Promise<{ canPaste: boolean; canPasteText: boolean }> {
	try {
		const formats = await joplin.clipboard.availableFormats();
		const canPaste = Array.isArray(formats) && formats.length > 0;
		if (!canPaste) return { canPaste: false, canPasteText: false };
		const text = await joplin.clipboard.readText();
		const html = await joplin.clipboard.readHtml();
		return { canPaste: true, canPasteText: Boolean(text || html) };
	} catch (_error) {
		return { canPaste: false, canPasteText: false };
	}
}

async function localFile(id: string, locale: string): Promise<string> {
	const labels = labelsFor(locale);
	const resource = await resourceRecord(id);
	if (!resource) throw new Error('No item with ID ' + id);
	if (resource.encryption_blob_encrypted) throw new Error(labels.notDownloaded);
	let filePath = '';
	try {
		filePath = await joplin.data.resourcePath(id);
		const info = await fs.promises.stat(filePath);
		if (!info.isFile()) throw new Error('missing');
	} catch (error) {
		if (error && (error as Error).message === labels.notDownloaded) throw error;
		throw new Error(labels.notDownloaded);
	}
	return filePath;
}

function splitCommand(input: string): string[] {
	const parts: string[] = [];
	let current = '';
	let quote = false;
	const source = String(input || '');
	for (let i = 0; i < source.length; i += 1) {
		const ch = source.charAt(i);
		if (ch === '"') {
			quote = !quote;
			continue;
		}
		if (!quote && /\s/.test(ch)) {
			if (current) {
				parts.push(current);
				current = '';
			}
			continue;
		}
		current += ch;
	}
	if (current) parts.push(current);
	return parts;
}

async function openPath(filePath: string) {
	let editorCommand = '';
	try {
		const values = await joplin.settings.globalValues(['editor']);
		if (values && typeof values[0] === 'string') editorCommand = values[0];
	} catch (_error) {
		editorCommand = '';
	}
	const parts = splitCommand(editorCommand);
	if (parts.length) {
		try {
			const child = spawn(parts[0], parts.slice(1).concat([filePath]), { detached: true, stdio: 'ignore' });
			child.unref();
			return;
		} catch (_error) {
			/* 外部编辑器起不来时，交给系统打开 */
		}
	}
	await joplin.commands.execute('openItem', pathToFileURL(filePath).href);
}

async function openTarget(resourceId: string, href: string, locale: string) {
	const labels = labelsFor(locale);
	let link = '';
	if (resourceId && (href.indexOf(':/' + resourceId) >= 0 || href.toLowerCase().indexOf('joplin://' + resourceId.toLowerCase()) === 0)) {
		link = href;
	} else if (resourceId) {
		link = ':/' + resourceId;
	} else {
		link = href;
	}
	if (!link || link.length > 4000) {
		await tell(locale, labels.noLink);
		return;
	}
	try {
		await joplin.commands.execute('openItem', link);
	} catch (error) {
		await tell(locale, error && (error as Error).message ? (error as Error).message : labels.noLink);
	}
}

async function saveAs(resourceId: string, locale: string) {
	const filePath = await localFile(resourceId, locale);
	const resource = await resourceRecord(resourceId);
	const electron = loadElectron();
	if (!electron || !electron.dialog) throw new Error(labelsFor(locale).saveDialog);
	const options = { defaultPath: (resource && (resource.filename || resource.title)) || 'file' };
	const win = electron.BrowserWindow && electron.BrowserWindow.getFocusedWindow ? electron.BrowserWindow.getFocusedWindow() : null;
	const picked = win ? await electron.dialog.showSaveDialog(win, options) : await electron.dialog.showSaveDialog(options);
	const dest = typeof picked === 'string' ? picked : (picked && picked.filePath);
	if (!dest || (picked && picked.canceled)) return;
	await fs.promises.copyFile(filePath, dest);
}

async function reveal(resourceId: string, locale: string) {
	const filePath = await localFile(resourceId, locale);
	const electron = loadElectron();
	if (!electron || !electron.shell) throw new Error(labelsFor(locale).revealFail);
	electron.shell.showItemInFolder(filePath);
}

async function copyPath(resourceId: string, locale: string) {
	const filePath = await localFile(resourceId, locale);
	await joplin.clipboard.writeText(filePath);
}

async function copyImage(resourceId: string, locale: string) {
	const filePath = await localFile(resourceId, locale);
	const electron = loadElectron();
	if (electron && electron.nativeImage && electron.clipboard) {
		const image = electron.nativeImage.createFromPath(filePath);
		if (image && !image.isEmpty()) {
			electron.clipboard.writeImage(image);
			return;
		}
	}
	const info = await fs.promises.stat(filePath);
	if (info.size > 40 * 1024 * 1024) throw new Error(labelsFor(locale).imageTooBig);
	const resource = await resourceRecord(resourceId);
	const mime = resource && resource.mime ? resource.mime : 'image/png';
	const data = await fs.promises.readFile(filePath);
	await joplin.clipboard.writeImage('data:' + mime + ';base64,' + data.toString('base64'));
}

async function handwriting(resourceId: string, locale: string) {
	const labels = labelsFor(locale);
	let target = 0;
	let enabled = false;
	try {
		const values = await joplin.settings.globalValues(['sync.target', 'ocr.handwrittenTextDriverEnabled']);
		target = Number(values && values[0]);
		const flag = values && values[1];
		enabled = flag === true || flag === 1 || flag === '1';
	} catch (_error) {
		target = 0;
		enabled = false;
	}
	if (CLOUD_TARGETS.indexOf(target) < 0) {
		await tell(locale, labels.handwritingCloud);
		return;
	}
	if (!enabled) {
		await tell(locale, labels.handwritingOff);
		return;
	}
	const resource = await resourceRecord(resourceId);
	if (!resource) throw new Error('No item with ID ' + resourceId);
	const mime = String(resource.mime || '');
	if (HANDWRITING_MIME.indexOf(mime) < 0) {
		await tell(locale, labels.handwritingType);
		return;
	}
	await joplin.data.put(['resources', resourceId], null, {
		ocr_status: 0,
		ocr_driver_id: 2,
		ocr_details: '',
		ocr_error: '',
		ocr_text: '',
	});
}

async function viewOcr(resourceId: string, locale: string) {
	const labels = labelsFor(locale);
	const resource = await resourceRecord(resourceId);
	if (!resource) throw new Error('No item with ID ' + resourceId);
	if (Number(resource.ocr_status) !== 2 || !resource.ocr_text) {
		const status = ocrStatusText(resource.ocr_status, locale);
		await tell(locale, labels.ocrMissing.replace('%s', status));
		return;
	}
	const tempFile = path.join(os.tmpdir(), resourceId + '_ocr.txt');
	await fs.promises.writeFile(tempFile, String(resource.ocr_text), 'utf8');
	await openPath(tempFile);
}

async function accessible(resourceId: string, locale: string) {
	try {
		await joplin.commands.execute('createAccessibleDocument', resourceId);
	} catch (error) {
		const text = error && (error as Error).message ? (error as Error).message : '';
		if (/command/i.test(text)) await tell(locale, labelsFor(locale).noAccessible);
		else if (text) await tell(locale, text);
	}
}

async function pasteInto(handle: string, asText: boolean) {
	const text = await joplin.clipboard.readText();
	const html = asText ? '' : await joplin.clipboard.readHtml();
	let image = '';
	if (!asText) {
		try {
			image = await joplin.clipboard.readImage();
		} catch (_error) {
			image = '';
		}
	}
	const imageUrl = image && image.indexOf('data:image/') === 0 && image.length < 8 * 1024 * 1024 ? image : '';
	await joplin.views.editors.postMessage(handle, {
		type: 'menuEdit',
		action: asText ? 'pasteText' : 'paste',
		text: text || '',
		html: html || '',
		image: imageUrl,
	});
}

async function runAction(handle: string, message: any, locale: string) {
	const action = String(message.action || '');
	const href = String(message.href || '').slice(0, 4000);
	const resourceId = isItemId(String(message.resourceId || '')) ? String(message.resourceId) : itemIdFromHref(href);
	if (action === 'open') {
		if (String(message.kind || '') === 'image' && !resourceId) {
			await tell(locale, labelsFor(locale).noLink);
			return;
		}
		await openTarget(resourceId, href, locale);
		return;
	}
	if (action === 'copyLink') {
		const link = href || (resourceId ? ':/' + resourceId : '');
		if (link) await joplin.clipboard.writeText(link);
		return;
	}
	if (action === 'cut' || action === 'copy') {
		await joplin.views.editors.postMessage(handle, { type: 'menuEdit', action: action });
		return;
	}
	if (action === 'paste' || action === 'pasteText') {
		await pasteInto(handle, action === 'pasteText');
		return;
	}
	if (!resourceId) {
		await tell(locale, labelsFor(locale).noLink);
		return;
	}
	if (action === 'saveAs') await saveAs(resourceId, locale);
	else if (action === 'reveal') await reveal(resourceId, locale);
	else if (action === 'copyPath') await copyPath(resourceId, locale);
	else if (action === 'copyImage') await copyImage(resourceId, locale);
	else if (action === 'handwriting') await handwriting(resourceId, locale);
	else if (action === 'ocr') await viewOcr(resourceId, locale);
	else if (action === 'accessible') await accessible(resourceId, locale);
}

async function showMenu(handle: string, message: any) {
	const locale = await readLocale();
	const href = String(message.href || '').slice(0, 4000);
	const fromHref = itemIdFromHref(href);
	const resourceId = isItemId(String(message.resourceId || '')) ? String(message.resourceId) : fromHref;
	const requested = String(message.kind || '');
	const kind = resolveKind(requested);
	const flags = await clipboardFlags();
	const entries = menuEntries({
		kind: kind,
		resourceId: resourceId,
		href: href || (resourceId ? ':/' + resourceId : ''),
		hasSelection: Boolean(message.hasSelection),
		canPaste: flags.canPaste,
		canPasteText: flags.canPasteText,
		locale: locale,
	});
	if (!entries.length) return { ok: false };
	const electron = loadElectron();
	if (!electron || !electron.Menu) return { fallback: true, entries: entries, kind: kind, resourceId: resourceId, href: href };
	try {
		const template = entries.map(function(entry: { id: string; label: string }) {
			if (entry.id === 'sep') return { type: 'separator' };
			return {
				label: entry.label,
				click: function() {
					void runAction(handle, {
						action: entry.id,
						kind: kind,
						resourceId: resourceId,
						href: href,
					}, locale).catch(function(error: Error) {
						void tell(locale, error && error.message ? error.message : String(error));
					});
				},
			};
		});
		const menu = electron.Menu.buildFromTemplate(template);
		const win = electron.BrowserWindow && electron.BrowserWindow.getFocusedWindow ? electron.BrowserWindow.getFocusedWindow() : null;
		if (win) menu.popup({ window: win });
		else menu.popup();
		return { ok: true };
	} catch (_error) {
		return { fallback: true, entries: entries, kind: kind, resourceId: resourceId, href: href };
	}
}

export async function handleMediaMessage(handle: string, message: any): Promise<any> {
	if (!message || !message.type) return {};
	if (message.type === 'writeSelectionClipboard') {
		const text = typeof message.text === 'string' ? message.text : '';
		const html = typeof message.html === 'string' ? message.html : '';
		if (!text && !html) return { ok: false };
		await joplin.clipboard.write({ text: text, html: html });
		return { ok: true };
	}
	if (message.type === 'mediaAction') {
		const locale = await readLocale();
		try {
			await runAction(handle, message, locale);
			return { ok: true };
		} catch (error) {
			await tell(locale, error && (error as Error).message ? (error as Error).message : String(error));
			return { ok: false };
		}
	}
	if (message.type === 'mediaMenu') return showMenu(handle, message);
	return {};
}
