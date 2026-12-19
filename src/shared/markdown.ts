// Render a small Markdown subset. All source text is escaped before insertion.
// Keep this function self-contained so the phone page can use the same renderer.
export function markdownToHtml(source: string): string {
  const escape = (text: string): string => text.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char] ?? char);
  const inline = (text: string): string => {
    const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
    let result = '';
    let position = 0;
    for (const match of text.matchAll(pattern)) {
      result += escape(text.slice(position, match.index));
      const tag = match[1] !== undefined ? 'code' : match[2] !== undefined ? 'strong' : 'em';
      result += '<' + tag + '>' + escape(match[1] ?? match[2] ?? match[3]) + '</' + tag + '>';
      position = match.index + match[0].length;
    }
    return result + escape(text.slice(position));
  };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const tableCells = (line: string): string[] => {
    const cells: string[] = [];
    let cell = '';
    let inCode = false;
    const trimmed = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
    for (let i = 0; i < trimmed.length; i++) {
      const char = trimmed[i];
      if (char === '\\' && trimmed[i + 1] === '|') { cell += '|'; i++; }
      else if (char === '\x60') { inCode = !inCode; cell += char; }
      else if (char === '|' && !inCode) { cells.push(cell.trim()); cell = ''; }
      else cell += char;
    }
    cells.push(cell.trim());
    return cells;
  };
  const isTableDivider = (line: string): boolean => {
    const cells = tableCells(line);
    return line.includes('|') && cells.length > 1 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
  };
  const tableContent = (text: string): string => {
    // Models sometimes put fenced code with escaped newlines in table cells.
    const fenced = /^\x60{3}(?:[a-zA-Z0-9_+-]+)?(?:\\n|\s)([\s\S]*?)\x60{3}$/.exec(text);
    if (fenced) return '<pre><code>' + escape(fenced[1].replace(/\\n/g, '\n').trim()) + '</code></pre>';
    return inline(text);
  };
  const output: string[] = [];
  let list = '';
  let code: string[] | null = null;
  const closeList = (): void => {
    if (list) output.push('</' + list + '>');
    list = '';
  };
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    if (/^\s*```/.test(raw)) {
      closeList();
      if (code === null) code = [];
      else {
        output.push('<pre><code>' + escape(code.join('\n')) + '</code></pre>');
        code = null;
      }
      continue;
    }
    if (code !== null) { code.push(raw); continue; }
    const line = raw.replace(/\\([*#.\-])/g, '$1').replace(/\\\s*$/, '');
    if (line.includes('|') && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      closeList();
      const headers = tableCells(line);
      output.push('<div class="markdown-table"><table><thead><tr>');
      for (const header of headers) output.push('<th scope="col">' + inline(header) + '</th>');
      output.push('</tr></thead><tbody>');
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        const cells = tableCells(lines[index]);
        output.push('<tr>');
        for (let column = 0; column < headers.length; column++) {
          output.push('<td>' + tableContent(cells[column] ?? '') + '</td>');
        }
        output.push('</tr>');
        index++;
      }
      output.push('</tbody></table></div>');
      index--;
      continue;
    }
    const heading = /^\s*#{1,6}\s+(.+)$/.exec(line);
    const item = /^\s*(?:([-*])|(\d+)\.)\s+(.+)$/.exec(line);
    if (item) {
      const tag = item[2] ? 'ol' : 'ul';
      if (list !== tag) { closeList(); output.push('<' + tag + '>'); list = tag; }
      output.push('<li>' + inline(item[3]) + '</li>');
    } else {
      closeList();
      if (heading) output.push('<h4>' + inline(heading[1]) + '</h4>');
      else if (line.trim()) output.push('<p>' + inline(line) + '</p>');
    }
  }
  closeList();
  if (code !== null) output.push('<pre><code>' + escape(code.join('\n')) + '</code></pre>');
  return output.join('');
}
