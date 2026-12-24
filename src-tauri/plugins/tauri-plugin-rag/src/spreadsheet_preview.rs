//! Keep cell boundaries intact. The string used for retrieval loses embedded
//! tabs, line breaks and sheet names that resemble ordinary cell values.
use calamine::{open_workbook_auto, DataType, Reader, Sheets};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize)]
pub struct Sheet {
    name: String,
    start: (u32, u32),
    rows: Vec<Vec<String>>,
}

const MAX_CELLS: usize = 100_000;
const LIMIT: &str = "Workbook exceeds preview limits";

pub fn read(path: &Path) -> Result<Vec<Sheet>, String> {
    let mut book = open_workbook_auto(path).map_err(|e| e.to_string())?;
    let mut sheets = Vec::new();
    let mut remaining = MAX_CELLS;
    let mut text_budget = 5 * 1024 * 1024usize;
    for name in book.sheet_names() {
        if sheets.len() >= 256 {
            return Err(LIMIT.into());
        }
        let mut cells = Vec::new();
        // Allocate the visible rectangle only after checking the bounds.
        // In XLSX, two distant cells can span billions of empty positions.
        if let Sheets::Xlsx(xlsx) = &mut book {
            let mut reader = xlsx
                .worksheet_cells_reader(&name)
                .map_err(|e| e.to_string())?;
            while let Some(cell) = reader.next_cell().map_err(|e| e.to_string())? {
                let value = DataType::from(cell.get_value().clone());
                if !value.is_empty() {
                    let text = value.to_string();
                    text_budget = text_budget.checked_sub(text.len()).ok_or(LIMIT)?;
                    if cells.len() >= remaining {
                        return Err(LIMIT.into());
                    }
                    cells.push((cell.get_position(), text));
                }
            }
        } else {
            let range = book.worksheet_range(&name).map_err(|e| e.to_string())?;
            if range.width().saturating_mul(range.height()) > remaining {
                return Err(LIMIT.into());
            }
            let (r, c) = range.start().unwrap_or_default();
            for (row, col, value) in range.used_cells() {
                let text = value.to_string();
                text_budget = text_budget.checked_sub(text.len()).ok_or(LIMIT)?;
                cells.push(((r + row as u32, c + col as u32), text));
            }
        }
        let mut start = (u32::MAX, u32::MAX);
        let mut end = (0, 0);
        for &((row, col), _) in &cells {
            start = (start.0.min(row), start.1.min(col));
            end = (end.0.max(row), end.1.max(col));
        }
        let mut rows = vec![];
        if !cells.is_empty() {
            let height = (end.0 - start.0) as usize + 1;
            let width = (end.1 - start.1) as usize + 1;
            remaining = remaining
                .checked_sub(width.saturating_mul(height))
                .ok_or(LIMIT)?;
            if width > 512 {
                return Err(LIMIT.into());
            }
            rows = vec![vec![String::new(); width]; height];
            for ((row, col), text) in cells {
                rows[(row - start.0) as usize][(col - start.1) as usize] = text;
            }
        } else {
            start = (0, 0);
        }
        sheets.push(Sheet { name, start, rows });
    }
    Ok(sheets)
}
