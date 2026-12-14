export interface DelimitedTable {
  /** Encabezados en minúsculas, sin espacios a los lados ni BOM. */
  headers: string[];
  /** Cada fila como `encabezado → valor`, con su número de línea para los errores. */
  rows: { line: number; values: Record<string, string> }[];
}

/** Adivina el separador por la primera línea: tab (Google Merchant), `;` o `,`. */
export function detectDelimiter(text: string): string {
  const firstLine = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  const counts = ['\t', ';', ','].map((delimiter) => ({
    delimiter,
    count: firstLine.split(delimiter).length,
  }));
  counts.sort((a, b) => b.count - a.count);
  return counts[0]?.count && counts[0].count > 1 ? counts[0].delimiter : ',';
}

/**
 * CSV/TSV según RFC 4180: campos entre comillas pueden tener separadores, saltos de línea y
 * comillas dobladas (`""`). Sin dependencias: los feeds de afiliados son texto simple.
 */
export function parseDelimited(text: string, delimiter = detectDelimiter(text)): DelimitedTable {
  const records: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;
  const source = text.replace(/^\uFEFF/, '');

  const endRecord = () => {
    fields.push(field);
    if (fields.some((value) => value.trim() !== '')) records.push({ line: recordLine, fields });
    fields = [];
    field = '';
  };

  for (let i = 0; i < source.length; i++) {
    const char = source.charAt(i);
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (char === '\n') line++;
        field += char;
      }
      continue;
    }
    if (char === '"' && field === '') {
      inQuotes = true;
    } else if (char === delimiter) {
      fields.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      field += char;
    }
  }
  if (field !== '' || fields.length) endRecord();

  const [header, ...body] = records;
  if (!header) return { headers: [], rows: [] };
  const headers = header.fields.map((name) => name.trim().toLowerCase());
  return {
    headers,
    rows: body.map(({ line: rowLine, fields: values }) => ({
      line: rowLine,
      values: Object.fromEntries(headers.map((name, index) => [name, values[index]?.trim() ?? ''])),
    })),
  };
}
