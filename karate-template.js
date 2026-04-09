/*!
 * karate-template.js
 * Karate/JFinal 模板语法 高亮 · 格式化 · 校验
 *
 * UMD 模块，支持 CommonJS / AMD / 浏览器全局变量三种方式加载。
 *
 * 浏览器直接引用：
 *   <script src="karate-template.js"></script>
 *   KarateTemplate.highlight(src)   // → HTML 字符串
 *   KarateTemplate.validate(src)    // → Error[]
 *   KarateTemplate.format(src)      // → 格式化后的源码字符串
 *
 * CommonJS / Node：
 *   const kt = require('./karate-template.js')
 *
 * ESM（需自行转换或直接 import）：
 *   import KarateTemplate from './karate-template.js'
 *
 * ─────────────────────────────────────────────
 * highlight(src: string, options?) → string
 *   将模板源码转为带 <span class="kt-*"> 标签的 HTML。
 *   options.classPrefix  默认 "kt-"，可自定义 class 前缀。
 *
 * validate(src: string) → Array<{ line: number|string, msg: string, hint: string }>
 *   静态分析返回错误列表，无错误时返回空数组。
 *
 * format(src: string) → string
 *   按块结构自动缩进，返回格式化后的纯文本。
 *
 * tokenize(src: string) → string[]
 *   底层 token 列表，供高级用途使用。
 * ─────────────────────────────────────────────
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    // CommonJS
    module.exports = factory();
  } else if (typeof define === 'function' && define.amd) {
    // AMD
    define([], factory);
  } else {
    // 浏览器全局
    root.KarateTemplate = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ── 关键字表 ───────────────────────────────────────────────
  /** 带括号的块关键字（需要 #end 闭合） */
  const KW_BLOCK_PAREN = ['#if', '#elseif', '#for', '#switch', '#case', '#define'];
  /** 带括号但不需要 #end 的关键字 */
  const KW_NOOP_PAREN  = ['#set', '#include'];
  /** 不带括号的块关键字 */
  const KW_BARE        = ['#else', '#end', '#default', '#break'];
  /** 所有带括号的关键字（合并） */
  const KW_ALL_PAREN   = KW_BLOCK_PAREN.concat(KW_NOOP_PAREN);

  // ── 工具函数 ───────────────────────────────────────────────

  /** HTML 转义 */
  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /**
   * 从 src[start] 开始（start 指向开括号后第一个字符），
   * 用深度计数找到匹配的 ')' 位置并返回其索引。
   * 找不到时返回 src.length - 1。
   */
  function findCloseParen(src, start) {
    let depth = 1, i = start;
    while (i < src.length) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')') { depth--; if (depth === 0) return i; }
      i++;
    }
    return src.length - 1;
  }

  // ── 表达式高亮 ─────────────────────────────────────────────

  /**
   * 对 #if(...) / #for(...) / #(...) 内部的表达式内容着色。
   * 返回带 <span> 标签的 HTML 片段。
   * @param {string} expr   表达式原文
   * @param {string} pfx    class 前缀，默认 "kt-"
   */
  function highlightExpr(expr, pfx) {
    let out = '', i = 0;
    const s = expr, len = s.length;
    while (i < len) {
      // 空白直接输出
      if (/\s/.test(s[i])) { out += s[i++]; continue; }

      // 字符串字面量 "..."
      if (s[i] === '"') {
        let j = i + 1;
        while (j < len && s[j] !== '"') j++;
        out += `<span class="${pfx}string">${esc(s.slice(i, j + 1))}</span>`;
        i = j + 1; continue;
      }

      // null
      if (/^null(?![\w$])/.test(s.slice(i))) {
        out += `<span class="${pfx}null">null</span>`; i += 4; continue;
      }
      // true
      if (/^true(?![\w$])/.test(s.slice(i))) {
        out += `<span class="${pfx}bool">true</span>`; i += 4; continue;
      }
      // false
      if (/^false(?![\w$])/.test(s.slice(i))) {
        out += `<span class="${pfx}bool">false</span>`; i += 5; continue;
      }

      // 数字：123  456F  789L  0.1D  0.2E10
      const nm = s.slice(i).match(/^[0-9]+(\.[0-9]+)?([eE][0-9]+)?[FfLlDd]?/);
      if (nm) {
        out += `<span class="${pfx}number">${esc(nm[0])}</span>`; i += nm[0].length; continue;
      }

      // 运算符：++ -- >= <= == != && || ? : + - * / % > < !
      const op = s.slice(i).match(/^(\+\+|--|>=|<=|==|!=|&&|\|\||[+\-*/%<>!?:])/);
      if (op) {
        out += `<span class="${pfx}operator">${esc(op[0])}</span>`; i += op[0].length; continue;
      }

      // 标识符：方法调用 or 变量/属性
      const id = s.slice(i).match(/^[a-zA-Z_$][\w$]*/);
      if (id) {
        const name = id[0];
        const after = s.slice(i + name.length).trimStart();
        const cls = after.startsWith('(') ? `${pfx}method` : `${pfx}var`;
        out += `<span class="${cls}">${esc(name)}</span>`;
        i += name.length; continue;
      }

      // 其余标点/括号
      out += `<span class="${pfx}punct">${esc(s[i])}</span>`; i++;
    }
    return out;
  }

  /**
   * 高亮 JSON 字符串值内部嵌入的 #(expr) 插值。
   * @param {string} s    字符串内容（不含外层引号）
   * @param {string} pfx  class 前缀
   */
  function highlightInString(s, pfx) {
    let out = '', i = 0;
    while (i < s.length) {
      if (s.slice(i).startsWith('#(')) {
        const close = findCloseParen(s, i + 2);
        const inner = s.slice(i + 2, close);
        out += `<span class="${pfx}expr">#(</span>`
             + `<span class="${pfx}expr-inner">${esc(inner)}</span>`
             + `<span class="${pfx}expr">)</span>`;
        i = close + 1;
      } else {
        out += esc(s[i++]);
      }
    }
    return out;
  }

  // ── 主高亮器 ───────────────────────────────────────────────

  /**
   * 将一行（或整段）模板源码转为带 span 标签的 HTML。
   * @param {string} src
   * @param {string} [pfx="kt-"]  class 前缀
   * @returns {string}
   */
  function highlightLine(src, pfx) {
    let out = '', i = 0;
    const len = src.length;

    while (i < len) {
      const rest = src.slice(i);

      // 带括号的关键字：#if(...) #for(...) 等
      const kwParen = rest.match(/^(#(?:if|elseif|for|switch|case|define|set|include))\(/);
      if (kwParen) {
        const kw = kwParen[1];
        const openAt = i + kw.length;
        const closeIdx = findCloseParen(src, openAt + 1);
        const inner = src.slice(openAt + 1, closeIdx);
        out += `<span class="${pfx}keyword">${esc(kw)}</span>`
             + `<span class="${pfx}punct">(</span>`
             + highlightExpr(inner, pfx)
             + `<span class="${pfx}punct">)</span>`;
        i = closeIdx + 1; continue;
      }

      // 裸关键字：#else #end #default #break
      const kwBare = rest.match(/^(#(?:else|end|default|break))(?![\w(])/);
      if (kwBare) {
        out += `<span class="${pfx}keyword">${esc(kwBare[1])}</span>`;
        i += kwBare[1].length; continue;
      }

      // #(expr) 插值
      if (rest.startsWith('#(')) {
        const closeIdx = findCloseParen(src, i + 2);
        const inner = src.slice(i + 2, closeIdx);
        out += `<span class="${pfx}expr">#(</span>`
             + `<span class="${pfx}expr-inner">${highlightExpr(inner, pfx)}</span>`
             + `<span class="${pfx}expr">)</span>`;
        i = closeIdx + 1; continue;
      }

      // JSON 字符串（key 或 value）
      if (src[i] === '"') {
        let j = i + 1;
        while (j < len && src[j] !== '"') j++;
        const raw = src.slice(i + 1, j);
        const isKey = src.slice(j + 1).match(/^\s*:/);
        if (isKey) {
          out += `<span class="${pfx}key">"${esc(raw)}"</span>`;
        } else {
          out += `<span class="${pfx}string">"${highlightInString(raw, pfx)}"</span>`;
        }
        i = j + 1; continue;
      }

      out += esc(src[i]); i++;
    }
    return out;
  }

  /**
   * 高亮整段模板，逐行处理，返回 HTML 字符串。
   * 如果需要行号或表格结构，请自行在外部包装。
   *
   * @param {string} src
   * @param {object} [options]
   * @param {string} [options.classPrefix="kt-"]   span class 前缀
   * @param {boolean} [options.lineNumbers=false]  是否在每行前加 <span class="kt-ln"> 行号
   * @returns {string}  HTML
   */
  function highlight(src, options) {
    const pfx = (options && options.classPrefix) || 'kt-';
    const lineNums = options && options.lineNumbers;
    return src.split('\n').map((line, idx) => {
      const hl = highlightLine(line, pfx) || ' ';
      if (lineNums) {
        return `<span class="${pfx}ln">${idx + 1}</span>${hl}`;
      }
      return hl;
    }).join('\n');
  }

  // ── 分词器 ─────────────────────────────────────────────────

  /**
   * 将模板源码拆分为 token 数组，供格式化使用。
   * @param {string} src
   * @returns {string[]}
   */
  function tokenize(src) {
    const tokens = [];
    let i = 0;
    const len = src.length;

    while (i < len) {
      // 跳过空白
      if (/\s/.test(src[i])) { i++; continue; }
      const rest = src.slice(i);
      let matched = false;

      // 带括号的关键字
      for (const kw of KW_ALL_PAREN) {
        if (rest.startsWith(kw + '(')) {
          const closeIdx = findCloseParen(src, i + kw.length + 1);
          tokens.push(src.slice(i, closeIdx + 1));
          i = closeIdx + 1; matched = true; break;
        }
      }
      if (matched) continue;

      // 裸关键字
      for (const kw of KW_BARE) {
        if (rest.startsWith(kw) && !/[\w(]/.test(rest[kw.length] || '')) {
          tokens.push(kw); i += kw.length; matched = true; break;
        }
      }
      if (matched) continue;

      // #(expr)
      if (rest.startsWith('#(')) {
        const closeIdx = findCloseParen(src, i + 2);
        tokens.push(src.slice(i, closeIdx + 1));
        i = closeIdx + 1; continue;
      }

      // 字符串
      if (src[i] === '"') {
        let j = i + 1;
        while (j < len && src[j] !== '"') j++;
        tokens.push(src.slice(i, j + 1)); i = j + 1; continue;
      }

      // 数字
      const numM = rest.match(/^[0-9]+(\.[0-9]+)?([eE][0-9]+)?[FfLlDd]?/);
      if (numM) { tokens.push(numM[0]); i += numM[0].length; continue; }

      // 标识符
      const idM = rest.match(/^[a-zA-Z_$][\w$]*/);
      if (idM) { tokens.push(idM[0]); i += idM[0].length; continue; }

      // 多字符运算符
      const opM = rest.match(/^(\+\+|--|>=|<=|==|!=|&&|\|\|)/);
      if (opM) { tokens.push(opM[0]); i += opM[0].length; continue; }

      // 单字符
      tokens.push(src[i]); i++;
    }
    return tokens;
  }

  // ── 格式化器 ───────────────────────────────────────────────

  /**
   * 按块结构自动缩进，返回格式化后的纯文本。
   * @param {string} src
   * @param {object} [options]
   * @param {string} [options.indent="  "]  缩进单位，默认两空格
   * @returns {string}
   */
  function format(src, options) {
    const ind = (options && options.indent) || '  ';
    const tokens = tokenize(src);
    const lines = [];
    let depth = 0;
    let pending = [];       // 当前行待拼接的 token

    const flush = () => {
      if (pending.length) {
        lines.push(ind.repeat(depth) + pending.join(' '));
        pending = [];
      }
    };

    for (const tok of tokens) {
      if (tok === '{' || tok === '[') {
        flush();
        lines.push(ind.repeat(depth) + tok);
        depth++;
      } else if (tok === '}' || tok === ']') {
        flush();
        depth = Math.max(0, depth - 1);
        lines.push(ind.repeat(depth) + tok);
      } else if (/^#(if|for|switch|define)\(/.test(tok)) {
        flush();
        lines.push(ind.repeat(depth) + tok);
        depth++;
      } else if (/^#(set|include)\(/.test(tok)) {
        flush();
        lines.push(ind.repeat(depth) + tok);
      } else if (/^#(else|elseif|case|default|break)/.test(tok)) {
        flush();
        depth = Math.max(0, depth - 1);
        lines.push(ind.repeat(depth) + tok);
        depth++;
      } else if (tok === '#end') {
        flush();
        depth = Math.max(0, depth - 1);
        lines.push(ind.repeat(depth) + tok);
      } else if (tok === ',') {
        if (pending.length) pending[pending.length - 1] += ',';
        flush();
      } else if (tok === ':') {
        if (pending.length) pending[pending.length - 1] += ' :';
        else pending.push(':');
      } else {
        pending.push(tok);
      }
    }
    flush();
    return lines.join('\n');
  }

  // ── 校验器 ─────────────────────────────────────────────────

  /**
   * 检查括号（圆括号）是否平衡，不平衡时向 errors 数组推送错误。
   * @param {string} str
   * @param {number|string} lineNo
   * @param {Array} errors
   * @param {string} label
   */
  function _checkParens(str, lineNo, errors, label) {
    let depth = 0, inStr = false;
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '"') inStr = !inStr;
      if (inStr) continue;
      if (str[i] === '(') depth++;
      else if (str[i] === ')') depth--;
    }
    if (depth > 0)  errors.push({ line: lineNo, msg: `${label} 圆括号未闭合`, hint: `缺少 ${depth} 个 ")"` });
    if (depth < 0)  errors.push({ line: lineNo, msg: `${label} 多余的右括号`, hint: `多了 ${-depth} 个 ")"` });
  }

  /**
   * 静态分析模板源码，返回错误列表。
   *
   * 每条错误对象：
   *   { line: number|string, msg: string, hint: string }
   *
   * 检测项目：
   *   - #if / #for / #switch / #define 缺少对应 #end
   *   - #else / #elseif 没有对应的 #if
   *   - #case / #default 没有对应的 #switch
   *   - #end 多余
   *   - #if / #for 等括号内括号不平衡
   *   - #for 缺少 ":"
   *   - #set 缺少 "="
   *   - #(expr) 括号未闭合
   *   - 字符串引号数量为奇数（未闭合）
   *   - JSON 花括号不匹配
   *   - 可能缺少逗号（行尾无逗号但下一内容行是新 key）
   *
   * @param {string} src
   * @returns {Array<{line: number|string, msg: string, hint: string}>}
   */
  function validate(src) {
    const errors = [];
    const lines = src.split('\n');
    const blockStack = [];    // { kw, line }
    let braceDepth = 0;
    const braceOpenLines = [];

    for (let li = 0; li < lines.length; li++) {
      const lineNo = li + 1;
      const trimmed = lines[li].trim();
      if (!trimmed) continue;

      // ── 花括号计数（跳过字符串和 #(...)）─────────────────
      let inStr = false;
      for (let ci = 0; ci < lines[li].length; ci++) {
        const ch = lines[li][ci];
        if (ch === '"') inStr = !inStr;
        if (inStr) continue;
        if (ch === '#' && lines[li][ci + 1] === '(') {
          ci = findCloseParen(lines[li], ci + 2); continue;
        }
        if (ch === '{') { braceDepth++; braceOpenLines.push(lineNo); }
        if (ch === '}') { braceDepth--; if (braceOpenLines.length) braceOpenLines.pop(); }
      }

      // ── 扫描块关键字 ──────────────────────────────────────
      let pos = 0;
      while (pos < trimmed.length) {
        const rest = trimmed.slice(pos);

        // 开块关键字（需要 #end）
        const openMatch = rest.match(/^(#(?:if|for|switch|define))\(/);
        if (openMatch) {
          const kw = openMatch[1];
          const openAt = pos + kw.length;
          const closeIdx = findCloseParen(trimmed, openAt + 1);
          const inner = trimmed.slice(openAt + 1, closeIdx);
          _checkParens(inner, lineNo, errors, kw);
          if (kw === '#for' && !inner.includes(':')) {
            errors.push({ line: lineNo, msg: `#for 语法错误`, hint: `#for(var : iterable) 中缺少 ":"` });
          }
          blockStack.push({ kw, line: lineNo });
          pos = closeIdx + 1; continue;
        }

        // #set（不需要 #end）
        if (rest.match(/^#set\(/)) {
          const openAt = pos + 4;
          const closeIdx = findCloseParen(trimmed, openAt + 1);
          const inner = trimmed.slice(openAt + 1, closeIdx);
          _checkParens(inner, lineNo, errors, '#set');
          if (!inner.includes('=')) {
            errors.push({ line: lineNo, msg: `#set 语法错误`, hint: `#set(var = value) 中缺少 "="` });
          }
          pos = closeIdx + 1; continue;
        }

        // #include（不需要 #end）
        if (rest.match(/^#include\(/)) {
          const openAt = pos + 8;
          const closeIdx = findCloseParen(trimmed, openAt + 1);
          _checkParens(trimmed.slice(openAt + 1, closeIdx), lineNo, errors, '#include');
          pos = closeIdx + 1; continue;
        }

        // 中间关键字：#else #elseif #case #default #break
        const midMatch = rest.match(/^(#(?:else|elseif|case|default|break))(?![\w(])/);
        if (midMatch) {
          const kw = midMatch[1];
          if (blockStack.length === 0) {
            errors.push({ line: lineNo, msg: `${kw} 没有对应的开头块`, hint: `${kw} 前缺少 #if / #for / #switch` });
          } else {
            const top = blockStack[blockStack.length - 1].kw;
            if ((kw === '#else' || kw === '#elseif') && top !== '#if') {
              errors.push({ line: lineNo, msg: `${kw} 与 ${top} 不匹配`, hint: `${kw} 只能在 #if 块内使用` });
            }
            if ((kw === '#case' || kw === '#default') && top !== '#switch') {
              errors.push({ line: lineNo, msg: `${kw} 与 ${top} 不匹配`, hint: `${kw} 只能在 #switch 块内使用` });
            }
          }
          pos += kw.length; continue;
        }

        // #end
        if (rest.match(/^#end(?![\w(])/)) {
          if (blockStack.length === 0) {
            errors.push({ line: lineNo, msg: `#end 没有对应的开头块`, hint: `多余的 #end，或缺少 #if / #for / #switch / #define` });
          } else {
            blockStack.pop();
          }
          pos += 4; continue;
        }

        // #(expr) — 检查括号闭合
        if (rest.startsWith('#(')) {
          let depth = 1, j = pos + 2;
          while (j < trimmed.length && depth > 0) {
            if (trimmed[j] === '(') depth++;
            else if (trimmed[j] === ')') depth--;
            j++;
          }
          if (depth !== 0) {
            errors.push({ line: lineNo, msg: `#(...) 括号未闭合`, hint: `#( 缺少对应的 ")"，检查表达式内括号是否成对` });
          }
          pos = j; continue;
        }

        pos++;
      }

      // ── 引号计数（先剥离 #(...) 避免干扰）─────────────────
      const stripped = trimmed.replace(/#\([^)]*\)/g, '');
      const qCount = (stripped.match(/(?<!\\)"/g) || []).length;
      if (qCount % 2 !== 0) {
        errors.push({ line: lineNo, msg: `引号未闭合`, hint: `这一行有奇数个双引号` });
      }

      // ── 缺少逗号检测（向后跨块查找下一内容行）────────────
      const lineCore = trimmed.replace(/(\s*#(?:end|else|elseif|case|default|break)[^\n]*)+$/, '').trimEnd();
      const endsValue = /[")\d]$/.test(lineCore);
      const hasComma  = lineCore.endsWith(',');
      const isBlock   = /^#(if|for|switch|define|set|include|else|elseif|end|case|default|break)/.test(trimmed);

      if (endsValue && !hasComma && !isBlock) {
        let nextContent = '';
        for (let look = li + 1; look < lines.length; look++) {
          const lt = lines[look].trim();
          if (!lt) continue;
          if (/^#(if|for|switch|define|set|include|else|elseif|end|case|default|break)(\(|$|\s)/.test(lt)) continue;
          nextContent = lt;
          break;
        }
        const nextIsKey   = /^"/.test(nextContent);
        const nextIsClose = nextContent === '}' || nextContent === ']' || nextContent === '';
        if (nextIsKey && !nextIsClose) {
          errors.push({ line: lineNo, msg: `可能缺少逗号`, hint: `这一行值结尾没有 ","，但后面紧跟新的键值对` });
        }
      }
    }

    // ── 未闭合的块 ────────────────────────────────────────
    for (const frame of blockStack) {
      errors.push({
        line: frame.line,
        msg: `${frame.kw} 没有对应的 #end`,
        hint: `从第 ${frame.line} 行开始的 ${frame.kw} 块没有找到 #end`,
      });
    }

    // ── 花括号不匹配 ──────────────────────────────────────
    if (braceDepth > 0) {
      errors.push({
        line: braceOpenLines[braceOpenLines.length - 1] || '?',
        msg:  `{ 括号未闭合`,
        hint: `JSON 对象缺少对应的 "}"`,
      });
    } else if (braceDepth < 0) {
      errors.push({ line: '?', msg: `} 多余`, hint: `存在没有对应 "{" 的右花括号` });
    }

    return errors;
  }

  // ── 默认 CSS（可选注入）────────────────────────────────────

  /**
   * 返回默认深色主题 CSS 字符串（使用 kt- class 前缀）。
   * 可直接插入 <style> 标签使用。
   */
  function defaultCSS() {
    return `
.kt-keyword    { color: #e879f9; font-weight: 600; }
.kt-cond       { color: #60a5fa; }
.kt-expr       { color: #fb923c; font-weight: 500; }
.kt-expr-inner { color: #fbbf24; }
.kt-string     { color: #4ade80; }
.kt-key        { color: #818cf8; }
.kt-punct      { color: #6b7280; }
.kt-operator   { color: #f472b6; font-weight: 500; }
.kt-number     { color: #a78bfa; }
.kt-bool       { color: #34d399; }
.kt-null       { color: #94a3b8; font-style: italic; }
.kt-var        { color: #7dd3fc; }
.kt-method     { color: #fcd34d; }
.kt-ln         { display: inline-block; min-width: 2.5em; text-align: right;
                 margin-right: 1em; color: #3a3a48; user-select: none; }
`.trim();
  }

  // ── 公开 API ───────────────────────────────────────────────
  return {
    /** 高亮整段模板，返回 HTML 字符串 */
    highlight,
    /** 静态分析，返回错误列表 */
    validate,
    /** 格式化，返回缩进后的纯文本 */
    format,
    /** 底层分词，返回 token 数组 */
    tokenize,
    /** 默认深色主题 CSS */
    defaultCSS,
  };
}));