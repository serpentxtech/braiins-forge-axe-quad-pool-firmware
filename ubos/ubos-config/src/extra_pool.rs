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

//! `SerpentX`: pool 4, under a storage key of its own.
//!
//! The stock record holds at most three pools, and stock firmware resets
//! the whole config when it meets a longer list. Pool 4 is therefore a
//! record of its own, as the lighting and the error guard are: stock
//! firmware never reads this key, so going back to it keeps pools 1 to 3
//! and drops pool 4. The fourth session seat is the one a dev-fee build
//! gives the fee pool; a build with the fee off runs pool 4 there.

use core::cell::RefCell;

use embassy_sync::blocking_mutex::Mutex;
use embassy_sync::blocking_mutex::raw::CriticalSectionRawMutex;
use ubos_logging::warn;

use crate::pool::{FEE_SLOTS, MAX_POOLS, PoolEntry};
use crate::storage::{LoadError, Storage};

/// The storage key of the pool 4 record, after the error guard's two.
pub const EXTRA_POOL_KEY: u8 = 0x44;

/// Session seats pool 4 takes: one when the fee is off, none when the fee
/// pool already holds the seat.
pub const EXTRA_POOL_SLOTS: usize = if FEE_SLOTS == 0 { 1 } else { 0 };

/// Whether this build runs pool 4 at all.
pub const RUNS_EXTRA_POOL: bool = EXTRA_POOL_SLOTS == 1;

/// The session slot pool 4 runs in, after the stock three.
pub const EXTRA_POOL_SLOT: usize = MAX_POOLS;

/// The size of an encoded record: the hash, the option tag and the
/// largest entry, with room to spare.
pub(crate) const EXTRA_POOL_BUFFER_SIZE: usize = 448;

/// Pool 4, or none.
#[derive(
    Clone, Debug, Default, PartialEq, serde::Serialize, serde::Deserialize, postcard_schema::Schema,
)]
#[cfg_attr(feature = "defmt", derive(defmt::Format))]
pub struct ExtraPool {
    /// The entry, or `None` when only pools 1 to 3 are set.
    pub entry: Option<PoolEntry>,
}

impl ExtraPool {
    /// The hash of the record's schema.
    pub const SCHEMA_HASH: [u8; 8] = postcard_schema::key::hash::fnv1a64::hash_ty_path::<Self>(
        "ubos_config::extra_pool::ExtraPool",
    );

    /// Refuse an entry the stock list would refuse, naming pool 4.
    ///
    /// # Errors
    ///
    /// The first failing rule.
    pub fn validate(&self) -> Result<(), &'static str> {
        match &self.entry {
            Some(entry) => entry.validate(EXTRA_POOL_SLOT),
            None => Ok(()),
        }
    }

    /// Encode behind the schema hash and return the length.
    ///
    /// # Errors
    ///
    /// Fails when `buffer` is too small.
    pub fn encode(&self, buffer: &mut [u8]) -> Result<usize, postcard::Error> {
        crate::storage::encode_record(Self::SCHEMA_HASH, self, buffer)
    }

    /// Decode a record that `encode` wrote. A record that fails
    /// `validate` is refused as corrupt.
    ///
    /// # Errors
    ///
    /// A record of another schema, or one that does not decode.
    pub fn decode<E>(record: &[u8]) -> Result<Self, LoadError<E>> {
        const HASH_LEN: usize = 8;
        let Some((hash, payload)) = record.split_first_chunk::<HASH_LEN>() else {
            return Err(LoadError::Corrupt);
        };
        if *hash != Self::SCHEMA_HASH {
            return Err(LoadError::SchemaMismatch {
                stored: *hash,
                expected: Self::SCHEMA_HASH,
            });
        }
        let extra: Self = postcard::from_bytes(payload).map_err(|_| LoadError::Corrupt)?;
        extra.validate().map_err(|_| LoadError::Corrupt)?;
        Ok(extra)
    }
}

static CURRENT: Mutex<CriticalSectionRawMutex, RefCell<Option<PoolEntry>>> =
    Mutex::new(RefCell::new(None));

/// Pool 4 in force, or `None`.
#[must_use]
pub fn current() -> Option<PoolEntry> {
    CURRENT.lock(|cell| cell.borrow().clone())
}

/// Put `entry` in force.
pub(crate) fn publish(entry: Option<PoolEntry>) {
    CURRENT.lock(|cell| *cell.borrow_mut() = entry);
}

/// Read the stored record, or no pool 4 when it is missing or this build
/// cannot decode it.
pub(crate) async fn load<S: Storage>(storage: &mut S) -> Option<PoolEntry> {
    let mut buffer = [0u8; EXTRA_POOL_BUFFER_SIZE];
    match storage.load(EXTRA_POOL_KEY, &mut buffer).await {
        Ok(Some(record)) => {
            if let Ok(extra) = ExtraPool::decode::<S::Error>(record) {
                extra.entry
            } else {
                warn!("config: the stored pool 4 does not decode, running without it");
                None
            }
        }
        Ok(None) => None,
        Err(_) => {
            warn!("config: pool 4 load failed, running without it");
            None
        }
    }
}

/// Write the record. Returns `false` when the store refused it.
pub(crate) async fn store<S: Storage>(entry: Option<&PoolEntry>, storage: &mut S) -> bool {
    let mut buffer = [0u8; EXTRA_POOL_BUFFER_SIZE];
    let record = ExtraPool {
        entry: entry.cloned(),
    };
    let Ok(length) = record.encode(&mut buffer) else {
        return false;
    };
    storage
        .store(EXTRA_POOL_KEY, &buffer[..length])
        .await
        .is_ok()
}

#[cfg(test)]
#[path = "tests/extra_pool.rs"]
mod tests;
