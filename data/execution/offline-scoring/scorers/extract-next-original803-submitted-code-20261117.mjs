// Frozen pure extraction functions from @zxbench/core 9473635. No build or external modules required.
export function stripRepairAnswerLabel(output) {
    return output.trim().replace(/^(?:(?:ANSWER|答案)\s*[:：]\s*\/?\s*)+/i, '').trim();
}
/** Keep a submitted module together: imports and sibling declarations are code. */
export function extractUnfencedRepairModule(output, language) {
    const text = stripRepairAnswerLabel(output);
    const patterns = {
        javascript: /^(?:import\b|export\b|(?:async\s+)?function\s*\*?\s+\w+|class\s+\w+|(?:const|let|var)\s+\w+\s*=)/,
        typescript: /^(?:import\b|export\b|(?:declare\s+)?(?:type|interface|enum|namespace)\s+\w+|(?:async\s+)?function\s*\*?\s+\w+|(?:abstract\s+)?class\s+\w+|(?:const|let|var)\s+\w+\s*=)/,
        python: /^(?:import\s+\S|from\s+\S+\s+import\b|(?:async\s+)?def\s+\w+\s*\(|class\s+\w+\s*[:(]|@[\w.]+)/,
        go: /^(?:package\s+\w+|import(?:\s|\()|func\s+|(?:type|var|const)\s+\w+)/,
        java: /^(?:package\s+|import\s+|@\w+|(?:(?:public|private|protected|static|final|abstract)\s+)*(?:class|interface|enum|record)\s+\w+)/,
        csharp: /^(?:using\s+|namespace\s+|(?:(?:public|private|protected|internal|static|sealed|abstract|partial)\s+)*(?:class|interface|struct|record|enum)\s+\w+)/,
        cpp: /^(?:#\s*(?:include|pragma|define)\b|using\s+|namespace\s+|(?:class|struct|enum|typedef)\s+|[\w:<>]+(?:\s+[\w:<>]+)*\s*[*&]?\s+\w+\s*\([^;]*\)\s*\{)/,
        c: /^(?:#\s*(?:include|pragma|define)\b|(?:struct|enum|typedef)\s+|[\w]+(?:\s+[\w]+)*\s*\*?\s*\w+\s*\([^;]*\)\s*\{)/,
        rust: /^(?:use\s+|(?:pub(?:\([^)]*\))?\s+)?(?:fn|struct|enum|trait|type|mod)\s+|impl\b)/,
    };
    const lang = { js: 'javascript', ts: 'typescript', py: 'python', golang: 'go', 'c#': 'csharp', 'c++': 'cpp', rs: 'rust' }[language.toLowerCase()] ?? language.toLowerCase();
    const pattern = patterns[lang];
    if (!pattern)
        return null;
    const lines = text.split('\n');
    const start = lines.findIndex(line => pattern.test(line.trim()));
    if (start < 0)
        return null;
    // Explanatory text is removed only at a separate paragraph after code.
    let end = lines.length, quote = null, blockComment = false, depth = 0;
    for (let i = start + 1; i < lines.length; i++) {
        const line = lines[i - 1];
        for (let k = 0; k < line.length; k++) {
            if (blockComment) {
                if (line.startsWith('*/', k)) {
                    blockComment = false;
                    k++;
                }
                continue;
            }
            if (quote) {
                if (line[k] === '\\') {
                    k++;
                    continue;
                }
                if (line.startsWith(quote, k)) {
                    k += quote.length - 1;
                    quote = null;
                }
                continue;
            }
            if (line.startsWith('//', k) || lang === 'python' && line[k] === '#')
                break;
            if (line.startsWith('/*', k)) {
                blockComment = true;
                k++;
                continue;
            }
            if (lang === 'python' && (line.startsWith('"""', k) || line.startsWith("'''", k))) {
                quote = line.slice(k, k + 3);
                k += 2;
                continue;
            }
            if (['"', "'", '`'].includes(line[k])) {
                quote = line[k];
                continue;
            }
            if (line[k] === '{')
                depth++;
            if (line[k] === '}')
                depth--;
        }
        if (!quote && !blockComment && depth === 0 && !line.trim() && /^(?:理由|原因|说明|解释|修复说明|推理过程|Explanation|Reason(?:ing)?|Notes?)\s*[:：]/i.test(lines[i])) {
            end = i;
            break;
        }
    }
    return lines.slice(start, end).join('\n').trim();
}

export function rankBlocks(blocks, functionName, language) {
    if (blocks.length === 0)
        return [];
    if (blocks.length === 1)
        return blocks;
    const TEST_MARKERS = /\b(assert|expect|describe|it\(|test\(|pytest|unittest|TestCase|@Test|Assert\.)/i;
    const IMPORT_MARKERS = /^\s*(import|require|package|using|#include|from\s+\S+\s+import)/im;
    const scored = blocks.map((b, i) => {
        let s = 0;
        if (functionName && b.includes(functionName))
            s += 50;
        if (IMPORT_MARKERS.test(b))
            s += 25;
        const lines = b.split('\n').length;
        if (lines >= 3 && lines <= 120)
            s += 15;
        if (lines < 3)
            s -= 20;
        // 位置靠后加分（最多 10 分）
        s += Math.round((i / Math.max(1, blocks.length - 1)) * 10);
        // 测试代码惩罚：模型常把「自己写的测试」放在最后，原逻辑恰好会选中它
        if (TEST_MARKERS.test(b))
            s -= 40;
        return { block: b, score: s, index: i };
    });
    scored.sort((a, b) => b.score - a.score || b.index - a.index);
    return scored.map((x) => x.block);
}
/**
 * 当模型未使用 ``` 代码块但输出中包含代码时，尝试启发式提取。
 * 策略（按优先级）：
 * 1. 找到 functionName 对应函数/方法的完整定义
 * 2. 找到任意函数/类/模块定义
 * 3. 找到缩进代码段（连续缩进行）
 * 返回提取的代码，或 null 表示真正没有代码
 */
export function heuristicExtractCode(output, language, functionName) {
    // Answer-first models sometimes add a label even when the task requests raw
    // code. Strip only that conventional label; the existing patch-extraction
    // axis still penalizes an answer that was not submitted in a code fence.
    let normalized = stripRepairAnswerLabel(output);
    // A single inline-code wrapper can contain the entire submitted function.
    // Unwrap only a complete declaration, never prose or a nested template literal.
    if (/^(?:javascript|typescript|js|ts)$/.test(language.toLowerCase())) {
        const inline = /^`([^`]+)`$/s.exec(normalized.trim());
        if (inline && /^(?:export\s+)?(?:async\s+)?function\s+\w+\s*\(/.test(inline[1]))
            normalized = inline[1];
    }
    const module = extractUnfencedRepairModule(normalized, language);
    if (module)
        return module;
    if (language.toLowerCase() === 'sql' && /^(?:SELECT|WITH)\b/i.test(normalized)) {
        return normalized;
    }
    if (/^(?:bash|sh|shell)$/.test(language.toLowerCase())) {
        const shellLines = normalized.split('\n');
        const start = shellLines.findIndex(line => /^\s*(?:function\s+)?[A-Za-z_][\w]*\s*\(\s*\)\s*\{\s*$/.test(line));
        if (start >= 0) {
            const source = shellLines.slice(start).join('\n');
            let quote = '', depth = 0, opened = false;
            for (let index = 0; index < source.length; index++) {
                const ch = source[index];
                if (ch === '\\' && quote !== "'") {
                    index++;
                    continue;
                }
                if (quote) {
                    if (ch === quote)
                        quote = '';
                    continue;
                }
                if (ch === "'" || ch === '"') {
                    quote = ch;
                    continue;
                }
                if (ch === '#' && (index === 0 || /\s/.test(source[index - 1]))) {
                    const newline = source.indexOf('\n', index);
                    if (newline < 0)
                        break;
                    index = newline;
                    continue;
                }
                if (ch === '{') {
                    depth++;
                    opened = true;
                }
                if (ch === '}' && opened && --depth === 0)
                    return source.slice(0, index + 1);
            }
        }
    }
    const lines = normalized.split('\n');
    // 策略1：查找包含 functionName 的代码结构
    if (functionName) {
        const funcPatterns = getLanguageFuncPatterns(language, functionName);
        for (const pattern of funcPatterns) {
            const startIdx = lines.findIndex((l) => pattern.test(l));
            if (startIdx >= 0) {
                const extracted = extractBlockFromLine(lines, startIdx, language);
                if (extracted && extracted.length > 0)
                    return extracted;
            }
        }
    }
    // 策略2：查找任意函数/类/模块定义
    const langDefPatterns = getLanguageDefPatterns(language);
    for (const pattern of langDefPatterns) {
        const startIdx = lines.findIndex((l) => pattern.test(l));
        if (startIdx >= 0) {
            const extracted = extractBlockFromLine(lines, startIdx, language);
            if (extracted && extracted.length > 2)
                return extracted;
        }
    }
    // 策略3：提取连续缩进代码段（非注释、非纯文本段落）
    const indentedBlocks = extractIndentedCodeBlocks(lines);
    if (indentedBlocks.length > 0) {
        // 选择最长的代码段
        const best = indentedBlocks.reduce((a, b) => (b.length > a.length ? b : a), indentedBlocks[0]);
        if (best.length >= 3)
            return best;
    }
    return null;
}
/** 根据语言和函数名返回匹配模式 */
function getLanguageFuncPatterns(lang, funcName) {
    const escaped = funcName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const l = lang.toLowerCase();
    const patterns = [];
    // 通用：function 关键字
    patterns.push(new RegExp(`function\\s+${escaped}\\s*\\(`));
    patterns.push(new RegExp(`(const|let|var)\\s+${escaped}\\s*=`));
    patterns.push(new RegExp(`${escaped}\\s*=\\s*function`));
    patterns.push(new RegExp(`${escaped}\\s*=\\s*\\(`));
    // Go 特有
    if (l === 'go' || l === 'golang') {
        patterns.push(new RegExp(`func\\s+\\(?\\w*\\s*\\*?\\w*\\)?\\s*${escaped}\\s*\\(`));
        patterns.push(new RegExp(`func\\s+${escaped}\\s*\\(`));
    }
    // Python 特有
    if (l === 'python' || l === 'py') {
        patterns.push(new RegExp(`def\\s+${escaped}\\s*\\(`));
        patterns.push(new RegExp(`class\\s+${escaped}`));
    }
    // Java/C# 特有
    if (l === 'java' || l === 'csharp' || l === 'c#') {
        patterns.push(new RegExp(`(public|private|protected|static)\\s+.*${escaped}\\s*\\(`));
    }
    // Rust 特有
    if (l === 'rust' || l === 'rs') {
        patterns.push(new RegExp(`fn\\s+${escaped}\\s*\\(`));
    }
    return patterns;
}
/** 根据语言返回通用代码定义模式 */
function getLanguageDefPatterns(lang) {
    const l = lang.toLowerCase();
    const patterns = [
        /^function\s+\w+\s*\(/, // function xxx(
        /^(const|let|var)\s+\w+\s*=\s*(function|async\s+function|\(|class)/, // const x = function/(
        /^(export\s+)?(default\s+)?function\s+\w/, // export function
        /^class\s+\w+/, // class Xxx
        /^(public|private|protected)\s+(static\s+)?\w+\s+\w+\s*\(/, // Java method
        /^(\w+)\s*:?\s*=\s*function/, // obj.method = function
    ];
    if (l === 'go' || l === 'golang') {
        patterns.unshift(/^func\s+\w*\s*\(/); // func xxx(
        patterns.unshift(/^func\s+\(/); // func (receiver) method(
    }
    if (l === 'python' || l === 'py') {
        patterns.unshift(/^def\s+\w+\s*\(/); // def xxx(
        patterns.unshift(/^class\s+\w+/); // class Xxx
        patterns.unshift(/^import\s+/); // import xxx
        patterns.unshift(/^from\s+\w+\s+import/); // from xxx import
    }
    if (l === 'rust' || l === 'rs') {
        patterns.unshift(/^fn\s+\w+\s*\(/); // fn xxx(
        patterns.unshift(/^impl\s+\w+/); // impl Xxx
        patterns.unshift(/^pub\s+fn\s+/); // pub fn
    }
    if (l === 'java') {
        patterns.unshift(/^(public|private|protected)\s+/); // Java access modifier
        patterns.unshift(/^@\w+/); // Java annotation
    }
    if (l === 'c' || l === 'cpp' || l === 'c++') {
        patterns.unshift(/^(int|void|char|float|double|long|short|bool|auto|size_t|uint\w*_t)\s+\w+\s*\(/);
        patterns.unshift(/^#include\s+[<"]/);
    }
    if (l === 'sql') {
        patterns.unshift(/^(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH)\s+/i);
    }
    return patterns;
}
/**
 * 从起始行提取代码块（找到匹配的花括号/缩进范围的结束行）
 */
function extractBlockFromLine(lines, startIdx, language) {
    const l = language.toLowerCase();
    if (l === 'php')
        return extractPhpBracedBlock(lines.slice(startIdx).join('\n'));
    const useBraceMatching = ['javascript', 'typescript', 'js', 'ts', 'go', 'golang', 'java',
        'csharp', 'c#', 'c', 'cpp', 'c++', 'rust', 'rs', 'swift', 'kotlin', 'dart', 'scala'].includes(l);
    const useIndentMatching = ['python', 'py', 'ruby', 'rb', 'yaml', 'yml', 'coffeescript'].includes(l);
    if (useBraceMatching) {
        let braceDepth = 0;
        let started = false;
        const result = [];
        for (let i = startIdx; i < lines.length; i++) {
            const line = lines[i];
            result.push(line);
            // 计数花括号（忽略字符串和注释中的）
            const clean = line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/'[^']*'/g, '').replace(/"[^"]*"/g, '').replace(/`[^`]*`/g, '');
            for (const ch of clean) {
                if (ch === '{') {
                    braceDepth++;
                    started = true;
                }
                if (ch === '}')
                    braceDepth--;
            }
            if (started && braceDepth <= 0 && i > startIdx)
                break;
        }
        return result.join('\n');
    }
    if (useIndentMatching) {
        // Python 风格：按缩进级别匹配
        const startIndent = lines[startIdx].match(/^(\s*)/)?.[1].length ?? 0;
        const result = [lines[startIdx]];
        for (let i = startIdx + 1; i < lines.length; i++) {
            const line = lines[i];
            if (line.trim() === '') {
                result.push(line);
                continue;
            }
            const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
            if (indent <= startIndent && line.trim() !== '')
                break;
            result.push(line);
        }
        return result.join('\n');
    }
    // 默认：取从 startIdx 开始的连续非空行（最多30行）
    const result = [];
    for (let i = startIdx; i < Math.min(lines.length, startIdx + 30); i++) {
        if (lines[i].trim() === '' && result.length > 3)
            break;
        result.push(lines[i]);
    }
    return result.join('\n');
}
/** PHP blocks may contain blank lines, quoted braces, comments and heredocs. */
function extractPhpBracedBlock(text) {
    let depth = 0, started = false, quote = '', comment = '', heredoc = '';
    for (let i = 0; i < text.length; i++) {
        const ch = text[i], next = text[i + 1];
        if (heredoc) {
            if (i === 0 || text[i - 1] === '\n') {
                const line = text.slice(i).split('\n', 1)[0];
                if (new RegExp(`^\\s*${heredoc}(?:[;,]?\\s*)$`).test(line))
                    heredoc = '';
                i += line.length;
            }
            continue;
        }
        if (comment === 'line') {
            if (ch === '\n')
                comment = '';
            continue;
        }
        if (comment === 'block') {
            if (ch === '*' && next === '/') {
                comment = '';
                i++;
            }
            continue;
        }
        if (quote) {
            if (ch === '\\')
                i++;
            else if (ch === quote)
                quote = '';
            continue;
        }
        if (ch === '/' && next === '*') {
            comment = 'block';
            i++;
            continue;
        }
        if (ch === '/' && next === '/' || ch === '#') {
            comment = 'line';
            i += ch === '#' ? 0 : 1;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if (text.startsWith('<<<', i)) {
            const marker = text.slice(i).match(/^<<<\s*(?:'([A-Za-z_]\w*)'|"([A-Za-z_]\w*)"|([A-Za-z_]\w*))[^\n]*\n/);
            if (marker) {
                heredoc = marker[1] ?? marker[2] ?? marker[3];
                i += marker[0].length - 1;
                continue;
            }
        }
        if (ch === '{') {
            started = true;
            depth++;
        }
        if (ch === '}' && started && --depth === 0)
            return text.slice(0, i + 1);
    }
    return null;
}
/** 提取连续缩进代码段 */
function extractIndentedCodeBlocks(lines) {
    const blocks = [];
    let currentBlock = [];
    let inBlock = false;
    for (const line of lines) {
        const startsWithIndent = /^\s{2,}\S/.test(line); // 至少2空格缩进的非空行
        const isEmpty = line.trim() === '';
        const isLikelyCode = /[{}();=<>+\-*/[\]&|!?:]/.test(line) || // 含代码运算符
            /^\s*(if|for|while|switch|case|return|break|continue|try|catch|throw|new|delete|typeof|import|export|require|const|let|var|function|class|async|await|yield|def|elif|else|elif|except|finally|raise|pass|with|from|fn|pub|impl|use|mod|struct|enum|trait|match|loop|where|type|interface|package)/.test(line.trim()); // 关键字开头
        if (startsWithIndent || (isEmpty && inBlock)) {
            if (!inBlock) {
                currentBlock = [];
                inBlock = true;
            }
            currentBlock.push(line);
        }
        else if (isLikelyCode && !inBlock) {
            // 非缩进但看起来像代码行（如顶级声明）
            currentBlock = [line];
            inBlock = true;
        }
        else {
            if (inBlock && currentBlock.length >= 3) {
                blocks.push(currentBlock.join('\n'));
            }
            currentBlock = [];
            inBlock = false;
        }
    }
    if (inBlock && currentBlock.length >= 3) {
        blocks.push(currentBlock.join('\n'));
    }
    return blocks;
}

export function extractSubmittedCode(output,language,functionName){
 const blocks=[...output.matchAll(/```(?:[\w+-]*)\s*\n([\s\S]*?)```/g)].map(match=>match[1].trim()).filter(Boolean);
 return rankBlocks(blocks,functionName,language)[0]??heuristicExtractCode(output,language,functionName);
}
