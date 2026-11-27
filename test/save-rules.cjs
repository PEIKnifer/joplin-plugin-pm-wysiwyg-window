'use strict';

const assert = require('assert');
const { htmlToMarkdown, countImages } = require('../src/webview/htmlToMarkdown');
const { markdownToHtml } = require('../src/webview/markdownToHtml');

function img(id, width, height) {
	return '<img src=":/' + id + '" alt="" width="' + width + '" height="' + height + '" class="jop-noMdConv">';
}

const sample = '<p><strong>句子甲</strong></p><p>' + img('a'.repeat(32), 128, 64) + img('b'.repeat(32), 100, 80) + '</p><p>句子乙</p>';
const markdown = htmlToMarkdown(sample);
assert.ok(markdown.indexOf('**句子甲**') >= 0, markdown);
assert.ok(markdown.indexOf(':/' + 'a'.repeat(32)) >= 0, markdown);
assert.ok(markdown.indexOf(':/' + 'b'.repeat(32)) >= 0, markdown);
assert.ok(markdown.indexOf('width="128"') >= 0, markdown);
assert.strictEqual(countImages(markdown), 2);

let many = '<p>';
for (let i = 0; i < 30; i += 1) {
	many += img(i.toString(16).padStart(32, '0'), 10 + i, 20);
}
many += '</p>';
const manyMd = htmlToMarkdown(many);
assert.strictEqual(countImages(manyMd), 30, manyMd.slice(0, 200));

const mathHtml = '<p>前<span data-math-inline="x+1"></span>后</p>';
const mathMd = htmlToMarkdown(mathHtml);
assert.ok(mathMd.indexOf('$x+1$') >= 0, mathMd);

const fromMarkdown = markdownToHtml('甲\n\n' + img('c'.repeat(32), 12, 12) + '\n\n乙\n');
assert.ok(fromMarkdown.indexOf(':/' + 'c'.repeat(32)) >= 0, fromMarkdown);
assert.ok(countImages(fromMarkdown) >= 1);

const round = htmlToMarkdown(fromMarkdown);
assert.ok(countImages(round) >= 1, round);

const bareId = 'd'.repeat(32);
const bareMd = htmlToMarkdown('<p><img src=":/' + bareId + '" alt="图"></p>');
assert.ok(bareMd.indexOf('![图](:/' + bareId + ')') >= 0, bareMd);
assert.ok(bareMd.indexOf('<img') < 0, bareMd);

const sizedId = 'e'.repeat(32);
const sizedMd = htmlToMarkdown('<p><img src=":/' + sizedId + '" alt="图" width="320" height="180"></p>');
assert.ok(sizedMd.indexOf('<img') >= 0, sizedMd);
assert.ok(sizedMd.indexOf('width="320"') >= 0, sizedMd);
assert.ok(sizedMd.indexOf('height="180"') >= 0, sizedMd);

function roundTrip(source) {
	const html = markdownToHtml(source);
	const back = htmlToMarkdown(html);
	return { html: html, back: back };
}

const tasks = roundTrip('- [ ] 待办\n- [x] 完成\n');
assert.ok(tasks.html.indexOf('data-type="taskList"') >= 0, tasks.html);
assert.ok(tasks.html.indexOf('joplin-checklist') >= 0, tasks.html);
assert.ok(tasks.html.indexOf('data-checked="true"') >= 0, tasks.html);
assert.ok(tasks.html.indexOf('>待办<') >= 0 || tasks.html.indexOf('>待办</') >= 0, tasks.html);
assert.ok(tasks.back.indexOf('- [ ] 待办') >= 0, tasks.back);
assert.ok(tasks.back.indexOf('- [x] 完成') >= 0, tasks.back);
assert.ok(tasks.back.indexOf('-  [') < 0, tasks.back);

const again = roundTrip(tasks.back + '\n');
assert.ok(again.back.indexOf('- [ ] 待办') >= 0, again.html + '\n' + again.back);
assert.ok(again.back.indexOf('- [x] 完成') >= 0, again.back);

const mixed = roundTrip('- [ ] 待办\n- 普通\n');
assert.ok(mixed.back.indexOf('- [ ] 待办') >= 0, mixed.html + '\n' + mixed.back);
assert.ok(mixed.back.indexOf('普通') >= 0, mixed.back);
assert.ok(mixed.back.indexOf('\\[') < 0, mixed.back);

const boldTask = roundTrip('- [ ] **粗**\n');
assert.ok(boldTask.back.indexOf('- [ ] **粗**') >= 0, boldTask.html + '\n' + boldTask.back);

const orderedTask = roundTrip('1. [ ] 甲\n2. [x] 乙\n');
assert.ok(orderedTask.html.indexOf('taskList') < 0, orderedTask.html);
assert.ok(orderedTask.back.indexOf('1.') >= 0, orderedTask.html + '\n' + orderedTask.back);
assert.ok(orderedTask.back.indexOf('2.') >= 0, orderedTask.back);

const starTask = roundTrip('* [ ] 甲\n');
assert.ok(starTask.html.indexOf('taskList') < 0, starTask.html);
assert.ok(starTask.back.indexOf('\\[ \\] 甲') >= 0, starTask.html + '\n' + starTask.back);
assert.ok(starTask.back.indexOf('- [ ]') < 0, starTask.back);

const nested = roundTrip('- 外\n  - [ ] 内\n');
assert.ok(nested.back.indexOf('外') >= 0, nested.html + '\n' + nested.back);
assert.ok(nested.back.indexOf('- [ ] 内') >= 0, nested.back);

const highlight = roundTrip('==高亮==\n');
assert.ok(highlight.back.indexOf('==高亮==') >= 0, highlight.html + '\n' + highlight.back);

const table = roundTrip('| a | b |\n| --- | --- |\n| 1 | 2 |\n');
assert.ok(table.back.indexOf('| a') >= 0 && table.back.indexOf('| 1') >= 0, table.back);

const headed = htmlToMarkdown('<table><tbody><tr><th>甲</th><th>乙</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
assert.ok(headed.indexOf('甲') >= 0 && headed.indexOf('| 1') >= 0, headed);

const styledTable = htmlToMarkdown('<table style="border-width: 2px; float: left" cellpadding="8"><tbody><tr><th>甲</th><th>乙</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>');
assert.ok(styledTable.indexOf('border-width') >= 0, styledTable);
assert.ok(styledTable.indexOf('float') >= 0, styledTable);
assert.ok(styledTable.indexOf('cellpadding') >= 0, styledTable);

const mathBlock = roundTrip('$$\nx+1\n$$\n');
assert.ok(mathBlock.html.indexOf('data-math-block="x+1"') >= 0, mathBlock.html);
assert.ok(mathBlock.back.indexOf('$$') >= 0 && mathBlock.back.indexOf('x+1') >= 0, mathBlock.back);
assert.ok(mathBlock.back.indexOf('\\$') < 0, mathBlock.back);

const mathInline = roundTrip('前$x+1$后\n');
assert.ok(mathInline.html.indexOf('data-math-inline="x+1"') >= 0, mathInline.html);
assert.ok(mathInline.back.indexOf('$x+1$') >= 0, mathInline.back);
assert.ok(mathInline.back.indexOf('\\$') < 0, mathInline.back);

assert.ok(htmlToMarkdown('<p><ins>下划线</ins></p>').indexOf('<ins>下划线</ins>') >= 0);
assert.ok(htmlToMarkdown('<p><u>下划线</u></p>').indexOf('<ins>下划线</ins>') >= 0);
assert.ok(htmlToMarkdown('<p><s>删</s></p>').indexOf('~~删~~') >= 0);
assert.ok(htmlToMarkdown('<p><span style="color: #c0392b">红</span></p>').indexOf('color:') >= 0);
assert.ok(htmlToMarkdown('<p><sup>2</sup></p>').indexOf('<sup>2</sup>') >= 0);

const broken = htmlToMarkdown('<p>甲<br>乙</p>');
assert.ok(/甲 {2}\n乙/.test(broken), JSON.stringify(broken));

const tiptapTasks = htmlToMarkdown('<ul class="joplin-checklist" data-type="taskList"><li data-type="taskItem" data-checked="false"><p>待办</p></li><li class="checked" data-type="taskItem" data-checked="true"><p>完成</p></li></ul>');
assert.ok(tiptapTasks.indexOf('- [ ] 待办') >= 0, tiptapTasks);
assert.ok(tiptapTasks.indexOf('- [x] 完成') >= 0, tiptapTasks);

const soft = markdownToHtml('甲\n乙\n');
assert.ok(soft.indexOf('<br>') >= 0, soft);
const linked = markdownToHtml('看 https://example.com/a 完\n');
assert.ok(linked.indexOf('href="https://example.com/a"') >= 0, linked);
const headedId = markdownToHtml('# 标题甲\n');
assert.ok(headedId.indexOf('id="') >= 0, headedId);

console.log('save-rules ok');
