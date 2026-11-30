import Image from '@tiptap/extension-image';
import { NodeSelection } from '@tiptap/pm/state';
import { releaseResource, resourceIdFromSrc, retainResource } from './resources';

const MISSING_WIDTH = 240;
const MISSING_HEIGHT = 160;
const NEARBY = '200% 0px';
const MIN_SIZE = 16;
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

interface LiveImage {
	slot: HTMLElement;
	getPos: () => number | undefined;
}

const liveImages = new Set<LiveImage>();
const rememberedNatural = new Map<string, { w: number; h: number }>();
const HANDLE_ANCHOR: Record<string, [string, string]> = {
	nw: ['0', '0'],
	n: ['50%', '0'],
	ne: ['100%', '0'],
	e: ['100%', '50%'],
	se: ['100%', '100%'],
	s: ['50%', '100%'],
	sw: ['0', '100%'],
	w: ['0', '50%'],
};

let frame: HTMLElement | null = null;
let caret: HTMLElement | null = null;
let sizeLabel: HTMLElement | null = null;
let resizing = false;
let dragSlot: HTMLElement | null = null;
let lastView: any = null;

function nextSize(handle: string, dx: number, dy: number, startW: number, startH: number, proportional: boolean) {
	const east = handle.indexOf('e') >= 0;
	const west = handle.indexOf('w') >= 0;
	const south = handle.indexOf('s') >= 0;
	const north = handle.indexOf('n') >= 0;
	let width = startW;
	let height = startH;
	if (east) width = startW + dx;
	if (west) width = startW - dx;
	if (south) height = startH + dy;
	if (north) height = startH - dy;
	width = Math.max(MIN_SIZE, width);
	height = Math.max(MIN_SIZE, height);
	if (proportional && startW > 0 && startH > 0) {
		const ratio = startW / startH;
		if ((east || west) && !(north || south)) height = width / ratio;
		else if ((north || south) && !(east || west)) width = height * ratio;
		else if (Math.abs(width - startW) / startW >= Math.abs(height - startH) / startH) height = width / ratio;
		else width = height * ratio;
		width = Math.max(MIN_SIZE, width);
		height = Math.max(MIN_SIZE, height);
	}
	return { width: Math.round(width), height: Math.round(height) };
}

function selectedImage(view: any): LiveImage | null {
	const sel = view && view.state ? view.state.selection : null;
	if (!sel || !sel.node || sel.node.type.name !== 'image') return null;
	let found: LiveImage | null = null;
	liveImages.forEach((item) => {
		if (item.getPos() === sel.from) found = item;
	});
	return found;
}

function editorBox(): DOMRect | null {
	const editor = document.getElementById('editor');
	return editor ? editor.getBoundingClientRect() : null;
}

function inEditor(rect: DOMRect): boolean {
	const box = editorBox();
	if (!box) return false;
	return rect.bottom > box.top && rect.top < box.bottom && rect.right > box.left && rect.left < box.right;
}

function placeFrame(slot: HTMLElement | null) {
	if (!frame) return;
	if (!slot) {
		frame.hidden = true;
		return;
	}
	const rect = slot.getBoundingClientRect();
	if (rect.width < 2 || rect.height < 2 || !inEditor(rect)) {
		frame.hidden = true;
		return;
	}
	frame.hidden = false;
	frame.style.left = rect.left + 'px';
	frame.style.top = rect.top + 'px';
	frame.style.width = rect.width + 'px';
	frame.style.height = rect.height + 'px';
}

function placeCaret(view: any) {
	if (!caret) return;
	const sel = view && view.state ? view.state.selection : null;
	const beside = sel && sel.empty && !sel.node && view.hasFocus && view.hasFocus();
	const $pos = beside ? view.state.doc.resolve(sel.from) : null;
	const nearImage = $pos && (
		($pos.nodeBefore && $pos.nodeBefore.type.name === 'image')
		|| ($pos.nodeAfter && $pos.nodeAfter.type.name === 'image')
	);
	view.dom.classList.toggle('caret-beside-image', Boolean(nearImage));
	if (!nearImage) {
		caret.hidden = true;
		return;
	}
	let coords: { left: number; top: number; bottom: number };
	try {
		coords = view.coordsAtPos(sel.from);
	} catch (_error) {
		caret.hidden = true;
		return;
	}
	const height = Math.max(coords.bottom - coords.top, 16);
	const rect = { left: coords.left, top: coords.top, right: coords.left + 2, bottom: coords.top + height, width: 2, height: height } as DOMRect;
	if (!inEditor(rect)) {
		caret.hidden = true;
		return;
	}
	caret.hidden = false;
	caret.style.left = coords.left + 'px';
	caret.style.top = coords.top + 'px';
	caret.style.height = height + 'px';
}

function showSize(handle: string, width: number, height: number) {
	if (!sizeLabel) return;
	const anchor = HANDLE_ANCHOR[handle] || HANDLE_ANCHOR.se;
	sizeLabel.style.left = anchor[0];
	sizeLabel.style.top = anchor[1];
	sizeLabel.style.transform = '';
	sizeLabel.textContent = width + ' × ' + height;
	if (!frame || frame.hidden) {
		sizeLabel.hidden = true;
		return;
	}
	sizeLabel.hidden = false;
	const box = sizeLabel.getBoundingClientRect();
	const pad = 4;
	let shiftX = 0;
	let shiftY = 0;
	if (box.right > window.innerWidth - pad) shiftX = window.innerWidth - pad - box.right;
	if (box.bottom > window.innerHeight - pad) shiftY = window.innerHeight - pad - box.bottom;
	if (box.left + shiftX < pad) shiftX = pad - box.left;
	if (box.top + shiftY < pad) shiftY = pad - box.top;
	if (shiftX || shiftY) sizeLabel.style.transform = 'translate(' + shiftX + 'px, ' + shiftY + 'px)';
}

function hideSize() {
	if (sizeLabel) sizeLabel.hidden = true;
}

function onFrameDown(event: PointerEvent) {
	const target = event.target as HTMLElement;
	const handle = target && target.dataset ? target.dataset.handle : '';
	if (!handle || !lastView) return;
	const image = selectedImage(lastView);
	if (!image) return;
	event.preventDefault();
	event.stopPropagation();
	resizing = true;
	dragSlot = image.slot;
	const view = lastView;
	const pos = image.getPos();
	const startX = event.clientX;
	const startY = event.clientY;
	const startW = image.slot.getBoundingClientRect().width;
	const startH = image.slot.getBoundingClientRect().height;
	const move = (ev: PointerEvent) => {
		if (!dragSlot) return;
		const size = nextSize(handle, ev.clientX - startX, ev.clientY - startY, startW, startH, !ev.shiftKey);
		dragSlot.style.width = size.width + 'px';
		dragSlot.style.height = size.height + 'px';
		placeFrame(dragSlot);
		showSize(handle, size.width, size.height);
	};
	const up = (ev: PointerEvent) => {
		resizing = false;
		hideSize();
		window.removeEventListener('pointermove', move);
		window.removeEventListener('pointerup', up);
		const slot = dragSlot;
		dragSlot = null;
		if (!slot || typeof pos !== 'number') return;
		const size = nextSize(handle, ev.clientX - startX, ev.clientY - startY, startW, startH, !ev.shiftKey);
		if (size.width === Math.round(startW) && size.height === Math.round(startH)) return;
		const node = view.state.doc.nodeAt(pos);
		if (!node) return;
		// 图片是叶子。改宽高会把整颗节点换掉，原来的图片选区被记成「删掉了」，
		// 光标落到旁边的文字上，手柄跟着消失。写完尺寸后把选区放回这张图。
		const tr = view.state.tr.setNodeMarkup(pos, undefined, {
			...node.attrs,
			width: size.width,
			height: size.height,
		});
		tr.setSelection(NodeSelection.create(tr.doc, pos));
		tr.setMeta('image-keep', true);
		view.dispatch(tr);
		syncImageSelection(view);
	};
	window.addEventListener('pointermove', move);
	window.addEventListener('pointerup', up);
}

function ensureChrome() {
	if (frame) return;
	const app = document.getElementById('app');
	if (!app) return;
	frame = document.createElement('div');
	frame.id = 'img-frame';
	frame.hidden = true;
	HANDLES.forEach((name) => {
		const handle = document.createElement('span');
		handle.className = 'img-handle img-handle-' + name;
		handle.dataset.handle = name;
		frame.appendChild(handle);
	});
	frame.addEventListener('pointerdown', onFrameDown);
	sizeLabel = document.createElement('div');
	sizeLabel.id = 'img-size';
	sizeLabel.hidden = true;
	frame.appendChild(sizeLabel);
	caret = document.createElement('div');
	caret.id = 'img-caret';
	caret.hidden = true;
	app.appendChild(caret);
	app.appendChild(frame);
	const editor = document.getElementById('editor');
	const refresh = () => {
		if (lastView) syncImageSelection(lastView);
	};
	if (editor) editor.addEventListener('scroll', refresh);
	window.addEventListener('resize', refresh);
}

export function syncImageSelection(view: any) {
	if (!view || !view.state) return;
	lastView = view;
	ensureChrome();
	const sel = view.state.selection;
	liveImages.forEach((item) => {
		const pos = item.getPos();
		const node = typeof pos === 'number' ? view.state.doc.nodeAt(pos) : null;
		const size = node ? node.nodeSize : 1;
		const covered = typeof pos === 'number' && !sel.node && sel.from <= pos && sel.to >= pos + size;
		item.slot.classList.toggle('in-selection', covered);
	});
	const image = selectedImage(view);
	if (!resizing) hideSize();
	placeFrame(resizing && dragSlot ? dragSlot : (image ? image.slot : null));
	if (image || resizing) {
		if (caret) caret.hidden = true;
		view.dom.classList.remove('caret-beside-image');
		return;
	}
	placeCaret(view);
}

export const LazyImage = Image.extend({
	name: 'image',
	inline: true,
	group: 'inline',
	atom: true,
	draggable: false,

	addAttributes() {
		return {
			src: { default: null },
			alt: { default: null },
			title: { default: null },
			width: { default: null },
			height: { default: null },
			class: { default: null },
		};
	},

	renderHTML({ HTMLAttributes }) {
		const attrs: Record<string, string> = {};
		if (HTMLAttributes.class) attrs.class = String(HTMLAttributes.class);
		if (HTMLAttributes.src) attrs.src = String(HTMLAttributes.src);
		if (HTMLAttributes.alt) attrs.alt = String(HTMLAttributes.alt);
		if (HTMLAttributes.title) attrs.title = String(HTMLAttributes.title);
		if (HTMLAttributes.width) attrs.width = String(HTMLAttributes.width);
		if (HTMLAttributes.height) attrs.height = String(HTMLAttributes.height);
		return ['img', attrs];
	},

	addNodeView() {
		return ({ node, getPos, editor }) => {
			let current = node;
			const slot = document.createElement('span');
			slot.className = 'img-slot';
			slot.contentEditable = 'false';
			const cover = document.createElement('span');
			cover.className = 'img-cover';
			slot.appendChild(cover);

			let img: HTMLImageElement | null = null;
			let resourceId = '';
			let mounted = false;
			let destroyed = false;
			let ticket = 0;
			let naturalW = 0;
			let naturalH = 0;
			const initialId = resourceIdFromSrc(String(node.attrs.src || ''));
			const remembered = initialId ? rememberedNatural.get(initialId) : undefined;
			if (remembered) {
				naturalW = remembered.w;
				naturalH = remembered.h;
			}

			const applyBox = () => {
				const width = Number(current.attrs.width);
				const height = Number(current.attrs.height);
				let boxW = MISSING_WIDTH;
				let boxH = MISSING_HEIGHT;
				if (width > 0 && height > 0) {
					boxW = Math.round(width);
					boxH = Math.round(height);
				} else if (naturalW > 0 && naturalH > 0) {
					if (width > 0) {
						boxW = Math.round(width);
						boxH = Math.round(width * naturalH / naturalW);
					} else if (height > 0) {
						boxH = Math.round(height);
						boxW = Math.round(height * naturalW / naturalH);
					} else {
						boxW = naturalW;
						boxH = naturalH;
					}
				} else if (width > 0) boxW = Math.round(width);
				else if (height > 0) boxH = Math.round(height);
				slot.style.width = boxW + 'px';
				slot.style.height = 'auto';
				slot.style.aspectRatio = boxW + ' / ' + boxH;
			};

			const unmount = () => {
				ticket += 1;
				if (img) {
					img.onload = null;
					img.onerror = null;
					img.src = '';
					img.remove();
					img = null;
				}
				if (mounted && resourceId) releaseResource(resourceId);
				mounted = false;
			};

			const paintElement = (url: string) => {
				img = document.createElement('img');
				img.alt = current.attrs.alt || '';
				img.draggable = false;
				const rememberSize = () => {
					if (destroyed || !img || !img.naturalWidth) return;
					naturalW = img.naturalWidth;
					naturalH = img.naturalHeight;
					if (resourceId) rememberedNatural.set(resourceId, { w: naturalW, h: naturalH });
					applyBox();
					if (lastView) syncImageSelection(lastView);
				};
				img.onload = rememberSize;
				img.onerror = () => {
					slot.classList.add('img-missing');
					slot.dataset.reason = '图片地址打不开';
				};
				img.src = url;
				if (img.complete && img.naturalWidth) rememberSize();
				slot.insertBefore(img, cover);
			};

			const mount = () => {
				if (destroyed || mounted) return;
				const src = String(current.attrs.src || '');
				const id = resourceIdFromSrc(src);
				if (!id) {
					if (/^https?:\/\//i.test(src)) {
						mounted = true;
						slot.classList.remove('img-missing');
						paintElement(src);
						return;
					}
					slot.classList.add('img-missing');
					slot.dataset.reason = '这个地址不是笔记附件';
					return;
				}
				resourceId = id;
				mounted = true;
				const mine = ++ticket;
				retainResource(id).then((url) => {
					if (destroyed || mine !== ticket) {
						releaseResource(id);
						return;
					}
					paintElement(url);
				}).catch((error: Error) => {
					if (mine === ticket) {
						mounted = false;
						slot.classList.add('img-missing');
						slot.dataset.reason = error && error.message ? error.message : '图片没读到';
					}
				});
			};

			const rememberSrc = () => {
				slot.dataset.resourceSrc = String(current.attrs.src || '');
			};
			slot.addEventListener('mousedown', (event) => {
				if (event.button !== 0) return;
				if (resizing) return;
				const pos = getPos();
				if (typeof pos !== 'number') return;
				event.preventDefault();
				const scroller = document.getElementById('editor');
				const top = scroller ? scroller.scrollTop : 0;
				const left = scroller ? scroller.scrollLeft : 0;
				const tr = editor.view.state.tr.setSelection(NodeSelection.create(editor.view.state.doc, pos));
				tr.setMeta('pointer', true);
				editor.view.dispatch(tr);
				// preventDefault 之后，ProseMirror 认为这次点击不属于编辑区，不会从搜索框把焦点拿过来。
				// 不拿过来的话，左右方向键仍停在搜索框里，到不了图片两侧。
				const focusEditor = () => {
					editor.view.focus();
					if (!scroller) return;
					if (scroller.scrollTop !== top) scroller.scrollTop = top;
					if (scroller.scrollLeft !== left) scroller.scrollLeft = left;
				};
				focusEditor();
				window.addEventListener('mouseup', function onUp(up: MouseEvent) {
					if (up.button !== 0) return;
					window.removeEventListener('mouseup', onUp, true);
					focusEditor();
				}, true);
				slot.removeAttribute('draggable');
				syncImageSelection(editor.view);
			});
			rememberSrc();
			applyBox();
			let near = false;
			const observer = new IntersectionObserver((entries) => {
				const entry = entries[entries.length - 1];
				near = Boolean(entry && entry.isIntersecting);
				if (near) mount();
				else unmount();
			}, { root: document.getElementById('editor'), rootMargin: NEARBY, threshold: 0 });
			observer.observe(slot);

			const live = { slot, getPos };
			liveImages.add(live);

			return {
				dom: slot,
				stopEvent() { return resizing; },
				ignoreMutation() { return true; },
				selectNode() {
					slot.classList.add('ProseMirror-selectednode');
					slot.removeAttribute('draggable');
				},
				deselectNode() {
					slot.classList.remove('ProseMirror-selectednode');
					slot.removeAttribute('draggable');
				},
				update(updated: any) {
					if (updated.type.name !== 'image') return false;
					const sameSrc = updated.attrs.src === current.attrs.src;
					current = updated;
					rememberSrc();
					if (!sameSrc) {
						naturalW = 0;
						naturalH = 0;
						const nextId = resourceIdFromSrc(String(updated.attrs.src || ''));
						const again = nextId ? rememberedNatural.get(nextId) : undefined;
						if (again) {
							naturalW = again.w;
							naturalH = again.h;
						}
					}
					applyBox();
					if (!sameSrc) {
						unmount();
						if (near) mount();
					}
					return true;
				},
				destroy() {
					destroyed = true;
					liveImages.delete(live);
					observer.disconnect();
					unmount();
				},
			};
		};
	},
});
