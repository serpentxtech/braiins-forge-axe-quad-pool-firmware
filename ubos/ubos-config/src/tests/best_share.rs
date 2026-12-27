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

//! Tests for the all-time best share record.

extern crate std;

use embassy_futures::block_on;
use rusty_fork::rusty_fork_test;

use super::{BEST_SHARE_KEY, current, load, publish, store};
use crate::storage::Storage;
use crate::tests_memory::Memory;

#[test]
fn a_store_never_written_has_no_best() {
    assert_eq!(block_on(load(&mut Memory::default())), 0);
}

#[test]
fn the_record_survives_a_reload() {
    let mut storage = Memory::default();
    for best in [1, 2_310_552_901, u64::MAX] {
        assert!(block_on(store(best, &mut storage)));
        assert_eq!(block_on(load(&mut storage)), best);
    }
}

#[test]
fn a_record_of_another_schema_or_a_short_one_reads_as_none() {
    let mut storage = Memory::default();
    assert!(block_on(store(5_000, &mut storage)));
    let mut record = storage
        .records
        .get(&BEST_SHARE_KEY)
        .expect("stored")
        .clone();
    record[0] ^= 0xFF;
    block_on(storage.store(BEST_SHARE_KEY, &record)).expect("stores");
    assert_eq!(block_on(load(&mut storage)), 0);
    block_on(storage.store(BEST_SHARE_KEY, &[1, 2, 3])).expect("stores");
    assert_eq!(block_on(load(&mut storage)), 0);
}

rusty_fork_test! {
    #[test]
    fn publish_puts_the_record_in_force() {
        assert_eq!(current(), 0);
        publish(77);
        assert_eq!(current(), 77);
    }
}
