use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use lopdf::{Document, Object, ObjectId};
use std::collections::{BTreeMap, HashSet};

fn decode_pdf(pdf_base64: &str) -> Result<Document, String> {
    let bytes = B64
        .decode(pdf_base64.trim())
        .map_err(|e| format!("Invalid base64 PDF input: {e}"))?;
    Document::load_mem(&bytes).map_err(|e| format!("Failed to parse PDF: {e}"))
}

fn encode_pdf(doc: &mut Document) -> Result<String, String> {
    let mut out = Vec::new();
    doc.save_to(&mut out)
        .map_err(|e| format!("Failed to write PDF: {e}"))?;
    Ok(B64.encode(&out))
}

#[tauri::command]
fn get_pdf_page_count(pdf_base64: String) -> Result<usize, String> {
    let doc = decode_pdf(&pdf_base64)?;
    Ok(doc.get_pages().len())
}

#[tauri::command]
fn extract_pdf_pages(pdf_base64: String, pages: Vec<u32>) -> Result<String, String> {
    if pages.is_empty() {
        return Err("Select at least one page to extract.".into());
    }
    let mut doc = decode_pdf(&pdf_base64)?;
    let all_pages: BTreeMap<u32, ObjectId> = doc.get_pages();
    let keep: HashSet<u32> = pages.into_iter().collect();
    let to_delete: Vec<u32> = all_pages
        .keys()
        .copied()
        .filter(|p| !keep.contains(p))
        .collect();
    if to_delete.len() == all_pages.len() {
        return Err("None of the requested page numbers exist in this PDF.".into());
    }
    doc.delete_pages(&to_delete);
    doc.prune_objects();
    encode_pdf(&mut doc)
}

#[tauri::command]
fn merge_pdfs(pdfs_base64: Vec<String>) -> Result<String, String> {
    if pdfs_base64.len() < 2 {
        return Err("Provide at least 2 PDFs to merge.".into());
    }
    let mut max_id = 1;
    let mut documents_pages: BTreeMap<ObjectId, Object> = BTreeMap::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();

    for b64 in pdfs_base64 {
        let mut doc = decode_pdf(&b64)?;
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id + 1;
        for (_, page_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(page_id) {
                documents_pages.insert(page_id, obj.clone());
            }
        }
        documents_objects.extend(doc.objects);
    }

    let mut merged = Document::with_version("1.5");
    let pages_id = merged.new_object_id();
    let mut page_refs: Vec<Object> = Vec::new();

    for (object_id, object) in documents_objects {
        if !documents_pages.contains_key(&object_id) {
            merged.objects.insert(object_id, object);
        }
    }

    for (page_id, object) in documents_pages {
        if let Ok(mut dict) = object.as_dict().cloned() {
            dict.set("Parent", pages_id);
            merged.objects.insert(page_id, Object::Dictionary(dict));
            page_refs.push(Object::Reference(page_id));
        }
    }

    let mut pages_dict = lopdf::Dictionary::new();
    pages_dict.set("Type", "Pages");
    pages_dict.set("Count", page_refs.len() as i64);
    pages_dict.set("Kids", page_refs);
    merged.objects.insert(pages_id, Object::Dictionary(pages_dict));

    let catalog_id = merged.add_object(lopdf::dictionary! {
        "Type" => "Catalog",
        "Pages" => pages_id,
    });
    merged.trailer.set("Root", catalog_id);
    merged.max_id = merged.objects.keys().map(|id| id.0).max().unwrap_or(1);
    merged.renumber_objects();
    encode_pdf(&mut merged)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_pdf_page_count,
            merge_pdfs,
            extract_pdf_pages
        ])
        .run(tauri::generate_context!())
        .expect("error while running LocalPack");
}
