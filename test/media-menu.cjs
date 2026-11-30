const assert = require('assert');
const { itemIdFromHref, menuEntries, ocrStatusText } = require('../src/mediaMenu');

const id = 'a'.repeat(32);
assert.strictEqual(itemIdFromHref(':/' + id), id);
assert.strictEqual(itemIdFromHref(':/' + id + '#page=2'), id);
assert.strictEqual(itemIdFromHref('joplin://' + id + '#t=1'), id);
assert.strictEqual(itemIdFromHref('https://example.com/' + id), '');
assert.strictEqual(itemIdFromHref('https://example.com/a.png'), '');

const image = menuEntries({
	kind: 'image',
	resourceId: id,
	href: ':/' + id,
	hasSelection: true,
	canPaste: true,
	canPasteText: true,
	locale: 'zh_CN',
}).map(function(entry) { return entry.id + ':' + entry.label; });
assert.deepStrictEqual(image, [
	'open:打开……',
	'saveAs:另存为……',
	'sep:',
	'reveal:在文件夹中展示文件',
	'sep:',
	'handwriting:识别手写内容',
	'ocr:查看 OCR 文本',
	'accessible:创建无障碍文档',
	'sep:',
	'copyPath:复制路径到剪贴板',
	'copyImage:复制图片',
	'sep:',
	'paste:粘贴',
	'pasteText:粘贴为文本',
]);

const remote = menuEntries({
	kind: 'image',
	resourceId: '',
	href: 'https://example.com/a.png',
	hasSelection: true,
	canPaste: false,
	canPasteText: false,
	locale: 'en_US',
}).map(function(entry) { return entry.id; });
assert.deepStrictEqual(remote, ['open', 'saveAs', 'sep', 'reveal', 'sep', 'copyPath', 'copyImage']);

const resource = menuEntries({
	kind: 'resource',
	resourceId: id,
	href: ':/' + id,
	hasSelection: true,
	canPaste: true,
	canPasteText: false,
	locale: 'en_GB',
}).map(function(entry) { return entry.id; });
assert.deepStrictEqual(resource, [
	'open', 'saveAs', 'sep', 'reveal', 'sep', 'handwriting', 'ocr', 'accessible', 'sep',
	'copyPath', 'copyLink', 'sep', 'cut', 'copy', 'paste',
]);
assert.ok(resource.indexOf('copyImage') < 0);

assert.ok(resource.indexOf('openWindow') < 0);
assert.deepStrictEqual(menuEntries({
	kind: 'note',
	resourceId: id,
	href: ':/' + id,
	hasSelection: true,
	canPaste: true,
	canPasteText: true,
	locale: 'zh_CN',
}), []);

const link = menuEntries({
	kind: 'link',
	resourceId: '',
	href: 'https://example.com',
	hasSelection: false,
	canPaste: false,
	canPasteText: false,
	locale: 'zh_CN',
}).map(function(entry) { return entry.id; });
assert.deepStrictEqual(link, ['open', 'copyLink']);

assert.strictEqual(ocrStatusText(0, 'zh_CN'), '空闲');
assert.strictEqual(ocrStatusText(4, 'zh_CN'), '空闲');
assert.strictEqual(ocrStatusText(2, 'en_GB'), 'Done');
assert.strictEqual(ocrStatusText(3, 'zh_CN'), '发生错误');

console.log('media-menu ok');
