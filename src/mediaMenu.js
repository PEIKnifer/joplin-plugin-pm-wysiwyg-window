'use strict';

// 菜单项对照 Joplin 3.7.22 富文本 useContextMenu.ts 与 contextMenu.ts。
// 图片不出现剪切、复制。带 32 位 id 的链接都按资源，不单列笔记。播放器本体不在这里。

const EN = {
	open: 'Open...',
	saveAs: 'Save as...',
	reveal: 'Reveal file in folder',
	handwriting: 'Recognize handwritten image',
	ocr: 'View OCR text',
	accessible: 'Create accessible document',
	copyPath: 'Copy path to clipboard',
	copyImage: 'Copy image',
	copyLink: 'Copy Link Address',
	cut: 'Cut',
	copy: 'Copy',
	paste: 'Paste',
	pasteText: 'Paste as text',
	notDownloaded: 'This attachment is not downloaded or not decrypted yet',
	handwritingCloud: 'This feature is only available on Joplin Cloud and Joplin Server.',
	handwritingOff: "This feature is disabled by default, you need to manually enable it by turning on the option to 'Enable handwritten transcription'.",
	handwritingType: 'This image type is not supported by the recognition system.',
	ocrMissing: 'This attachment does not have OCR data (Status: %s)',
	ocrIdle: 'Idle',
	ocrProcessing: 'Processing',
	ocrDone: 'Done',
	ocrError: 'Error',
	noLink: 'No link found',
	noAccessible: 'This Joplin version does not provide Create accessible document.',
	saveDialog: 'Could not open the save dialog.',
	revealFail: 'Could not reveal the file in its folder.',
	imageTooBig: 'This image is too large to copy.',
};

const ZH = {
	open: '打开……',
	saveAs: '另存为……',
	reveal: '在文件夹中展示文件',
	handwriting: '识别手写内容',
	ocr: '查看 OCR 文本',
	accessible: '创建无障碍文档',
	copyPath: '复制路径到剪贴板',
	copyImage: '复制图片',
	copyLink: '复制链接地址',
	cut: '剪切',
	copy: '复制',
	paste: '粘贴',
	pasteText: '粘贴为文本',
	notDownloaded: '该附件没有下载或者尚未解密',
	handwritingCloud: '此功能仅在 Joplin 云和 Joplin 服务器上可用。',
	handwritingOff: '此功能默认关闭。您需要手动启用，打开“启用手写识别”选项。',
	handwritingType: '不支持此图像类型。',
	ocrMissing: '此附件没有 OCR 数据 (状态：%s)',
	ocrIdle: '空闲',
	ocrProcessing: '正在处理',
	ocrDone: '完成',
	ocrError: '发生错误',
	noLink: 'No link found',
	noAccessible: '当前的 Joplin 没有「创建无障碍文档」。',
	saveDialog: '另存为对话框打不开。',
	revealFail: '没法在文件夹中展示这个文件。',
	imageTooBig: '这张图太大，没有复制。',
};

function labelsFor(locale) {
	const value = String(locale || '');
	if (value === 'zh_CN' || value.indexOf('zh') === 0) return ZH;
	return EN;
}

function itemIdFromHref(href) {
	const value = String(href || '').trim();
	const resource = value.match(/:\/([0-9a-fA-F]{32})(?![0-9a-fA-F])/);
	if (resource) return resource[1];
	const joplin = value.match(/^joplin:\/\/([0-9a-fA-F]{32})(?![0-9a-fA-F])/i);
	return joplin ? joplin[1] : '';
}

function ocrStatusText(status, locale) {
	const labels = labelsFor(locale);
	const value = Number(status);
	if (value === 1) return labels.ocrProcessing;
	if (value === 2) return labels.ocrDone;
	if (value === 3) return labels.ocrError;
	return labels.ocrIdle;
}

function compactEntries(items) {
	const out = [];
	items.forEach(function(item) {
		if (item.id === 'sep') {
			if (!out.length || out[out.length - 1].id === 'sep') return;
			out.push(item);
			return;
		}
		out.push(item);
	});
	while (out.length && out[0].id === 'sep') out.shift();
	while (out.length && out[out.length - 1].id === 'sep') out.pop();
	return out;
}

function menuEntries(input) {
	const kind = input && input.kind;
	const labels = labelsFor(input && input.locale);
	const resourceId = input && input.resourceId ? String(input.resourceId) : '';
	const href = input && input.href ? String(input.href) : '';
	const items = [];
	const add = function(id, label, when) {
		if (when) items.push({ id: id, label: label });
	};
	const sep = function() {
		items.push({ id: 'sep', label: '' });
	};
	if (kind === 'image' || kind === 'resource') {
		add('open', labels.open, true);
		add('saveAs', labels.saveAs, true);
		sep();
		add('reveal', labels.reveal, true);
		sep();
		const stored = kind === 'resource' || (kind === 'image' && !!resourceId);
		add('handwriting', labels.handwriting, stored);
		add('ocr', labels.ocr, stored);
		add('accessible', labels.accessible, stored);
		sep();
		add('copyPath', labels.copyPath, true);
		if (kind === 'image') add('copyImage', labels.copyImage, true);
		if (kind === 'resource') add('copyLink', labels.copyLink, !!(href || resourceId));
	} else if (kind === 'link') {
		add('open', labels.open, !!href);
		add('copyLink', labels.copyLink, !!href);
	} else {
		return [];
	}
	sep();
	if (kind !== 'image') {
		add('cut', labels.cut, !!(input && input.hasSelection));
		add('copy', labels.copy, !!(input && input.hasSelection));
	}
	add('paste', labels.paste, !!(input && input.canPaste));
	add('pasteText', labels.pasteText, !!(input && input.canPasteText));
	return compactEntries(items);
}

module.exports = {
	labelsFor: labelsFor,
	itemIdFromHref: itemIdFromHref,
	ocrStatusText: ocrStatusText,
	menuEntries: menuEntries,
};
