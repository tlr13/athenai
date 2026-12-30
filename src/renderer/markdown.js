function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInline(text) {
  let out = escapeHtml(text);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  out = out.replace(/\*\*([^*]+)\*\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return out;
}

export function renderMarkdown(markdown) {
  if (!markdown) return '';
  const src = String(markdown).replace(/\r\n/g, '\n');

  const codeBlocks = [];
  const withPlaceholders = src.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_m, lang, code) => {
    const idx = codeBlocks.length;
    const rawLang = (lang || 'code').trim().toLowerCase();
    const trimmedCode = code.replace(/\n$/, '');
    const safeCode = escapeHtml(trimmedCode);

    if (rawLang === 'mermaid') {
      const encoded = encodeURIComponent(trimmedCode);
      codeBlocks.push(
        `<div class="mermaid-wrap">` +
          `<div class="md-code-head"><span>Visual Diagram (Mermaid)</span><button type="button" class="md-copy-code" data-copy-mermaid="${encoded}">Copy Diagram</button></div>` +
          `<div class="mermaid-canvas" data-mermaid="${encoded}"><pre><code>${safeCode}</code></pre></div>` +
          `</div>`
      );
    } else {
      codeBlocks.push(
        `<div class="md-code-wrap"><div class="md-code-head"><span>${escapeHtml(rawLang)}</span><button type="button" class="md-copy-code" data-copy-code="${idx}">Copy</button></div><pre><code>${safeCode}</code></pre></div>`
      );
    }
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  const lines = withPlaceholders.split('\n');
  const html = [];
  let listType = null;

  const closeLists = () => {
    if (listType === 'ul' || listType === 'checklist') html.push('</ul>');
    else if (listType === 'ol') html.push('</ol>');
    listType = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      closeLists();
      continue;
    }

    const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      closeLists();
      html.push(codeBlocks[Number(codeMatch[1])] || '');
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      closeLists();
      html.push('<hr />');
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      closeLists();
      html.push(`<h${hMatch[1].length}>${formatInline(hMatch[2])}</h${hMatch[1].length}>`);
      continue;
    }

    const bqMatch = trimmed.match(/^>\s?(.*)$/);
    if (bqMatch) {
      closeLists();
      html.push(`<blockquote>${formatInline(bqMatch[1])}</blockquote>`);
      continue;
    }

    const chkMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (chkMatch) {
      if (listType !== 'checklist') {
        closeLists();
        html.push('<ul class="md-checklist">');
        listType = 'checklist';
      }
      const checked = chkMatch[1].toLowerCase() === 'x';
      html.push(
        `<li class="md-check-item ${checked ? 'checked' : ''}"><span class="md-checkbox">${checked ? '✓' : ''}</span><span>${formatInline(chkMatch[2])}</span></li>`
      );
      continue;
    }

    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== 'ul') {
        closeLists();
        html.push('<ul>');
        listType = 'ul';
      }
      html.push(`<li>${formatInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType !== 'ol') {
        closeLists();
        html.push('<ol>');
        listType = 'ol';
      }
      html.push(`<li>${formatInline(olMatch[1])}</li>`);
      continue;
    }

    closeLists();
    html.push(`<p>${formatInline(trimmed)}</p>`);
  }

  closeLists();
  return html.join('');
}

let mermaidInitialized = false;
let mermaidCounter = 0;

export async function renderMermaidDiagrams(container) {
  if (!container || typeof window === 'undefined' || !window.mermaid) return;
  if (!mermaidInitialized) {
    window.mermaid.initialize({
      startOnLoad: false,
      theme: 'dark',
      securityLevel: 'strict',
      themeVariables: {
        background: '#0b0b0f',
        primaryColor: '#1c1c24',
        primaryTextColor: '#f4f4f5',
        primaryBorderColor: '#52525b',
        lineColor: '#a1a1aa',
        secondaryColor: '#141419',
        tertiaryColor: '#18181f',
        fontFamily: 'Segoe UI Variable, Segoe UI, sans-serif',
      },
    });
    mermaidInitialized = true;
  }

  const nodes = container.querySelectorAll('.mermaid-canvas[data-mermaid]:not([data-rendered="1"])');
  for (const el of nodes) {
    const src = decodeURIComponent(el.getAttribute('data-mermaid') || '');
    if (!src.trim()) continue;
    try {
      const id = `mmd_${Date.now()}_${++mermaidCounter}`;
      const { svg } = await window.mermaid.render(id, src);
      el.innerHTML = svg;
      el.setAttribute('data-rendered', '1');
    } catch (_) {
      // Keep readable source fallback if AI wrote slightly malformed mermaid syntax
    }
  }
}
