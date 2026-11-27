'use strict';

const assert = require('assert');
const paste = require('../src/webview/paste');

assert.strictEqual(paste.htmlDocIsImageOnly('<html><body><img src="a.png"></body></html>'), true);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png">'), true);
assert.strictEqual(paste.htmlDocIsImageOnly('<p><img src="a.png"></p>'), false);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png">文字'), false);
assert.strictEqual(paste.htmlDocIsImageOnly('<img src="a.png"><img src="b.png">'), false);

assert.strictEqual(paste.shouldPasteResources('', '', true), true);
assert.strictEqual(paste.shouldPasteResources('有字', '<img src="a.png">', true), false);
assert.strictEqual(paste.shouldPasteResources('', '<p>字<img src="a.png"></p>', true), false);
assert.strictEqual(paste.shouldPasteResources('', '<img src="a.png">', true), true);
assert.strictEqual(paste.shouldPasteResources('', '<img src="a.png">', false), false);

assert.strictEqual(paste.isMarkdownTag('[笔记](:/' + 'a'.repeat(32) + ')'), true);
assert.strictEqual(paste.isMarkdownTag('普通文字'), false);
assert.strictEqual(paste.hasProtocol('https://example.com/a.png', ['https', 'joplin', 'file']), true);
assert.strictEqual(paste.hasProtocol('不是链接', ['https', 'joplin', 'file']), false);

const kept = paste.replaceImageSource('<p><img alt="图" src="data:image/png;base64,qq" width="320" height="180"></p>', 'data:image/png;base64,qq', ':/' + 'a'.repeat(32));
assert.ok(kept.indexOf('width="320"') >= 0, kept);
assert.ok(kept.indexOf('height="180"') >= 0, kept);
assert.ok(kept.indexOf(':/' + 'a'.repeat(32)) >= 0, kept);
assert.ok(kept.indexOf('data:image') < 0, kept);

assert.strictEqual(
	paste.clipboardHtmlFragment('Version:0.9\r\nStartHTML:1\r\n<html><body><!--StartFragment--><p><strong>你好</strong></p><!--EndFragment--></body></html>'),
	'<p><strong>你好</strong></p>'
);
assert.strictEqual(
	paste.flattenCopiedListHtml('<ul><li><p><strong>甲</strong></p></li><li><p>乙</p></li></ul>'),
	'<ul><li><strong>甲</strong></li><li>乙</li></ul>'
);
const { htmlToMarkdown } = require('../src/webview/htmlToMarkdown');
assert.strictEqual(htmlToMarkdown(paste.flattenCopiedListHtml('<ul><li><p><strong>甲</strong></p></li><li><p>乙</p></li></ul>')), '- **甲**\n- 乙');
assert.ok(htmlToMarkdown('<p>a * b</p>').indexOf('\\*') >= 0);
assert.ok(htmlToMarkdown('<p>a * b</p>', { disableEscapeContent: true }).indexOf('\\*') < 0);

assert.strictEqual(paste.plainTextToHtml('甲<乙'), '甲&lt;乙');
assert.ok(paste.plainTextToHtml('甲\n乙').indexOf('<p>') >= 0, paste.plainTextToHtml('甲\n乙'));

console.log('paste-rules ok');
