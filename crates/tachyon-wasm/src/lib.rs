pub mod build;
pub mod category;
pub mod format;
pub mod memo;
pub mod scan;
pub mod search;
pub mod stage;
pub mod text;
pub mod world;

use format::{AlignedBuf, Shard, NONE, UNIT};
use search::Query;
use serde::Serialize;
use std::cell::RefCell;

thread_local! {
    static STAGING: RefCell<Option<AlignedBuf>> = const { RefCell::new(None) };
    static SHARD: RefCell<Option<Shard>> = const { RefCell::new(None) };
    static LAST_OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    unsafe {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

#[no_mangle]
pub extern "C" fn last_out_ptr() -> *const u8 {
    LAST_OUT.with(|o| o.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn last_out_len() -> usize {
    LAST_OUT.with(|o| o.borrow().len())
}

/// Allocate an 8-byte-aligned staging buffer directly in WASM memory so the host
/// can stream the `.idx` file in-place without an intermediate copy.
#[no_mangle]
pub extern "C" fn begin_shard(byte_len: usize) -> *mut u8 {
    SHARD.with(|s| *s.borrow_mut() = None);
    let mut buf = AlignedBuf::new_zeroed(byte_len);
    let ptr = buf.as_mut_ptr();
    STAGING.with(|st| *st.borrow_mut() = Some(buf));
    ptr
}

#[no_mangle]
pub extern "C" fn finish_shard() -> i32 {
    let Some(buf) = STAGING.with(|st| st.borrow_mut().take()) else {
        LAST_OUT.with(|o| *o.borrow_mut() = b"begin_shard was not called".to_vec());
        return -1;
    };
    match Shard::from_aligned_buf(buf) {
        Ok(shard) => {
            let meta_json = serde_json::to_vec(&shard.meta).unwrap_or_default();
            SHARD.with(|s| *s.borrow_mut() = Some(shard));
            LAST_OUT.with(|o| *o.borrow_mut() = meta_json);
            0
        }
        Err(e) => {
            LAST_OUT.with(|o| *o.borrow_mut() = e.into_bytes());
            -1
        }
    }
}

#[derive(Serialize)]
struct SearchResult {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    housenumber: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    city: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    district: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    osm_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    osm_value: Option<String>,
    lat: f64,
    lng: f64,
    score: f32,
}

#[no_mangle]
pub extern "C" fn search_json(
    q_ptr: *const u8,
    q_len: usize,
    lng: f64,
    lat: f64,
    has_bias: i32,
    limit: usize,
) -> i32 {
    let q_bytes = unsafe { std::slice::from_raw_parts(q_ptr, q_len) };
    let q = match std::str::from_utf8(q_bytes) {
        Ok(s) => s.to_string(),
        Err(e) => {
            LAST_OUT.with(|o| *o.borrow_mut() = e.to_string().into_bytes());
            return -2;
        }
    };
    SHARD.with(|cell| {
        let borrow = cell.borrow();
        let Some(shard) = borrow.as_ref() else {
            LAST_OUT.with(|o| *o.borrow_mut() = b"no shard loaded".to_vec());
            return -1;
        };
        let query = Query {
            q,
            lon: if has_bias != 0 { Some(lng) } else { None },
            lat: if has_bias != 0 { Some(lat) } else { None },
            limit: if limit == 0 { 8 } else { limit.min(20) },
            bbox: None,
            typos: true,
            zoom: if has_bias != 0 { Some(12.0) } else { None },
        };
        let hits = search::search(shard, 0, &query);
        let strs = shard.strs();
        let mut buf = String::new();
        let mut get_opt = |id: u32| -> Option<String> {
            if id == NONE {
                None
            } else {
                Some(strs.get(id, &mut buf).to_string())
            }
        };
        let mut results = Vec::with_capacity(hits.len());
        for h in hits {
            let e = shard.ent(h.ent);
            let name = get_opt(e.name).unwrap_or_default();
            let adm = shard.adm(e.adm);
            let cls = shard.class(e.class);
            let housenumber = if h.num != NONE {
                shard.num(&e, h.num).map(|(n, _, _)| n)
            } else {
                None
            };
            let city = get_opt(adm.city);
            let district = get_opt(adm.district);
            let state = get_opt(adm.state);
            let osm_key = get_opt(cls.key);
            let osm_value = get_opt(cls.value);
            results.push(SearchResult {
                name,
                housenumber,
                city,
                district,
                state,
                osm_key,
                osm_value,
                lat: h.y as f64 / UNIT,
                lng: h.x as f64 / UNIT,
                score: h.score,
            });
        }
        let json = serde_json::to_vec(&results).unwrap_or_default();
        LAST_OUT.with(|o| *o.borrow_mut() = json);
        0
    })
}
