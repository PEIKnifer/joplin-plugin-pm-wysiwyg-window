const assert = require('assert');
const { dragEdge, sameVisualLine, caretAboveImage, imageBlankTop, wheelScrollDelta, readDragWheelMessage } = require('../src/webview/pointerPlace');

const port = { left: 0, top: 100, right: 400, bottom: 900 };

const middle = dragEdge(port, 200, 500);
assert.strictEqual(middle.active, false, '图片中间按住不能启动');

const lowerButInside = dragEdge(port, 200, 897);
assert.strictEqual(lowerButInside.active, false, '离底边还有距离不能启动');

const atBottom = dragEdge(port, 200, 899.2);
assert.strictEqual(atBottom.active, true);
assert.strictEqual(atBottom.scroll, 1, '贴着底边每帧只滚 1 像素');

const below = dragEdge(port, 200, 940);
assert.strictEqual(below.active, true);
assert.strictEqual(below.scroll, 2, '出了底边每帧只滚 2 像素');

const atTop = dragEdge(port, 200, 100.4);
assert.strictEqual(atTop.active, true);
assert.strictEqual(atTop.scroll, -1);

const left = dragEdge(port, -5, 500);
assert.strictEqual(left.active, true);
assert.strictEqual(left.scroll, 0, '只出左右边时不上下滚');
assert.strictEqual(left.side, -1);

assert.strictEqual(sameVisualLine({ top: 0, bottom: 400 }, { top: 400, bottom: 520 }), false);
assert.strictEqual(sameVisualLine({ top: 0, bottom: 300 }, { top: 298, bottom: 400 }), false);
assert.strictEqual(sameVisualLine({ top: 0, bottom: 400 }, { top: 320, bottom: 400 }), true);
assert.strictEqual(sameVisualLine({ top: 10, bottom: 30 }, { top: 10, bottom: 30 }), true);

const image = { left: 40, right: 240, top: 100, bottom: 400 };
assert.strictEqual(caretAboveImage({ x: 80, y: 92 }, image, 80), 'before');
assert.strictEqual(caretAboveImage({ x: 180, y: 92 }, image, 80), 'after');
assert.strictEqual(caretAboveImage({ x: 180, y: 120 }, image, 80), null, '点在图片身上不改');
assert.strictEqual(caretAboveImage({ x: 180, y: 70 }, image, 80), null, '上一行不改');
assert.strictEqual(caretAboveImage({ x: 20, y: 92 }, image, 80), null, '图片左侧空白不按这张图分');

assert.strictEqual(imageBlankTop(image, 100, 10, null), 90);
assert.strictEqual(imageBlankTop(image, 80, 10, null), 80);
assert.strictEqual(imageBlankTop(image, 100, 10, 92), 92);
assert.strictEqual(imageBlankTop(image, 80, 10, 85), 80);

assert.strictEqual(wheelScrollDelta(120, 0, 24, 400), 120, '像素滚轮原样');
assert.strictEqual(wheelScrollDelta(-3, 1, 24, 400), -72, '按行滚轮乘行高');
assert.strictEqual(wheelScrollDelta(1, 2, 24, 400), 400, '按页滚轮乘窗口高');
assert.strictEqual(wheelScrollDelta(0, 0, 24, 400), 0);

assert.strictEqual(readDragWheelMessage('别的日志'), null);
assert.deepStrictEqual(readDragWheelMessage('WYSIWYG_DRAG_WHEEL {"up":true}'), { up: true, deltaY: 0, deltaMode: 0 });
assert.deepStrictEqual(readDragWheelMessage('WYSIWYG_DRAG_WHEEL {"deltaY":-120,"deltaMode":0}'), { up: false, deltaY: -120, deltaMode: 0 });
assert.deepStrictEqual(readDragWheelMessage('WYSIWYG_DRAG_WHEEL {"deltaY":2,"deltaMode":1}'), { up: false, deltaY: 2, deltaMode: 1 });
assert.strictEqual(readDragWheelMessage('WYSIWYG_DRAG_WHEEL {"deltaY":0}'), null);
assert.strictEqual(readDragWheelMessage('WYSIWYG_DRAG_WHEEL {'), null);

console.log('pointer-edge ok');
