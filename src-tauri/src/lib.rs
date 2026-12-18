use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use lopdf::{Dictionary, Document, Object, ObjectId};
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

fn resolve_inherited_page_attrs(doc: &Document, page_dict: &mut Dictionary) {
    const INHERITABLE: [&[u8]; 4] = [b"MediaBox", b"CropBox", b"Resources", b"Rotate"];
    let mut cur_parent = page_dict
        .get(b"Parent")
        .ok()
        .and_then(|obj| obj.as_reference().ok());
    let mut depth = 0;

    while let Some(parent_id) = cur_parent {
        if depth >= 32 {
            break;
        }
        depth += 1;
        let Ok(parent_dict) = doc.get_dictionary(parent_id) else {
            break;
        };
        for key in INHERITABLE {
            if !page_dict.has(key) {
                if let Ok(val) = parent_dict.get(key) {
                    page_dict.set(key, val.clone());
                }
            }
        }
        cur_parent = parent_dict
            .get(b"Parent")
            .ok()
            .and_then(|obj| obj.as_reference().ok());
    }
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
    let mut max_id: u32 = 1;
    let mut ordered_pages: Vec<(ObjectId, Dictionary)> = Vec::new();
    let mut page_id_set: HashSet<ObjectId> = HashSet::new();
    let mut documents_objects: BTreeMap<ObjectId, Object> = BTreeMap::new();

    for b64 in pdfs_base64 {
        let mut doc = decode_pdf(&b64)?;
        doc.renumber_objects_with(max_id);
        max_id = doc.max_id.max(max_id) + 1;

        for (_, page_id) in doc.get_pages() {
            if let Ok(obj) = doc.get_object(page_id) {
                if let Ok(mut dict) = obj.as_dict().cloned() {
                    resolve_inherited_page_attrs(&doc, &mut dict);
                    page_id_set.insert(page_id);
                    ordered_pages.push((page_id, dict));
                }
            }
        }
        documents_objects.extend(doc.objects);
    }

    if ordered_pages.is_empty() {
        return Err("No valid pages found in the provided PDFs.".into());
    }

    let mut merged = Document::with_version("1.5");
    for (object_id, object) in documents_objects {
        if !page_id_set.contains(&object_id) {
            merged.objects.insert(object_id, object);
        }
    }
    merged.max_id = merged.objects.keys().map(|id| id.0).max().unwrap_or(0);

    let pages_id = merged.new_object_id();
    let mut page_refs: Vec<Object> = Vec::with_capacity(ordered_pages.len());

    for (page_id, mut dict) in ordered_pages {
        dict.set("Parent", Object::Reference(pages_id));
        merged.objects.insert(page_id, Object::Dictionary(dict));
        page_refs.push(Object::Reference(page_id));
    }

    let mut pages_dict = Dictionary::new();
    pages_dict.set("Type", Object::Name(b"Pages".to_vec()));
    pages_dict.set("Count", Object::Integer(page_refs.len() as i64));
    pages_dict.set("Kids", Object::Array(page_refs));
    merged
        .objects
        .insert(pages_id, Object::Dictionary(pages_dict));

    let mut catalog_dict = Dictionary::new();
    catalog_dict.set("Type", Object::Name(b"Catalog".to_vec()));
    catalog_dict.set("Pages", Object::Reference(pages_id));
    let catalog_id = merged.add_object(Object::Dictionary(catalog_dict));

    merged.trailer.set("Root", Object::Reference(catalog_id));
    merged.prune_objects();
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

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::content::{Content, Operation};
    use lopdf::Stream;

    fn make_test_pdf(num_pages: usize) -> String {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::with_capacity(num_pages);

        for _ in 0..num_pages {
            let content = Content {
                operations: vec![Operation::new("BT", vec![]), Operation::new("ET", vec![])],
            };
            let stream_id = doc.add_object(Stream::new(Dictionary::new(), content.encode().unwrap()));
            let mut page_dict = Dictionary::new();
            page_dict.set("Type", Object::Name(b"Page".to_vec()));
            page_dict.set("Parent", Object::Reference(pages_id));
            page_dict.set(
                "MediaBox",
                Object::Array(vec![
                    Object::Integer(0),
                    Object::Integer(0),
                    Object::Integer(612),
                    Object::Integer(792),
                ]),
            );
            page_dict.set("Contents", Object::Reference(stream_id));
            let page_id = doc.add_object(Object::Dictionary(page_dict));
            kids.push(Object::Reference(page_id));
        }

        let mut pages_dict = Dictionary::new();
        pages_dict.set("Type", Object::Name(b"Pages".to_vec()));
        pages_dict.set("Count", Object::Integer(kids.len() as i64));
        pages_dict.set("Kids", Object::Array(kids));
        doc.objects.insert(pages_id, Object::Dictionary(pages_dict));

        let mut catalog_dict = Dictionary::new();
        catalog_dict.set("Type", Object::Name(b"Catalog".to_vec()));
        catalog_dict.set("Pages", Object::Reference(pages_id));
        let catalog_id = doc.add_object(Object::Dictionary(catalog_dict));
        doc.trailer.set("Root", Object::Reference(catalog_id));

        encode_pdf(&mut doc).unwrap()
    }

    #[test]
    fn test_merge_and_extract_roundtrip() {
        let pdf_a = make_test_pdf(2);
        let pdf_b = make_test_pdf(3);

        assert_eq!(get_pdf_page_count(pdf_a.clone()).unwrap(), 2);
        assert_eq!(get_pdf_page_count(pdf_b.clone()).unwrap(), 3);

        let merged = merge_pdfs(vec![pdf_a, pdf_b]).unwrap();
        assert_eq!(get_pdf_page_count(merged.clone()).unwrap(), 5);

        let extracted = extract_pdf_pages(merged, vec![1, 3, 5]).unwrap();
        assert_eq!(get_pdf_page_count(extracted).unwrap(), 3);
    }

    #[test]
    fn test_invalid_inputs_return_errors() {
        let pdf_a = make_test_pdf(1);
        assert!(merge_pdfs(vec![pdf_a.clone()]).is_err());
        assert!(extract_pdf_pages(pdf_a.clone(), vec![]).is_err());
        assert!(extract_pdf_pages(pdf_a, vec![99]).is_err());
        assert!(get_pdf_page_count("not-valid-base64!!!".into()).is_err());
    }
}
