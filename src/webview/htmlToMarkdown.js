'use strict';

const TurndownService = require('@joplin/turndown');
const turndownPluginGfm = require('@joplin/turndown-plugin-gfm');

function decodeAttr(value) {
	return String(value)
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

// TipTap 的公式节点先还原成 Joplin 认识的 $...$ / $$...$$，再交给和官方相同的 Turndown。
function preprocess(html) {
	const tokens = [];
	let out = String(html);
	out = out.replace(/<span\b[^>]*\bdata-math-inline="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi, function(_all, tex) {
		const token = 'JOPMATH' + tokens.length + 'JOP';
		tokens.push('$' + decodeAttr(tex) + '$');
		return token;
	});
	out = out.replace(/<div\b[^>]*\bdata-math-block="([^"]*)"[^>]*>[\s\S]*?<\/div>/gi, function(_all, tex) {
		const token = 'JOPMATH' + tokens.length + 'JOP';
		tokens.push('\n\n$$\n' + decodeAttr(tex) + '\n$$\n\n');
		return token;
	});
	return { html: out, tokens: tokens };
}

function liftTableHeader(html) {
	return String(html).replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, function(table) {
		if ((table.match(/<table\b/gi) || []).length !== 1) return table;
		if (/<thead\b/i.test(table)) return table;
		return table.replace(/<tbody\b[^>]*>\s*(<tr\b[^>]*>[\s\S]*?<\/tr>)/i, function(full, row) {
			const tags = row.match(/<t[dh]\b/gi) || [];
			if (!tags.length || tags.some(function(tag) { return tag.toLowerCase() !== '<th'; })) return full;
			return '<thead>' + row + '</thead><tbody>';
		});
	});
}

function htmlToMarkdown(html, options) {
	const turndown = new TurndownService({
		headingStyle: 'atx',
		anchorNames: [],
		codeBlockStyle: 'fenced',
		preserveImageTagsWithSize: true,
		preserveNestedTables: true,
		preserveTableStyles: true,
		preserveColorStyles: true,
		bulletListMarker: '-',
		emDelimiter: '*',
		strongDelimiter: '**',
		allowResourcePlaceholders: true,
		// Joplin 3.7 HtmlToMd：硬换行写成两个空格。
		br: '  ',
		disableEscapeContent: Boolean(options && options.disableEscapeContent),
		tightLists: false,
		collapseMultipleBlankLines: false,
	});
	const gfm = turndownPluginGfm.gfm || turndownPluginGfm;
	turndown.use(gfm);
	turndown.remove('script');
	turndown.remove('style');
	// 官方按钮写下的是 <ins>。这里把 <u> 收成同样的标签，避免下划线在保存时被剥掉。
	turndown.addRule('underlineTag', {
		filter: ['u'],
		replacement: function(content) {
			return '<ins>' + content + '</ins>';
		},
	});
	const prepared = preprocess(html);
	prepared.html = liftTableHeader(prepared.html);
	let markdown = turndown.turndown(prepared.html);
	prepared.tokens.forEach(function(value, index) {
		markdown = markdown.split('JOPMATH' + index + 'JOP').join(value);
	});
	return markdown;
}

function countImages(text) {
	const value = String(text || '');
	const html = (value.match(/<img\b/gi) || []).length;
	const markdown = (value.match(/!\[[^\]]*\]\([^)]+\)/g) || []).length;
	return html + markdown;
}

module.exports = {
	htmlToMarkdown: htmlToMarkdown,
	preprocess: preprocess,
	countImages: countImages,
};
