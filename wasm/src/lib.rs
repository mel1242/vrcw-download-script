//! The part of the inventory search that looks at every item for each letter typed.
//! `matchRank()` in vrcwDownloader.user.js does the same where WebAssembly is not
//! allowed. Both must give the same ranks: tests/search-module.test.cjs compares them.
//!
//! JavaScript writes the texts of new items behind everything that is there and has
//! `add()` find out where each one ends. At least `PADDING` bytes have to follow.

#![no_std]

use core::arch::wasm32::{u8x16_bitmask, u8x16_eq, u8x16_splat, v128, v128_and};
use core::slice::{from_raw_parts, from_raw_parts_mut};

const PADDING: usize = 16;
const NO_MATCH: u8 = 255;
const SEARCH_TAGS: u32 = 1;
const SEARCH_IDS: u32 = 2;

/// Items with consecutive numbers. Where the fields of each item end follows, as an
/// `Ends` per item, then the text. An item that has changed is in a second batch
/// with the same number; the last one counts.
#[repr(C)]
pub struct Batch {
    first: u32,
    count: u32,
    /// Of the whole batch, in bytes: a multiple of 4.
    size: u32,
}

/// The title, the tags, the ID, and the aliases, counted from the start of the text.
/// Each field is followed by a 0. Tags and aliases are separated by 1.
type Ends = [u32; 4];

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

/// The first address that the module itself does not use.
#[unsafe(no_mangle)]
pub extern "C" fn start() -> usize {
    unsafe extern "C" {
        static __heap_base: u8;
    }
    (&raw const __heap_base).addr().next_multiple_of(PADDING)
}

/// Compares 16 places at once: the first and the last byte of the part have to fit
/// before the bytes between them are worth a look.
fn contains(text: &[u8], part: &[u8]) -> bool {
    let [first, .., last] = part else {
        return part.is_empty() || text.contains(&part[0]);
    };
    let Some(end) = text.len().checked_sub(part.len()) else {
        return false;
    };
    let (first, last) = (u8x16_splat(*first), u8x16_splat(*last));
    for at in (0..=end).step_by(PADDING) {
        // SAFETY: reads at most PADDING bytes behind the text; see above.
        let load = |offset: usize| unsafe { text.as_ptr().add(offset).cast::<v128>().read_unaligned() };
        let fits = v128_and(u8x16_eq(load(at), first), u8x16_eq(load(at + part.len() - 1), last));
        let mut places = u8x16_bitmask(fits);
        while places != 0 {
            let place = at + places.trailing_zeros() as usize;
            if place > end {
                return false;
            }
            if &text[place..place + part.len()] == part {
                return true;
            }
            places &= places - 1;
        }
    }
    false
}

/// Completes the batch at `at`, whose text is already in its place. Returns its size,
/// or 0 if the text does not have the right number of fields.
///
/// # Safety
/// `at` must be a multiple of 4, with room for the ends and `length` bytes of text.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn add(at: *mut Batch, first: u32, count: usize, length: usize) -> usize {
    // SAFETY: these are next to each other in the memory that the caller vouches for.
    let (ends, text) = unsafe {
        let ends = at.add(1).cast::<u32>();
        (from_raw_parts_mut(ends, count * 4), from_raw_parts(ends.add(count * 4).cast::<u8>(), length))
    };
    let mut found = 0;
    for (place, _) in text.iter().enumerate().filter(|&(_, &byte)| byte == 0) {
        let Some(end) = ends.get_mut(found) else { return 0 };
        *end = place as u32;
        found += 1;
    }
    if found != ends.len() {
        return 0;
    }
    let size = (size_of::<Batch>() + size_of_val(ends) + length).next_multiple_of(4);
    unsafe { at.write(Batch { first, count: count as u32, size: size as u32 }) };
    size
}

/// Writes the rank of each item to `ranks[number]`.
///
/// # Safety
/// The batches between `at` and `end`, the two texts, and `ranks` must be valid.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rank(
    mut at: *const Batch,
    end: *const Batch,
    query: *const u8,
    query_length: usize,
    tag: *const u8,
    tag_length: usize,
    options: u32,
    ranks: *mut u8,
) {
    let (query, tag) = unsafe { (from_raw_parts(query, query_length), from_raw_parts(tag, tag_length)) };
    while at < end {
        let batch = unsafe { &*at };
        let count = batch.count as usize;
        let (all_ends, ranks) = unsafe {
            (from_raw_parts(at.add(1).cast::<Ends>(), count), from_raw_parts_mut(ranks.add(batch.first as usize), count))
        };
        let text = all_ends.as_ptr_range().end.cast::<u8>();
        let mut start = 0;
        for (ends, rank) in all_ends.iter().zip(ranks) {
            let [title, tags, id, aliases] = ends.map(|end| {
                let field = unsafe { from_raw_parts(text.add(start), end as usize - start) };
                start = end as usize + 1;
                field
            });
            *rank = rank_of(title, tags, id, aliases, query, tag, options);
        }
        at = unsafe { at.byte_add(batch.size as usize) };
    }
}

fn rank_of(title: &[u8], tags: &[u8], id: &[u8], aliases: &[u8], query: &[u8], tag: &[u8], options: u32) -> u8 {
    if title == query || id == query || aliases.split(|&byte| byte == 1).any(|alias| alias == query) {
        0
    } else if title.starts_with(query) {
        1
    } else if contains(title, query) {
        2
    } else if options & SEARCH_TAGS != 0 && contains(tags, tag) {
        3
    } else if options & SEARCH_IDS != 0 && contains(id, query) {
        4
    } else {
        NO_MATCH
    }
}
