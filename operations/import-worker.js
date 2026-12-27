/* Parsing happens on-device in a worker, with no network submission. */
importScripts("vendor/xlsx.full.min.js");
self.onmessage = ({ data }) => {
  try {
    const bytes = new Uint8Array(data.buffer);
    let workbook;
    const csv = /\.csv$/i.test(data.name);
    if (csv) {
      let text;
      if (bytes[0] === 0xff && bytes[1] === 0xfe)
        text = new TextDecoder("utf-16le").decode(bytes);
      else if (bytes[0] === 0xfe && bytes[1] === 0xff)
        text = new TextDecoder("utf-16be").decode(bytes);
      else {
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch (_) {
          text = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
        }
      }
      workbook = XLSX.read(text, {
        type: "string",
        raw: true,
        sheetRows: 10002,
      });
    } else {
      workbook = XLSX.read(bytes, {
        type: "array",
        cellNF: true,
        cellFormula: false,
        sheetRows: 10002,
      });
    }
    if (workbook.SheetNames.length > 10)
      throw Error("单个文件最多支持10个工作表，请拆分导出文件");
    const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
    const sheets = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      if (!sheet["!ref"]) return { name, rows: [] };
      const range = XLSX.utils.decode_range(sheet["!fullref"] || sheet["!ref"]);
      if (range.e.r - range.s.r > 10000 || range.e.c - range.s.c >= 80)
        throw Error("工作表 " + name + " 超过10001行或80列，请拆分");
      const rows = [];
      for (let r = range.s.r; r <= range.e.r; r++) {
        const cells = [];
        for (let c = range.s.c; c <= range.e.c; c++) {
          const cell = sheet[XLSX.utils.encode_cell({ r, c })];
          let value = cell?.v ?? "";
          if (cell?.t === "n" && cell.z && XLSX.SSF.is_date(cell.z)) {
            const d = XLSX.SSF.parse_date_code(value, { date1904 });
            if (d) {
              const pad = (n) => String(n).padStart(2, "0");
              value =
                `${d.y}-${pad(d.m)}-${pad(d.d)}` +
                (d.H || d.M || d.S || /[hHsS]/.test(cell.z)
                  ? ` ${pad(d.H)}:${pad(d.M)}`
                  : "");
            }
          } else if (cell?.t === "n" && cell.z && cell.z.includes("%"))
            value = String(value * 100) + "%";
          else if (typeof value === "string" && value.length > 4000)
            throw Error("单元格内容过长，请导入运营数据表");
          cells.push(value);
        }
        if (cells.some((v) => String(v).trim() !== "")) rows.push(cells);
      }
      return { name, rows };
    });
    self.postMessage({ sheets });
  } catch (err) {
    self.postMessage({ error: err.message || "文件解析失败" });
  }
};
