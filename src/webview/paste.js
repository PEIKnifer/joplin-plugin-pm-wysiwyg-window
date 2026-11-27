'use strict';

// 对照 Joplin 3.7.24：TinyMCE onPaste、shouldPasteResources、htmlDocIsImageOnly、plainTextToHtml。

function escapeHtml(value) {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;');
}

function plainTextToHtml(plainText) {
	const lines = String(plainText || '').replace(/\r\n/g, '\n').split('\n');
	if (lines.length === 1) return escapeHtml(lines[0]);
	const step1 = [];
	let currentLine = '';
	lines.forEach(function(raw) {
		const line = raw.replace(/[ \t]+$/g, '');
		if (!line) {
			if (currentLine) {
				step1.push('<p>' + currentLine + '</p>');
				currentLine = '';
			}
			step1.push('');
		} else if (currentLine) {
			currentLine += ' ' + escapeHtml(line);
		} else {
			currentLine = escapeHtml(line);
		}
	});
	if (currentLine) step1.push('<p>' + currentLine + '</p>');
	const step2 = [];
	let blank = 0;
	step1.forEach(function(line) {
		if (!line) {
			blank += 1;
			if (blank >= 2) step2.push('');
		} else {
			blank = 0;
			step2.push(line);
		}
	});
	return step2.map(function(line) { return line || '<br>'; }).join('');
}

function htmlDocIsImageOnly(html) {
	const ignored = { meta: 1, head: 1, body: 1, html: 1 };
	let imageCount = 0;
	let nonImage = false;
	let textFound = false;
	const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9]+)[^>]*>|[^<]+/g;
	let match;
	const source = String(html || '');
	while ((match = re.exec(source))) {
		const token = match[0];
		if (token.indexOf('<!--') === 0) continue;
		if (token.charAt(0) === '<') {
			if (token.charAt(1) === '/') continue;
			const name = String(match[1] || '').toLowerCase();
			if (name === 'img') imageCount += 1;
			else if (!ignored[name]) nonImage = true;
		} else if (token.trim()) {
			textFound = true;
		}
	}
	return imageCount === 1 && !nonImage && !textFound;
}

function shouldPasteResources(pastedText, pastedHtml, hasResource) {
	if (pastedText) return false;
	if (pastedHtml) {
		if (!htmlDocIsImageOnly(pastedHtml)) return false;
		if (!hasResource) return false;
	}
	return true;
}

function isMarkdownTag(md) {
	if (!md) return false;
	return /^\[.*?\]\(:\/[0-9a-zA-Z]{32}\)$/.test(String(md).trim());
}

function hasProtocol(text, protocols) {
	const value = String(text || '').trim().toLowerCase();
	return protocols.some(function(protocol) {
		return value.indexOf(protocol + ':') === 0;
	});
}

function imageSources(html) {
	const found = [];
	const re = /<img\b[^>]*?\bsrc\s*=\s*(["'])([\s\S]*?)\1/gi;
	let match;
	const source = String(html || '');
	while ((match = re.exec(source))) found.push(match[2]);
	return found;
}

function decodeAttr(value) {
	return String(value)
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

function replaceImageSource(html, from, to) {
	if (!from || from === to) return html;
	return String(html).replace(/<img\b[^>]*?\bsrc\s*=\s*(["'])([\s\S]*?)\1/gi, function(full, _quote, src) {
		if (src !== from) return full;
		return full.replace(src, to);
	});
}

function clipboardHtmlFragment(html) {
	let source = String(html || '');
	const startMarker = '<!--StartFragment-->';
	const endMarker = '<!--EndFragment-->';
	const start = source.indexOf(startMarker);
	const end = source.indexOf(endMarker);
	if (start >= 0 && end > start) return source.slice(start + startMarker.length, end).trim();
	if (source.slice(0, 8) === 'Version:') {
		source = source.replace(/^(Version|StartHTML|EndHTML|StartFragment|EndFragment|SourceURL):[^\r\n]*(?:\r\n|\n)?/gm, '');
	}
	return source.trim();
}

function flattenCopiedListHtml(html) {
	return String(html || '').replace(/<li([^>]*)>\s*<p>([\s\S]*?)<\/p>\s*<\/li>/gi, '<li$1>$2</li>');
}

function unwrapSingleParagraph(html) {
	const trimmed = String(html || '').trim();
	if (trimmed.indexOf('<p>') !== 0 || trimmed.indexOf('<p>', 3) >= 0 || trimmed.slice(-4) !== '</p>') return html;
	return trimmed.slice(3, -4);
}

module.exports = {
	plainTextToHtml: plainTextToHtml,
	htmlDocIsImageOnly: htmlDocIsImageOnly,
	shouldPasteResources: shouldPasteResources,
	isMarkdownTag: isMarkdownTag,
	hasProtocol: hasProtocol,
	imageSources: imageSources,
	decodeAttr: decodeAttr,
	replaceImageSource: replaceImageSource,
	clipboardHtmlFragment: clipboardHtmlFragment,
	flattenCopiedListHtml: flattenCopiedListHtml,
	unwrapSingleParagraph: unwrapSingleParagraph,
};
