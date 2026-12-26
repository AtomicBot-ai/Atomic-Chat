//! Read-only desktop previews. Archive member names never become disk paths.
use super::helpers::resolve_path;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{fs::File, io::Read, path::Path};
use tauri_plugin_rag::spreadsheet_preview;
use zip::ZipArchive;

const MIB: u64 = 1024 * 1024;
const MAX_ENTRIES: usize = 4096;

#[derive(Serialize, Default)]
pub struct Package {
    entries: Vec<(String, u64)>,
    parts: Vec<(String, String)>,
    sheets: Vec<spreadsheet_preview::Sheet>,
}

#[tauri::command]
pub async fn preview_package<R: tauri::Runtime>(
    app_handle: tauri::AppHandle<R>,
    path: String,
) -> Result<Package, String> {
    let path = resolve_path(app_handle, &path);
    tauri::async_runtime::spawn_blocking(move || read_package(&path).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

type ResultBox<T> = Result<T, Box<dyn std::error::Error>>;

fn read_package(path: &Path) -> ResultBox<Package> {
    let file = File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > 128 * MIB {
        return Err("File outside preview limits".into());
    }
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    let mut package = Package::default();
    match ext.as_str() {
        "tar" => package.entries = tar_entries(file)?,
        "gz" | "tgz" => package.entries = tar_entries(flate2::read::GzDecoder::new(file))?,
        "xls" | "xlsx" | "ods" => {
            if ext != "xls" {
                let mut zip = ZipArchive::new(file)?;
                if zip.len() > MAX_ENTRIES {
                    return Err("Too many entries".into());
                }
                let mut budget = 32 * MIB;
                for i in 0..zip.len() {
                    budget = budget
                        .checked_sub(zip.by_index_raw(i)?.size())
                        .ok_or("Workbook too large")?;
                }
            } else if meta.len() > 16 * MIB {
                return Err("Workbook too large".into());
            }
            package.sheets = spreadsheet_preview::read(path)?;
        }
        "zip" | "docx" | "pptx" | "epub" => {
            package = zip_contents(ZipArchive::new(file)?, &ext)?;
        }
        _ => return Err("Unsupported package".into()),
    }
    // Leave room for IPC framing on WebView2.
    if serde_json::to_vec(&package)?.len() > 7 * MIB as usize {
        return Err("Preview exceeds IPC limit".into());
    }
    Ok(package)
}

fn tar_entries(reader: impl Read) -> ResultBox<Vec<(String, u64)>> {
    let mut tar = tar::Archive::new(reader.take(128 * MIB));
    let mut result = vec![];
    for item in tar.entries()? {
        let item = item?;
        if result.len() >= MAX_ENTRIES {
            return Err("Too many entries".into());
        }
        result.push((item.path()?.to_string_lossy().into_owned(), item.size()));
    }
    Ok(result)
}

fn zip_contents<R: Read + std::io::Seek>(mut zip: ZipArchive<R>, ext: &str) -> ResultBox<Package> {
    if zip.len() > MAX_ENTRIES {
        return Err("Too many entries".into());
    }
    let mut result = Package::default();
    let mut budget = 5 * MIB;
    let mut image_budget = 3 * MIB;
    for i in 0..zip.len() {
        let item = zip.by_index_raw(i)?;
        let name = item.name().to_owned();
        if ext == "zip" {
            result.entries.push((name, item.size()));
            continue;
        }
        let lower = name.to_ascii_lowercase();
        let kind = lower.rsplit('.').next().unwrap_or_default();
        let image = matches!(kind, "png" | "jpg" | "jpeg" | "gif" | "webp");
        let wanted = match ext {
            "docx" => {
                matches!(
                    lower.as_str(),
                    "word/document.xml" | "word/_rels/document.xml.rels"
                ) || (image && lower.starts_with("word/media/"))
            }
            "pptx" => {
                matches!(
                    lower.as_str(),
                    "ppt/presentation.xml" | "ppt/_rels/presentation.xml.rels"
                ) || (lower.starts_with("ppt/slides/") && matches!(kind, "xml" | "rels"))
                    || (image && lower.starts_with("ppt/media/"))
            }
            "epub" => {
                image
                    || matches!(kind, "opf" | "xhtml" | "html" | "htm")
                    || lower == "meta-inf/container.xml"
            }
            _ => false,
        };
        if !wanted || item.is_dir() {
            continue;
        }
        // Preserve the text of image-heavy documents even when the artwork
        // does not fit in the IPC response.
        if image && item.size() > image_budget {
            continue;
        }
        drop(item);
        let mut bytes = vec![];
        zip.by_index(i)?.take(budget + 1).read_to_end(&mut bytes)?;
        budget = budget
            .checked_sub(bytes.len() as u64)
            .ok_or("Document too large")?;
        let value = if image {
            image_budget = image_budget
                .checked_sub(bytes.len() as u64)
                .ok_or("Image too large")?;
            let mime = if kind == "jpg" { "jpeg" } else { kind };
            format!("data:image/{mime};base64,{}", STANDARD.encode(bytes))
        } else {
            String::from_utf8(bytes)?
        };
        result.parts.push((name, value));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};

    #[test]
    fn lists_archives_but_reads_only_document_parts() {
        let mut writer = zip::ZipWriter::new(Cursor::new(vec![]));
        for name in [
            "word/document.xml",
            "word/media/photo.jpg",
            "../secret",
            "word/vbaProject.bin",
        ] {
            writer
                .start_file(name, zip::write::FileOptions::default())
                .unwrap();
            writer.write_all(b"test").unwrap();
        }
        let data = writer.finish().unwrap();
        let archive = || ZipArchive::new(data.clone()).unwrap();
        assert_eq!(zip_contents(archive(), "zip").unwrap().entries.len(), 4);
        let doc = zip_contents(archive(), "docx").unwrap();
        assert_eq!(doc.parts.len(), 2);
        assert_eq!(doc.parts[1].1, "data:image/jpeg;base64,dGVzdA==");
    }

    #[test]
    fn reads_xlsx_coordinates_and_embedded_newlines() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("report.xlsx");
        let mut writer = zip::ZipWriter::new(File::create(&path).unwrap());
        for (name, content) in [
            (
                "xl/workbook.xml",
                r#"<workbook xmlns:r="r"><sheets><sheet name="Totals" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>"#,
            ),
            (
                "xl/worksheets/sheet1.xml",
                r#"<worksheet><sheetData><row r="3"><c r="B3" t="inlineStr"><is><t>Q1&#10;Q2</t></is></c><c r="D3"><v>24</v></c></row></sheetData></worksheet>"#,
            ),
        ] {
            writer
                .start_file(name, zip::write::FileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
        let package = read_package(&path).unwrap();
        let data = serde_json::to_value(package.sheets).unwrap();
        assert_eq!(data[0]["name"], "Totals");
        assert_eq!(data[0]["start"], serde_json::json!([2, 1]));
        assert_eq!(data[0]["rows"][0], serde_json::json!(["Q1\nQ2", "", "24"]));
    }

    #[test]
    fn lists_tar_without_unpacking() {
        let mut writer = tar::Builder::new(vec![]);
        let mut header = tar::Header::new_gnu();
        header.set_size(4);
        header.set_cksum();
        writer
            .append_data(&mut header, "docs/title", &b"test"[..])
            .unwrap();
        let bytes = writer.into_inner().unwrap();
        assert_eq!(
            tar_entries(&bytes[..]).unwrap(),
            vec![("docs/title".into(), 4)]
        );
    }

    #[test]
    fn limits_expanded_document_bytes() {
        let mut writer = zip::ZipWriter::new(Cursor::new(vec![]));
        writer
            .start_file("word/document.xml", zip::write::FileOptions::default())
            .unwrap();
        writer.write_all(&vec![0; (5 * MIB + 1) as usize]).unwrap();
        let zip = ZipArchive::new(writer.finish().unwrap()).unwrap();
        assert!(zip_contents(zip, "docx").is_err());
    }
}
