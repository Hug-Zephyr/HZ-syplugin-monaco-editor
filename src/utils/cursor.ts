/**
 * 光标捕获与定位工具
 * 参考: siyuan-plugin-markdown-edit-mode/src/cursor.ts
 */

export interface CursorHint {
    /** 光标的块 ID */
    blockId: string;
    /** 光标所在文档的根块 ID (data-type="NodeDocument") */
    rootId: string;
    /** 块的 markdown 源码 (通过 Lute 获取, 用于精确块匹配) */
    blockMarkdown: string | null;
    /** 块的可见文本 (用于模糊匹配) */
    blockText: string;
    /** 块类型 (data-type 属性值) */
    blockType: string | null;
    /** 光标前的可见文本 */
    textBeforeCursor: string;
    /** 光标后的可见文本 */
    textAfterCursor: string;
    /** 光标前的最后 48 个字符 (用于细粒度定位) */
    contextBefore: string;
    /** 光标后的前 48 个字符 (用于细粒度定位) */
    contextAfter: string;
    /** 光标在块内的可见字符偏移 */
    textOffset: number;
    /** 在相同可见文本的块中, 当前块是第几个 (从 0 开始) */
    occurrenceIndex: number;
    /** 光标所在块在文档中的索引 */
    blockIndex: number;
    /** 文档块总数 */
    blockCount: number;
    /** 光标在文档中的比例位置 */
    documentRatio: number;
    /** 光标相对于视口顶部的 Y 像素位置 */
    viewportY: number | null;
}

interface TextRange {
    start: number;
    end: number;
}

interface MarkdownBlock extends TextRange {
    source: string;
}

interface IndexedMarkdownBlock extends MarkdownBlock {
    index: number;
}

interface MarkdownLine extends TextRange {
    text: string;
}

interface MarkdownVisibleProjection {
    text: string;
    chars: Array<{ char: string; start: number; end: number }>;
    hiddenRanges: TextRange[];
}

const CURSOR_CONTEXT_LENGTH = 48;

// ==================== 光标捕获 ====================

/**
 * 从当前焦点 protyle 中捕获 WYSIWYG 光标位置
 */
export function captureWysiwygCursorHint(): CursorHint | undefined {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.focusNode) {
        return undefined;
    }

    const protyle = findActiveProtyle(selection.focusNode);
    if (!protyle) {
        return undefined;
    }

    const block = getClosestBlockElement(selection.focusNode, protyle);
    if (!block) {
        return undefined;
    }

    const blockId = block.getAttribute("data-node-id");
    if (!blockId) {
        return undefined;
    }

    const focusNode = selection.focusNode;
    const focusOffset = selection.focusOffset;
    const blockTextOffset = getVisibleTextOffsetBeforePosition(block, focusNode, focusOffset);
    const blockChars = getRenderedTextChars(block);
    const textBeforeCursor = getRenderedTextFromChars(blockChars.slice(0, blockTextOffset));
    const textAfterCursor = getRenderedTextFromChars(blockChars.slice(blockTextOffset));
    const blockText = normalizeTextForMatching(getRenderedTextFromChars(blockChars));
    const blockMarkdown = getBlockMarkdown(block);
    const blockType = block.getAttribute("data-type");
    const textOffset = Array.from(textBeforeCursor).length;
    const renderedBlocks = getRenderedBlocks(protyle);
    const blockIndex = renderedBlocks.indexOf(block);
    const renderedBlockCount = renderedBlocks.length;
    const occurrenceIndex = getPreviousSimilarBlockCount(block, blockText, blockType, renderedBlocks);
    const rootId = getProtyleRootId(protyle);
    if (!rootId) {
        return undefined;
    }
    const viewportY = getSelectionViewportY(selection, block);

    return {
        blockId,
        rootId,
        blockMarkdown,
        blockText,
        blockType,
        textBeforeCursor: normalizeTextForMatching(textBeforeCursor),
        textAfterCursor: normalizeTextForMatching(textAfterCursor),
        contextBefore: getTrailingContext(textBeforeCursor),
        contextAfter: getLeadingContext(textAfterCursor),
        textOffset,
        occurrenceIndex,
        blockIndex,
        blockCount: renderedBlockCount,
        documentRatio: getDocumentRatio(blockIndex, renderedBlockCount),
        viewportY,
    };
}

function findActiveProtyle(node: Node): HTMLElement | null {
    let el: HTMLElement | null =
        node instanceof HTMLElement ? node : node.parentElement;
    while (el) {
        if (el.classList.contains("protyle-wysiwyg")) {
            return el;
        }
        el = el.parentElement;
    }
    return null;
}

function getProtyleRootId(protyle: HTMLElement): string | null {
    const title = protyle.parentElement?.querySelector<HTMLElement>(
        ".protyle-top > .protyle-title",
    );
    return title?.getAttribute("data-node-id") ?? null;
}

function getClosestBlockElement(node: Node, protyle: HTMLElement): HTMLElement | null {
    const element = node instanceof HTMLElement ? node : node.parentElement;
    const block = element?.closest<HTMLElement>(
        "[data-node-id][data-type^='Node']",
    );
    if (!block || !protyle.contains(block) || block.classList.contains("protyle-title")) {
        return null;
    }
    const type = block.getAttribute("data-type");
    return type === "NodeDocument" ? null : block;
}

function getVisibleTextOffsetBeforePosition(
    root: HTMLElement,
    focusNode: Node,
    focusOffset: number,
): number {
    if (!root.contains(focusNode)) {
        return 0;
    }
    try {
        const range = document.createRange();
        range.selectNodeContents(root);
        range.setEnd(focusNode, focusOffset);
        let visibleOffset = 0;
        for (const char of getRenderedTextChars(root)) {
            if (range.comparePoint(char.node, char.end) > 0) {
                break;
            }
            visibleOffset += 1;
        }
        return visibleOffset;
    } catch {
        return 0;
    }
}

function getRenderedBlocks(protyle: HTMLElement): HTMLElement[] {
    return Array.from(
        protyle.querySelectorAll<HTMLElement>(
            "[data-node-id][data-type^='Node']:not(.protyle-title)",
        ),
    );
}

type RenderedChar = { char: string; node: Text; start: number; end: number };

function getRenderedTextChars(root: HTMLElement): RenderedChar[] {
    return Array.from(iterateRenderedTextChars(root));
}

function getRenderedTextFromChars(chars: RenderedChar[]): string {
    return chars.map((c) => c.char).join("");
}

function* iterateRenderedTextChars(root: HTMLElement): Generator<RenderedChar> {
    let previousVisibleWasSpace = false;
    let previousTextPosition: { node: Text; offset: number } | null = null;

    for (const textNode of iterateTextNodes(root)) {
        const text = textNode.data;
        const separator = previousTextPosition
            ? getTextSeparatorBetween(previousTextPosition, { node: textNode, offset: 0 })
            : "";

        if (separator && !previousVisibleWasSpace) {
            yield {
                char: " ",
                node: previousTextPosition?.node ?? textNode,
                start: previousTextPosition?.offset ?? 0,
                end: previousTextPosition?.offset ?? 0,
            };
            previousVisibleWasSpace = true;
        }

        for (let offset = 0; offset < text.length;) {
            const codePoint = text.codePointAt(offset);
            const originalChar = String.fromCodePoint(codePoint ?? text.charCodeAt(offset));
            const end = offset + originalChar.length;
            const normalizedChar = normalizeTextCharacter(originalChar);

            if (normalizedChar) {
                if (normalizedChar === " " && previousVisibleWasSpace) {
                    offset = end;
                    continue;
                }
                previousVisibleWasSpace = normalizedChar === " ";
                yield { char: normalizedChar, node: textNode, start: offset, end };
            }
            previousTextPosition = { node: textNode, offset: end };
            offset = end;
        }
    }
}

function* iterateTextNodes(root: HTMLElement): Generator<Text> {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
            const parent = node.parentElement;
            if (!parent) return NodeFilter.FILTER_REJECT;
            if (
                parent.closest(
                    ".protyle-attr, .protyle-action, .protyle-linenumber, .protyle-cursor, .protyle-icons, .protyle-breadcrumb, script, style",
                )
            ) {
                return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
        },
    });
    let n = walker.nextNode();
    while (n) {
        if (n instanceof Text) yield n;
        n = walker.nextNode();
    }
}

function getTextSeparatorBetween(
    previous: { node: Text; offset: number },
    next: { node: Text; offset: number },
): string {
    try {
        const range = document.createRange();
        range.setStart(previous.node, previous.offset);
        range.setEnd(next.node, next.offset);
        const sep = range.toString();
        return sep.includes(" ") ? " " : "";
    } catch {
        return "";
    }
}

function getBlockMarkdown(block: HTMLElement): string | null {
    try {
        const Lute = (globalThis as unknown as { Lute?: { New(): { BlockDOM2StdMd(html: string): string } } }).Lute;
        if (!Lute) return null;
        const lute = Lute.New();
        const markdown = lute.BlockDOM2StdMd(block.outerHTML);
        return markdown ? normalizeMarkdownForSave(markdown).trimEnd() : null;
    } catch {
        return null;
    }
}

function getPreviousSimilarBlockCount(
    block: HTMLElement,
    blockText: string,
    blockType: string | null,
    renderedBlocks: HTMLElement[],
): number {
    let count = 0;
    const normalizedBlockText = blockText ? normalizeTextForMatching(blockText) : "";

    for (const candidate of renderedBlocks) {
        if (candidate === block) break;

        if (blockType && candidate.getAttribute("data-type") !== blockType) continue;

        const candidateChars = getRenderedTextChars(candidate);
        const candidateText = normalizeTextForMatching(getRenderedTextFromChars(candidateChars));
        if (candidateText === normalizedBlockText) count += 1;
    }

    return count;
}

function getSelectionViewportY(selection: Selection, fallbackElement: HTMLElement): number | null {
    if (selection.rangeCount === 0) {
        return getElementViewportY(fallbackElement);
    }
    const range = selection.getRangeAt(0).cloneRange();
    const rects = Array.from(range.getClientRects()).filter(hasUsableRect);
    if (rects.length > 0) return rects[0].top;
    return getElementViewportY(fallbackElement);
}

function hasUsableRect(rect: DOMRect): boolean {
    return rect.top !== 0 || rect.left !== 0 || rect.width !== 0 || rect.height !== 0;
}

function getElementViewportY(element: HTMLElement): number | null {
    const rect = element.getBoundingClientRect();
    return hasUsableRect(rect) ? rect.top : null;
}

function getTrailingContext(text: string): string {
    const normalized = normalizeTextForMatching(text);
    if (normalized.length <= CURSOR_CONTEXT_LENGTH) return normalized;
    return normalized.slice(-CURSOR_CONTEXT_LENGTH);
}

function getLeadingContext(text: string): string {
    const normalized = normalizeTextForMatching(text);
    if (normalized.length <= CURSOR_CONTEXT_LENGTH) return normalized;
    return normalized.slice(0, CURSOR_CONTEXT_LENGTH);
}

// ==================== 位置解析 ====================

/**
 * 将光标提示解析为完整 markdown 文档中的字符偏移量
 */
export function resolveMarkdownPosition(markdown: string, cursorHint: CursorHint): number {
    const normalizedMarkdown = normalizeMarkdownForSave(markdown);

    // 策略 1: 精确块匹配
    const exactCandidate = findExactBlockCandidate(normalizedMarkdown, cursorHint);
    if (exactCandidate) {
        return clampPosition(
            resolveMarkdownBlockCursorPosition(normalizedMarkdown, exactCandidate, cursorHint),
            normalizedMarkdown.length,
        );
    }

    // 策略 2: 可见文本匹配
    const textCandidate = resolveByVisibleText(normalizedMarkdown, cursorHint);
    if (textCandidate !== null) {
        return clampPosition(textCandidate, normalizedMarkdown.length);
    }

    // 策略 3: 按比例近似
    return Math.round(clampRatio(cursorHint.documentRatio) * normalizedMarkdown.length);
}

function findExactBlockCandidate(
    markdown: string,
    cursorHint: CursorHint,
): IndexedMarkdownBlock | null {
    const blockMarkdown = cursorHint.blockMarkdown;
    if (!blockMarkdown) return null;
    const variants = Array.from(new Set([blockMarkdown, blockMarkdown.trim()])).filter(Boolean);
    const blocks = getIndexedMarkdownBlocks(markdown);
    const candidates = blocks.filter((block) =>
        variants.some((variant) => block.source.trimEnd() === variant.trimEnd()),
    );
    if (candidates.length === 0) return null;
    return chooseBlockCandidate(candidates, blocks.length, cursorHint);
}

function resolveByVisibleText(
    markdown: string,
    cursorHint: CursorHint,
): number | null {
    const blockText = cursorHint.blockText;
    if (!blockText) return null;
    const normalizedBlockText = normalizeTextForMatching(blockText);
    const blocks = getIndexedMarkdownBlocks(markdown);
    const candidates = blocks.filter(
        (block) =>
            normalizeTextForMatching(markdownToVisibleText(block.source)) === normalizedBlockText &&
            markdownBlockMatchesHintType(block, cursorHint),
    );
    if (candidates.length === 0) return null;
    const block = chooseBlockCandidate(candidates, blocks.length, cursorHint);
    return block ? resolveMarkdownBlockCursorPosition(markdown, block, cursorHint) : null;
}

function chooseBlockCandidate(
    candidates: IndexedMarkdownBlock[],
    blockCount: number,
    cursorHint: CursorHint,
): IndexedMarkdownBlock | null {
    if (candidates.length === 0) return null;

    // 首先尝试用 occurrenceIndex 精确匹配
    const indexedCandidate = candidates[cursorHint.occurrenceIndex];
    if (indexedCandidate) return indexedCandidate;

    // 回退: 按近似位置选择最近的候选
    const approximateIndex = getApproximateBlockIndex(blockCount, cursorHint);
    return candidates.reduce((best, candidate) =>
        Math.abs(candidate.index - approximateIndex) < Math.abs(best.index - approximateIndex)
            ? candidate
            : best,
    );
}

function getApproximateBlockIndex(blockCount: number, cursorHint: CursorHint): number {
    if (blockCount <= 0) return 0;

    const sourceBlockCount = cursorHint.blockCount;
    if (cursorHint.blockIndex >= 0 && sourceBlockCount > 1) {
        return clampPosition(
            Math.round((cursorHint.blockIndex / (sourceBlockCount - 1)) * (blockCount - 1)),
            blockCount - 1,
        );
    }

    return Math.round(clampRatio(cursorHint.documentRatio) * (blockCount - 1));
}

function markdownBlockMatchesHintType(
    block: MarkdownBlock,
    cursorHint: CursorHint,
): boolean {
    return !cursorHint.blockType || getMarkdownBlockType(block.source) === cursorHint.blockType;
}

function resolveMarkdownBlockCursorPosition(
    markdown: string,
    block: MarkdownBlock,
    cursorHint: CursorHint,
): number {
    // 文档边缘
    if (block.start === 0 && cursorHint.textOffset === 0) {
        return 0;
    }

    // 上下文匹配
    const contextPosition = findMarkdownContextPosition(markdown, cursorHint, block);
    if (contextPosition !== null) return contextPosition;

    // 可见前缀回退
    return block.start + resolveVisiblePrefixPosition(
        block.source,
        cursorHint.textBeforeCursor,
        cursorHint.blockText,
    );
}

function findMarkdownContextPosition(
    markdown: string,
    hint: CursorHint,
    range: TextRange | null,
): number | null {
    const source = range ? markdown.slice(range.start, range.end) : markdown;
    const chars = buildMarkdownVisibleProjection(source).chars;
    const beforeChars = Array.from(hint.contextBefore);
    const afterChars = Array.from(hint.contextAfter);

    if (chars.length === 0 || (beforeChars.length === 0 && afterChars.length === 0)) {
        return null;
    }

    const candidates: number[] = [];
    for (let boundary = 0; boundary <= chars.length; boundary += 1) {
        if (
            matchesContextBefore(chars, boundary, beforeChars) &&
            matchesContextAfter(chars, boundary, afterChars)
        ) {
            candidates.push(
            range
                ? range.start + markdownBoundaryToSourcePosition(chars, boundary)
                : markdownBoundaryToSourcePosition(chars, boundary),
        );
        }
    }

    if (candidates.length === 0) return null;

    const preferredPosition = range
        ? range.start + resolveVisiblePrefixPosition(source, hint.textBeforeCursor)
        : Math.round(clampRatio(hint.documentRatio) * markdown.length);

    return candidates.reduce((best, pos) =>
        Math.abs(pos - preferredPosition) < Math.abs(best - preferredPosition) ? pos : best,
    );
}

function matchesContextBefore(
    chars: MarkdownVisibleProjection["chars"],
    boundary: number,
    beforeChars: string[],
): boolean {
    if (beforeChars.length === 0) return true;
    for (let i = 0; i < beforeChars.length; i += 1) {
        const idx = boundary - beforeChars.length + i;
        if (idx < 0 || idx >= chars.length) return false;
        if (chars[idx].char !== beforeChars[i]) return false;
    }
    return true;
}

function matchesContextAfter(
    chars: MarkdownVisibleProjection["chars"],
    boundary: number,
    afterChars: string[],
): boolean {
    if (afterChars.length === 0) return true;
    for (let i = 0; i < afterChars.length; i += 1) {
        const idx = boundary + i;
        if (idx >= chars.length) return false;
        if (chars[idx].char !== afterChars[i]) return false;
    }
    return true;
}

function markdownBoundaryToSourcePosition(
    chars: MarkdownVisibleProjection["chars"],
    boundary: number,
): number {
    if (boundary <= 0) return chars[0]?.start ?? 0;
    return chars[boundary - 1]?.end ?? chars[chars.length - 1]?.end ?? 0;
}

function resolveVisiblePrefixPosition(
    source: string,
    visiblePrefix: string,
    blockText: string,
): number {
    const prefix = normalizeTextForMatching(visiblePrefix);
    if (!prefix) {
        return findFirstVisibleTextPosition(source, blockText) ?? 0;
    }
    return (
        findSubsequenceEnd(source, prefix) ??
        findMarkdownPositionByVisibleOffset(source, getVisibleTextLength(prefix)) ??
        Math.min(prefix.length, source.length)
    );
}

function findSubsequenceEnd(source: string, target: string): number | null {
    const targetChars = Array.from(target);
    let targetIndex = 0;

    for (const { char, end } of buildMarkdownVisibleProjection(source).chars) {
        targetIndex = skipTargetSpacesBeforeNonSpace(targetChars, targetIndex, char);

        if (char === targetChars[targetIndex]) {
            targetIndex += 1;

            if (hasMatchedRemainingTarget(targetChars, targetIndex)) {
                return end;
            }
        }
    }

    return null;
}

function skipTargetSpacesBeforeNonSpace(
    targetChars: string[],
    targetIndex: number,
    sourceChar: string,
): number {
    if (sourceChar === " ") return targetIndex;
    let next = targetIndex;
    while (targetChars[next] === " ") next += 1;
    return next;
}

function hasMatchedRemainingTarget(targetChars: string[], targetIndex: number): boolean {
    for (let i = targetIndex; i < targetChars.length; i += 1) {
        if (targetChars[i] !== " ") return false;
    }
    return true;
}

function findFirstVisibleTextPosition(source: string, blockText: string): number | null {
    const normalizedBlockText = normalizeTextForMatching(blockText);
    const firstChar = Array.from(normalizedBlockText)[0];
    if (!firstChar) return 0;

    const chars = buildMarkdownVisibleProjection(source).chars;
    for (const { char, start } of chars) {
        if (char === firstChar) return start;
    }
    return null;
}

function getVisibleTextLength(text: string): number {
    return Array.from(normalizeTextForOffset(text)).length;
}

function findMarkdownPositionByVisibleOffset(
    source: string,
    targetVisibleOffset: number,
): number | null {
    const chars = buildMarkdownVisibleProjection(source).chars;
    if (targetVisibleOffset <= 0) return chars[0]?.start ?? 0;

    let visibleOffset = 0;
    let previousVisibleWasSpace = false;
    let lastPosition: number | null = chars[0]?.start ?? null;

    for (const char of chars) {
        const shouldCount = char.char !== " " || !previousVisibleWasSpace;
        previousVisibleWasSpace = char.char === " ";

        if (shouldCount) {
            visibleOffset += 1;
            if (visibleOffset >= targetVisibleOffset) return char.end;
        }
        lastPosition = char.end;
    }

    return lastPosition;
}

// ==================== Markdown 解析 ====================

function getIndexedMarkdownBlocks(markdown: string): IndexedMarkdownBlock[] {
    return getMarkdownBlocks(markdown).map((block, index) => ({ ...block, index }));
}

function getMarkdownBlocks(markdown: string): MarkdownBlock[] {
    const lines = getMarkdownLines(markdown);
    const blocks: MarkdownBlock[] = [];

    for (let lineIndex = 0; lineIndex < lines.length;) {
        const line = lines[lineIndex];
        if (!line || line.text.trim() === "") {
            lineIndex += 1;
            continue;
        }
        const blockRange = getMarkdownBlockLineRange(lines, lineIndex);
        if (!blockRange) {
            lineIndex += 1;
            continue;
        }
        const start = lines[blockRange.startLine].start;
        const end = lines[blockRange.endLine].end;
        const source = markdown.slice(start, end);
        if (source.trim().length > 0) {
            blocks.push({ start, end, source });
        }
        lineIndex = blockRange.endLine + 1;
    }
    return blocks;
}

function getMarkdownBlockLineRange(
    lines: MarkdownLine[],
    lineIndex: number,
): { startLine: number; endLine: number } | null {
    const line = lines[lineIndex];
    if (!line || line.text.trim() === "") return null;

    // 围栏代码块
    const fenceMatch = line.text.match(/^[ \t]*(`{3,}|~{3,})/);
    if (fenceMatch) {
        const marker = fenceMatch[1][0];
        for (let i = lineIndex + 1; i < lines.length; i += 1) {
            if (lines[i].text.match(new RegExp(`^[ \\t]*${marker.repeat(3,)}`))) {
                return { startLine: lineIndex, endLine: i };
            }
        }
        return { startLine: lineIndex, endLine: lineIndex };
    }

    return { startLine: lineIndex, endLine: lineIndex };
}

function getMarkdownLines(markdown: string): MarkdownLine[] {
    const lines: MarkdownLine[] = [];
    let start = 0;
    for (let i = 0; i <= markdown.length; i += 1) {
        if (i === markdown.length || markdown[i] === "\n") {
            const end = i < markdown.length ? i + 1 : i;
            lines.push({ start, end, text: markdown.slice(start, i) });
            start = i + 1;
        }
    }
    return lines;
}

function markdownToVisibleText(markdown: string): string {
    return buildMarkdownVisibleProjection(markdown).text;
}

function getMarkdownBlockType(source: string): string | null {
    const firstLine = source.split("\n", 1)[0] ?? "";

    if (/^[ \t]{0,3}#{1,6}[ \t]+/.test(firstLine)) return "NodeHeading";
    if (/^[ \t]{0,3}>[ \t]?/.test(firstLine)) return "NodeBlockquote";
    if (/^[ \t]*(?:[-+*]|\d+[.)])[ \t]+/.test(firstLine)) return "NodeList";
    if (/^[ \t]*(`{3,}|~{3,})/.test(firstLine)) return "NodeCodeBlock";
    if (/^[ \t]{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(firstLine)) return "NodeThematicBreak";

    return "NodeParagraph";
}

function buildMarkdownVisibleProjection(markdown: string): MarkdownVisibleProjection {
    const source = normalizeMarkdownForSave(markdown);
    const lines = getMarkdownLines(source);
    const hiddenRanges: TextRange[] = [];

    let fenceMarker: string | null = null;

    lines.forEach((line) => {
        const fenceMatch = line.text.match(/^[ \t]*(`{3,}|~{3,})/);
        if (fenceMatch) {
            addHiddenRange(hiddenRanges, line.start, line.end);
            const marker = fenceMatch[1][0];
            if (fenceMarker === marker) {
                fenceMarker = null;
            } else if (fenceMarker === null) {
                fenceMarker = marker;
            }
            return;
        }
        if (fenceMarker) return;

        // 隐藏标题标记 和 列表标记
        addBlockSyntaxHiddenRanges(line.text, line.start, hiddenRanges);
        // 隐藏行内语法标记
        addInlineSyntaxHiddenRanges(line.text, line.start, hiddenRanges);
    });

    const mergedHiddenRanges = mergeTextRanges(hiddenRanges);
    const chars = Array.from(iterateProjectedMarkdownChars(source, mergedHiddenRanges));

    return { text: chars.map((c) => c.char).join(""), chars, hiddenRanges: mergedHiddenRanges };
}

function addBlockSyntaxHiddenRanges(line: string, lineOffset: number, hiddenRanges: TextRange[]) {
    // 标题标记 (#, ##, ...)
    const headingMatch = line.match(/^(#{1,6})\s/);
    if (headingMatch) {
        addHiddenRange(hiddenRanges, lineOffset + headingMatch.index!, lineOffset + headingMatch[0].length);
    }
    // 列表标记
    const listMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s/);
    if (listMatch) {
        addHiddenRange(hiddenRanges, lineOffset + listMatch.index!, lineOffset + listMatch[0].length);
    }
    // 引用标记
    const quoteMatch = line.match(/^(\s*(?:>+\s*)+)/);
    if (quoteMatch) {
        addHiddenRange(hiddenRanges, lineOffset + quoteMatch.index!, lineOffset + quoteMatch[0].length);
    }
}

function addInlineSyntaxHiddenRanges(line: string, lineOffset: number, hiddenRanges: TextRange[]) {
    // 链接语法: [text](url)
    const linkRegex = /\[([^\]]*)\]\([^)]*\)/g;
    let match;
    while ((match = linkRegex.exec(line)) !== null) {
        addHiddenRange(hiddenRanges, lineOffset + match.index, lineOffset + match.index + 1); // [
        addHiddenRange(hiddenRanges, lineOffset + match.index + match[1].length + 1, lineOffset + match.index + match[0].length); // ](url)
    }
    // 图片: ![alt](url)
    const imgRegex = /!\[([^\]]*)\]\([^)]*\)/g;
    while ((match = imgRegex.exec(line)) !== null) {
        addHiddenRange(hiddenRanges, lineOffset + match.index, lineOffset + match.index + match[0].length);
    }
    // 行内代码
    const codeRegex = /`+[^`]*`+/g;
    while ((match = codeRegex.exec(line)) !== null) {
        addHiddenRange(hiddenRanges, lineOffset + match.index, lineOffset + match.index + match[0].length);
    }
    // 粗体/斜体
    const boldRegex = /\*\*([^*]*)\*\*/g;
    while ((match = boldRegex.exec(line)) !== null) {
        addHiddenRange(hiddenRanges, lineOffset + match.index, lineOffset + match.index + 2); // **
        addHiddenRange(hiddenRanges, lineOffset + match.index + match[0].length - 2, lineOffset + match.index + match[0].length); // **
    }
    const italicRegex = /(?<!\*)\*([^*]+)\*(?!\*)/g;
    while ((match = italicRegex.exec(line)) !== null) {
        addHiddenRange(hiddenRanges, lineOffset + match.index + match[0].length - 1, lineOffset + match.index + match[0].length); // trailing *
        addHiddenRange(hiddenRanges, lineOffset + match.index, lineOffset + match.index + 1); // leading *
    }
}

function* iterateProjectedMarkdownChars(
    source: string,
    hiddenRanges: TextRange[],
): Generator<{ char: string; start: number; end: number }> {
    let previousVisibleWasSpace = false;
    for (let i = 0; i < source.length;) {
        const char = source[i];
        const end = i + 1;

        if (isInHiddenRange(i, hiddenRanges)) {
            i = end;
            continue;
        }

        const normalizedChar = normalizeTextCharacter(char, { preserveLineBreaks: true });
        if (!normalizedChar) {
            i = end;
            continue;
        }

        if (normalizedChar === " " && previousVisibleWasSpace) {
            i = end;
            continue;
        }

        previousVisibleWasSpace = normalizedChar === " ";
        yield { char: normalizedChar, start: i, end };
        i = end;
    }
}

function isInHiddenRange(position: number, ranges: TextRange[]): boolean {
    return ranges.some((r) => position >= r.start && position < r.end);
}

function addHiddenRange(ranges: TextRange[], start: number, end: number) {
    if (end > start) ranges.push({ start, end });
}

function mergeTextRanges(ranges: TextRange[]): TextRange[] {
    if (ranges.length === 0) return [];
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    const merged: TextRange[] = [sorted[0]];
    for (let i = 1; i < sorted.length; i += 1) {
        const last = merged[merged.length - 1];
        if (sorted[i].start <= last.end) {
            last.end = Math.max(last.end, sorted[i].end);
        } else {
            merged.push({ ...sorted[i] });
        }
    }
    return merged;
}

// ==================== 工具函数 ====================

function normalizeMarkdownForSave(markdown: string): string {
    return markdown
        .replace(/^\uFEFF/, "")
        .replace(/\r\n?/g, "\n")
        .replace(/\u00A0/g, " ")
        .replace(/[\u200B-\u200D\uFEFF]/g, "");
}

function normalizeTextForMatching(text: string): string {
    return normalizeTextForOffset(text).trim();
}

function normalizeTextForOffset(text: string): string {
    return Array.from(text)
        .map((char) => normalizeTextCharacter(char))
        .join("")
        .replace(/ +/g, " ");
}

function normalizeTextCharacter(
    char: string,
    options: { preserveLineBreaks?: boolean } = {},
): string {
    if (/[\u200B-\u200D\uFEFF\r]/.test(char)) return "";
    if (options.preserveLineBreaks && char === "\n") return "\n";
    if (/\s/.test(char)) return " ";
    return char === "\u00A0" ? " " : char;
}

function clampPosition(position: number, max: number): number {
    return Math.max(0, Math.min(position, max));
}

function getDocumentRatio(index: number, total: number): number {
    if (index < 0 || total <= 1) return 0;
    return index / (total - 1);
}

function clampRatio(ratio: number): number {
    return Number.isFinite(ratio) ? Math.max(0, Math.min(ratio, 1)) : 0;
}
