// 按住拖选时，只有指针离开编辑窗口，或者拖到窗口顶边、底边，才继续框选和滚动。
// 窗口内部，哪怕在图片中间，也不算到边。

function dragEdge(port, x, y) {
	if (!port || !(port.right - port.left > 4) || !(port.bottom - port.top > 4)) {
		return { active: false, scroll: 0, side: 0 };
	}
	const side = x < port.left ? -1 : x > port.right ? 1 : 0;
	const atTop = y <= port.top + 1;
	const atBottom = y >= port.bottom - 1;
	if (!atTop && !atBottom && side === 0) return { active: false, scroll: 0, side: 0 };
	// 贴着边每帧 1 像素。已经出了窗口每帧 2 像素。再大，一行高图会连着把整屏翻走。
	let scroll = 0;
	if (atTop || atBottom) {
		if (y < port.top) scroll = -2;
		else if (y > port.bottom) scroll = 2;
		else scroll = atTop ? -1 : 1;
	}
	return { active: true, scroll: scroll, side: side };
}

// 图片的坐标矩形往往和图片一样高。两张图只要竖向沾到一点，不能算同一行。
// 较短的那个大部分落在重叠里，才是同一视觉行（高图旁边的矮图）。
function sameVisualLine(prev, next) {
	if (!prev || !next) return false;
	const overlap = Math.min(prev.bottom, next.bottom) - Math.max(prev.top, next.top);
	if (overlap <= 1) return false;
	const prevH = Math.max(1, prev.bottom - prev.top);
	const nextH = Math.max(1, next.bottom - next.top);
	return overlap > Math.min(prevH, nextH) * 0.5;
}

// 图片上方、仍属于这一行的空白：左半在图片前，右半在图片后。点在图片身上则不改。
function caretAboveImage(click, image, blankTop) {
	if (!click || !image || typeof blankTop !== 'number') return null;
	if (click.y >= image.top || click.y < blankTop) return null;
	if (click.x < image.left || click.x > image.right) return null;
	const mid = (image.left + image.right) / 2;
	return click.x < mid ? 'before' : 'after';
}

// blankTop 是这行空白的上沿。再往上就是上一行，不能抢走。
function imageBlankTop(image, lineTop, marginTop, previousBottom) {
	if (!image || !(image.top < image.bottom)) return null;
	let ceiling = image.top;
	if (typeof lineTop === 'number') ceiling = Math.min(ceiling, lineTop);
	const margin = marginTop > 0 ? marginTop : 0;
	ceiling = Math.min(ceiling, image.top - margin);
	if (typeof previousBottom === 'number' && previousBottom <= image.top) {
		const crossesLine = typeof lineTop === 'number' && previousBottom > lineTop + 1;
		if (!crossesLine && previousBottom > ceiling) ceiling = previousBottom;
	}
	if (!(ceiling < image.top)) return null;
	return ceiling;
}

// 滚轮：0 像素，1 行，2 页。按住框选时浏览器不再替编辑区滚，要自己换算。
function wheelScrollDelta(delta, deltaMode, lineHeight, pageHeight) {
	const value = Number(delta);
	if (!value) return 0;
	if (deltaMode === 1) return value * (lineHeight > 0 ? lineHeight : 16);
	if (deltaMode === 2) return value * (pageHeight > 0 ? pageHeight : 0);
	return value;
}

// 主窗口转来的滚轮。只认这一行前缀，避免把控制台里的别的日志当成滚动。
function readDragWheelMessage(input) {
	const prefix = 'WYSIWYG_DRAG_WHEEL ';
	let data = input;
	if (typeof input === 'string') {
		if (input.indexOf(prefix) !== 0) return null;
		try {
			data = JSON.parse(input.slice(prefix.length));
		} catch (_error) {
			return null;
		}
	}
	if (!data || typeof data !== 'object') return null;
	if (data.up === true) return { up: true, deltaY: 0, deltaMode: 0 };
	const deltaY = Number(data.deltaY);
	const deltaMode = Number(data.deltaMode);
	if (!Number.isFinite(deltaY) || !deltaY || Math.abs(deltaY) > 8000) return null;
	return {
		up: false,
		deltaY: deltaY,
		deltaMode: deltaMode === 1 || deltaMode === 2 ? deltaMode : 0,
	};
}

module.exports = {
	dragEdge: dragEdge,
	sameVisualLine: sameVisualLine,
	caretAboveImage: caretAboveImage,
	imageBlankTop: imageBlankTop,
	wheelScrollDelta: wheelScrollDelta,
	readDragWheelMessage: readDragWheelMessage,
};
