// /api/sheets-sync.js — versão FINAL robusta

export const config = { maxDuration: 30 };

const SHEET_ID = '1AFY4M75vhZpvN6oEs-t1XyOHDxqJcyqlJGybpP_SaeU';

// ═══════════════════════════════════
// CSV PARSER
// ═══════════════════════════════════
function parseCSV(text) {
  const rows = [];
  let i = 0;

  while (i < text.length) {
    const row = [];

    while (i < text.length) {
      let cell = '';

      if (text[i] === '"') {
        i++;
        while (i < text.length) {
          if (text[i] === '"') {
            if (text[i + 1] === '"') {
              cell += '"';
              i += 2;
            } else {
              i++;
              break;
            }
          } else {
            cell += text[i++];
          }
        }
      } else {
        while (
          i < text.length &&
          text[i] !== ',' &&
          text[i] !== '\n' &&
          text[i] !== '\r'
        ) {
          cell += text[i++];
        }
      }

      row.push(cell.trim());

      if (text[i] === ',') {
        i++;
        continue;
      }

      if (text[i] === '\r') i++;
      if (text[i] === '\n') i++;
      break;
    }

    if (row.length) rows.push(row);
  }

  return rows;
}

// ═══════════════════════════════════
// FETCH
// ═══════════════════════════════════
async function fetchSheet(name) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(name)}&_t=${Date.now()}`;
  const res = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });

  if (!res.ok) return null;

  return parseCSV(await res.text());
}

async function trySheets(names) {
  for (const name of names) {
    const rows = await fetchSheet(name);
    if (rows && rows.length > 2) return { rows, name };
  }
  return { rows: null, name: null };
}

// ═══════════════════════════════════
// HELPERS
// ═══════════════════════════════════
function num(v) {
  if (!v || v === '' || v === '-' || String(v).startsWith('#')) return 0;

  let s = String(v).replace(/R\$\s*/g, '').trim();

  if (s.includes('.') && s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }

  const n = parseFloat(s.replace(/[^\d.-]/g, ''));
  return isNaN(n) ? 0 : n;
}

function safeNum(v) {
  const n = num(v);
  return isNaN(n) ? 0 : Math.round(n);
}

function toDate(v) {
  if (!v) return null;

  const parts = String(v).split('/');
  if (parts.length === 3) {
    return new Date(parts[2], parts[0] - 1, parts[1]);
  }

  const d = new Date(v);
  return isNaN(d) ? null : d;
}

function isSameMonth(date) {
  const now = new Date();
  return date &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
}

// ═══════════════════════════════════
// DETECTA COLUNAS EM QUALQUER LINHA
// ═══════════════════════════════════
function detectColumns(rows, limit = 20) {
  let map = {};

  for (let i = 0; i < Math.min(rows.length, limit); i++) {
    const row = rows[i].map(c => (c || '').toLowerCase());

    row.forEach((c, idx) => {
      if (c.includes('data')) map.date = idx;

      if (c.includes('real') && c.includes('aum')) map.aum = idx;
      if (c.includes('real') && (c.includes('quantidade') || c.includes('qtd'))) map.clientes = idx;

      if (c.includes('aplic')) map.apl = idx;
      if (c.includes('sess')) map.ses = idx;
      if (c.includes('lm') || c.includes('lead')) map.lm = idx;
      if (c.includes('mgm') || c.includes('indic') || c.includes('consult')) map.mgm = idx;
    });
  }

  return map;
}

// ═══════════════════════════════════
// HANDLER
// ═══════════════════════════════════
export default async function handler(req, res) {

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  try {
    const result = {
      vendas: {},
      leads: {},
      capacity: {},
      debug: { timestamp: new Date() },
      lastUpdated: new Date().toISOString()
    };

    // ═══ VENDAS ═══
    const v = await trySheets(['Acompanhamento de Vendas']);
    result.debug.vendasSheet = v.name;

    if (v.rows) {
      const cols = detectColumns(v.rows);
      result.debug.vendasCols = cols;

      if (cols.date === undefined) {
        throw new Error("Coluna DATA não encontrada em vendas");
      }

      for (let i = 0; i < v.rows.length; i++) {
        const row = v.rows[i];
        const date = toDate(row[cols.date]);

        if (!isSameMonth(date)) continue;

        const day = date.getDate();

        result.vendas[day] = {
          aum: safeNum(row[cols.aum]),
          clientes: safeNum(row[cols.clientes])
        };
      }
    }

    // ═══ LEADS ═══
    const l = await trySheets(['Visão de Leads']);
    result.debug.leadsSheet = l.name;

    if (l.rows) {
      const cols = detectColumns(l.rows);
      result.debug.leadsCols = cols;

      if (cols.date === undefined) {
        throw new Error("Coluna DATA não encontrada em leads");
      }

      for (let i = 0; i < l.rows.length; i++) {
        const row = l.rows[i];
        const date = toDate(row[cols.date]);

        if (!isSameMonth(date)) continue;

        const day = date.getDate();

        result.leads[day] = {
          aplicacao: safeNum(row[cols.apl]),
          sessao: safeNum(row[cols.ses]),
          leadmagnet: safeNum(row[cols.lm]),
          mgm: safeNum(row[cols.mgm])
        };
      }
    }

    // ═══ CAPACITY ═══
    const c = await trySheets(['Capacity Closers']);
    result.debug.capacitySheet = c.name;

    if (c.rows && c.rows.length > 6) {
      const dates = c.rows[1];

      for (let col = 1; col < dates.length; col++) {
        const date = toDate(dates[col]);
        if (!date) continue;

        const key = date.toISOString().split('T')[0];

        result.capacity[key] = {
          capTotal: num(c.rows[2]?.[col]),
          capNovos: num(c.rows[3]?.[col]),
          capFup: num(c.rows[4]?.[col]),
          reuFup: num(c.rows[5]?.[col]),
          reuNovos: num(c.rows[6]?.[col])
        };
      }
    }

    // ═══ VALIDAÇÃO FINAL ═══
    const hasData =
      Object.keys(result.vendas).length ||
      Object.keys(result.leads).length;

    if (!hasData) {
      return res.status(400).json({
        success: false,
        error: "Nenhum dado encontrado",
        debug: result.debug
      });
    }

    return res.status(200).json({
      success: true,
      ...result
    });

  } catch (err) {
    return res.status(500).json({
      error: err.message,
      stack: err.stack
    });
  }
}