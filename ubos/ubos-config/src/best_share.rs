// Copyright (C) 2026  SerpentX
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

//! `SerpentX`: the best share the miner ever found, kept across restarts.
//!
//! The record is the miner's, not a pool's: a share's difficulty comes
//! from its hash alone, and a pool slot changes hands. It sits under a key
//! of its own, as the lighting and pool 4 do, so stock firmware ignores
//! it. A new record gets rarer the longer the miner runs, so a year of
//! them is a few tens of writes. A factory reset clears it.

use portable_atomic::{AtomicU64, Ordering};

use crate::storage::Storage;

/// The storage key of the best share record, after the pool 4 key.
pub const BEST_SHARE_KEY: u8 = 0x45;

/// The size of an encoded record: the hash and the longest `u64` varint,
/// with room to spare.
const BEST_SHARE_BUFFER_SIZE: usize = 32;

/// The record: the difficulty of the best share, `0` for none.
#[derive(Clone, Copy, Debug, serde::Serialize, serde::Deserialize, postcard_schema::Schema)]
struct BestShare {
    difficulty: u64,
}

impl BestShare {
    /// The hash of the record's schema.
    const SCHEMA_HASH: [u8; 8] = postcard_schema::key::hash::fnv1a64::hash_ty_path::<Self>(
        "ubos_config::best_share::BestShare",
    );
}

static CURRENT: AtomicU64 = AtomicU64::new(0);

/// The stored best share's difficulty, `0` before the first.
#[must_use]
pub(crate) fn current() -> u64 {
    CURRENT.load(Ordering::Relaxed)
}

/// Put `difficulty` in force.
pub(crate) fn publish(difficulty: u64) {
    CURRENT.store(difficulty, Ordering::Relaxed);
}

/// Read the stored record, or `0` when it is missing or does not decode.
pub(crate) async fn load<S: Storage>(storage: &mut S) -> u64 {
    let mut buffer = [0u8; BEST_SHARE_BUFFER_SIZE];
    let Ok(Some(record)) = storage.load(BEST_SHARE_KEY, &mut buffer).await else {
        return 0;
    };
    match record.split_first_chunk::<8>() {
        Some((hash, payload)) if *hash == BestShare::SCHEMA_HASH => {
            postcard::from_bytes::<BestShare>(payload).map_or(0, |best| best.difficulty)
        }
        _ => 0,
    }
}

/// Write the record. Returns `false` when the store refused it.
pub(crate) async fn store<S: Storage>(difficulty: u64, storage: &mut S) -> bool {
    let mut buffer = [0u8; BEST_SHARE_BUFFER_SIZE];
    let record = BestShare { difficulty };
    let Ok(length) = crate::storage::encode_record(BestShare::SCHEMA_HASH, &record, &mut buffer)
    else {
        return false;
    };
    storage
        .store(BEST_SHARE_KEY, &buffer[..length])
        .await
        .is_ok()
}

#[cfg(test)]
#[path = "tests/best_share.rs"]
mod tests;
